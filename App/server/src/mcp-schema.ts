import { z } from "zod";

// Credential interpolation uses this connection's encrypted values only.
const literal = z
  .string()
  .max(8000)
  .refine(
    (value) => !/^!/.test(value),
    "命令取密请先转换为此连接的凭据值，不在业务服务执行 shell",
  );
const dictionary = z
  .record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,99}$/), literal)
  .refine((value) => Object.keys(value).length <= 40);
export const mcpExposure = z.enum(['direct', 'deferred', 'codemode', 'hidden']);
const metadata={description:z.string().max(16000).optional(),exposure:mcpExposure.default('deferred'),
 credentialValues:dictionary.default({})};
export const mcpConnection = z.discriminatedUnion("transport", [
  z
    .object({
      transport: z.literal("http"),
      ...metadata,
      url: z
        .url()
        .max(2000)
        .refine((value) => {
          const u = new URL(value);
          return (
            ["http:", "https:"].includes(u.protocol) &&
            !u.username &&
            !u.password &&
            !u.hash &&
            ![...u.searchParams.keys()].some(key=>/^(?:api[_-]?key|token|access[_-]?token|secret|password|authorization)$/i.test(key))
          );
        }, "使用无内嵌凭据的 HTTP(S) 地址；普通查询参数可保留，密钥请放在请求头中"),
      headers: dictionary.default({}),
      oauth: z.object({ clientId: literal.optional(), clientSecret: literal.optional(), scope: z.string().max(2000).optional(),
        clientName:z.string().max(200).optional(),
        authServerMetadataUrl:z.url().max(2000).refine(value=>{const url=new URL(value);return !url.username&&!url.password&&!url.hash&&(url.protocol==='https:'||url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname));},'授权服务元数据必须使用 HTTPS 或本机回环地址').optional(),
        clientRegistration: z.enum(['dcr','cimd']).optional(),
        clientMetadataUrl: z.url().max(2000).refine(value => { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && !url.hash && !url.search; }, '客户端元数据文档必须是公开 HTTPS 地址').optional(),
      }).strict()
        .refine(value => !value.clientSecret || !!value.clientId, '填写 Client Secret 时也需要 Client ID')
        .refine(value => value.clientRegistration !== 'cimd' || (!!value.clientMetadataUrl && !value.clientId && !value.clientSecret), 'CIMD 需要元数据文档地址，不能同时填写 Client ID 或 Secret').optional(),
    })
    .strict(),
  z
    .object({
      transport: z.literal("stdio"),
      ...metadata,
      command: z.string().trim().min(1).max(1000),
      args: z.array(literal).max(80).default([]),
      env: dictionary.default({}),
      cwd:z.string().trim().min(1).max(2000).optional(),
    })
    .strict(),
]);
export const mcpInput = z
  .object({
    name: z.string().trim().min(1).max(60),
    target: z.enum(["auto", "cloud", "desktop"]).default('auto'),
    workspaceId: z.uuid().nullable().default(null),
    connection: mcpConnection,
    timeoutMs: z.number().int().min(1000).max(2147468647).default(60000),
  })
  .strict();
export type McpInput = z.infer<typeof mcpInput>;
export type McpConnection = z.infer<typeof mcpConnection>;
export const mcpToolExposure = z.record(z.string().min(1).max(200), mcpExposure).refine(value => Object.keys(value).length <= 2000);
export const mcpOperation = z.discriminatedUnion("action", [
  z.object({ action: z.literal('oauth'), phase: z.enum(['start', 'finish', 'refresh']), redirectUrl: z.url().max(3000),
    state: z.record(z.string(), z.unknown()).optional(), code: z.string().max(8000).optional(), iss: z.string().max(3000).optional(),
    challenge: z.object({ resourceMetadataUrl: z.string().max(3000).optional(), scope: z.string().max(2000).optional(), insufficientScope: z.boolean().optional() }).optional(),
  }).strict(),
  z.object({ action: z.literal("scan") }).strict(),
  z.object({ action: z.literal('catalog') }).strict(),
  z.object({ action: z.literal("resources"), cursor: z.string().max(8000).optional() }).strict(),
  z.object({ action: z.literal("resource_templates"), cursor: z.string().max(8000).optional() }).strict(),
  z.object({ action: z.literal("read_resource"), uri: z.string().min(1).max(16000) }).strict(),
  z
    .object({
      action: z.literal("call"),
      tool: z.string().min(1).max(200),
      args: z.record(z.string(), z.unknown()).default({}),
      toolDigest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    })
    .strict(),
]);
export type McpOperation = z.infer<typeof mcpOperation>;
export function mcpSecrets(connection: McpConnection) {
  return [...Object.values(connection.credentialValues||{}),...Object.values(
    connection.transport === "http" ? connection.headers : connection.env,
  )]
    .filter(Boolean)
    .flatMap((value) =>
      /^Bearer\s+\S+/i.test(value)
        ? [value, value.replace(/^Bearer\s+/i, "")]
        : [value],
    );
}
export function resolveMcpConnection(input:McpConnection):McpConnection{
 const connection=mcpConnection.parse(input),variables=connection.credentialValues;
 const expand=(text:string)=>text.replace(/\$\{([A-Za-z_][A-Za-z0-9_-]*)\}|\$env:([A-Za-z_][A-Za-z0-9_-]*)|\$([A-Za-z_][A-Za-z0-9_-]*)/g,(_match,a,b,c)=>{
  const key=a||b||c;if(!Object.hasOwn(variables,key))throw Error(`MCP 缺少凭据值 ${key}，请在此连接中填写`);return variables[key]!;
 });
 if(connection.transport==='http')connection.headers=Object.fromEntries(Object.entries(connection.headers).map(([key,value])=>[key,expand(value)]));
 else{connection.args=connection.args.map(expand);connection.env=Object.fromEntries(Object.entries(connection.env).map(([key,value])=>[key,expand(value)]));}
 return connection;
}
export function redactMcp(value: unknown, connection: McpConnection, extraSecrets: string[] = []): any {
  const secrets = [...mcpSecrets(connection), ...(connection.transport === 'http' && connection.oauth?.clientSecret ? [connection.oauth.clientSecret] : []), ...extraSecrets].filter(Boolean).sort((a, b) => b.length - a.length);
  return JSON.parse(JSON.stringify(value), function (key, item) {
    if (typeof item !== "string") return item;
    // Encoded bytes are not text: replacing a short configured value inside
    // base64 corrupts images and downloads. Decode textual resources first.
    if (key === 'data' && ['image', 'audio'].includes(this.type)) return item;
    if (key === 'blob' && typeof this.uri === 'string') {
      const mime = String(this.mimeType || '').split(';')[0]!.toLowerCase().trim();
      if (!mime.startsWith('text/') && mime !== 'application/json' && !mime.endsWith('+json') && !mime.endsWith('+xml')) return item;
      let decoded = Buffer.from(item, 'base64').toString('utf8');
      for (const secret of secrets) decoded = decoded.split(secret).join('[已隐藏]');
      return Buffer.from(decoded).toString('base64');
    }
    for (const secret of secrets) item = item.split(secret).join("[已隐藏]");
    return item;
  });
}
export const mcpSchema = `
CREATE TABLE IF NOT EXISTS mcp_servers (
 id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name text NOT NULL, target text NOT NULL, workspace_id text REFERENCES workspace_catalog(id) ON DELETE SET NULL,
 connection text NOT NULL, transport text NOT NULL, timeout_ms integer NOT NULL DEFAULT 60000,
 enabled boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 1,
 catalog jsonb NOT NULL DEFAULT '[]', checked_at timestamptz, error text,
 created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS mcp_servers_owner ON mcp_servers(owner_id);
ALTER TABLE mcp_servers ADD COLUMN IF NOT EXISTS capabilities jsonb NOT NULL DEFAULT '{}';
ALTER TABLE mcp_servers ADD COLUMN IF NOT EXISTS tool_exposure jsonb NOT NULL DEFAULT '{}';
ALTER TABLE mcp_servers ADD COLUMN IF NOT EXISTS tool_exposure_order text[] NOT NULL DEFAULT '{}';
ALTER TABLE mcp_servers ADD COLUMN IF NOT EXISTS extension_task_id text REFERENCES tasks(id) ON DELETE CASCADE;
ALTER TABLE mcp_servers ADD COLUMN IF NOT EXISTS extension_path text;
ALTER TABLE mcp_servers ADD COLUMN IF NOT EXISTS extension_active boolean NOT NULL DEFAULT false;
ALTER TABLE mcp_servers ADD COLUMN IF NOT EXISTS account_migrated boolean NOT NULL DEFAULT false;
ALTER TABLE mcp_servers ADD COLUMN IF NOT EXISTS legacy_scope jsonb;
ALTER TABLE mcp_servers DROP CONSTRAINT IF EXISTS mcp_servers_workspace_id_fkey;
ALTER TABLE mcp_servers ADD CONSTRAINT mcp_servers_workspace_id_fkey FOREIGN KEY(workspace_id) REFERENCES workspace_catalog(id) ON DELETE SET NULL;
CREATE TABLE IF NOT EXISTS mcp_workspace_overrides (
 server_id text NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,
 workspace_id text NOT NULL REFERENCES workspace_catalog(id) ON DELETE CASCADE,
 settings jsonb NOT NULL DEFAULT '{}',PRIMARY KEY(server_id,workspace_id));
CREATE TABLE IF NOT EXISTS mcp_oauth (
 server_id text PRIMARY KEY REFERENCES mcp_servers(id) ON DELETE CASCADE,
 secret text NOT NULL, revision integer NOT NULL DEFAULT 1, status text NOT NULL,
 state_hash text UNIQUE, expires_at timestamptz, updated timestamptz NOT NULL DEFAULT now());
`;
