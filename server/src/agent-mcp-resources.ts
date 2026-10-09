import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { toLlmContent } from '@earendil-works/pi-mcp';
import type { NativeMcpServer } from './agent-native-extensions.js';
import type { McpOperation } from './mcp-schema.js';

export const mcpResourceTools = new Set(['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource']);
type File = { id: string; name: string; size: number };
type Host = {
  servers: NativeMcpServer[];
  request: (server: NativeMcpServer, operation: McpOperation, signal?: AbortSignal) => Promise<any>;
  save: (name: string, data: Buffer) => Promise<File>;
};
const serverKey = (server: NativeMcpServer) => server.registered_name || `z_${server.id.replaceAll('-', '')}`;
const isApp = (item: any) => String(item.uri || item.uriTemplate || '').startsWith('ui://') || /;\s*profile\s*=\s*"?mcp-app"?/i.test(item.mimeType || '');
const visible = (server: string, item: any) => {
  const { _meta, icons, ...rest } = item;
  return { ...rest, server };
};
const download = (file: File) => `/api/files/${file.id}/download`;
const filename = (uri: string) => {
  let path = uri;
  try { path = decodeURIComponent(new URL(uri).pathname); } catch { /* opaque URI */ }
  return path.split(/[\\/]/).at(-1)?.replace(/[^\p{L}\p{N}._-]/gu, '_').slice(-120) || 'resource.bin';
};

/** Keep official schemas, exposure and discovery; route reads through the same
 * account/workspace transport as MCP tools and store binaries as owned files.
 * No server-supplied URI or SDK temporary path is opened on the backend. */
export function desktopMcpResources(tool: ToolDefinition, host: Host): ToolDefinition {
  if (!mcpResourceTools.has(tool.name)) return tool;
  return { ...tool, execute: async (_id, input: any, signal) => {
    signal?.throwIfAborted();
    const available = host.servers.filter(server => server.capabilities?.resources);
    const name = typeof input.server === 'string' ? input.server.trim() : undefined;
    const server = name ? available.find(server => serverKey(server) === name) : undefined;
    if (name && !server) throw Error('资源服务不存在、未启用或不属于当前工作空间');
    const files: File[] = [];
    const save = async (name: string, data: Buffer) => { signal?.throwIfAborted(); const file = await host.save(name, data); files.push(file); return file; };
    let payload: any, content: ReturnType<typeof toLlmContent>;
    if (tool.name === 'read_mcp_resource') {
      if (!server || typeof input.uri !== 'string' || !input.uri.trim()) throw Error('请提供资源服务和 URI');
      if (isApp({ uri: input.uri })) throw Error('此资源是 MCP 应用界面，暂不支持作为文档读取');
      const result = await host.request(server, { action: 'read_resource', uri: input.uri }, signal);
      payload = { server: name, uri: input.uri, contents: result.contents.map(({ _meta, ...item }: any) => item) };
      content = [];
      for (const item of payload.contents) {
        if (isApp(item)) throw Error('此资源是 MCP 应用界面，暂不支持作为文档读取');
        if ('blob' in item) {
          const bytes = Buffer.from(item.blob, 'base64');
          const mime = String(item.mimeType || '').split(';')[0]!.trim().toLowerCase();
          if (mime.startsWith('text/') || mime === 'application/json' || mime.endsWith('+json') || mime.endsWith('+xml')) {
            content.push({ type: 'text', text: `${item.uri}\n${bytes.toString('utf8')}` });
          } else {
            const file = await save(filename(item.uri), bytes);
            content.push({ type: 'text', text: `资源 ${item.uri} 已保存为附件 ${file.name}（文件 ID: ${file.id}），下载地址 ${download(file)}。` });
            if (mime.startsWith('image/')) content.push(...toLlmContent({ content: [{ type: 'resource', resource: item }] }));
          }
        } else content.push({ type: 'text', text: `${item.uri}\n${item.text || ''}` });
      }
      if (!content.length) content.push({ type: 'text', text: '资源内容为空。' });
    } else {
      if (input.cursor && !server) throw Error('分页 cursor 必须同时指定 server');
      const templates = tool.name === 'list_mcp_resource_templates';
      const action = templates ? 'resource_templates' : 'resources', key = templates ? 'resourceTemplates' : 'resources';
      payload = { ...(name ? { server: name } : {}), [key]: [] };
      const errors: { server: string; error: string }[] = [];
      // Sequential discovery respects the host's per-account connection pool.
      for (const candidate of server ? [server] : available) {
        const keyName = serverKey(candidate), cursors = new Set<string>();
        let cursor: string | undefined = input.cursor;
        try {
          do {
            signal?.throwIfAborted();
            const result = await host.request(candidate, { action, ...(cursor ? { cursor } : {}) }, signal);
            payload[key].push(...result[key].filter((item: any) => !isApp(item)).map((item: any) => visible(keyName, item)));
            cursor = result.nextCursor;
            if (server) { if (cursor) payload.nextCursor = cursor; break; }
            if (cursor && cursors.has(cursor)) throw Error('服务返回了重复的分页游标');
            if (cursor) cursors.add(cursor);
          } while (cursor);
        } catch (error) {
          signal?.throwIfAborted();
          if (server) throw error;
          errors.push({ server: keyName, error: (error as Error).message });
        }
      }
      if (errors.length) payload.errors = errors;
      content = [{ type: 'text', text: JSON.stringify(payload) }];
    }
    signal?.throwIfAborted();
    const combined = content.filter(part => part.type === 'text').map(part => part.text).join('\n');
    if (combined.length > 100000) {
      const file = await save('mcp-resource-output.txt', Buffer.from(combined));
      content = [{ type: 'text', text: combined.slice(0, 80000) + '\n…内容已折叠…\n' + combined.slice(-20000)
        + `\n完整内容已保存为附件 ${file.name}（文件 ID: ${file.id}），下载地址 ${download(file)}。` }, ...content.filter(part => part.type === 'image')];
    }
    return { content, structuredContent: payload, details: { server: name || '', tool: tool.name, files } };
  } };
}
