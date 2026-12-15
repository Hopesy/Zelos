import {ModelRegistry,type ModelRuntime,type AgentSession,type Extension,type ToolDefinition} from '@earendil-works/pi-coding-agent';
import type {PluginRequest} from './plugin-process.js';
import {pluginFetch} from './plugin-fetch.js';
import {installPluginPreparation} from './plugin-sdk-preparation.js';
import {appendPluginEntry} from './plugin-session-entry.js';
import {selectionTransaction} from './plugin-selection.js';
import {portableProviderEvent,restoreProviderPayload,applyProviderHeaders} from './plugin-provider-hooks.js';
import {pluginRegistrations} from './plugin-registrations.js';
import {bindPluginPresentation} from './plugin-presentation.js';
import {sessionEventBus} from './plugin-events.js';
import {overridablePluginTools} from './plugin-tools.js';
import {AsyncLocalStorage} from 'node:async_hooks';
import {restoreMutation} from './plugin-mutations.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {workspaceRequestChannel,workspaceResponseChannel,type WorkspaceBinding} from './workspace-views.js';
const workspaceGenerations=new WeakMap<object,string>();

export type PluginBinding={session:()=>AgentSession;signal:AbortSignal;wrap:(tool:ToolDefinition)=>ToolDefinition;sanitize:(value:any)=>any;refresh:()=>void;
 runtime?:ModelRuntime;catalogChanged?:()=>Promise<void>;
 modelCall?:(method:string,args:any[],signal:AbortSignal,update:(value:any)=>Promise<void>,ctx:any)=>Promise<any>;
 inputHandled?:()=>void;
 workspace?:WorkspaceBinding;
 mcpChanged?:(servers:any[])=>Promise<void>;
 validateSelection?:(model:any,thinking:string)=>Promise<void>;selectionChanged?:()=>Promise<void>;resourcesDiscovered?:(resources:any)=>Promise<void>};
/** Serializes portable extension APIs; the real SDK context remains on the
 * authenticated host. Functions, keys and model transports never cross. */
export function pluginExtensions(catalog:any,request:PluginRequest,binding:PluginBinding):Extension[]{
 const viewGeneration=workspaceGenerations.get(catalog)||randomUUID();workspaceGenerations.set(catalog,viewGeneration);
 let extensions:Extension[]=[];
 const select=selectionTransaction();
 let disconnectEvents:(()=>void)|undefined;
 const network=pluginFetch(binding.signal);
 const bootstrap=binding.runtime?new ModelRegistry(binding.runtime):undefined;
 const registrations=pluginRegistrations({invoke:(...args)=>invoke(...args),context:()=>binding.session()?.extensionRunner.createContext()});
 const nestedCalls=new Map<string,AbortController>();
 const autocompleteBases=new Map<string,any>();
 const prepared=new Map<string,Map<string,{value?:any;error?:string}>>(),loadouts=new Map<string,any>();
 const argumentKey=(args:any)=>JSON.stringify(args??{});
 const prepareArguments=async(name:string,args:any,signal?:AbortSignal)=>{
  const entry=catalog.extensions.find((entry:any)=>entry.tools.some((tool:any)=>tool.name===name));if(!entry?.tools.find((tool:any)=>tool.name===name)?.prepareArguments)return;
  let cache=prepared.get(name);if(!cache){cache=new Map();prepared.set(name,cache);}
  try{cache.set(argumentKey(args),{value:await invoke({type:'prepare',hook:'arguments',extension:entry.index,name,args},binding.session().extensionRunner.createContext(),undefined,signal)});}
  catch(error){cache.set(argumentKey(args),{error:(error as Error).message});}
 };
 const prepareLoadout=async()=>{
  const session=binding.session(),registered=session.getAllTools(),active=new Set(session.getActiveToolNames()),callable=new Set(session.getCallableToolNames());
  const loadout={registered,declared:registered.filter(tool=>active.has(tool.name)),callable:registered.filter(tool=>callable.has(tool.name)),exposures:Object.fromEntries(registered.map(tool=>[tool.name,tool.exposure])),namespaces:Object.fromEntries(registered.map(tool=>[tool.name,tool.namespace]))};
  const seen=new Set<string>();loadouts.clear();
  for(const entry of catalog.extensions)for(const tool of entry.tools){if(seen.has(tool.name))continue;seen.add(tool.name);if(tool.prepareLoadout&&active.has(tool.name))try{loadouts.set(tool.name,await invoke({type:'prepare',hook:'loadout',extension:entry.index,name:tool.name,loadout},session.extensionRunner.createContext()));}catch(error){session.extensionRunner.emitError({extensionPath:entry.path,event:'prepareLoadout',error:(error as Error).message});}}
  session.setActiveToolsByName([...active]);
 };
 const connect=()=>installPluginPreparation(binding.session(),{arguments:prepareArguments,loadout:prepareLoadout});
 // SDK contexts expose fresh read-only wrappers around the same manager.
 // Key by the native session identity, not by a callback's wrapper object.
 const histories=new Map<string,{key:string;file?:string;ids:string[];modelDigest?:string}>();let syncing=Promise.resolve();
 const sendChunks=async(key:string,data:string,models=false)=>{
  const size=128*1024;
  for(let offset=0;offset<data.length;offset+=size){
   await request({type:'history',key,models,start:offset===0,chunk:data.slice(offset,offset+size),end:offset+size>=data.length},binding.signal);
  }
 };
 const history=async(manager:any,modelCatalog?:unknown)=>{
  const run=async()=>{const key=manager.getSessionId(),file=manager.getSessionFile();let state=histories.get(key);const entries=manager.getEntries();
   if(!state||state.file!==file||state.ids.some((id,index)=>entries[index]?.id!==id)){state={key,file,ids:[]};await request({type:'history',key:state.key,reset:true},binding.signal);histories.set(key,state);}
   for(const entry of entries.slice(state.ids.length)){
    await sendChunks(key,JSON.stringify(binding.sanitize(entry)));
    state.ids.push(entry.id);
   }
   // The synchronous registry API needs the complete catalog in the worker.
   // Publish only changes, in the same ordered stream as the session history.
   if(modelCatalog){
    const data=JSON.stringify(binding.sanitize(modelCatalog));
    const digest=createHash('sha256').update(data).digest('hex');
    if(state.modelDigest!==digest){
     await sendChunks(key,data,true);
     state.modelDigest=digest;
    }
   }
   return state.key;
  };const pending=syncing.then(run);syncing=pending.then(()=>{},()=>{});return pending;
 };
 const snapshot=async(ctx:any)=>{
  const session=binding.session(),manager=ctx.sessionManager||session.sessionManager;
  const modelTypes=Object.fromEntries(['chat','image','classifier'].map(type=>[type,ctx.modelRegistry.getModelsOfType(type)]));
  const modelCatalog={modelTypes,models:ctx.modelRegistry.getAvailable()};
  const historyKey=await history(manager,catalog.chunkedModels?modelCatalog:undefined);
  const providers=new Map<string,boolean>();
  for(const model of ctx.modelRegistry.getAll()){
   if(!providers.get(model.provider))providers.set(model.provider,ctx.modelRegistry.isUsingOAuth(model));
  }
  const modelAuth=Object.fromEntries(Array.from(providers,([provider,oauth])=>[provider,{
   status:ctx.modelRegistry.getProviderAuthStatus(provider),name:ctx.modelRegistry.getProviderDisplayName(provider),oauth
  }]));
  return binding.sanitize({model:ctx.model,historyKey,leafId:manager.getLeafId(),sessionId:manager.getSessionId(),sessionFile:manager.getSessionFile(),header:manager.getHeader(),
   idle:ctx.isIdle(),pending:ctx.hasPendingMessages(),contextUsage:ctx.getContextUsage(),systemPrompt:ctx.getSystemPrompt(),systemPromptOptions:ctx.getSystemPromptOptions?.(),settings:session.settingsManager.getSettings(),scopedModels:ctx.scopedModels,editorText:ctx.ui.getEditorText(),
   flags:Object.fromEntries(session.extensionRunner.getFlagValues()),tools:ctx.tools,toolsExpanded:ctx.ui.getToolsExpanded(),
   mcpServers:session.resourceLoader.getExtensions().runtime.mcpServers.list().map(server=>({...server,config:{description:server.config.description,exposure:server.config.exposure,enabled:server.config.enabled,command:'zelos-host'}})),
   // Existing desktop workers still expect the catalog in their context.
   ...(catalog.chunkedModels?{}:modelCatalog),
   registeredProviders:ctx.modelRegistry.getRegisteredProviderIds(),
   modelAuth,modelError:ctx.modelRegistry.getError(),
   activeTools:session.getActiveToolNames(),allTools:session.getAllTools(),commands:[...session.extensionRunner.getRegisteredCommands().map(command=>({name:command.invocationName,description:command.description,source:'extension',sourceInfo:command.sourceInfo})),
    ...session.resourceLoader.getPrompts().prompts.map(item=>({name:item.name,description:item.description,source:'prompt',sourceInfo:item.sourceInfo})),
    ...session.resourceLoader.getSkills().skills.map(item=>({name:'skill:'+item.name,description:item.description,source:'skill',sourceInfo:item.sourceInfo}))],thinkingLevel:session.thinkingLevel,thinkingLevels:session.getAvailableThinkingLevels(),sessionName:manager.getSessionName()});
 };
 const aliases=new Map<string,string>();
 const remap=(value:any):any=>typeof value==='string'?aliases.get(value)||value:Array.isArray(value)?value.map(remap):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,remap(item)])):value;
 const invoke=async(message:any,ctx:any,update?:(value:any)=>void,signal?:AbortSignal):Promise<any>=>{
  const host=async(call:any):Promise<any>=>{
   const args=call.args||[],method=String(call.method);
   if(method==='update'){update?.(args[0]);return;}
   if(method==='events.emit'){
    if(args[0]===workspaceRequestChannel){
     // Origin comes from the host-dispatched callback, not plugin JSON.
     const entry=catalog.extensions.find((entry:any)=>entry.index===message.extension);
     const owner=entry?createHash('sha256').update(entry.path).digest('hex').slice(0,24):'';
     const response=entry&&binding.workspace?await binding.workspace.request(owner,viewGeneration,binding.sanitize(args[1])):
      {version:1,requestId:String(args[1]?.requestId||'').slice(0,128),status:'error',error:entry?'当前宿主未提供工作区视图':'请在扩展会话事件、命令或工具回调中请求工作区视图'};
     await invoke({type:'eventbus',extension:message.extension,channel:workspaceResponseChannel,value:response},ctx);return;
    }
    if(args[0]===workspaceResponseChannel)throw Error('工作区回执由宿主发送');
    sessionEventBus(binding.session()).emit(args[0],binding.sanitize(args[1]),'worker');return;
   }
   if(method==='provider.callback')return registrations.callback(args[0],args[1],args[2]);
   if(!ctx){if(method==='catalog'&&bootstrap){registrations.sync(args[0].registrations,bootstrap);catalog.registrations=args[0].registrations;return;}throw Error('插件模型目录正在初始化，尚不能操作会话');}
   if(method==='mcp.sync'){await binding.mcpChanged?.(args[0]);catalog.mcpServers=args[0];return;}
   if(method.startsWith('models.')){
    const name=method.slice(7),registry=ctx.modelRegistry;
    if(name==='getAvailableOfType')return binding.sanitize(await registry.getAvailableOfType(args[0],args[1],{signal:binding.signal}));
    if(name==='refresh'){const controller=new AbortController(),id=args[1];nestedCalls.set(id,controller);try{const result=await registry.refresh({...args[0],signal:AbortSignal.any([binding.signal,controller.signal])});return {result:{...result,errors:[...result.errors].map(([provider,error]:any)=>[provider,binding.sanitize(error instanceof Error?error.message:error)])},state:await snapshot(ctx)};}finally{nestedCalls.delete(id);}}
    if(!['complete','stream','streamSimple','classify','generateImages'].includes(name))throw Error('插件模型操作无效');
    const id=args[3]?.callId,controller=new AbortController();nestedCalls.set(id,controller);
    const callback=args[3]?.callback;
    const onEvent=async(value:any)=>{if(callback)await invoke({type:'callback',id:callback,keep:true,callbackArgs:[value]},ctx);};
    const combined=AbortSignal.any([binding.signal,controller.signal]);
    try {
     args[2]={...args[2]};
     for(const key of ['onPayload','onResponse','onProviderStreamEvent'])if(args[2][key]?.callback){
      const hookId=args[2][key].callback;args[2][key]=async(value:any,model:any)=>{
       const sent=key==='onResponse'?{...binding.sanitize(value),headers:portableProviderEvent({type:'before_provider_headers',headers:value.headers||{}},binding.sanitize).headers}:binding.sanitize(value);
       const result=await invoke({type:'callback',id:hookId,keep:true,callbackArgs:[sent,binding.sanitize(model)]},ctx,undefined,combined);
       return key==='onPayload'&&result?restoreProviderPayload(value,sent,result.value===undefined?result.mutation:result.value):undefined;
      };
     }
     if(binding.modelCall)return await binding.modelCall(name,args,combined,onEvent,ctx);
     // Used by isolated bridge hosts; production always supplies its guarded
     // billing/permission adapter above.
     const type=name==='classify'?'classifier':name==='generateImages'?'image':'chat',model=registry.getModelOfType(type,args[0]?.provider,args[0]?.id);
     if(!model)throw Error('模型不存在');
     const value=registry[name](model,args[1],{...args[2],signal:combined});
     if(name==='stream'||name==='streamSimple'){for await(const event of value)await onEvent(binding.sanitize(event));return binding.sanitize(await value.result());}
     return binding.sanitize(await value);
    }finally{nestedCalls.delete(id);}
   }
   if(method==='catalog'){
    const next=args[0],owned=new Set(extensions.flatMap(extension=>[...extension.tools.keys()]));
    for(const extension of next.extensions)for(const tool of extension.tools)if(!owned.has(tool.name)&&!overridablePluginTools.has(tool.name)&&(binding.session().getToolDefinition(tool.name)||/^(mcp__|codemode$|tool_search$)/.test(tool.name)))throw Error(`插件不能覆盖宿主管理工具 ${tool.name}`);
    await binding.mcpChanged?.(next.mcpServers||[]);catalog.mcpServers=next.mcpServers||[];
    registrations.sync(next.registrations,ctx.modelRegistry);catalog.registrations=next.registrations;
    catalog.extensions=next.extensions;const generated=build();
    for(let i=0;i<extensions.length;i++)for(const key of ['tools','commands','handlers'] as const){const map=extensions[i]![key] as Map<string,any>;map.clear();for(const [name,value]of generated[i]?.[key]||[])map.set(name,value);}
    binding.refresh();await binding.catalogChanged?.();return;
   }
   if(method.startsWith('fetch.'))return network(method,args);
   const allowedUI=['select','confirm','input','editor','notify','setStatus','setWidget','setTitle','setWorkingMessage','setWorkingVisible','setWorkingIndicator','setHiddenThinkingLabel','setToolsExpanded','setEditorText','pasteToEditor'];
   if(method.startsWith('ui.')&&allowedUI.includes(method.slice(3))){const option=args.find((arg:any)=>arg?.signalId),id=option?.signalId,controller=new AbortController();if(id){nestedCalls.set(id,controller);option.signal=AbortSignal.any([binding.signal,controller.signal]);delete option.signalId;}
    try{return await ctx.ui[method.slice(3)](...args);}finally{if(id)nestedCalls.delete(id);}}
   if(method==='ctx.compact')return new Promise((resolve,reject)=>ctx.compact({...args[0],onComplete:resolve,onError:reject}));
   if(method==='ctx.cancelTool'){nestedCalls.get(args[0])?.abort();return;}
   if(method==='ctx.executeTool'){
    if(typeof ctx.executeTool!=='function')throw Error('当前回调不能执行嵌套工具');
    const updates:Promise<any>[]=[],callback=args[2]?.onUpdate?.callback,id=args[2]?.callId,controller=new AbortController();nestedCalls.set(id,controller);
    try{const result=await ctx.executeTool(args[0],args[1],{signal:AbortSignal.any([binding.signal,controller.signal]),...(callback?{onUpdate:(value:any)=>{const pending=invoke({type:'callback',id:callback,keep:true,callbackArgs:[value]},ctx);updates.push(pending);pending.catch(()=>{});}}:{})});await Promise.all(updates);return result;}finally{nestedCalls.delete(id);}
   }
   if(method==='ui.addAutocompleteProvider'){
    ctx.ui.addAutocompleteProvider((base:any)=>{autocompleteBases.set(args[0],base);return {triggerCharacters:args[1]?.triggerCharacters||[],
     getSuggestions:async(lines:string[],row:number,col:number,options:any)=>{
      return invoke({type:'autocomplete',id:args[0],lines,row,col,force:options?.force},ctx,undefined,options?.signal);
     },
     applyCompletion:(_lines:any,_row:any,_col:any,item:any)=>item.desktopCompletion,
    };});return;
   }
   if(method==='ui.autocompleteBase'){
    const [id,operation,value]=args,base=autocompleteBases.get(id);if(!base)throw Error('基础补全器已失效');
    const completions=(items:any[],prefix:string)=>items.map(item=>{const entry={item,lines:value.lines,row:value.row,col:value.col,prefix};try{return {...entry,value:base.applyCompletion([...value.lines],value.row,value.col,item,prefix)};}catch(error){return {...entry,error:(error as Error).message};}});
    if(operation==='suggestions'){const suggestions=await base.getSuggestions(value.lines,value.row,value.col,{force:value.force,signal:signal?AbortSignal.any([binding.signal,signal]):binding.signal});return {suggestions,completions:suggestions?completions(suggestions.items,suggestions.prefix):[]};}
    if(operation==='completions')return completions(value.items,value.prefix);
    throw Error('补全操作无效');
   }
   if(['ctx.newSession','ctx.fork','ctx.switchSession'].includes(method)){
    const name=method.slice(4),index=name==='newSession'?0:1,options={...args[index]};
    if(options.withSession?.callback){const id=options.withSession.callback;options.withSession=(fresh:any)=>invoke({type:'callback',id},fresh);}
    if(options.setup?.callback){const id=options.setup.callback;options.setup=async(manager:any)=>{
     const operations=await request({type:'callback',id,setup:true,snapshot:{sessionId:manager.getSessionId(),sessionFile:manager.getSessionFile(),historyKey:await history(manager),header:manager.getHeader(),leafId:manager.getLeafId()}},binding.signal);
     const allowed=['appendCustomEntry','appendMessage','appendCustomMessageEntry','appendLabelChange','appendSessionInfo','appendThinkingLevelChange','appendModelChange'];
     for(const operation of operations){if(!allowed.includes(operation.method))throw Error('插件会话准备操作无效');const real=appendPluginEntry(manager,operation.method,remap(operation.args),operation.id);if(operation.id)aliases.set(operation.id,real);}
    };}
    args[index]=options;return ctx[name](...args);
   }
   if(['ctx.waitForIdle','ctx.reload','ctx.navigateTree','ctx.abort','ctx.shutdown','ctx.sendUserMessage','ctx.sendMessage','ctx.executeTool'].includes(method)){const name=method.slice(4);if(typeof ctx[name]!=='function')throw Error('当前插件回调不能执行 '+name);return ctx[name](...args);}
   const session=binding.session();
   if(method==='pi.sendMessage')return session.sendCustomMessage(args[0],args[1]);
   if(method==='pi.sendUserMessage')return session.sendUserMessage(args[0],args[1]);
   if(method==='pi.appendEntry'){const id=appendPluginEntry(session.sessionManager,'appendCustomEntry',[args[0],remap(args[1])],args[2]);if(args[2])aliases.set(args[2],id);return id;}
   if(method==='pi.setSessionName')return session.setSessionName(args[0]);
   if(method==='pi.setLabel')return session.sessionManager.appendLabelChange(remap(args[0]),args[1]);
   if(method==='pi.setActiveTools'){session.setActiveToolsByName(args[0]);await prepareLoadout();return;}
   if(method==='pi.setThinkingLevel')return select(session,async()=>{session.setThinkingLevel(args[0]);},()=>binding.validateSelection?.(session.model,args[0])||Promise.resolve(),binding.selectionChanged);
   if(method==='pi.setModel'){const model=ctx.modelRegistry.getAvailable().find((candidate:any)=>candidate.id===args[0]?.id&&candidate.provider===args[0]?.provider);if(!model)throw Error('模型没有在当前账号配置');await select(session,()=>session.setModel(model),()=>binding.validateSelection?.(model,session.thinkingLevel)||Promise.resolve(),binding.selectionChanged);return {ok:true,state:{model:session.model,thinkingLevel:session.thinkingLevel,thinkingLevels:session.getAvailableThinkingLevels()}};}
   throw Error('当前桌面扩展不支持 '+method);
  };
  return request({...message,...(message.event?{event:portableProviderEvent(message.event,binding.sanitize)}:{}),...(ctx?{snapshot:await snapshot(ctx)}:{})},AbortSignal.any([binding.signal,...(signal?[signal]:[]),...(message.event?.signal instanceof AbortSignal?[message.event.signal]:[])]),AsyncLocalStorage.bind(host));
 };
 const build=():Extension[]=>{const built:Extension[]=catalog.extensions.map((entry:any)=>({path:entry.path,resolvedPath:entry.path,flags:new Map(entry.flags),shortcuts:new Map(),messageRenderers:new Map(),
  handlers:new Map(entry.handlers.map((name:string)=>[name,Array.from({length:entry.handlerCounts?.[name]||1},(_,handler)=>async(event:any,ctx:any)=>{const sent=portableProviderEvent(event,binding.sanitize),value=await invoke({type:'event',extension:entry.index,name,handler,event},ctx);
   if(name==='before_provider_headers'&&value?.mutation?.headers)applyProviderHeaders(event.headers,sent.headers,value.mutation.headers);
   if(name==='before_provider_request'&&value)return restoreProviderPayload(event.payload,sent.payload,value.result===undefined?value.mutation?.payload:value.result);
   if(value?.mutation)value.mutation=restoreMutation(event,sent,value.mutation,value.mutationLineage);
   if(value?.result)value.result=restoreMutation(event,sent,value.result,value.resultLineage);
   if(name==='input'&&value?.result?.action==='handled')binding.inputHandled?.();
   if(name==='tool_call'&&value?.mutation?.input&&value.mutation.input!==event.input){const input={...value.mutation.input};for(const key of Object.keys(event.input))delete event.input[key];Object.assign(event.input,input);}
   if(['context','context_with_system'].includes(name)&&value?.mutation?.messages)event.messages.splice(0,event.messages.length,...value.mutation.messages);
   if(name==='before_agent_start'&&event.systemPromptOptions&&value?.mutation?.systemPromptOptions)Object.assign(event.systemPromptOptions,value.mutation.systemPromptOptions);
   if(['turn_end','agent_before_settle'].includes(name)&&Array.isArray(event.entries)&&Array.isArray(value?.mutation?.entries))event.entries.splice(0,event.entries.length,...value.mutation.entries);
   if(name==='resources_discover'&&value?.resources)await binding.resourcesDiscovered?.({...value.resources,extension:entry.index});
   if(name==='user_bash'&&value?.result?.operations?.callback){const id=value.result.operations.callback;return {operations:{exec:(command:string,_cwd:string,options:any)=>invoke({type:'callback',id,bash:true,command},ctx,data=>options.onData(Buffer.from(data,'base64')),options.signal)}};}
   return value?.result;})])),
  commands:new Map([
   ...(entry.shortcuts||[]).map((shortcut:any,index:number)=>{const name=`plugin-action-${entry.index}-${index}`;return [name,{name,shortcut:shortcut.shortcut,description:`${shortcut.description||'插件操作'} (${shortcut.shortcut})`,handler:(_args:string,ctx:any)=>invoke({type:'shortcut',extension:entry.index,name:shortcut.shortcut},ctx)}];}),
   ...entry.commands.map((command:any)=>[command.name,{name:command.name,description:command.description,handler:(args:string,ctx:any)=>invoke({type:'command',extension:entry.index,name:command.name,args},ctx),
   ...(command.arguments?{getArgumentCompletions:(prefix:string)=>request({type:'complete',extension:entry.index,name:command.name,prefix},binding.signal)}:{})}])]),
  tools:new Map(entry.tools.map((tool:any)=>[tool.name,{definition:binding.wrap({...tool,
   prepareArguments:tool.prepareArguments?(args:any)=>{const value=prepared.get(tool.name)?.get(argumentKey(args));if(!value)throw Error('插件参数准备尚未完成');if(value.error)throw Error(value.error);return value.value;}:undefined,
   prepareLoadout:tool.prepareLoadout?()=>loadouts.get(tool.name):undefined,
   execute:(id:string,args:any,signal:any,update:any,ctx:any)=>invoke({type:'tool',extension:entry.index,name:tool.name,toolCallId:id,args},ctx,update,signal)})}]))
 }));
 const first=built[0];if(first){
  for(const name of ['session_start','before_agent_start'] as const)first.handlers.set(name,[async(_event:any,ctx:any)=>{
   await binding.workspace?.start(viewGeneration);
   registrations.sync(catalog.registrations,ctx.modelRegistry);await binding.mcpChanged?.(catalog.mcpServers||[]);connect();
   disconnectEvents?.();disconnectEvents=sessionEventBus(binding.session()).port('worker',async(channel,value)=>{await invoke({type:'eventbus',channel,value:binding.sanitize(value)},binding.session().extensionRunner.createContext());});
   await invoke({type:'eventbus',flush:true},ctx);
   bindPluginPresentation(binding.session(),catalog.extensions.some((entry:any)=>entry.presentation?.markdown||entry.presentation?.messages?.length||entry.presentation?.entries?.length||entry.presentation?.tools||entry.tools.some((tool:any)=>tool.renderCall||tool.renderResult))?(message,streaming)=>invoke({type:'presentation',message,streaming},binding.session().extensionRunner.createContext()):undefined);
   await prepareLoadout();},...(first.handlers.get(name)||[])] as any);
  first.handlers.set('message_end',[async(event:any)=>{connect();if(event.message.role==='assistant'){prepared.clear();for(const part of event.message.content)if(part.type==='toolCall')await prepareArguments(part.name,part.arguments);}},...(first.handlers.get('message_end')||[])] as any);
 }
 const last=built.at(-1);if(last)last.handlers.set('session_shutdown',[...(last.handlers.get('session_shutdown')||[]),async(_event:any,ctx:any)=>{
  try{await invoke({type:'lifecycle',name:'shutdown'},ctx);}finally{disconnectEvents?.();bindPluginPresentation(binding.session());registrations.clear(ctx.modelRegistry);autocompleteBases.clear();histories.clear();prepared.clear();loadouts.clear();await binding.workspace?.dispose(viewGeneration);}
 }] as any);
 return built;};
 extensions=build();if(bootstrap)registrations.sync(catalog.registrations,bootstrap);return extensions;
}
