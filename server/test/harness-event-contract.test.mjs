import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createAgentSession,createExtensionRuntime,SessionManager,SettingsManager} from '@earendil-works/pi-coding-agent';
import {PluginProcess} from '../dist/plugin-process.js';
import {pluginExtensions} from '../dist/plugin-bridge.js';
import {createModelRuntime} from '../dist/model-runtime.js';

test('all installed SDK extension event contracts preserve native handler order, results, mutations and error isolation',{timeout:40000},async()=>{
 const sdk=dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent'))),types=await readFile(join(sdk,'core/extensions/types.d.ts'),'utf8');
 const names=[...types.matchAll(/on\(event: "([^"]+)"/g)].map(match=>match[1]);assert.equal(names.length,41,'SDK event surface changed; review every new event');
 const {loadExtensions}=await import(pathToFileURL(join(sdk,'core/extensions/loader.js')).href),{emitProjectTrustEvent}=await import(pathToFileURL(join(sdk,'core/extensions/runner.js')).href);
 const root=await mkdtemp(join(tmpdir(),'zelos-events-')),pkg=join(root,'package');await mkdir(pkg);const source=join(pkg,'index.mjs');
 await writeFile(join(pkg,'package.json'),JSON.stringify({name:'events',version:'1.0.0',type:'module',pi:{extensions:['index.mjs']}}));await writeFile(join(root,'settings.json'),JSON.stringify({packages:[pkg]}));
 await writeFile(source,`export default pi=>{for(const name of ${JSON.stringify(names)})for(let n=0;n<3;n++)pi.on(name,(event)=>{
  pi.appendEntry('trace',{event:name,n});if(n===1)throw Error('isolated '+name);
  if(event.cancel)return {cancel:true};if(event.signal?.aborted)throw Error('signal aborted');
  if(name==='project_trust')return {trusted:'undecided'};
  if(name==='input')return event.text==='handled'?{action:'handled'}:{action:'transform',text:event.text+n};
  if(name==='message_end')return {message:{...event.message,content:event.message.content+n}};
  if(name==='tool_call'){event.input.order=(event.input.order||'')+n;return n===2?{block:true,reason:'fixture blocked'}:undefined;}
  if(name==='tool_result')return {content:[{type:'text',text:event.content[0].text+n}],details:{n}};
  if(name==='user_bash')return {result:{output:'intercepted '+n,exitCode:0,cancelled:false,truncated:false}};
  if(name==='context'||name==='context_with_system')event.messages.push({role:'user',content:name+n,timestamp:1});
  if(name==='before_provider_headers')event.headers['x-order']=(event.headers['x-order']||'')+n;
  if(name==='before_provider_request'){event.payload.order=(event.payload.order||'')+n;}
  if(name==='before_agent_start'){event.systemPromptOptions.appendSystemPrompt=(event.systemPromptOptions.appendSystemPrompt||'')+n;return {message:{customType:'before',content:'before '+n,display:true}};}
  if(name==='turn_end'||name==='agent_before_settle')event.entries.push({type:'custom',customType:'boundary',data:{n}});
  if(name==='cache_warming_decision')return {action:n===2?'stop':'warm'};
  if(name==='resources_discover')return {};
 });};`);
 const worker=PluginProcess.local(root),sessions=[];
 try{
  const runtime=await createModelRuntime({provider:'openai-completions',model:'fixture',baseUrl:'http://127.0.0.1:1/v1',apiKey:'fixture'},join(root,'model'),4096);
  const native=await loadExtensions([source],root,undefined,createExtensionRuntime()),catalog=await worker.request({type:'load',cwd:root,packages:[{directory:root}]});assert.deepEqual(native.errors,[]);assert.deepEqual(catalog.errors,[]);
  let bridgeSession;const bridged={extensions:pluginExtensions(catalog,worker.request,{session:()=>bridgeSession,signal:new AbortController().signal,wrap:value=>value,sanitize:value=>structuredClone(value),refresh(){}}),errors:[],runtime:createExtensionRuntime()};
  async function make(extensions){const loader={getExtensions:()=>extensions,getSkills:()=>({skills:[],diagnostics:[]}),getPrompts:()=>({prompts:[],diagnostics:[]}),getThemes:()=>({themes:[],diagnostics:[]}),getAgentsFiles:()=>({agentsFiles:[]}),getSystemPrompt:()=>'',getSystemPromptSource:()=>undefined,getAppendSystemPrompt:()=>[],getAppendSystemPromptSources:()=>[],extendResources(){},async reload(){}};const {session}=await createAgentSession({cwd:root,agentDir:root,modelRuntime:runtime,model:runtime.getModel('zelos','fixture'),sessionManager:SessionManager.inMemory(root),settingsManager:SettingsManager.inMemory({cacheWarming:'off'}),resourceLoader:loader,noTools:'all',tools:[]});sessions.push(session);return session;}
  const nativeSession=await make(native);bridgeSession=await make(bridged);
  const trace=session=>session.sessionManager.getEntries().filter(entry=>entry.customType==='trace').map(entry=>entry.data);
  const normalize=value=>value===undefined?null:JSON.parse(JSON.stringify(value));
  async function dispatch(session,extensions,name){const runner=session.extensionRunner;
   if(name==='project_trust'){const value=await emitProjectTrustEvent(extensions,{type:name,cwd:root},runner.createContext());return {result:value.result,errors:value.errors.map(e=>e.error)};}
   if(name==='context_with_system')return 'covered with context';
   if(name==='context')return runner.emitContext([{role:'user',content:'seed',timestamp:1}]);
   if(name==='input')return runner.emitInput('seed',undefined,'interactive');
   if(name==='message_end')return runner.emitMessageEnd({type:name,message:{role:'user',content:'seed',timestamp:1}});
   if(name==='tool_call'){const event={type:name,toolCallId:'call',toolName:'fixture',input:{}};return {result:await runner.emitToolCall(event),input:event.input};}
   if(name==='tool_result')return runner.emitToolResult({type:name,toolCallId:'call',toolName:'fixture',input:{},content:[{type:'text',text:'seed'}],isError:false});
   if(name==='user_bash')return runner.emitUserBash({type:name,command:'fixture',cwd:root,excludeFromContext:false});
   if(name==='before_provider_headers')return runner.emitBeforeProviderHeaders({'x-seed':'yes'});
   if(name==='before_provider_request')return runner.emitBeforeProviderRequest({seed:true});
   if(name==='before_agent_start')return runner.emitBeforeAgentStart({messageType:'user',prompt:'seed'},{cwd:root,customPrompt:'fixture'});
   if(name==='cache_warming_decision')return runner.emitCacheWarmingDecision({type:name,action:'warm'});
   if(name==='resources_discover')return runner.emitResourcesDiscover(root,'startup');
   if(name==='turn_end'||name==='agent_before_settle')return runner.emitBoundary({type:name,outcome:'completed'},()=>({contextEntries:[],contextMessages:[],llmMessages:[],pendingMessages:[],canContinue:true}));
   return runner.emit({type:name,servers:[],signal:new AbortController().signal});
  }
  const nativeErrors=[],bridgeErrors=[];nativeSession.extensionRunner.onError(error=>nativeErrors.push({event:error.event,error:error.error}));bridgeSession.extensionRunner.onError(error=>bridgeErrors.push({event:error.event,error:error.error}));
  const capture=async fn=>{try{return await fn();}catch(error){return {thrown:error.message};}};
  for(const name of names){const expected=await capture(()=>dispatch(nativeSession,native,name)),actual=await capture(()=>dispatch(bridgeSession,bridged,name));assert.deepEqual(normalize(actual),normalize(expected),name);assert.deepEqual(trace(bridgeSession),trace(nativeSession),'handler order '+name);}
  assert.deepEqual(bridgeErrors,nativeErrors);assert.ok(nativeErrors.length>=30);
  for(const session of sessions){assert.deepEqual(await session.extensionRunner.emitInput('handled',undefined,'interactive'),{action:'handled'});assert.deepEqual(await session.extensionRunner.emit({type:'session_before_fork',cancel:true,entryId:'fixture'}),{cancel:true});}
  assert.deepEqual(trace(bridgeSession),trace(nativeSession));
  const before=trace(bridgeSession).length,signal=new AbortController();signal.abort(Error('cancelled before dispatch'));await bridgeSession.extensionRunner.emit({type:'session_before_compact',signal:signal.signal});assert.equal(trace(bridgeSession).length,before,'cancelled host requests cannot enter a worker or produce new side effects');
 }finally{for(const session of sessions)session.dispose();await worker.close();await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
