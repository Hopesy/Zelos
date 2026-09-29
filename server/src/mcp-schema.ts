import { z } from "zod";

// Accept connection data, never adapter scripts, plugin discovery or shell helpers.
const literal = z
  .string()
  .max(8000)
  .refine(
    (value) => !/\$\{|\$env:|^!/.test(value),
    "请填写实际值，不支持环境插值或命令取密",
  );
const dictionary = z
  .record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,99}$/), literal)
  .refine((value) => Object.keys(value).length <= 40);
export const mcpConnection = z.discriminatedUnion("transport", [
  z
    .object({
      transport: z.literal("http"),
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
            !u.search
          );
        }, "使用无凭据、无查询参数的 HTTP(S) 地址，密钥请放在请求头中"),
      headers: dictionary.default({}),
    })
    .strict(),
  z
    .object({
      transport: z.literal("stdio"),
      command: z.string().trim().min(1).max(1000),
      args: z.array(literal).max(80).default([]),
      env: dictionary.default({}),
    })
    .strict(),
]);
export const mcpInput = z
  .object({
    name: z.string().trim().min(1).max(60),
    target: z.enum(["cloud", "desktop"]),
    workspaceId: z.uuid().nullable().default(null),
    connection: mcpConnection,
    timeoutMs: z.number().int().min(5000).max(120000).default(60000),
  })
  .strict()
  .refine(
    (value) =>
      value.target !== "cloud" || value.connection.transport === "http",
    "云端只连接远程 HTTP MCP，本机命令请选择本机工作空间",
  )
  .refine(
    (value) => value.target !== "desktop" || !!value.workspaceId,
    "请选择本机工作空间",
  );
export type McpInput = z.infer<typeof mcpInput>;
export type McpConnection = z.infer<typeof mcpConnection>;
export const mcpOperation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("scan") }).strict(),
  z
    .object({
      action: z.literal("call"),
      tool: z.string().min(1).max(200),
      args: z.record(z.string(), z.unknown()).default({}),
    })
    .strict(),
]);
export type McpOperation = z.infer<typeof mcpOperation>;
export function mcpSecrets(connection: McpConnection) {
  return Object.values(
    connection.transport === "http" ? connection.headers : connection.env,
  )
    .filter(Boolean)
    .flatMap((value) =>
      /^Bearer\s+\S+/i.test(value)
        ? [value, value.replace(/^Bearer\s+/i, "")]
        : [value],
    );
}
export function redactMcp(value: unknown, connection: McpConnection): any {
  const secrets = mcpSecrets(connection).sort((a, b) => b.length - a.length);
  return JSON.parse(JSON.stringify(value), (_key, item) => {
    if (typeof item !== "string") return item;
    for (const secret of secrets) item = item.split(secret).join("[已隐藏]");
    return item;
  });
}
export const mcpSchema = `
CREATE TABLE IF NOT EXISTS mcp_servers (
 id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name text NOT NULL, target text NOT NULL, workspace_id text REFERENCES workspace_catalog(id) ON DELETE CASCADE,
 connection text NOT NULL, transport text NOT NULL, timeout_ms integer NOT NULL DEFAULT 60000,
 enabled boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 1,
 catalog jsonb NOT NULL DEFAULT '[]', checked_at timestamptz, error text,
 created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS mcp_servers_owner ON mcp_servers(owner_id);
`;
