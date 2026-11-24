import { rebindSessionManager } from './pi/session-compat.js';
import { restoreToolNamesFromBranch } from './pi/tool-loadout.js';
import { createHash } from 'node:crypto';
import { readFile } from './guarded-fs.mjs';
import { createAgentSession, SessionManager, type AgentSession, type CreateAgentSessionOptions, type Extension, type ResourceLoader, type SessionEntry } from '@earendil-works/pi-coding-agent';
type UsageEntry = Extract<SessionEntry, {type:'usage'}>;
import type { NativeExtensionOptions, NativeToolMetadata } from './agent-native-extensions.js';
import { recordSessionModelSelection } from './model-runtime.js';
import {requireThinkingLevel} from './model-capabilities.js';
import type { ExtensionInput } from './extension-inputs.js';
import { sessionFileHash,readSessionJsonl } from './session-jsonl.js';
import {HarnessEventBus,sessionEventBus} from './plugin-events.js';
import {sessionDiagnostics} from './harness-diagnostics.js';
import {capabilityCatalog} from './capability-catalog.js';
import {overridablePluginTools} from './plugin-tools.js';
import {conversationRuntimeSettings,type AgentPolicy} from './agent-policy.js';

type NativeBindings = Parameters<AgentSession['bindExtensions']>[0];
type Bindings = Omit<NativeBindings,'commandContextActions'> & {commandContextActions?:Partial<NonNullable<NativeBindings['commandContextActions']>>};
type Entry = {
  session: AgentSession; options: CreateAgentSessionOptions; signature: string;
  loader: ResourceLoader; extensions: ReturnType<ResourceLoader['getExtensions']>;
  tools: Map<string, NonNullable<CreateAgentSessionOptions['customTools']>[number]>;
  bindings?: Bindings; bound: boolean; leased: boolean; fileHash?: string; idle?: NodeJS.Timeout;
  editorText?: () => string;
  idleUI?: Partial<NonNullable<Bindings['uiContext']>>;
  onDispose?: () => Promise<void>;
  native?: NativeExtensionOptions; metadata?: Map<string, NativeToolMetadata>;
  usageSink?: (entry: UsageEntry, session: AgentSession) => Promise<void>;
  usagePending: UsageEntry[]; usageFlush?: Promise<void>; unsubscribeUsage?: () => void;
  owner?: string;
  refreshTools?:()=>void;
  refreshMcp?:(signal?:AbortSignal)=>Promise<void>;
  enqueue?: (input: ExtensionInput) => Promise<unknown>;
  resident?: boolean;
  retire?:boolean;
  policy?:AgentPolicy;
  maintenance?:boolean;
  maintenanceDone?:Promise<void>;
};
function flushUsage(entry: Entry): Promise<void> {
  if (entry.usageFlush) return entry.usageFlush.then(() => entry.usagePending.length && entry.usageSink ? flushUsage(entry) : undefined);
  entry.usageFlush = (async () => {
    while (entry.usagePending.length && entry.usageSink) {
      await entry.usageSink(entry.usagePending[0]!, entry.session);
      entry.usagePending.shift();
    }
  })().finally(() => { entry.usageFlush = undefined; });
  return entry.usageFlush;
}
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
function liveMap<K,V>(current:()=>Map<K,V>):Map<K,V>{return new Proxy(new Map<K,V>(),{get:(_target,key)=>{const map=current(),value=Reflect.get(map,key,map);return typeof value==='function'?value.bind(map):value;}});}
async function fileHash(session: AgentSession) {
  if (!session.sessionFile) return undefined;
  try { return await sessionFileHash(session.sessionFile); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
}

/** Keep idle conversations warm, while every lease receives fresh host tools
 * and state. Changed resources/configuration or externally compacted JSONL
 * replace the runtime instead of reusing stale closures or transcript state. */
export class AgentSessions {
  private entries = new Map<string, Entry>();
  private closing = false;
  constructor(private idleMs = 10 * 60_000, private maxIdle = 24) {}

  async acquire(key: string, configuration: unknown, options: CreateAgentSessionOptions & { resourceLoader: ResourceLoader }, onDispose?: () => Promise<void>, native?: NativeExtensionOptions,
    usageSink?: Entry['usageSink'], enqueue?: Entry['enqueue']) {
    if (this.closing) throw Error('服务正在关闭');
    const loader = options.resourceLoader, extensions = loader.getExtensions();
    const signature = hash(JSON.stringify({ configuration, native: native?.signature,
      tools: options.customTools?.map(({ execute, ...definition }) => definition),
      prompt: loader.getSystemPrompt(), appendPrompt: loader.getAppendSystemPrompt(), agents: loader.getAgentsFiles(), skills: loader.getSkills(), prompts: loader.getPrompts(),
      extensions: extensions.extensions.map(extension => ({ path: extension.path, handlers: [...extension.handlers.keys()],
        commands: [...extension.commands].map(([name, command]) => ({ name, description: command.description, arguments: !!command.getArgumentCompletions })) })),
    }));
    let entry = this.entries.get(key);
    if (entry?.leased||entry?.maintenance) throw Error('会话仍在执行，请等待结束后继续');
    if (entry) { clearTimeout(entry.idle); entry.leased = true; }
    if(entry&&entry.fileHash!==await fileHash(entry.session).catch(()=>'unreadable')&&entry.session.sessionFile){
      // Accept only writes represented by this very manager. External edits,
      // including edits followed by cache warming, still invalidate the lease.
      const disk=await readSessionJsonl(entry.session.sessionFile).catch(()=>undefined);
      if(disk&&JSON.stringify(disk.entries)===JSON.stringify([entry.session.sessionManager.getHeader(),...entry.session.sessionManager.getEntries()]))entry.fileHash=disk.version;
    }
    if (entry && (entry.signature !== signature || entry.session.sessionFile !== options.sessionManager?.getSessionFile() || entry.fileHash !== await fileHash(entry.session).catch(() => 'unreadable'))) {
      await this.drop(key); entry = undefined;
    }
    if (entry) {
      clearTimeout(entry.idle);
      entry.loader = loader; entry.extensions = extensions;
      entry.native = native;
      entry.policy=(configuration as any)?.policy;
      entry.usageSink = usageSink;
      entry.enqueue = enqueue;
      entry.tools = new Map(options.customTools?.map(tool => [tool.name, tool]));
      entry.onDispose = onDispose;
      entry.leased = true;
      // DB outbox acceptance is authoritative; stale in-memory queues are
      // rebuilt by AgentInputs at the beginning of every lease.
      entry.session.clearQueue();
      entry.session.setCacheWarmingMode(options.settingsManager?.getCacheWarmingMode() || 'off');
    } else {
      const owner = configuration && typeof configuration === 'object' && 'owner' in configuration && typeof configuration.owner === 'string' ? configuration.owner : undefined;
      const holder: Entry = { session: undefined!, options, signature, loader, extensions, native, tools: new Map(options.customTools?.map(tool => [tool.name, tool])), bound: false, leased: true, onDispose, usageSink, usagePending: [], owner, enqueue,
        resident: !!(configuration && typeof configuration === 'object' && 'plugins' in configuration && configuration.plugins),policy:(configuration as any)?.policy };
      const delegateExtensions = ():Extension[] => holder.extensions.extensions.map((extension, index) => ({ ...extension,
        tools:new Proxy(new Map(),{get:(_target,property)=>{const values=new Map([...(holder.extensions.extensions[index]?.tools||[])].map(([name,registered])=>[name,{...registered,definition:{...registered.definition,execute:async(...args:Parameters<typeof registered.definition.execute>)=>{
          if(!holder.leased)throw Error('会话当前没有正在执行的任务');const current=holder.extensions.extensions[index]?.tools.get(name);if(!current)throw Error('插件工具已停用');return current.definition.execute(...args);
        }}}]));const value=Reflect.get(values,property,values);return typeof value==='function'?value.bind(values):value;}}),
        commands: liveMap(()=>new Map([...(holder.extensions.extensions[index]?.commands||[])].map(([name, command]) => [name, { ...command,
          handler: async (...args: Parameters<typeof command.handler>) => {
            if (!holder.leased) throw Error('会话当前没有正在执行的任务');
            const current = holder.extensions.extensions[index]?.commands.get(name); if (!current) throw Error('插件指令已停用');
            return current.handler(...args);
          },
          ...(command.getArgumentCompletions ? { getArgumentCompletions: (prefix: string) => holder.extensions.extensions[index]?.commands.get(name)?.getArgumentCompletions?.(prefix) || null } : {}),
        }]))),
        handlers: liveMap(()=>new Map([...(holder.extensions.extensions[index]?.handlers||[])].map(([name, handlers]) => [name,
          handlers.map((_handler, handlerIndex) => async (...args: Parameters<typeof _handler>) => {
            const handler = holder.extensions.extensions[index]?.handlers.get(name)?.[handlerIndex];
            return handler?.(...args);
          }),
        ]))),
      }));
      let delegated=delegateExtensions();
      const eventBus=new HarnessEventBus();
      const loadNative=()=>holder.native?.load(() => {
        if (!holder.leased || !holder.native) throw Error('会话当前没有正在执行的任务');
        return holder.native.host;
      },eventBus);
      let loaded=await loadNative();
      holder.refreshMcp=async signal=>{await loaded?.refresh(signal);};
      holder.refreshTools=()=> (loaded?.result||holder.extensions).runtime.refreshTools();
      holder.metadata = loaded?.metadata;
      const resourceLoader = new Proxy(loader, { get: (_target, property: keyof ResourceLoader) => {
        if (property === 'getExtensions') return () => ({ ...(loaded?.result || holder.extensions), extensions: [...delegated, ...(loaded?.result.extensions || [])] });
        if(property==='reload')return async()=>{
          await holder.loader.reload();
          holder.extensions=holder.loader.getExtensions();
          delegated=delegateExtensions();loaded=await loadNative();holder.metadata=loaded?.metadata;
        };
        const method = holder.loader[property];
        return typeof method === 'function' ? method.bind(holder.loader) : method;
      } });
      const suppliedTools=[...(options.customTools||[])];
      if(options.noTools==='builtin')for(const name of ['read','write','edit','bash','grep','find','ls'])if(!suppliedTools.some(tool=>tool.name===name))suppliedTools.push({name,label:name,description:'当前空间未提供此工具',parameters:{type:'object',properties:{}} as any,defaultActive:false,execute:async()=>{throw Error('当前空间未提供此工具');}});
      const hostTools = suppliedTools.map(tool => ({ ...tool, execute: (...args: Parameters<typeof tool.execute>) => {
        if (!holder.leased) throw Error('会话当前没有正在执行的任务');
        const current = holder.tools.get(tool.name);
        if (!current) throw Error('工具已停用，请重新加载会话');
        return current.execute(...args);
      } }));
      // SDK customTools take precedence over extension definitions. Keep a live
      // filtered view so standard-tool overrides win and the host tool returns
      // when an extension reload removes its override. Pi selects the first
      // registered extension when several plugins supply the same name.
      const customTools=hostTools?new Proxy(hostTools,{get:(_target,property)=>{
        const overridden=new Set(holder.extensions.extensions.flatMap(extension=>[...extension.tools.keys()].filter(name=>overridablePluginTools.has(name))));
        const configured=options.settingsManager?.getDefaultTools();
        const tools=hostTools.filter(tool=>!overridden.has(tool.name)).map(tool=>configured&&overridablePluginTools.has(tool.name)?{...tool,defaultActive:false}:tool),value=Reflect.get(tools,property,tools);return typeof value==='function'?value.bind(tools):value;
      }}):undefined;
      holder.session = (await createAgentSession({ ...options, resourceLoader, customTools })).session;
      const nativeReload=holder.session.reload.bind(holder.session);
      holder.session.reload=async(...args)=>{
        // Pi invalidates the previous runner before loader.reload. Validate a
        // staged worker and resource snapshot first, while old callbacks are
        // still valid; only commit after native session_shutdown.
        const cleanup=await (holder.loader as ResourceLoader & {prepareReload?:()=>Promise<()=>Promise<void>>}).prepareReload?.();
        try{await nativeReload(...args);}finally{await cleanup?.();}
      };
      // noTools=builtin is essential for host execution ownership, but also
      // disables SDK startup/reload defaultTools handling. Apply that selection
      // to our guarded replacements without restricting callable plugin tools.
      if(options.noTools==='builtin'){
        let previousDefaults=options.settingsManager?.getDefaultTools();
        if(previousDefaults)holder.session.setActiveToolsByName([...holder.session.getActiveToolNames().filter(name=>!overridablePluginTools.has(name)||previousDefaults!.includes(name)),...previousDefaults]);
        if(options.tools===undefined)holder.session.setActiveToolsByName(restoreToolNamesFromBranch(holder.session.sessionManager.getBranch(),holder.session.getActiveToolNames(),new Set(holder.session.getAllTools().map(tool=>tool.name))));
        const reload=holder.session.reload.bind(holder.session);
        holder.session.reload=async(...args)=>{const before=holder.session.getActiveToolNames();await reload(...args);const next=options.settingsManager?.getDefaultTools();
          if(next)holder.session.setActiveToolsByName([...before,...holder.session.getActiveToolNames(),...next.filter(name=>!previousDefaults?.includes(name))]);previousDefaults=next;
        };
      }
      sessionEventBus(holder.session,eventBus);
      for (const [method, kind] of [['sendUserMessage', 'user'], ['sendCustomMessage', 'custom']] as const) {
        const original = holder.session[method].bind(holder.session);
        (holder.session as any)[method] = async (content: any, messageOptions: any) => {
          if (this.entries.get(key) !== holder||holder.retire) throw Error('插件会话已关闭或账号授权已失效');
          if (holder.leased) return (original as any)(content, messageOptions);
          if (!holder.enqueue) throw Error('空闲会话没有后台执行入口');
          await holder.enqueue({ kind, content, options: messageOptions });
        };
      }
      holder.unsubscribeUsage = holder.session.subscribe(event => {
        if (event.type !== 'entry_appended' || event.entry.type !== 'usage' || !holder.usageSink) return;
        holder.usagePending.push(event.entry);
        void flushUsage(holder).catch(() => { holder.session.setCacheWarmingMode('off'); });
      });
      try { recordSessionModelSelection(holder.session, options.sessionManager!); }
      catch (error) { holder.session.dispose(); throw error; }
      if (this.closing) { holder.session.dispose(); throw Error('服务正在关闭'); }
      entry = holder; this.entries.set(key, entry);
    }
    const current = entry;
    return {
      session: current.session,
      capabilities:()=>capabilityCatalog(current.session,current.metadata),
      toolMetadata: (name: string) => current.metadata?.get(name),
      refreshTools:()=>current.refreshTools?.(),
      refreshMcp:(signal?:AbortSignal)=>current.refreshMcp?.(signal),
      sessionManager: current.options.sessionManager!,
      bind: async (bindings: Bindings) => {
        current.bindings = bindings;
        current.editorText = bindings.uiContext?.getEditorText;
        const backgroundUI=['notify','setStatus','setWidget','setTitle','setWorkingMessage','setWorkingVisible','setWorkingIndicator','setHiddenThinkingLabel','getEditorText','getToolsExpanded'] as const;
        current.idleUI=bindings.uiContext?Object.fromEntries(backgroundUI.map(name=>[name,(bindings.uiContext as any)[name]])):undefined;
        if (current.bound) return;
        const commandAction = (name: keyof NonNullable<Bindings['commandContextActions']>) => (...args: unknown[]) => {
          const actions = current.bindings?.commandContextActions, action = actions?.[name];
          if (action) return Reflect.apply(action, actions, args);
          if (name === 'waitForIdle' && current.session.isIdle) return Promise.resolve();
          return Promise.reject(Error(`桌面宿主尚未接通插件的 ${name} 操作，请使用会话菜单中的对应功能`));
        };
        await current.session.bindExtensions({ ...bindings,
          ...(bindings.uiContext ? { uiContext: new Proxy(bindings.uiContext, { get: (_target, property: keyof NonNullable<Bindings['uiContext']>) => {
            // Pi spreads the context when wrapping its dialog methods. Return
            // delegating functions so copied notifications/status methods also
            // use the current lease rather than retaining the first run.
            if (typeof bindings.uiContext![property] === 'function') return (...args: unknown[]) => {
              if (!current.bindings && property === 'getEditorText') return current.editorText?.() || '';
              const ui = current.bindings?.uiContext || current.idleUI, method = ui?.[property];
              if(!current.bindings&&typeof method!=='function')throw Error('会话当前空闲，请开始执行后再使用此插件交互');
              return typeof method === 'function' ? Reflect.apply(method, ui, args) : undefined;
            };
            return current.bindings?.uiContext?.[property] ?? bindings.uiContext![property];
          } }) } : {}),
          abortHandler: () => current.bindings?.abortHandler?.(),
          shutdownHandler:()=>current.bindings?.shutdownHandler?.(),
          onError: error => current.bindings?.onError?.(error),
          commandContextActions: { waitForIdle: commandAction('waitForIdle'), newSession: commandAction('newSession'), fork: commandAction('fork'),
            navigateTree: commandAction('navigateTree'), switchSession: commandAction('switchSession'), reload: commandAction('reload') },
        });
        current.bound = true;
      },
      release: async (retain = true) => {
        if (this.entries.get(key) !== current) return;
        current.leased = false;
        current.bindings = undefined;
        try { await flushUsage(current); } catch (error) { await this.drop(key); throw error; }
        if (!retain || current.retire || !current.session.isIdle) { await this.drop(key); return; }
        try { current.fileHash = await fileHash(current.session); }
        catch { await this.drop(key); return; }
        if (this.entries.get(key) !== current || current.leased) return;
        this.entries.delete(key); this.entries.set(key, current);
        if (!current.resident) {
          current.idle = setTimeout(() => { void this.drop(key).catch(() => {}); }, this.idleMs);
          current.idle.unref();
        }
        const idle = [...this.entries].filter(([, value]) => !value.leased && !value.resident);
        for (const [oldKey] of idle.slice(0, Math.max(0, idle.length - this.maxIdle))) await this.drop(oldKey);
      },
    };
  }

  async drop(key: string,reason:'quit'|'new'|'resume'|'fork'='quit',targetSessionFile?:string) {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key); clearTimeout(entry.idle);
    try {
      await entry.session.abort();
      await entry.maintenanceDone;
      await entry.session.extensionRunner.emit({ type: 'session_shutdown', reason, targetSessionFile });
    } finally { entry.session.dispose(); entry.unsubscribeUsage?.(); try { await flushUsage(entry); } finally { await entry.onDispose?.(); } }
  }

  async close() { this.closing = true; await Promise.allSettled([...this.entries.keys()].map(key => this.drop(key))); }
  stopWarming(owner: string) { for (const entry of this.entries.values()) if (entry.owner === owner) entry.session.setCacheWarmingMode('off'); }
  applyPolicy(owner:string,policy:AgentPolicy){for(const entry of this.entries.values())if(entry.owner===owner){
    if(entry.policy)Object.assign(entry.policy,policy);
    const session=entry.session;session.settingsManager.applyOverrides(conversationRuntimeSettings(policy,session.settingsManager.getSettings() as any,session.model?.contextWindow,session.model?.maxTokens));
    session.setAutoCompactionEnabled(policy.autoCompact);session.setSteeringMode(policy.steeringMode);session.setFollowUpMode(policy.followUpMode);
  }}
  async invalidateOwner(owner:string){
    const idle:string[]=[];for(const [key,entry]of this.entries)if(entry.owner===owner){entry.retire=true;entry.enqueue=undefined;entry.session.setCacheWarmingMode('off');if(!entry.leased)idle.push(key);}
    await Promise.allSettled(idle.map(key=>this.drop(key)));
  }
  diagnostics(key:string){const entry=this.entries.get(key);return entry?{state:entry.leased?'running':'idle',resident:!!entry.resident,...sessionDiagnostics(entry.session,entry.metadata)}:{state:'dormant',resident:false};}
  modelRuntime(key:string){const entry=this.entries.get(key);if(!entry||entry.retire)throw Error('请先加载会话插件');return entry.session.modelRuntime;}
  runtimeSettings(key:string){const entry=this.entries.get(key);if(!entry||entry.retire)throw Error('请先加载会话插件');return entry.options.settingsManager?.getSettings()||{};}
  async selectIdle(key:string,provider:string,modelId:string,thinking:any){
    const entry=this.entries.get(key);if(!entry)return;
    if(entry.leased||entry.maintenance||!entry.session.isIdle)throw Error('会话仍在执行，请等待结束后调整模型');
    const session=entry.session,model=session.modelRuntime.getModel(provider,modelId);
    if(!model){await this.drop(key);return;}
    requireThinkingLevel(model,thinking);
    session.setCacheWarmingMode('off');
    if(session.model?.id!==modelId||session.model.provider!==provider)await session.setModel(model);
    session.setThinkingLevel(thinking);
    entry.fileHash=await fileHash(session);
    return {provider:session.model!.provider,model:session.model!.id,thinkingLevel:session.thinkingLevel};
  }
  async borrowMaintenance(key:string,manager:SessionManager){
    const entry=this.entries.get(key);if(!entry)return;
    if(entry.leased||entry.maintenance||!entry.session.isIdle)throw Error('会话仍在执行，请等待结束后整理');
    const session=entry.session,original=session.sessionManager,originalModel=session.model,originalThinking=session.thinkingLevel;
    entry.maintenance=true;clearTimeout(entry.idle);session.setCacheWarmingMode('off');
    try{await flushUsage(entry);}catch(error){entry.maintenance=false;throw error;}
    let finishMaintenance!:()=>void;entry.maintenanceDone=new Promise<void>(done=>{finishMaintenance=done;});
    const rebind=(next:SessionManager)=>{
      rebindSessionManager(session, next);
      entry.options.sessionManager=next;
    };
    rebind(manager);
    const sendUser=session.sendUserMessage,sendCustom=session.sendCustomMessage;
    session.sendUserMessage=async()=>{throw Error('请完成上下文维护后再发送消息');};
    session.sendCustomMessage=async()=>{throw Error('请完成上下文维护后再发送消息');};
    return {session,release:async(installed:boolean)=>{
      session.sendUserMessage=sendUser;session.sendCustomMessage=sendCustom;
      if(!installed){if(originalModel)session.agent.state.model=originalModel;session.agent.state.thinkingLevel=originalThinking;}
      try{rebind(installed?SessionManager.open(original.getSessionFile()!,original.getSessionDir(),original.getCwd()):original);await flushUsage(entry);entry.fileHash=await fileHash(session);}
      finally{
        entry.maintenance=false;entry.maintenanceDone=undefined;finishMaintenance();
        if(this.entries.get(key)===entry&&!entry.resident&&!entry.retire){entry.idle=setTimeout(()=>{void this.drop(key).catch(()=>{});},this.idleMs);entry.idle.unref();}
      }
    }};
  }
  rename(key:string,title:string){const entry=this.entries.get(key);if(!entry)return false;entry.session.setSessionName(title);return true;}
  readyManager(key:string,owner:string){const entry=this.entries.get(key);return entry&&!entry.leased&&!entry.retire&&entry.owner===owner&&entry.resident&&entry.fileHash===undefined?entry.session.sessionManager:undefined;}
}
