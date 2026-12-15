import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAgentSession,createExtensionRuntime,SessionManager,SettingsManager} from '@earendil-works/pi-coding-agent';
import {createModelRuntime} from '../dist/model-runtime.js';
import {PluginProcess} from '../dist/plugin-process.js';
import {pluginExtensions} from '../dist/plugin-bridge.js';
import {presentPluginMessage} from '../dist/plugin-presentation.js';
import {extensionUI} from '../dist/agent-extension-ui.js';
import {redactModelValue} from '../dist/model-headers.js';
import {AgentTranscript} from '../dist/agent-transcript.js';
import {sessionEventBus} from '../dist/plugin-events.js';
import {ExtensionHost} from '../dist/extension-host.js';
import {setTimeout as delay} from 'node:timers/promises';

test('portable UI, Markdown, cards and tool renderers cross the actual worker boundary',{timeout:20000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-presentation-')),pkg=join(root,'package');await mkdir(pkg);
 await writeFile(join(root,'settings.json'),JSON.stringify({packages:[pkg]}));
 await writeFile(join(pkg,'package.json'),JSON.stringify({name:'presentation',version:'1.0.0',type:'module',pi:{extensions:['index.ts']}}));
 await writeFile(join(pkg,'index.ts'),`export default pi=>{
  pi.registerMarkdownTransformer((text,ctx)=>text+' '+ctx.messageType+(ctx.isStreaming?' streaming':' final')+(ctx.availableWidth===44?' width44':''));
  pi.registerMessageRenderer('card',(message,options,theme)=>({render:()=>[theme.fg('accent',options.expanded?'expanded '+message.details.value:'short')]}));
  pi.registerEntryRenderer('entry',entry=>({render:()=>['entry '+entry.data.value]}));
  pi.registerShortcut('ctrl+shift+j',{description:'Fixture shortcut',handler:ctx=>ctx.ui.notify('Shortcut invoked')});
  pi.on('session_start',(_event,ctx)=>ctx.ui.addAutocompleteProvider(base=>({triggerCharacters:['#'],getSuggestions:async(lines,row,col,options)=>{
   if(lines[row].slice(0,col).endsWith('#中'))return {items:[{value:'中国',label:'中国'}],prefix:'#中'};
   if(lines[row]==='cancel')await new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));
   return base.getSuggestions(lines,row,col,options);
  },applyCompletion:(...args)=>base.applyCompletion(...args)})));
  pi.events.on('host:response',data=>pi.appendEntry('event-result',data));
  pi.registerCommand('events-fixture',{handler:()=>pi.events.emit('worker:request',{n:41})});
  pi.registerCommand('bad-event',{handler:()=>pi.events.emit('worker:request',{callback:()=>{}})});
  pi.registerTool({name:'visual_tool',label:'Visual',description:'Fixture',parameters:{type:'object',properties:{}},renderShell:'self',renderCall:(args,theme,ctx)=>{ctx.state.prefix='call '+args.value;return {render:()=>[ctx.state.prefix]};},renderResult:(result,options,theme,ctx)=>({render:()=>[ctx.state.prefix+' '+(options.expanded?'full':'short')+' '+result.content[0].text]}),execute:async()=>({content:[{type:'text',text:'result'}]})});
  pi.registerTool({name:'stateful_tool',label:'Stateful',description:'Streaming fixture',parameters:{type:'object',properties:{}},renderCall:(_args,_theme,ctx)=>{ctx.state.count=(ctx.state.count||0)+1;return {render:width=>['frame '+ctx.state.count+' width '+width]};},renderResult:(_result,options,_theme,ctx)=>{const previous=ctx.lastComponent?.n||0;return {n:previous+1,render:()=>['result '+(previous+1)+' partial '+options.isPartial]};},execute:async()=>({content:[]})});
  pi.registerCommand('ui-fixture',{handler:async(_args,ctx)=>{ctx.ui.setWorkingMessage('Rendering');ctx.ui.setWorkingVisible(false);ctx.ui.setWorkingIndicator({frames:['a','b'],intervalMs:90});ctx.ui.setHiddenThinkingLabel('Hidden');ctx.ui.setTitle('Fixture');ctx.ui.setToolsExpanded(true);ctx.ui.setWidget('widget',()=>({render:()=>['Widget']}),{placement:'belowEditor'});pi.appendEntry('entry',{value:42});return {expanded:ctx.ui.getToolsExpanded(),themes:ctx.ui.getAllThemes().map(theme=>theme.name),theme:ctx.ui.setTheme('dark')};}});
 }`);
 const worker=PluginProcess.local(root),controller=new AbortController(),events=[],editor=new ExtensionHost();let session;
 try{
  const runtime=await createModelRuntime({provider:'openai-completions',model:'base',baseUrl:'http://127.0.0.1:1/v1',apiKey:'fixture'},join(root,'runtime'),4096);
  const catalog=await worker.request({type:'load',cwd:root,packages:[{directory:root}]});assert.deepEqual(catalog.errors,[]);
  const extensions=pluginExtensions(catalog,worker.request,{session:()=>session,signal:controller.signal,wrap:value=>value,sanitize:value=>redactModelValue(value,[]),refresh(){}});
  const resources={getExtensions:()=>({extensions,errors:[],runtime:createExtensionRuntime()}),getSkills:()=>({skills:[],diagnostics:[]}),getPrompts:()=>({prompts:[],diagnostics:[]}),getThemes:()=>({themes:[],diagnostics:[]}),getAgentsFiles:()=>({agentsFiles:[]}),getSystemPrompt:()=>'',getSystemPromptSource:()=>undefined,getAppendSystemPrompt:()=>[],getAppendSystemPromptSources:()=>[],extendResources(){},async reload(){}};
  ({session}=await createAgentSession({cwd:root,agentDir:root,modelRuntime:runtime,model:runtime.getModel('zelos','base'),sessionManager:SessionManager.inMemory(root),resourceLoader:resources,settingsManager:SettingsManager.inMemory({cacheWarming:'off'}),noTools:'all',tools:[]}));
  editor.bind('task',session.extensionRunner,()=>session.extensionRunner.getRegisteredCommands());
  const ui=extensionUI(session.extensionRunner.getUIContext(),{},controller.signal,(type,data)=>events.push({type,data}),text=>text,{host:editor,taskId:'task'});
  await session.bindExtensions({mode:'rpc',uiContext:ui});
  assert.deepEqual((await editor.complete('task','说明\n#中 后文',5,controller.signal)).items[0],{text:'说明\n中国 后文',caret:5,label:'中国',description:''});
  const slash=await editor.complete('task','/ui-',4,controller.signal);assert.ok(slash.items.some(item=>item.text==='/ui-fixture '));
  const cancel=new AbortController(),pending=editor.complete('task','cancel',6,cancel.signal);await delay(30);cancel.abort(Error('cancelled'));await assert.rejects(pending,/cancelled/);
  const shortcut=editor.catalog('task').commands.find(command=>command.shortcut==='ctrl+shift+j');assert.ok(shortcut);await session.extensionRunner.getCommand(shortcut.name).handler('',session.extensionRunner.createContext());assert.ok(events.some(event=>event.data.message==='Shortcut invoked'));
  const bus=sessionEventBus(session);let calls=0;bus.on('worker:request',data=>{calls++;bus.emit('host:response',{n:data.n+1});});
  assert.throws(()=>bus.emit('host:response',{fn:()=>{}}),/JSON/);
  await assert.rejects(session.extensionRunner.getCommand('bad-event').handler('',session.extensionRunner.createContext()),/JSON/);assert.equal(calls,0);
  await session.extensionRunner.getCommand('events-fixture').handler('',session.extensionRunner.createContext());
  for(let i=0;i<100&&!session.sessionManager.getEntries().some(entry=>entry.customType==='event-result');i++)await delay(10);
  assert.equal(calls,1);assert.equal(session.sessionManager.getEntries().find(entry=>entry.customType==='event-result').data.n,42);
  const result=await session.extensionRunner.getCommand('ui-fixture').handler('',session.extensionRunner.createContext());assert.equal(result.expanded,true);assert.deepEqual(result.themes,['light','dark']);assert.equal(result.theme.success,false);
  assert.equal(events.find(event=>event.data.key==='workingVisible').data.value,false);assert.deepEqual(events.find(event=>event.data.key==='workingIndicator').data.value,{frames:['a','b'],interval:90});
  assert.equal(events.find(event=>event.data.key==='widget').data.placement,'belowEditor');assert.ok(events.some(event=>event.data.content?.[0]==='entry 42'));
  const streaming=await presentPluginMessage(session,{role:'assistant',content:[{type:'text',text:'hello'},{type:'thinking',redacted:true,thinking:'private'}]},true);assert.equal(streaming.blocks[0].text,'hello assistant streaming');assert.equal(streaming.blocks.length,1);
  const card=await presentPluginMessage(session,{role:'custom',customType:'card',content:'hello',details:{value:42}},false);assert.equal(card.card.expanded,'expanded 42');assert.equal(card.blocks[0].text,'hello','default Markdown scopes exclude custom messages');assert.deepEqual(card.errors,[]);
  const tool=await presentPluginMessage(session,{role:'toolResult',id:'call',toolName:'visual_tool',args:{value:42},result:{content:[{type:'text',text:'result'}]}},false);assert.deepEqual(tool.card,{title:'call 42',text:'call 42 short result',expanded:'call 42 full result',shell:'self'});
  const user=await presentPluginMessage(session,{role:'user',content:'User text',presentationWidth:44},false);assert.equal(user.blocks[0].text,'User text user final width44');
  const frame={role:'toolResult',id:'stream-call',toolName:'stateful_tool',result:{content:[]},partial:true,presentationWidth:44};
  assert.equal((await presentPluginMessage(session,frame,true)).card.title,'frame 1 width 44');
  assert.equal((await presentPluginMessage(session,frame,true)).card.text,'result 2 partial true');
  const final=await presentPluginMessage(session,{...frame,partial:false},false);assert.equal(final.card.title,'frame 3 width 44');assert.equal(final.card.expanded,'result 3 partial false');
  assert.equal((await presentPluginMessage(session,{...frame,partial:false},false)).card.title,'frame 1 width 44','final result releases per-call renderer state');
 }finally{controller.abort();editor.onModuleDestroy();session?.dispose();await worker.close();await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});

test('image projection uses pending metadata and redaction preserves binary content',()=>{
 const data='abcSECRETdef',value=redactModelValue({content:[{type:'image',mimeType:'image/png',data},{type:'text',text:'SECRET'}]},['SECRET']);
 assert.equal(value.content[0].data,data);assert.equal(value.content[1].text,'[REDACTED]');
 const events=[],presented=[],transcript=new AgentTranscript('r',[],(type,data)=>events.push({type,data}),(message,frame)=>presented.push({message,frame}));
 transcript.observe({type:'message_end',message:{role:'custom',display:true,content:[{type:'image',mimeType:'image/png',data}]}});
 assert.deepEqual(events[0].data.blocks,[{index:0,type:'image',mimeType:'image/png',pending:true}]);assert.ok(!JSON.stringify(events).includes(data));assert.equal(presented[0].message.content[0].data,data);
});
