import { loadPiInternal } from './pi/compatibility.mjs';
// Loaded only in a dedicated desktop process or cloud container. Never import
// user JavaScript in the Nest application process.
import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID,createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,lstat,realpath,readdir} from 'node:fs/promises';
import { resolve, relative, isAbsolute, dirname } from 'node:path';
import {createExtensionRuntime,DefaultPackageManager,SettingsManager,loadSkills,buildContextEntries,buildSessionProjection} from '@earendil-works/pi-coding-agent';
import {mirrorSession,modelCatalogReader,receiveHistory,clearHistories,releaseHistory} from './plugin-session-state.mjs';
import {pluginEventStream} from './plugin-event-stream.mjs';
import {bridgedFetch} from './plugin-fetch-worker.mjs';
import {workerRegistrations} from './plugin-registrations-worker.mjs';
import {portableTheme,renderComponent,presentMessage,presentEntry,clearToolPresentation} from './plugin-presentation-worker.mjs';
import {sendWire,WireReceiver,assertEventData,receiveWireStream} from './plugin-wire.mjs';
import {wireAdmission} from './plugin-wire-storage.mjs';
import {pluginCapabilities} from './plugin-capabilities-worker.mjs';
import {installPackage,packageLocalRoot,installedPackageRoot} from './plugin-install-worker.mjs';
import {readSceneContributions} from './scene-contributions.mjs';
import {trackMutation} from './plugin-mutations.mjs';
import {networkProxy} from './network-proxy.mjs';
// Load the approved SDK adapters inside this isolated worker.
const { loadExtensions } = await loadPiInternal('extensions');
const { loadPromptTemplates } = await loadPiInternal('promptTemplates');
const { takeOverStdout } = await loadPiInternal('outputGuard');
const output=process.stdout.write.bind(process.stdout),send=value=>sendWire(value,line=>output('\x1eZELOS'+line+'\n'));
const receiver=new WireReceiver(process.env.ZELOS_PLUGIN_WIRE_DIR,{},process.env.ZELOS_PLUGIN_WIRE_BUDGET?wireAdmission(JSON.parse(process.env.ZELOS_PLUGIN_WIRE_BUDGET)):undefined);delete process.env.ZELOS_PLUGIN_WIRE_DIR;delete process.env.ZELOS_PLUGIN_WIRE_BUDGET;
let installerProxy;
// Also tells the native package manager to detach child stdin. Inheriting the
// RPC input pipe can stall npm on Windows, and must never consume host frames.
takeOverStdout();
const scope=new AsyncLocalStorage(),replies=new Map(),callbacks=new Map(),controllers=new Map(),lifetimes=new Map();let loaded,root,agentDir,registrations,packages=[];
const host=(method,args=[],detached=false)=>{const current=scope.getStore();if(!current?.active||current.lifetime?.valid===false)throw Error('插件操作没有活动会话');if(method.startsWith('pi.')&&(current.replacement||current.stale))throw Error('旧 pi 已失效，请使用 withSession 提供的新 ctx');const id=randomUUID(),promise=new Promise((resolve,reject)=>{replies.set(id,{resolve,reject});send({type:'host',callId:current.callId,contextKey:current.snapshot.sessionId,id,method,args});});if(!current.completed&&!detached)current.effects.push(promise.then(()=>{},()=>{}));return promise;};
const nativeFetch=globalThis.fetch;
const defer=(method,args=[])=>{const promise=host(method,args);if(!scope.getStore().completed)scope.getStore().effects.push(promise);promise.catch(()=>{});};
const unsupported=name=>()=>{throw Error(`桌面扩展不支持 ${name}；请查看插件的运行兼容报告`);};
const ctxSignal=()=>scope.getStore().controller.signal;
const widgets=new Map();
let eventListeners=new Map(),pendingEvents=[];
const eventBus={emit(channel,value){
 assertEventData(value);
 for(const listener of eventListeners.get(channel)||[])try{const pending=Promise.resolve(listener(value)).catch(error=>process.stderr.write(String(error.message)));scope.getStore()?.effects.push(pending);}catch(error){process.stderr.write(String(error.message));}
 if(scope.getStore()?.snapshot?.sessionId)defer('events.emit',[channel,value]);else pendingEvents.push({channel,value});
},on(channel,listener){const set=eventListeners.get(channel)||new Set();set.add(listener);eventListeners.set(channel,set);return ()=>{set.delete(listener);if(!set.size&&eventListeners.get(channel)===set)eventListeners.delete(channel);};}};
function disposeWidgets(){for(const widget of widgets.values())widget.dispose?.();widgets.clear();}
function context(snapshot={}){
 const owner=scope.getStore(),guard=object=>new Proxy(object,{get:(target,key)=>{const value=Reflect.get(target,key);return typeof value==='function'?(...args)=>{if((scope.getStore()!==owner&&scope.getStore()?.parentCallId!==owner?.callId)||!owner?.active||owner.stale||owner.lifetime?.valid===false)throw Error('旧 ctx 已失效，请使用当前回调提供的 ctx');return value.apply(target,args);}:value;}});
 const original=snapshot;snapshot=new Proxy(original,{get:(_target,key)=>(owner.lifetime?.snapshot||original)[key]});
 const mirror=()=>owner.lifetime?.manager||(owner.manager ||= mirrorSession(snapshot,root)),manager={};
 for(const name of ['getEntries','getBranch','getLeafId','getHeader','getEntry','getLabel','getTree','getLeafEntry','getSessionName','buildContextEntries','buildSessionProjection','buildSessionContext'])manager[name]=(...args)=>structuredClone(mirror()[name](...args));
 Object.assign(manager,{getSessionId:()=>snapshot.sessionId||mirror().getSessionId(),getSessionFile:()=>snapshot.sessionFile,getSessionDir:()=>snapshot.sessionFile?dirname(snapshot.sessionFile):undefined,getCwd:()=>root});
 const ui={theme:portableTheme,getEditorText:()=>scope.getStore()?.snapshot?.editorText||'',getToolsExpanded:()=>!!snapshot.toolsExpanded,
  getEditorComponent:()=>undefined,getAllThemes:()=>[{name:'light',path:undefined},{name:'dark',path:undefined}],getTheme:name=>['light','dark'].includes(name)?portableTheme:undefined,
  setTheme:()=>({success:false,error:'主题由桌面通用设置统一管理，请使用黑白主题切换'})};
 for(const name of ['select','confirm','input','editor'])ui[name]=async(...args)=>{
  const option=args.find(value=>value?.signal),id=randomUUID(),abort=()=>defer('ctx.cancelTool',[id]);
  option?.signal.throwIfAborted();option?.signal.addEventListener('abort',abort,{once:true});
  try{return await host('ui.'+name,args.map(value=>value?.signal?{...value,signal:undefined,signalId:id}:value));}
  finally{option?.signal.removeEventListener('abort',abort);}
 };
 for(const name of ['notify','setStatus','setWidget','setTitle','setWorkingMessage','setWorkingVisible','setWorkingIndicator','setHiddenThinkingLabel','setToolsExpanded','setEditorText','pasteToEditor'])ui[name]=(...args)=>{if(args.some(value=>typeof value==='function'))throw Error('桌面仅支持文字组件');if(name==='setEditorText')scope.getStore().snapshot.editorText=args[0];if(name==='pasteToEditor')scope.getStore().snapshot.editorText+=args[0];if(name==='setToolsExpanded'){original.toolsExpanded=!!args[0];if(owner.lifetime)owner.lifetime.snapshot.toolsExpanded=!!args[0];}defer('ui.'+name,args);};
 const textWidget=ui.setWidget;
 ui.setWidget=(key,content,options)=>{widgets.get(key)?.dispose?.();widgets.delete(key);if(typeof content!=='function')return textWidget(key,content,options);
  const draw=()=>{if(widgets.get(key)!==component||owner.lifetime?.valid===false)return;try{defer('ui.setWidget',[key,renderComponent(component,96,false)?.split('\n'),options]);}catch(error){try{defer('ui.notify',['插件组件更新失败：'+error.message,'warning']);}catch{process.stderr.write(String(error.message));}}};
  const component=content({requestRender:()=>queueMicrotask(draw),terminal:{columns:96,rows:32}},portableTheme);widgets.set(key,component);
  textWidget(key,renderComponent(component,96,false)?.split('\n'),options);
 };
 for(const name of ['setHeader','setFooter'])ui[name]=factory=>{if(!factory)return textWidget(name,undefined);ui.setWidget(name,(tui,theme)=>factory(tui,theme,{getGitBranch:()=>undefined,getExtensionStatuses:()=>new Map(),onBranchChange:()=>()=>{}}),{placement:name==='setFooter'?'belowEditor':'aboveEditor'});};
 ui.addAutocompleteProvider=factory=>{
  const id=randomUUID();
  const base={getSuggestions:async(lines,row,col,options)=>{const result=await host('ui.autocompleteBase',[id,'suggestions',{lines,row,col,force:options?.force}]);(scope.getStore().autocompleteCompletions||=[]).push(...result.completions);return result.suggestions;},
   applyCompletion:(lines,row,col,item,prefix)=>{const entry=scope.getStore().autocompleteCompletions?.find(value=>value.row===row&&value.col===col&&value.prefix===prefix&&JSON.stringify(value.lines)===JSON.stringify(lines)&&JSON.stringify(value.item)===JSON.stringify(item));if(!entry)throw Error('基础补全未准备该位置；请使用当前建议的位置与前缀');if(entry.error)throw Error(entry.error);return entry.value;}};
  const provider=factory(base);if(!provider||typeof provider.getSuggestions!=='function'||typeof provider.applyCompletion!=='function')throw Error('插件自动补全接口无效');
  callbacks.set(id,{provider,owner:owner.callId});defer('ui.addAutocompleteProvider',[id,{triggerCharacters:provider.triggerCharacters||[]}]);
 };
 for(const name of ['custom','setEditorComponent','onTerminalInput'])ui[name]=unsupported('ui.'+name+'（交互式终端组件需使用桌面输入接口）');
 const ctx={...snapshot,cwd:root,hasUI:true,ui,sessionManager:manager,signal:owner.controller.signal,isIdle:()=>snapshot.idle!==false,hasPendingMessages:()=>!!snapshot.pending,getContextUsage:()=>snapshot.contextUsage,getSystemPrompt:()=>snapshot.systemPrompt,abort:()=>host('ctx.abort'),shutdown:()=>host('ctx.shutdown'),waitForIdle:()=>host('ctx.waitForIdle'),reload:()=>host('ctx.reload'),navigateTree:(...args)=>host('ctx.navigateTree',args)};
 Object.assign(ctx,{mode:'rpc',scopedModels:snapshot.scopedModels||[],isProjectTrusted:()=>true,getSystemPromptOptions:()=>structuredClone(snapshot.systemPromptOptions||{})});
 for(const name of ['model','thinkingLevel','scopedModels'])Object.defineProperty(ctx,name,{enumerable:true,get:()=>snapshot[name]});
 const readCatalog=modelCatalogReader(snapshot);
 ctx.modelRegistry={getAvailable:()=>readCatalog().models||[],getApiKey:unsupported('modelRegistry.getApiKey')};
 const registry=ctx.modelRegistry;
 registry.getModelsOfType=(type,provider)=>(readCatalog().modelTypes?.[type]||[]).filter(model=>!provider||model.provider===provider);
 registry.getAll=()=>registry.getModelsOfType('chat');
 registry.find=(provider,id)=>registry.getAll().find(model=>model.provider===provider&&model.id===id);
 registry.findOfType=registry.getModelOfType=(type,provider,id)=>registry.getModelsOfType(type,provider).find(model=>model.id===id);
 registry.getAvailableOfType=(...args)=>host('models.getAvailableOfType',args);
 registry.getError=()=>snapshot.modelError;
 registry.getProviderAuthStatus=provider=>snapshot.modelAuth?.[provider]?.status;
 registry.getProviderDisplayName=provider=>snapshot.modelAuth?.[provider]?.name||provider;
 registry.hasConfiguredAuth=model=>registry.getAvailable().some(value=>value.provider===model.provider&&value.id===model.id);
 registry.isUsingOAuth=model=>!!snapshot.modelAuth?.[model.provider]?.oauth;
 registry.refresh=async(options={})=>{const id=randomUUID(),abort=()=>defer('ctx.cancelTool',[id]);options.signal?.throwIfAborted();options.signal?.addEventListener('abort',abort,{once:true});try{const {result,state}=await host('models.refresh',[{...options,signal:undefined},id]);Object.assign(original,state);if(owner.lifetime)Object.assign(owner.lifetime.snapshot,state);return {...result,errors:new Map(result.errors||[])};}finally{options.signal?.removeEventListener('abort',abort);}};
 registry.getRegisteredProviderIds=()=>[...new Set([...(snapshot.registeredProviders||[]),...registrations.ids()])];
 registry.getProvider=provider=>{const local=registrations.provider(provider);if(local)return new Proxy(local,{get:(target,key)=>['stream','streamSimple','classify','generateImages'].includes(String(key))?(...args)=>registry[key](...args):typeof target[key]==='function'?target[key].bind(target):target[key]});if(!snapshot.modelAuth?.[provider])return undefined;
  return {id:provider,name:registry.getProviderDisplayName(provider),getModels:()=>registry.getModelsOfType('chat',provider),getAllModels:()=>['chat','image','classifier'].flatMap(type=>registry.getModelsOfType(type,provider)),
   stream:(...args)=>registry.stream(...args),streamSimple:(...args)=>registry.streamSimple(...args),classify:(...args)=>registry.classify(...args),generateImages:(...args)=>registry.generateImages(...args)};
 };
 registry.getRegisteredNativeProvider=provider=>registry.getRegisteredProviderIds().includes(provider)?registry.getProvider(provider):undefined;
 registry.getRegisteredProviderConfig=provider=>registrations.config(provider);
 registry.registerProvider=(name,config)=>typeof name==='string'?registrations.api.registerProvider(name,config,owner.extension):registrations.api.registerNativeProvider(name,owner.extension);
 registry.unregisterProvider=name=>registrations.api.unregisterProvider(name,owner.extension);
 registry.registerVirtualModel=definition=>registrations.api.registerVirtualModel(definition,owner.extension);
 registry.unregisterVirtualModel=(provider,id)=>registrations.api.unregisterVirtualModel(provider,id,owner.extension);
 for(const name of ['getApiKeyAndHeaders','getProviderAuth','getApiKeyForProvider'])registry[name]=async()=>{throw Error('模型凭据保留在宿主，请通过 modelRegistry 的模型调用接口执行');};
 const requestModel=async(name,model,input,options={},onEvent)=>{
  const id=randomUUID(),abort=()=>defer('ctx.cancelTool',[id]);options.signal?.throwIfAborted();options.signal?.addEventListener('abort',abort,{once:true});
  if(onEvent)callbacks.set(id,value=>{scope.getStore().parentCallId=owner.callId;return onEvent(value);});
  const portable={...options,signal:undefined},hookIds=[];
  for(const key of ['onPayload','onResponse','onProviderStreamEvent'])if(typeof options[key]==='function'){const hookId=randomUUID();hookIds.push(hookId);callbacks.set(hookId,async(...args)=>{scope.getStore().parentCallId=owner.callId;const value=await options[key](...args);return key==='onPayload'?{value,mutation:args[0]}:value;});portable[key]={callback:hookId};}
  try{for(const [key,value]of Object.entries(portable))if(typeof value==='function')throw Error(`模型选项 ${key} 不能跨进程传输，请使用宿主模型服务支持的请求回调`);
   return await host('models.'+name,[{provider:model.provider,id:model.id},input,portable,{callId:id,callback:onEvent?id:undefined}]);}
  finally{options.signal?.removeEventListener('abort',abort);callbacks.delete(id);for(const hookId of hookIds)callbacks.delete(hookId);}
 };
 for(const name of ['complete','classify','generateImages'])registry[name]=(...args)=>requestModel(name,...args);
 for(const name of ['stream','streamSimple'])registry[name]=(model,input,options)=>pluginEventStream(update=>requestModel(name,model,input,options,update));
 for(const name of ['sendUserMessage','sendMessage'])ctx[name]=(...args)=>host('ctx.'+name,args);
 ctx.executeTool=async(name,args,options={})=>{options.signal?.throwIfAborted();const id=randomUUID();if(options.onUpdate)callbacks.set(id,value=>{scope.getStore().parentCallId=owner.callId;return options.onUpdate(value);});const abort=()=>defer('ctx.cancelTool',[id]);options.signal?.addEventListener('abort',abort,{once:true});try{return await host('ctx.executeTool',[name,args,{callId:id,...(options.onUpdate?{onUpdate:{callback:id}}:{})}]);}finally{options.signal?.removeEventListener('abort',abort);callbacks.delete(id);}};
 ctx.compact=(options={})=>{host('ctx.compact',[{customInstructions:options.customInstructions}],true).then(result=>options.onComplete?.(result),error=>options.onError?.(error)).catch(error=>process.stderr.write(String(error.message)));};
 for(const name of ['newSession','fork','switchSession'])ctx[name]=async(...args)=>{
  const index=name==='newSession'?0:1,options={...(args[index]||{})};
  const ids=[];for(const key of ['withSession','setup'])if(typeof options[key]==='function'){const id=randomUUID();callbacks.set(id,options[key]);ids.push(id);options[key]={callback:id};}
  args[index]=options;try{const result=await host('ctx.'+name,args);if(!result?.cancelled)scope.getStore().stale=true;return result;}finally{for(const id of ids)callbacks.delete(id);}
 };
 ctx.ui=guard(ui);ctx.sessionManager=guard(manager);return guard(ctx);
}
function runtime(){
 const rt=createExtensionRuntime(),current=()=>scope.getStore()?.lifetime?.snapshot||scope.getStore()?.snapshot||{};
 rt.sendMessage=(...args)=>defer('pi.sendMessage',args);
 const mirror=()=>scope.getStore().lifetime?.manager||(scope.getStore().manager ||= mirrorSession(current(),root));
 rt.appendEntry=(...args)=>{const id=mirror().appendCustomEntry(...args);defer('pi.appendEntry',[...args,id]);const card=presentEntry(loaded.extensions,{type:'custom',customType:args[0],data:args[1],id,timestamp:new Date().toISOString()});if(card)defer('ui.setWidget',['entry:'+id,[card.expanded||card.text||'']]);};
 rt.setLabel=(...args)=>{mirror().appendLabelChange(...args);defer('pi.setLabel',args);};
 rt.setSessionName=name=>{mirror().appendSessionInfo(name);current().sessionName=mirror().getSessionName();defer('pi.setSessionName',[name]);};
 rt.setActiveTools=names=>{const tools=current().allTools||[];current().activeTools=[...new Set(names)].filter(name=>tools.some(tool=>tool.name===name&&tool.exposure!=='hidden'));defer('pi.setActiveTools',[names]);};
 rt.setThinkingLevel=level=>{const levels=['off','minimal','low','medium','high','xhigh','max'],available=current().thinkingLevels||levels,index=levels.indexOf(level);current().thinkingLevel=available.includes(level)?level:levels.slice(Math.max(0,index)).find(level=>available.includes(level))||[...levels.slice(0,index)].reverse().find(level=>available.includes(level))||'off';defer('pi.setThinkingLevel',[level]);};
 rt.sendUserMessage=(...args)=>host('pi.sendUserMessage',args);
 rt.setModel=async(...args)=>{const result=await host('pi.setModel',args);if(result?.ok){Object.assign(current(),result.state);return true;}return !!result;};
 for(const [name,key,fallback]of [['getActiveTools','activeTools',[]],['getAllTools','allTools',[]],['getCommands','commands',[]],['getSettings','settings',{}],['getSessionName','sessionName',undefined],['getThinkingLevel','thinkingLevel','high']])rt[name]=()=>current()[key]??fallback;
 registrations=workerRegistrations(host,ctxSignal,()=>scope.getStore());Object.assign(rt,registrations.api);
 rt.unregisterVirtualModel=(provider,id)=>registrations.api.unregisterVirtualModel(provider,id,scope.getStore()?.extension);
 const ownServers=rt.mcpServers.list.bind(rt.mcpServers);
 rt.mcpServers.list=()=>[...ownServers(),...(current().mcpServers||[]).filter(server=>!ownServers().some(own=>own.name===server.name))];
 const ownServer=rt.mcpServers.get.bind(rt.mcpServers);
 rt.mcpServers.get=name=>ownServer(name)||current().mcpServers?.find(server=>server.name===name);
 rt.mcpServers.setChangeListener(()=>{if(scope.getStore()?.completed&&scope.getStore()?.snapshot?.sessionId)defer('mcp.sync',[ownServers()]);});
 rt.ownedMcpServers=ownServers;
 rt.refreshTools=()=>{};rt.createContext=()=>context(current());return rt;
}
function manifest(){return {chunkedModels:true,errors:loaded.errors,mcpServers:loaded.runtime.ownedMcpServers(),registrations:registrations.snapshot(),extensions:loaded.extensions.map((extension,index)=>({index,path:extension.path,
 presentation:{markdown:!!extension.markdownTransformer,messages:[...extension.messageRenderers.keys()],entries:[...(extension.entryRenderers?.keys()||[])],tools:extension.toolRenderers?.length||0},
 shortcuts:[...extension.shortcuts].map(([shortcut,value])=>({shortcut,description:value.description})),
 handlers:[...extension.handlers.keys()],handlerCounts:Object.fromEntries([...extension.handlers].map(([name,handlers])=>[name,handlers.length])),commands:[...extension.commands].map(([name,c])=>({name,description:c.description,arguments:!!c.getArgumentCompletions})),tools:[...extension.tools.values()].map(({definition:d})=>({...Object.fromEntries(['name','label','description','parameters','exposure','executionMode','promptSnippet','promptGuidelines','defaultActive','namespace','annotations','outputSchema','constrainedSampling','renderShell'].filter(key=>d[key]!==undefined).map(key=>[key,d[key]])),prepareArguments:!!d.prepareArguments,prepareLoadout:!!d.prepareLoadout,renderCall:!!d.renderCall,renderResult:!!d.renderResult})),flags:[...extension.flags]}))};}
async function safePath(base,path){const found=await realpath(path),inside=relative(await realpath(base),found);if(inside==='..'||inside.startsWith('..'+(process.platform==='win32'?'\\':'/'))||isAbsolute(inside))throw Error('插件资源越过安装目录');return found;}
async function skillBundle(skill,directory){
 const files=[];let bytes=0;const base=await safePath(directory,skill.baseDir);
 const visit=async path=>{for(const entry of await readdir(path,{withFileTypes:true})){if(['node_modules','.git'].includes(entry.name))continue;const file=resolve(path,entry.name);if(entry.isSymbolicLink())throw Error('技能资源不能包含符号链接');if(entry.isDirectory())await visit(file);else if(entry.isFile()){const content=await readFile(file);bytes+=content.length;if(bytes>16*1024*1024||files.length>=512)throw Error('插件技能资源超过传输大小');files.push({path:relative(base,file).replaceAll('\\','/'),data:content.toString('base64')});}}};
 await visit(base);const key=createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0,16),entryPath=relative(base,skill.filePath).replaceAll('\\','/');
 return {path:`$USER_RESOURCES/${key}/skills/${skill.name}/${entryPath}`,entryPath,files};
}
async function resources(directory,filters){
 // FileSettingsStorage locks even for reads. Installed generations are mounted
 // read-only, so resolve the immutable saved configuration in memory.
 const saved=JSON.parse(await readFile(resolve(directory,'settings.json'),'utf8'));
 const local=saved.zelosLocalSource?await packageLocalRoot(root,saved.zelosLocalSource):undefined;
 const boundary=local?(await lstat(local)).isFile()?dirname(local):local:directory;
 if(local)saved.packages=[local];
 if(filters)saved.packages=saved.packages.map(pkg=>({...typeof pkg==='string'?{source:pkg}:pkg,...filters}));
 const settings=SettingsManager.inMemory(saved),manager=new DefaultPackageManager({cwd:root,agentDir:directory,settingsManager:settings});
  const paths=await manager.resolve(async()=> 'error');
  if(!manager.listConfiguredPackages().length)throw Error('插件安装配置不存在：'+directory);
 const result={extensions:[],skills:[],prompts:[],themes:[]};
 for(const kind of Object.keys(result))for(const item of paths[kind])if(item.enabled&&item.metadata.origin==='package')result[kind].push(await safePath(boundary,item.path));
 return {manager,paths:result,boundary};
}
async function discoveredResources(extension,result){
 const directory=packages.find(item=>{const inside=relative(resolve(item.boundary||item.directory),resolve(extension.path));return !inside.startsWith('..')&&!isAbsolute(inside);})?.boundary;
 if(!directory)throw Error('无法确认插件资源目录');
 const paths=async values=>Promise.all((values||[]).map(path=>safePath(directory,resolve(dirname(extension.path),path))));
 const skillPaths=await paths(result.skillPaths),promptPaths=await paths(result.promptPaths);
 const skills=loadSkills({cwd:root,agentDir:directory,skillPaths,includeDefaults:false}),bundles=[];
 for(const skill of skills.skills)bundles.push(await skillBundle(skill,directory));
 // Themes remain desktop-owned, but validate discovery paths instead of
 // allowing a remote path to be interpreted on the business host.
 await paths(result.themePaths);
 return {bundles,prompts:loadPromptTemplates({cwd:root,agentDir:directory,promptPaths,includeDefaults:false}).templates,diagnostics:skills.diagnostics};
}
async function perform(message){
 if(message.type==='eventbus'){
  if(message.flush){const pending=pendingEvents;pendingEvents=[];for(const item of pending)defer('events.emit',[item.channel,item.value]);return;}
  for(const listener of eventListeners.get(message.channel)||[])try{await listener(message.value);}catch(error){defer('ui.notify',['插件事件处理失败：'+error.message,'warning']);}return;
 }
 if(message.type==='presentation'){if(!loaded)throw Error('插件尚未加载');return presentMessage(loaded.extensions,message.message,!!message.streaming);}
 if(message.type==='provider')return registrations.invoke(message);
 if(message.type==='autocomplete'){
  const entry=callbacks.get(message.id);if(!entry?.provider)throw Error('自动补全已失效');
  Object.assign(scope.getStore(),{parentCallId:entry.owner,autocompleteCompletions:[]});
  const {lines,row,col}=message,result=await entry.provider.getSuggestions(lines,row,col,{force:message.force,signal:ctxSignal()});
  if(!result)return null;
  scope.getStore().autocompleteCompletions.push(...await host('ui.autocompleteBase',[message.id,'completions',{lines,row,col,items:result.items,prefix:result.prefix}]));
  return {prefix:result.prefix,items:result.items.map(item=>({...item,desktopCompletion:entry.provider.applyCompletion([...lines],row,col,item,result.prefix)}))};
 }
 if(message.type==='history'){receiveHistory(message);return;}
 if(message.type==='lifecycle'&&message.name==='shutdown'){const lifetime=lifetimes.get(message.snapshot?.sessionId);if(lifetime)lifetime.valid=false;disposeWidgets();lifetimes.delete(message.snapshot?.sessionId);releaseHistory(message.snapshot?.historyKey);return;}
 if(message.type==='install'){
  root=resolve(message.cwd);agentDir=resolve(message.directory);await mkdir(agentDir,{recursive:true});
  if(process.env.ZELOS_INSTALLER_NETWORK==='1'){
   if(installerProxy)throw Error('安装进程已在执行另一项安装');
   installerProxy=await networkProxy(value=>send({type:'installer-network',value}));
  }
  try{
   const installed=await installPackage(message,installerProxy?`http://127.0.0.1:${installerProxy.port}`:undefined),found=await resources(agentDir);
   const contributions=await readSceneContributions(await installedPackageRoot(agentDir,root));
   return {source:message.source,...installed,contributions,resources:Object.fromEntries(Object.entries(found.paths).map(([key,paths])=>[key,paths.map(path=>relative(found.boundary,path).replaceAll('\\','/'))]))};
  }finally{const proxy=installerProxy;installerProxy=undefined;await proxy?.close();}
 }
 if(message.type==='load'){
  clearToolPresentation();
  const previous={root,packages,fetch:globalThis.fetch,registrations,eventListeners,pendingEvents};
  let nextRuntime,next,compatibility;const paths=[],skills=[],prompts=[],diagnostics=[],bundles=[];
  try{
  if(message.cloud)globalThis.fetch=bridgedFetch(host);
  else globalThis.fetch=nativeFetch;
  root=resolve(message.cwd);packages=message.packages;eventListeners=new Map();pendingEvents=[];
  for(const item of packages){const resource=await resources(item.directory,item.filters);item.boundary=resource.boundary;paths.push(...resource.paths.extensions);const sk=loadSkills({cwd:root,agentDir:item.directory,skillPaths:resource.paths.skills,includeDefaults:false});skills.push(...sk.skills);for(const skill of sk.skills)bundles.push(await skillBundle(skill,resource.boundary));diagnostics.push(...sk.diagnostics);prompts.push(...loadPromptTemplates({cwd:root,agentDir:item.directory,promptPaths:resource.paths.prompts,includeDefaults:false}).templates);}
  nextRuntime=runtime();for(const [name,value]of Object.entries(message.flags||{}))nextRuntime.flagValues.set(name,value);
   next=await loadExtensions(message.resourcesOnly?[]:paths,root,eventBus,nextRuntime);
   for(const extension of next.extensions)for(const [name,flag]of extension.flags){const value=next.runtime.flagValues.get(name);if(value!==undefined&&typeof value!==flag.type)throw Error(`插件参数 ${name} 应为 ${flag.type}`);}
   if(loaded&&next.errors.length)throw Error('插件重新加载失败，保留之前版本：'+next.errors.map(error=>error.error).join('；'));
   compatibility=await pluginCapabilities(next,!!message.cloud);
  }catch(error){nextRuntime?.invalidate();({root,packages,registrations,eventListeners,pendingEvents}=previous);globalThis.fetch=previous.fetch;throw error;}
  disposeWidgets();loaded?.runtime.invalidate();for(const lifetime of lifetimes.values())lifetime.valid=false;lifetimes.clear();clearHistories();callbacks.clear();loaded=next;
  for(const extension of compatibility.extensions)if(extension.terminal.length)diagnostics.push({type:'warning',message:`${extension.name} 使用终端专用接口 ${extension.terminal.join('、')}，需要改用消息流交互接口。`});
  return {...manifest(),skills,prompts,diagnostics,bundles,compatibility};
 }
 if(message.type==='callback'){
  const callback=callbacks.get(message.id);if(!callback)throw Error('插件回调已经失效');if(!message.keep)callbacks.delete(message.id);
  if(message.bash)return callback(message.command,root,{signal:ctxSignal(),onData:data=>defer('update',[Buffer.from(data).toString('base64')])});
  if(message.callbackArgs)return callback(...message.callbackArgs);
  if(message.setup){const operations=[],mirror=mirrorSession(message.snapshot||{},root),allowed=['appendCustomEntry','appendMessage','appendCustomMessageEntry','appendLabelChange','appendSessionInfo','appendThinkingLevelChange','appendModelChange'];
   const manager=new Proxy(mirror,{get:(target,name)=>name==='getSessionFile'?()=>message.snapshot?.sessionFile:name==='getSessionId'?()=>message.snapshot?.sessionId:allowed.includes(String(name))?(...args)=>{const id=target[name](...args);operations.push({method:name,args,id});return id;}:typeof target[name]==='function'?target[name].bind(target):target[name]});await callback(manager);return operations;}
  return callback(context(message.snapshot));
 }
 if(!loaded)throw Error('插件尚未加载');const extension=loaded.extensions[message.extension];if(!extension)throw Error('插件不存在');scope.getStore().extension=extension.path;const ctx=context(message.snapshot);
 if(message.type==='shortcut'){const shortcut=extension.shortcuts.get(message.name);if(!shortcut)throw Error('插件快捷操作已移除');return shortcut.handler(ctx);}
 if(message.type==='event'){const lineage=trackMutation(message.event);if(message.event.signal!==undefined)message.event.signal=ctx.signal;let result;for(const handler of (message.handler===undefined?extension.handlers.get(message.name)||[]:[extension.handlers.get(message.name)?.[message.handler]].filter(Boolean))){const value=await handler(message.event,ctx);if(value!==undefined)result=value;}
  if(message.name==='user_bash'&&result?.operations){const id=randomUUID(),parent=scope.getStore().callId,exec=result.operations.exec.bind(result.operations);callbacks.set(id,(...args)=>{scope.getStore().parentCallId=parent;return exec(...args);});result={operations:{callback:id}};}
  const mutation=message.name==='tool_call'?{input:message.event.input}:['context','context_with_system'].includes(message.name)?{messages:message.event.messages}:message.name==='before_agent_start'?{systemPromptOptions:message.event.systemPromptOptions}:['turn_end','agent_before_settle'].includes(message.name)?{entries:message.event.entries}:message.name==='before_provider_headers'?{headers:message.event.headers}:message.name==='before_provider_request'?{payload:message.event.payload}:undefined;
  return {result,resultLineage:lineage(result),mutation,mutationLineage:lineage(mutation),...(message.name==='resources_discover'&&result?{resources:await discoveredResources(extension,result)}:{})};}
 if(message.type==='prepare'){const definition=extension.tools.get(message.name)?.definition;if(!definition)throw Error('插件工具已移除');
  if(message.hook==='arguments')return definition.prepareArguments?definition.prepareArguments(message.args):message.args;
  const loadout=message.loadout;
  const guidelines=new Map(loadout.registered.map(tool=>[tool.name,tool.promptGuidelines]));
  return definition.prepareLoadout?.({...loadout,
   getExposure:name=>loadout.exposures[name]||'direct',
   getNamespace:name=>loadout.namespaces[name],
   getPromptGuidelines:name=>guidelines.get(name)??[],
  });}
 if(message.type==='command'){const command=extension.commands.get(message.name);if(!command)throw Error('插件命令不存在：'+message.name+'；现有：'+[...extension.commands.keys()].join(','));return command.handler(message.args,ctx);}
 if(message.type==='complete')return extension.commands.get(message.name)?.getArgumentCompletions?.(message.prefix)||null;
 if(message.type==='tool'){const tool=extension.tools.get(message.name)?.definition;if(!tool)throw Error('插件工具已移除');return tool.execute(message.toolCallId,message.args,ctx.signal,value=>defer('update',[value]),ctx);}
 throw Error('无效的插件消息');
}
const lines=receiveWireStream(process.stdin,receiver,message=>{
 if(message.type==='cancel'){controllers.get(message.target)?.abort(Error('插件调用已取消'));return;}
 if(message.type==='installer-network'){installerProxy?.receive(message.value);return;}
 if(message.type==='reply'){const pending=replies.get(message.id);if(pending){replies.delete(message.id);message.error?pending.reject(Error(message.error)):pending.resolve(message.value);}return;}
 if(typeof message.callId!=='string')return;
 const controller=new AbortController(),owner={callId:message.callId,snapshot:message.snapshot||{},effects:[],active:true,controller,completed:false,replacement:message.type==='callback'&&!message.setup&&!message.callbackArgs};controllers.set(message.callId,controller);
 if(owner.snapshot.sessionId){if(message.type==='event'&&message.name==='session_start'&&lifetimes.get(owner.snapshot.sessionId)?.valid===false||!lifetimes.has(owner.snapshot.sessionId))lifetimes.set(owner.snapshot.sessionId,{valid:true});owner.lifetime=lifetimes.get(owner.snapshot.sessionId);owner.lifetime.snapshot=owner.snapshot;owner.lifetime.manager=mirrorSession(owner.snapshot,root);}
 void scope.run(owner,async()=>{
  try{if(loaded&&message.snapshot?.flags)for(const [name,value]of Object.entries(message.snapshot.flags))loaded.runtime.flagValues.set(name,value);const previous=loaded?JSON.stringify(manifest()):undefined;const value=await perform(message);let offset=0;while(offset<scope.getStore().effects.length){const pending=scope.getStore().effects.slice(offset);offset+=pending.length;await Promise.all(pending);}if(previous&&message.type!=='load'&&JSON.stringify(manifest())!==previous)await host('catalog',[manifest()]);registrations?.commit(owner);send({type:'result',callId:message.callId,value});}
  catch(error){if(message.type!=='load')registrations?.rollback(owner);send({type:'result',callId:message.callId,error:String(error.message||error)});}
  finally{owner.completed=true;controllers.delete(message.callId);if(!owner.snapshot.sessionId)owner.active=false;}
 });
},error=>{process.stderr.write(String(error.message));process.exit(1);});
process.stdin.on('end',()=>{void lines.drained().then(()=>receiver.closeAsync()).then(()=>process.exit(),()=>process.exit(1));});
