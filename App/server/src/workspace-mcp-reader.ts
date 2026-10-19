import { z } from 'zod';
import { readSkillBytes } from './workspace-skill-reader.js';
import { validateMcpServerConfig } from './mcp-exposure.js';
import { resolve } from 'node:path';
import { mcpRegistration } from './mcp-registration.js';

export const workspaceMcpSchema = z.object({
  name: z.string().min(1).max(64), path: z.string().min(1).max(240),
  scope: z.enum(['local', 'project', 'user']),
  config: z.record(z.string(), z.unknown()),
});
export type WorkspaceMcp = z.infer<typeof workspaceMcpSchema>;
type Root = { path: string; scope: WorkspaceMcp['scope']; project?: string; optionalServers?: boolean };

/** Configuration is data only: discovery never connects or launches a process. */
export async function readWorkspaceMcp(guard: (path: string) => Promise<string>, roots: Root[], diagnostics: {path:string;message:string;severity?:'warning'|'error'}[], signal?: AbortSignal, environment: NodeJS.ProcessEnv = {}) {
  const selected = new Map<string, WorkspaceMcp>(), seen = new Set<string>();
  const warn = (path: string, message: string) => { if (diagnostics.length < 40) diagnostics.push({ path, message, severity: 'warning' }); };
  for (const root of roots) {
    const identity = root.path + ':' + root.scope;
    if (seen.has(identity)) continue; seen.add(identity);
    let document: any;
    try {
      const bytes = await readSkillBytes(guard, root.path, 128 * 1024, signal);
      document = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes).replace(/^\uFEFF/, ''));
      if (root.project) {
        const canonical = (path:string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
        document = Object.entries(document.projects || {}).find(([path]) => canonical(path) === canonical(root.project!))?.[1];
      }
      if (root.optionalServers && !document?.mcpServers) continue;
      if (!document || !document.mcpServers || typeof document.mcpServers !== 'object' || Array.isArray(document.mcpServers) || Object.keys(document.mcpServers).length > 64) throw Error();
    } catch (error: any) {
      signal?.throwIfAborted();
      if (error.code !== 'ENOENT') warn(root.path, 'MCP 配置无效：需要包含 mcpServers 对象的 UTF-8 JSON，最多 64 个服务');
      continue;
    }
    for (const [name, raw] of Object.entries(document.mcpServers)) {
      if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(name) || name.replaceAll('-', '_').startsWith('z_')) { warn(root.path, 'MCP 名称须以英文字母开头，仅含字母、数字、下划线或连字符，且不能以 z_ 开头'); continue; }
      const key = name.replaceAll('-', '_'), previous = selected.get(key);
      if (previous) { warn(root.path, `同名 MCP ${name} 已从 ${previous.path} 加载，当前配置未启用`.slice(0,300)); continue; }
      try {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error();
        const value = raw as Record<string, any>;
        if (value.type && !['http','stdio'].includes(value.type)) throw Error();
        if (value.transport && !['http','stdio'].includes(value.transport)) throw Error();
        const { type, transport, ...config } = value;
        if ((type === 'http' || transport === 'http') && !config.url || (type === 'stdio' || transport === 'stdio') && !config.command) throw Error();
        if (config.auth) throw Error();
        // Variables are resolved on the executing device, never on the cloud host.
        const expand = (value: unknown): any => {
          if (typeof value === 'string') return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_all, key, fallback) => {
            const resolved = environment[key] ?? fallback;
            if (resolved === undefined) throw Error();
            return resolved;
          });
          if (Array.isArray(value)) return value.map(expand);
          if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, expand(item)]));
          return value;
        };
        const expanded = expand(config), validated = validateMcpServerConfig(name, expanded);
        if (typeof validated === 'string') throw Error();
        // Validate with the host's exact connection schema before exposure.
        mcpRegistration({owner_id:'validation',id:'validation'}, {name,config:expanded,extensionPath:root.path}, 'desktop');
        const entry = workspaceMcpSchema.parse({ name, path:root.path, scope:root.scope, config:expanded });
        if (selected.size >= 64) throw Error();
        selected.set(key, entry);
      } catch { warn(root.path, `MCP ${name} 配置无效、存在未定义环境变量或使用了不支持的传输方式`); }
    }
  }
  return [...selected.values()];
}
