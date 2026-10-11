export const MCP_CONFIG_MAX_BYTES = 1024 * 1024;
export type McpConfig = {
  name: string;
  connection: Record<string, unknown> & { transport: 'stdio' | 'http' };
  enabled: boolean;
  target?: 'auto' | 'desktop' | 'cloud';
  timeoutMs?: number;
};
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const own = (value: object, key: string) => Object.hasOwn(value, key);
const fields = new Set(['name', 'type', 'transport', 'command', 'args', 'env', 'cwd', 'url', 'headers', 'description', 'exposure', 'credentialValues', 'oauth', 'enabled', 'disabled', 'target', 'timeoutMs']);
function dictionary(value: unknown, field: string) {
  if (value === undefined) return {};
  if (!object(value) || Object.keys(value).length > 40 || Object.entries(value).some(([key, val]) => !/^[A-Za-z_][A-Za-z0-9_-]{0,99}$/.test(key) || typeof val !== 'string' || val.length > 8000)) throw Error(`${field} 需要使用名称与字符串值组成的对象，最多 40 项。`);
  return value;
}

/** Import common MCP JSON without splitting commands or evaluating environment/shell expressions. */
export function parseMcpConfig(text: string, fallbackName = ''): McpConfig[] {
  if (new TextEncoder().encode(text).length > MCP_CONFIG_MAX_BYTES) throw Error('配置文件不能超过 1 MB。');
  let root: unknown;
  try { root = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw Error('JSON 格式不正确，请检查双引号、逗号和括号。'); }
  if (!object(root)) throw Error('配置需要是 JSON 对象。');
  const source = own(root, 'mcpServers') ? root.mcpServers : own(root, 'servers') ? root.servers : root;
  if (!object(source)) throw Error('mcpServers 需要是以连接器名称为键的对象。');
  const rows: [string, unknown][] = typeof source.command === 'string' || typeof source.url === 'string'
    ? [[typeof source.name === 'string' ? source.name : fallbackName, source]] : Object.entries(source);
  if (!rows.length || rows.length > 30) throw Error('配置需要包含 1–30 个连接器。');
  const names = new Set<string>();
  return rows.map(([rawName, raw]) => {
    const name = rawName.trim();
    if (!name || name.length > 60) throw Error('请用 mcpServers 指定连接器名称，名称应为 1–60 个字符。');
    if (names.has(name)) throw Error(`连接器名称「${name}」重复。`);
    names.add(name);
    if (!object(raw)) throw Error(`「${name}」的配置需要是对象。`);
    const unknown = Object.keys(raw).filter(key => !fields.has(key));
    if (unknown.length) throw Error(`「${name}」暂不支持字段 ${unknown.join('、')}，请移除或转换后导入。`);
    const normalizeType = (value: unknown) => typeof value === 'string' ? value.toLowerCase().replace(/[-_]/g, '') : value;
    if (own(raw, 'type') && own(raw, 'transport') && normalizeType(raw.type) !== normalizeType(raw.transport)) throw Error(`「${name}」的 type 与 transport 不一致。`);
    const type = normalizeType(raw.type ?? raw.transport ?? (own(raw, 'command') ? 'stdio' : 'http'));
    if (!['stdio', 'http', 'streamablehttp'].includes(type as string)) throw Error(`「${name}」仅支持 stdio 或流式 HTTP。`);
    const transport = type === 'stdio' ? 'stdio' : 'http';
    const connection: McpConfig['connection'] = { transport };
    if (transport === 'stdio') {
      if (typeof raw.command !== 'string' || !raw.command.trim() || raw.command.trim().length > 1000) throw Error(`「${name}」需要 command，例如 npx、uvx 或 node。`);
      if (own(raw, 'url') || own(raw, 'headers') || own(raw, 'oauth')) throw Error(`「${name}」的 STDIO 配置不能同时填写 HTTP 参数。`);
      const args = raw.args ?? [];
      if (!Array.isArray(args) || args.length > 80 || args.some(value => typeof value !== 'string' || value.length > 8000)) throw Error(`「${name}」的 args 需要是字符串数组，最多 80 项。`);
      Object.assign(connection, { command: raw.command.trim(), args, env: dictionary(raw.env, 'env') });
      if (raw.cwd !== undefined) {
        if (typeof raw.cwd !== 'string' || !raw.cwd.trim()) throw Error('cwd 需要是非空字符串。');
        connection.cwd = raw.cwd;
      }
    } else {
      if (['command', 'args', 'env', 'cwd'].some(key => own(raw, key))) throw Error(`「${name}」的 HTTP 配置不能同时填写启动命令。`);
      let url: URL;
      try { if (typeof raw.url !== 'string') throw Error(); url = new URL(raw.url); }
      catch { throw Error(`「${name}」需要有效的 HTTP(S) URL。`); }
      if (!['http:', 'https:'].includes(url.protocol)) throw Error(`「${name}」需要 HTTP(S) URL。`);
      Object.assign(connection, { url: raw.url, headers: dictionary(raw.headers, 'headers') });
      if (raw.oauth !== undefined) {
        if (!object(raw.oauth)) throw Error('oauth 需要是对象。');
        connection.oauth = raw.oauth;
      }
    }
    if (raw.description !== undefined) {
      if (typeof raw.description !== 'string') throw Error('description 需要是字符串。');
      connection.description = raw.description;
    }
    if (raw.exposure !== undefined) {
      if (!['direct', 'deferred', 'codemode', 'hidden'].includes(raw.exposure as string)) throw Error('exposure 配置无效。');
      connection.exposure = raw.exposure;
    }
    if (raw.credentialValues !== undefined) connection.credentialValues = dictionary(raw.credentialValues, 'credentialValues');
    for (const key of ['enabled', 'disabled']) if (raw[key] !== undefined && typeof raw[key] !== 'boolean') throw Error(`${key} 需要是 true 或 false。`);
    if (typeof raw.enabled === 'boolean' && typeof raw.disabled === 'boolean' && raw.enabled === raw.disabled) throw Error('enabled 与 disabled 配置冲突。');
    const result: McpConfig = { name, connection, enabled: raw.enabled !== false && raw.disabled !== true };
    if (raw.target !== undefined) {
      if (!['auto', 'desktop', 'cloud'].includes(raw.target as string)) throw Error('target 配置无效。');
      result.target = raw.target as McpConfig['target'];
    }
    if (raw.timeoutMs !== undefined) {
      if (!Number.isInteger(raw.timeoutMs) || Number(raw.timeoutMs) < 1000 || Number(raw.timeoutMs) > 2147468647) throw Error('timeoutMs 需要是有效的毫秒数。');
      result.timeoutMs = raw.timeoutMs as number;
    }
    return result;
  });
}
