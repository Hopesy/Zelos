import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,copyFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {SessionManager,SettingsManager,createExtensionRuntime} from '@earendil-works/pi-coding-agent';
import {AgentSessions} from '../dist/agent-sessions.js';
import {createModelRuntime} from '../dist/model-runtime.js';
import {selectionTransaction} from '../dist/plugin-selection.js';
import {trackMutation,restoreMutation} from '../src/plugin-mutations.mjs';
import {repairSessionTail} from '../dist/session-jsonl.js';
import {streamSummary} from '../dist/model-summary.js';
import {estimateContextTokens} from '../dist/model-context-guard.js';
import {AgentTranscript} from '../dist/agent-transcript.js';
import {summaryPreparation} from '../dist/summary-preparation.js';
import {createAgentSession} from '@earendil-works/pi-coding-agent';
import {PluginProcess} from '../dist/plugin-process.js';
import {pluginExtensions} from '../dist/plugin-bridge.js';
import {redactModelValue} from '../dist/model-headers.js';
import {setTimeout as delay} from 'node:timers/promises';
import {liveHarnessSettings} from '../dist/harness-live-settings.js';
import {accountProviderBoundary} from '../dist/model-provider-boundary.js';
import {capacityIdentity,savedContextWindow,restoreReportedCapacities} from '../dist/provider-capacity.js';
import {readNativeContext} from '../dist/agent-context-native.js';
import {presentMessage} from '../src/plugin-presentation-worker.mjs';
const usage={input:1,output:1,cacheRead:0,cacheWrite:0,totalTokens:2,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
const assistant=(content,timestamp=1)=>({role:'assistant',content,api:'openai-completions',provider:'zelos',model:'fixture',stopReason:'stop',timestamp,usage});

test('reload removes obsolete runtime settings even after a pending native preference write',async()=>{
 const live=liveHarnessSettings({httpProxy:'http://127.0.0.1:1',defaultTools:['old'],compaction:{enabled:true,keepRecentTokens:1200}});
 live.manager.setSteeringMode('all');
 await live.replace({compaction:{enabled:false,keepRecentTokens:2400},defaultTools:['new']});await live.manager.reload();
 const settings=live.manager.getSettings();assert.equal(settings.httpProxy,undefined);assert.deepEqual(settings.defaultTools,['new']);assert.equal(settings.steeringMode,undefined);assert.equal(live.manager.getCompactionSettings().enabled,false);assert.equal(live.manager.getCompactionSettings().keepRecentTokens,2400);
});

test('recomposed providers discard removed proxy wrappers without losing new catalog metadata',()=>{
 let calls=0;const original={id:'fixture',name:'first',stream:()=>{calls++;return 'original';},streamSimple:()=>{calls++;return 'original';}};
 const old=accountProviderBoundary(original,{httpProxy:'http://127.0.0.1:1'});
 const current=accountProviderBoundary({...old,name:'refreshed'},{});
 assert.equal(current.streamSimple({api:'openai-completions'},{messages:[]},{}),'original');assert.equal(current.name,'refreshed');assert.equal(calls,1);
});

test('provider-reported capacity survives cold context reads and is isolated by connection and task',async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-capacity-audit-'));try{
  const config={provider:'openai-completions',baseUrl:'https://fixture.test/v1',model:'fixture',apiKey:'private'};
  const manager=SessionManager.create(root,root),identity=capacityIdentity('task',config);
  manager.appendMessage({role:'user',content:'history',timestamp:1});manager.appendMessage(assistant([{type:'text',text:'reply'}]));manager.appendCustomEntry('zelos:provider-capacity',{...identity,contextWindow:8192});
  const read=await readNativeContext(manager.getSessionFile(),1000000,undefined,identity);assert.equal(read.context.contextWindow,8192);
  assert.equal(savedContextWindow(manager.getBranch(),capacityIdentity('different-task',config),1000000),1000000);
  assert.equal(savedContextWindow(manager.getBranch(),capacityIdentity('task',{...config,baseUrl:'https://other.test/v1'}),1000000),1000000);
  const physical={provider:'physical',id:'routed',contextWindow:1000000},virtual={provider:'virtual',id:'auto',contextWindow:1000000},settings=SettingsManager.inMemory({compaction:{reserveTokens:16384,keepRecentTokens:20000}});
  manager.appendCustomEntry('zelos:provider-capacity',{...identity,provider:physical.provider,model:physical.id,contextWindow:8192});
  restoreReportedCapacities({sessionManager:manager,model:virtual,modelRuntime:{getPhysicalModel:(provider,id)=>provider===physical.provider&&id===physical.id?physical:undefined},settingsManager:settings},'task',config);
  assert.equal(physical.contextWindow,8192);assert.equal(virtual.contextWindow,1000000);assert.equal(settings.getCompactionSettings(virtual).reserveTokens,16384);assert.ok(settings.getCompactionSettings(physical).reserveTokens<8192);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('tool renderer resolvers compose in registration order around the first winning definition',()=>{
 const render=text=>({render:()=>[text]}),base={renderResult:()=>render('base')};
 const extensions=[{tools:new Map([['tool',{definition:base}]]),toolRenderers:[(_name,next)=>{const inner=next();return {...inner,renderResult:()=>render('first('+inner.renderResult().render()[0]+')')};}]},
  {tools:new Map([['tool',{definition:{renderResult:()=>render('wrong')}}]]),toolRenderers:[(_name,next)=>{const inner=next();return {...inner,renderResult:()=>render('second('+inner.renderResult().render()[0]+')')};}]}];
 const value=presentMessage(extensions,{role:'toolResult',id:'render-order',toolName:'tool',result:{content:[]}},false);
 assert.equal(value.card.text,'first(second(base))');
});

test('selection callbacks can change thinking inside model selection without deadlocking or double committing',{timeout:2000},async()=>{
 const select=selectionTransaction(),session={model:{id:'before'},thinkingLevel:'high',async setModel(value){this.model=value;await select(this,async()=>{this.thinkingLevel='low';},undefined,async()=>{throw Error('nested commit');});},setThinkingLevel(value){this.thinkingLevel=value;}};
 let commits=0;await select(session,()=>session.setModel({id:'after'}),undefined,async()=>{commits++;});
 assert.equal(session.model.id,'after');assert.equal(session.thinkingLevel,'low');assert.equal(commits,1);
});

test('sanitized no-op and reordered hook results preserve only their own authoritative fields',()=>{
 const original={messages:[{role:'user',timestamp:1,content:'secret A'},{role:'user',timestamp:2,content:'secret B'}]};
 const sent={messages:[{role:'user',timestamp:1,content:'[REDACTED]'},{role:'user',timestamp:2,content:'[REDACTED]'}]};
 const worker=structuredClone(sent),lineage=trackMutation(worker);worker.messages.reverse();worker.messages[0].extra='intentional';
 const restored=restoreMutation(original,sent,worker,lineage(worker));
 assert.equal(restored.messages[0].content,'secret B');assert.equal(restored.messages[1].content,'secret A');assert.equal(restored.messages[0].extra,'intentional');
 const unrelated=restoreMutation(original,sent,{messages:[{role:'user',timestamp:3,content:'[REDACTED]'}]});
 assert.equal(unrelated.messages[0].content,'[REDACTED]');
});

test('torn final JSONL append recovers complete ancestry and retains an exact backup; middle corruption is refused',async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-tail-audit-'));try{
  const path=join(root,'session.jsonl'),prefix=JSON.stringify({type:'session',version:3,id:'s'})+'\n'+JSON.stringify({type:'custom',id:'a',parentId:null,customType:'fixture',data:{}})+'\n';
  const torn=prefix+'{"type":"message","id":"b"';await writeFile(path,torn);const recovery=await repairSessionTail(path);
  assert.equal(await readFile(path,'utf8'),prefix);assert.equal(await readFile(recovery.backup,'utf8'),torn);assert.equal(await repairSessionTail(path),undefined);
  await writeFile(path,prefix+'broken\n{"unfinished"');await assert.rejects(repairSessionTail(path));assert.equal(await readFile(path,'utf8'),prefix+'broken\n{"unfinished"');
 }finally{await rm(root,{recursive:true,force:true});}
});

test('oversized summaries include every ordered source segment and never send an oversized request',{timeout:5000},async()=>{
 const source='START '+Array.from({length:6000},(_,i)=>`fact-${i} `).join('')+' END',seen=[];
 const model={contextWindow:8192,maxTokens:2048};
 const response=await streamSummary(async(_model,context)=>{
  assert.ok(estimateContextTokens(context).tokens<model.contextWindow);
  const text=context.messages.at(-1).content[0].text;seen.push(text);
  return {result:async()=>({...assistant([{type:'text',text:'Complete concise summary'}]),stopReason:'stop'})};
 },model,{messages:[{role:'user',content:[{type:'text',text:`<conversation>${source}</conversation>\nKeep all decisions.`}],timestamp:1}]},{maxTokens:1024});
 assert.equal((await response.result()).stopReason,'stop');
 const chunks=seen.filter(text=>text.startsWith('<excerpt'));
 assert.ok(chunks.length>1);assert.match(chunks[0],/START/);assert.match(chunks.at(-1),/END/);
 const ranges=chunks.map(text=>[...text.match(/start="(\d+)" end="(\d+)"/)].slice(1).map(Number));
 assert.equal(ranges[0][0],0);for(let i=1;i<ranges.length;i++)assert.equal(ranges[i][0],ranges[i-1][1]);assert.equal(ranges.at(-1)[1],source.length);
});

test('reused provider tool IDs create distinct cards in the same run',()=>{
 const events=[],transcript=new AgentTranscript('run',[],(type,data)=>events.push({type,data}));
 for(let i=0;i<2;i++){const message=assistant([{type:'toolCall',id:'reused',name:'write',arguments:{path:`${i}.txt`}}],i+1);transcript.observe({type:'message_start',message});transcript.observe({type:'message_end',message});}
 const calls=events.filter(event=>event.type==='tool_prepare');assert.equal(calls.length,2);assert.notEqual(calls[0].data.id,calls[1].data.id);
});

test('branch preparation carries the oldest and newest source entries into a long-branch summary',async()=>{
 const extension=summaryPreparation({rows:async()=>[{id:'file',name:'report.docx'}]},'task');
 const entries=Array.from({length:20},(_,i)=>({type:'message',id:`e${i}`,parentId:i?`e${i-1}`:null,timestamp:new Date().toISOString(),message:{role:'user',content:`ENTRY_${i} `+'x'.repeat(4000),timestamp:i}}));
 const event={preparation:{userWantsSummary:true,entriesToSummarize:entries}};
 await extension.handlers.get('session_before_tree')[0](event,{model:{contextWindow:8192}});
 assert.equal(event.preparation.entriesToSummarize.length,1);const prepared=event.preparation.entriesToSummarize[0];
 assert.match(prepared.summary,/ENTRY_0 /);assert.match(prepared.summary,/ENTRY_19 /);assert.equal(prepared.details.sourceEntries,20);assert.equal(entries[0].type,'message');
});

test('manual maintenance borrows the actual idle SDK and preserves plugin closures and resource metadata',async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-maintenance-audit-')),pool=new AgentSessions();try{
  const runtime=await createModelRuntime({provider:'openai-completions',model:'fixture',baseUrl:'http://127.0.0.1:1/v1',apiKey:'fixture'},root,4096);
  let starts=0;const extension={path:'fixture',resolvedPath:'fixture',handlers:new Map([['session_start',[async()=>{starts++;}]]]),tools:new Map(),commands:new Map(),flags:new Map(),shortcuts:new Map(),messageRenderers:new Map()};
  const loader={getExtensions:()=>({extensions:[extension],errors:[],runtime:createExtensionRuntime()}),getSkills:()=>({skills:[],diagnostics:[]}),getPrompts:()=>({prompts:[],diagnostics:[]}),getThemes:()=>({themes:[],diagnostics:[]}),getAgentsFiles:()=>({agentsFiles:[]}),getSystemPrompt:()=> 'Original prompt',getSystemPromptSource:()=>undefined,getAppendSystemPrompt:()=>[],getAppendSystemPromptSources:()=>[],extendResources(){},async reload(){}};
  const manager=SessionManager.create(root,root),lease=await pool.acquire('task',{owner:'owner'},{cwd:root,agentDir:root,sessionManager:manager,modelRuntime:runtime,model:runtime.getModel('zelos','fixture'),settingsManager:SettingsManager.inMemory({cacheWarming:'off'}),resourceLoader:loader,noTools:'all'});
  await lease.bind({mode:'json'});manager.appendMessage({role:'user',content:'hello',timestamp:1});manager.appendMessage(assistant([{type:'text',text:'reply'}]));await lease.release();
  const original=await readFile(manager.getSessionFile()),stage=join(root,'stage.jsonl');await copyFile(manager.getSessionFile(),stage);
  const staged=SessionManager.open(stage,root),borrowed=await pool.borrowMaintenance('task',staged);
  assert.equal(borrowed.session,lease.session);assert.equal(borrowed.session.extensionRunner.createContext().sessionManager,staged);assert.equal(starts,1);
  staged.appendCustomEntry('maintenance-fixture',{completed:true});await borrowed.release(false);
  assert.deepEqual(await readFile(manager.getSessionFile()),original);assert.equal(lease.session.sessionManager,manager);assert.equal(starts,1);
 }finally{await pool.close();await rm(root,{recursive:true,force:true});}
});

test('real worker reenters model selection and completes void compaction callbacks with production redaction',{timeout:15000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-worker-reentry-'));let worker,session;
 try{
  const pkg=join(root,'plugin');await mkdir(pkg);await writeFile(join(pkg,'package.json'),JSON.stringify({name:'fixture',version:'1.0.0',type:'module',pi:{extensions:['index.mjs']}}));
  await writeFile(join(pkg,'index.mjs'),`export default pi=>{
   pi.registerTool({name:'prepared',label:'Prepared',description:'Original',promptGuidelines:['Loadout ready'],parameters:{type:'object',properties:{value:{type:'number'}}},prepareArguments:args=>({...args,value:args.value+1}),
    prepareLoadout:loadout=>({descriptions:{prepared:[...loadout.getPromptGuidelines('prepared'),...loadout.getPromptGuidelines('missing')].join(' ')}}),execute:async()=>({content:[],details:{}})});
   pi.registerTool({name:'broken_loadout',label:'Broken',description:'Broken fixture',parameters:{type:'object',properties:{}},prepareLoadout:()=>{throw Error('LOADOUT_FAILURE');},execute:async()=>({content:[],details:{}})});
   pi.on('model_select',()=>{pi.setThinkingLevel('low');});
   pi.on('context',event=>{event.messages.reverse();});
   pi.on('session_before_compact',()=>{pi.appendEntry('compaction-hook',{reentered:true});});
   pi.registerCommand('choose',{handler:async()=>{await pi.setModel({provider:'zelos',id:'second'});}});
   pi.registerCommand('maintain',{handler:async(_,ctx)=>{ctx.compact({onComplete:()=>pi.appendEntry('compaction-callback',{done:true})});}});
  };`);
  await writeFile(join(root,'settings.json'),JSON.stringify({packages:[pkg]}));worker=PluginProcess.local(root);
  const runtime=await createModelRuntime({provider:'openai-completions',model:'fixture',modelIds:['fixture','second'],baseUrl:'http://127.0.0.1:1/v1',apiKey:'private-secret'},join(root,'models'),4096);
  // This regression exercises 140 preparations and reentry with its two models.
  // Large catalog/attachment transport has a separate real 40 MiB round-trip.
  for(const provider of runtime.getProviders())if(provider.id!=='zelos')runtime.registerNativeProvider({...provider,getModels:()=>[],getAllModels:()=>[]});
  const catalog=await worker.request({type:'load',cwd:root,packages:[{directory:root}]});assert.deepEqual(catalog.errors,[]);
  let commits=0;
  const extensions=pluginExtensions(catalog,worker.request,{runtime,session:()=>session,signal:new AbortController().signal,wrap:tool=>tool,sanitize:value=>redactModelValue(value,['private-secret']),refresh(){},selectionChanged:async()=>{commits++;}});
  const loader={getExtensions:()=>({extensions,errors:[],runtime:createExtensionRuntime()}),getSkills:()=>({skills:[],diagnostics:[]}),getPrompts:()=>({prompts:[],diagnostics:[]}),getThemes:()=>({themes:[],diagnostics:[]}),getAgentsFiles:()=>({agentsFiles:[]}),getSystemPrompt:()=>'',getSystemPromptSource:()=>undefined,getAppendSystemPrompt:()=>[],getAppendSystemPromptSources:()=>[],extendResources(){},async reload(){}};
  ({session}=await createAgentSession({cwd:root,agentDir:root,sessionManager:SessionManager.inMemory(root),modelRuntime:runtime,model:runtime.getModel('zelos','fixture'),settingsManager:SettingsManager.inMemory({cacheWarming:'off'}),resourceLoader:loader,noTools:'builtin'}));
  session.compact=async()=>{await session.extensionRunner.emit({type:'session_before_compact',signal:new AbortController().signal});return {summary:'done',firstKeptEntryId:'x',tokensBefore:10};};
  const hookErrors=[];await session.bindExtensions({mode:'json',onError:error=>hookErrors.push(error)});
  session.setActiveToolsByName(['prepared','broken_loadout']);await extensions[0].handlers.get('before_agent_start')[0]({},session.extensionRunner.createContext());
  const argumentsBatch=Array.from({length:140},(_,value)=>({type:'toolCall',id:'arg-'+value,name:'prepared',arguments:{value}}));
  await session.extensionRunner.emit({type:'message_end',message:assistant(argumentsBatch)});
  const preparedTool=extensions.flatMap(extension=>[...extension.tools.values()]).find(tool=>tool.definition.name==='prepared').definition;
  assert.equal(preparedTool.prepareArguments({value:0}).value,1);assert.equal(preparedTool.prepareArguments({value:139}).value,140);
  assert.equal(preparedTool.prepareLoadout()?.descriptions.prepared,'Loadout ready',JSON.stringify({errors:hookErrors,active:session.getActiveToolNames()}));
  await session.prompt('/choose');assert.equal(session.model.id,'second');assert.equal(session.thinkingLevel,'low');assert.equal(commits,1);
  const messages=[{role:'user',content:'one private-secret',timestamp:1},{role:'user',content:'two private-secret',timestamp:2}];
  const result=await session.extensionRunner.emitContext(messages);assert.equal(result[0].content,'two private-secret');assert.equal(result[1].content,'one private-secret');
  await session.prompt('/maintain');for(let i=0;i<100&&!session.sessionManager.getEntries().some(entry=>entry.customType==='compaction-callback');i++)await delay(10);
  assert.equal(session.sessionManager.getEntries().filter(entry=>entry.customType==='compaction-hook').length,1);
  assert.equal(session.sessionManager.getEntries().filter(entry=>entry.customType==='compaction-callback').length,1);
 }finally{session?.dispose();await worker?.close();await rm(root,{recursive:true,force:true});}
});
