import { createMcpExtension, createToolSearchExtension, createCodemodeExtension, DefaultResourceLoader, SettingsManager,
  type ExtensionAPI, type ExtensionFactory, type LoadedMcpConfig, type LoadExtensionsResult, type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { LATEST_PROTOCOL_VERSION, type JsonRpcMessage, type McpTransport,
  type McpTransportMessageListener, type McpTransportErrorListener, type McpTransportCloseListener, type Tool,
} from '@earendil-works/pi-mcp';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { codemodePresentation } from './agent-codemode.js';
import { mcpDefinitionKey } from './mcp-catalog.js';
import { permissionDigest } from './tool-permissions.js';
import type {HarnessEventBus} from './plugin-events.js';
import { projectedToolNames } from './agent-context-native.js';

export type NativeMcpServer = { id: string; name: string; registered_name?:string;version: number; target: 'cloud' | 'desktop'; timeout_ms: number; catalog: Tool[]; description?:string;exposure?:'direct'|'deferred'|'codemode'|'hidden';capabilities?: { resources?: object;instructions?:string }; tool_exposure?: Record<string, 'direct' | 'deferred' | 'codemode' | 'hidden'> };
export type NativeToolMetadata = { serverId: string; serverName: string; toolName: string; label: string; target: 'cloud' | 'desktop'; definitionKey: string };
type ToolArgs = Parameters<ToolDefinition['execute']>;
export type NativeExtensionHost = {
  execute: (definition: ToolDefinition, ...args: ToolArgs) => ReturnType<ToolDefinition['execute']>;
  executeMcp: (metadata: NativeToolMetadata, ...args: ToolArgs) => ReturnType<ToolDefinition['execute']>;
  refreshMcp?: (signal?: AbortSignal) => Promise<NativeMcpServer[]>;
};
export type NativeExtensionOptions = {
  signature: unknown;
  host: NativeExtensionHost;
  load: (current: () => NativeExtensionHost,eventBus?:HarnessEventBus) => Promise<{ result: LoadExtensionsResult; metadata: Map<string, NativeToolMetadata>;refresh:(signal?:AbortSignal)=>Promise<void> }>;
};

/** Metadata adapter for the official MCP extension. Connections and calls stay
 * in Zelos's authenticated cloud/desktop transport; this adapter never launches
 * commands, loads mcp.json or accepts a tools/call outside the host wrapper. */
class CatalogTransport implements McpTransport {
  private messages = new Set<McpTransportMessageListener>();
  private closes = new Set<McpTransportCloseListener>();
  private closed = false;
  constructor(private server: NativeMcpServer) {}
  async start() { if (this.closed) throw Error('MCP 工具目录已关闭'); }
  onMessage(listener: McpTransportMessageListener) { this.messages.add(listener); return () => { this.messages.delete(listener); }; }
  onError(_listener: McpTransportErrorListener) { return () => {}; }
  onClose(listener: McpTransportCloseListener) { this.closes.add(listener); return () => { this.closes.delete(listener); }; }
  async close() { if (this.closed) return; this.closed = true; for (const listener of this.closes) listener(); this.messages.clear(); this.closes.clear(); }
  async send(message: JsonRpcMessage) {
    if (this.closed) throw Error('MCP 工具目录已关闭');
    if (!('method' in message) || !('id' in message)) return;
    const result = message.method === 'initialize' ? {
      protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: { tools: {}, ...(this.server.capabilities?.resources ? { resources: {} } : {}) },
      serverInfo: { name: this.server.name, version: String(this.server.version) },
      instructions:this.server.capabilities?.instructions,
    } : message.method === 'tools/list' ? { tools: this.server.catalog }
      // Discovery never launches a real connection behind the permission gate.
      // Resource execution, like tools/call, is supplied by the current host.
      : message.method === 'resources/list' ? { resources: [] }
      : message.method === 'resources/templates/list' ? { resourceTemplates: [] }
      : message.method === 'ping' ? {} : undefined;
    const response: JsonRpcMessage = result ? { jsonrpc: '2.0', id: message.id, result }
      : { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: '调用必须经过 Zelos 的授权执行链' } };
    for (const listener of this.messages) listener(response);
  }
}

export function nativeExtensionOptions(cwd: string, directory: string, servers: NativeMcpServer[], host: NativeExtensionHost, codemode?:{mode?:'on'|'only';inlineBudget?:number}): NativeExtensionOptions {
  // Stable identities survive server renaming and native transcript recovery.
  const serverKey = (server: NativeMcpServer) => server.registered_name || `z_${server.id.replaceAll('-', '')}`;
  const config: LoadedMcpConfig = { errors: [], autoEnableCodemode: false, servers: [] };
  return {
    // Catalogs refresh through the official registry; they must not evict the
    // conversation and its stateful stdio clients at the next lease.
    signature: {servers:servers.map(({ id, name, version, target }) => ({ id, name, version, target })),codemode}, host,
    load: async (current,eventBus) => {
      const entries = new Map(servers.map(server => [serverKey(server), structuredClone(server)]));
      const metadata = new Map<string, NativeToolMetadata>();
      // The official extension connects deferred catalogs after session_start.
      // Pi drops unresolved restored tool names when the first prompt starts.
      // Our transport is only a local metadata snapshot, so finish registering
      // it before that boundary instead of losing the transcript's loadout.
      const pendingCatalog = new Set(servers.flatMap(server => server.catalog.map(tool => `${server.id}\0${tool.name}`)));
      if (servers.some(server => server.capabilities?.resources && server.exposure !== 'hidden'))
        for (const name of ['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource']) pendingCatalog.add(name);
      const catalogListeners = new Set<() => void>();
      let restoreCatalogLoadout = true;
      const registered = (name: string) => {
        pendingCatalog.delete(name);
        if (!pendingCatalog.size) for (const listener of [...catalogListeners]) listener();
      };
      const waitForCatalog = async (signal?: AbortSignal) => {
        signal?.throwIfAborted();
        if (!pendingCatalog.size) return;
        await new Promise<void>((resolve, reject) => {
          const done = (error?: unknown) => { clearTimeout(timer); catalogListeners.delete(ready); signal?.removeEventListener('abort', abort); error ? reject(error) : resolve(); };
          const ready = () => done(), abort = () => done(signal?.reason || Error('MCP 工具加载已取消'));
          const timer = setTimeout(() => done(Error('MCP 工具目录未能完成注册，请重新加载会话')), 5000);
          catalogListeners.add(ready); signal?.addEventListener('abort', abort, { once: true });
          if (!pendingCatalog.size) ready();
        });
      };
      let changes: Promise<unknown> = Promise.resolve();
      let refreshRegistry:(signal?:AbortSignal)=>Promise<void>=async()=>{};
      const registration = (server: NativeMcpServer) => ({ command: 'zelos-host', exposure: server.exposure||'deferred' as const,
        toolExposure: server.tool_exposure || {},
        description: server.description||server.capabilities?.instructions||server.name, timeout: Math.ceil((server.timeout_ms || 60000) / 1000),
        // This transport is metadata only. The digest makes the official
        // registry reconnect its catalog when definitions/capabilities change.
        args: [permissionDigest(server)],
      });
      const registry: ExtensionFactory = pi => {
        pi.registerTool({name:'read_harness_docs',label:'阅读运行说明',description:'Read the installed harness documentation. Use topic codemode before calling models from scripts.',parameters:{type:'object',properties:{topic:{type:'string',enum:['codemode']}},required:['topic']},executionMode:'parallel',
          execute:async()=>({content:[{type:'text',text:await readFile(fileURLToPath(new URL('../docs/codemode.md',import.meta.resolve('@earendil-works/pi-coding-agent'))),'utf8')}],details:{topic:'codemode'}})});
        for (const [name, server] of entries) pi.registerMcpServer(name, registration(server));
        const refresh = async (signal?: AbortSignal) => {
          if (!current().refreshMcp) return;
          const next = new Map((await current().refreshMcp!(signal)).map(server => [serverKey(server), server]));
          const activateSearch=!entries.size&&next.size>0;
          const active = pi.getActiveTools();
          const activeMcp = new Set(active.map(name => metadata.get(name)).filter(Boolean).map(info => `${info!.serverId}\0${info!.toolName}`));
          for (const name of entries.keys()) if (!next.has(name)) {
            pi.unregisterMcpServer(name);
            await changes;
            entries.delete(name);
          }
          for (const [name, server] of next) {
            if (entries.has(name) && permissionDigest(entries.get(name)) === permissionDigest(server)) continue;
            entries.set(name, server);
            pi.registerMcpServer(name, registration(server));
            await changes;
          }
          const available = new Set(pi.getAllTools().filter(tool => tool.exposure !== 'hidden').map(tool => tool.name));
          const rediscovered = [...metadata].filter(([, info]) => activeMcp.has(`${info.serverId}\0${info.toolName}`)).map(([name]) => name);
          pi.setActiveTools([...new Set([...pi.getActiveTools(), ...active.filter(name => available.has(name)), ...rediscovered,...(activateSearch?['tool_search']:[])])]);
        };
        pi.on('before_agent_start', async (_event, ctx) => {
          await waitForCatalog(ctx.signal);
          await refresh(ctx.signal);
          if (restoreCatalogLoadout) {
            // createAgentSession supplies an explicit initial tool set, so Pi
            // does not restore the transcript's loadout in its constructor.
            // Restore only still-available MCP declarations; host tool defaults
            // and user-disabled/removed connectors keep their current policy.
            const available = new Set(pi.getAllTools().filter(tool => tool.exposure !== 'hidden' &&
              (metadata.has(tool.name) || ['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource'].includes(tool.name))).map(tool => tool.name));
            const restored = projectedToolNames(ctx.sessionManager.buildSessionProjection()).filter(name => available.has(name));
            pi.setActiveTools([...new Set([...pi.getActiveTools(), ...restored])]);
            restoreCatalogLoadout = false;
          }
        });
        refreshRegistry=refresh;
        // Pi awaits this boundary after the whole tool batch, before preparing
        // the next provider request, including its current tool definitions.
        pi.on('turn_end', async (event, ctx) => { if (event.outcome === 'completed') await refresh(ctx.signal); });
      };
      const adapt = (factory: ExtensionFactory): ExtensionFactory => pi => factory(new Proxy(pi, {
        get(target, property: keyof ExtensionAPI) {
          if (property === 'on') return (name: any, handler: any) => target.on(name, name === 'mcp_servers_change'
            ? (event: any, ctx: any) => { changes = Promise.resolve(handler(event, ctx)); return changes; } : handler);
          if (property === 'registerTool') return (definition: ToolDefinition) => {
            if (definition.name === 'codemode') definition = codemodePresentation(definition);
            const serverKey = definition.namespace?.name.replace(/^mcp__/, ''), server = serverKey ? [...entries].find(([name])=>name.replaceAll('-','_')===serverKey)?.[1] : undefined;
            if (server) {
              const name = definition.label.slice(serverKey!.length + 1);
              const tool = server.catalog.find(tool => tool.name === name);
              if (definition.exposure === 'hidden') {
                metadata.delete(definition.name);
                target.registerTool({ ...definition, execute: async () => { throw Error('MCP 工具已移除或停用，请使用当前工具目录'); } });
                registered(`${server.id}\0${name}`);
                return;
              }
              if (!tool) throw Error('MCP 工具目录与原生定义不一致');
              const info: NativeToolMetadata = { serverId: server.id, serverName: server.name, toolName: name,
                label: tool.title || tool.annotations?.title || name, target: server.target, definitionKey: mcpDefinitionKey(server.version, tool) };
              metadata.set(definition.name, info);
              // The official extension owns names, schemas, namespaces and
              // exposure. Zelos owns execution, including literal credentials,
              // desktop routing, approval, durable receipts and bounded output.
              target.registerTool({ ...definition, executionMode: 'sequential',
                execute: async (...args) => {
                  const result = await current().executeMcp(info, ...args);
                  return { ...result, structuredContent: JSON.parse(JSON.stringify((result.details as any)?.mcpResult || { content: result.content, isError: !!result.isError,
                    ...(result.structuredContent === undefined ? {} : { structuredContent: result.structuredContent }),
                  })) };
                } });
              registered(`${server.id}\0${name}`);
            } else {
              target.registerTool({ ...definition, ...(definition.name === 'tool_search' ? { defaultActive: servers.length > 0 } : definition.name === 'codemode' ? { defaultActive: true } : {}),
                execute: (...args) => current().execute(definition, ...args) });
              registered(definition.name);
            }
          };
          if (property === 'registerCommand') return (name: string, command: Parameters<ExtensionAPI['registerCommand']>[1]) => {
            if (name !== 'mcp') { target.registerCommand(name, command); return; }
            target.registerCommand(name, { ...command, handler: async () => {
              target.sendMessage({ customType: 'zelos-plugins', content: entries.size
                ? `当前工作空间已启用 ${entries.size} 个 MCP 服务：${[...entries.values()].map(server => server.name).join('、')}。可以在设置中的 MCP 工具管理连接。`
                : '当前工作空间还没有启用 MCP 服务，可以在设置中的 MCP 工具添加连接。', display: true });
            } });
          };
          const value = target[property];
          return typeof value === 'function' ? value.bind(target) : value;
        },
      }));
      const loader = new DefaultResourceLoader({ cwd, agentDir: directory,eventBus,
        settingsManager: SettingsManager.inMemory(), noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
        systemPrompt: '', appendSystemPrompt: [], extensionFactories: [
          { name: 'zelos-mcp-registry', factory: registry },
          { name: 'zelos-codemode', factory: adapt(createCodemodeExtension({ mode: codemode?.mode||'on', inlineBudget:codemode?.inlineBudget, models: true })) },
          { name: 'zelos-tool-search', factory: adapt(createToolSearchExtension()) },
          { name: 'zelos-mcp', factory: adapt(createMcpExtension({ loadConfig: () => config,
            logPath: join(directory, 'mcp-plugin.log'), createTransport: entry => {
              const server = entries.get(entry.name);
              if (!server) throw Error('MCP 服务不属于当前工作空间');
              return new CatalogTransport(server);
            },
          })) },
        ],
      });
      await loader.reload();
      const result = loader.getExtensions();
      if (result.errors.length) throw Error('原生工具扩展加载失败：' + result.errors.map(error => error.error).join('；'));
      return { result, metadata,refresh:signal=>refreshRegistry(signal) };
    },
  };
}
