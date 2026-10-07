import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {createAgentSession,createExtensionRuntime,SessionManager,SettingsManager} from '@earendil-works/pi-coding-agent';
import {createModelRuntime} from '../dist/model-runtime.js';
import {PluginProcess} from '../dist/plugin-process.js';
import {pluginExtensions} from '../dist/plugin-bridge.js';
import {pluginRegistrations} from '../dist/plugin-registrations.js';

test('isolated native provider bridges login, stream callbacks, refresh, virtual routes and unregister', {timeout:20000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-provider-bridge-')),pkg=join(root,'package');await mkdir(pkg);
 await writeFile(join(root,'settings.json'),JSON.stringify({packages:[pkg]}));
 await writeFile(join(pkg,'package.json'),JSON.stringify({name:'provider-bridge',version:'1.0.0',type:'module',pi:{extensions:['index.ts']}}));
 await writeFile(join(pkg,'index.ts'),`export default function(pi){
  let catalog=[{id:'chat',provider:'isolated-provider',api:'openai-completions',baseUrl:'https://fixture.invalid',name:'Plugin chat',reasoning:true,input:['text'],contextWindow:8192,maxTokens:1024,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}}],ambient=false;
  const stream=(model,context,options={})=>{const done=(async()=>{
   if(context.messages.some(m=>m.content==='wait'))await new Promise((resolve,reject)=>{if(options.signal.aborted)reject(options.signal.reason);else options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true});});
   const payload=await options.onPayload?.({source:'worker'});await options.onResponse?.({status:200,headers:{'x-worker':'yes'}});
   return {role:'assistant',api:model.api,provider:model.provider,model:model.id,content:[{type:'text',text:JSON.stringify({payload,ambient,authenticated:options.apiKey==='own-provider-key'})}],stopReason:'stop',timestamp:Date.now(),usage:{input:2,output:3,cacheRead:0,cacheWrite:0,totalTokens:5,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}};})();done.catch(()=>{});
   return {async *[Symbol.asyncIterator](){const message=await done;yield {type:'text_delta',contentIndex:0,delta:'first',partial:message};yield {type:'done',reason:'stop',message};},result:()=>done};};
  pi.registerProvider({id:'isolated-provider',name:'Isolated provider',getModels:()=>catalog,stream,streamSimple:stream,
   auth:{apiKey:{login:async interaction=>({type:'api_key',key:await interaction.prompt({type:'secret',message:'Provider key'})}),check:async({credential,ctx})=>{ambient=!!await ctx.env('AGENT_API_KEY');return credential?{type:'api_key',source:'stored'}:undefined;},resolve:async({credential})=>credential?{auth:{apiKey:credential.key},source:'stored'}:undefined}},
   refreshModels:async ctx=>{if(ctx.allowNetwork)await ctx.publish({update:()=>{catalog=[...catalog,{...catalog[0],id:'refreshed'}];},persist:{models:[],updatedAt:Date.now()}});}
  });
  pi.registerVirtualModel({provider:'isolated-router',id:'auto',name:'Automatic',thinkingLevels:['high'],route:(request,ctx)=>({model:ctx.modelRegistry.find('isolated-provider','chat'),thinkingLevel:'high',state:{n:(request.state?.n||0)+1,reason:request.reason}})});
  pi.registerCommand('unregister-fixture',{handler:async()=>{pi.unregisterVirtualModel('isolated-router','auto');pi.unregisterProvider('isolated-provider');}});
 }`);
 const controller=new AbortController(),worker=PluginProcess.local(root);let session;
 try{
  const runtime=await createModelRuntime({provider:'openai-completions',model:'base',baseUrl:'http://127.0.0.1:1/v1',apiKey:'fixture'},join(root,'runtime'),4096);
  const catalog=await worker.request({type:'load',cwd:root,packages:[{directory:root}]});assert.deepEqual(catalog.errors,[]);
  const extensions=pluginExtensions(catalog,worker.request,{session:()=>session,signal:controller.signal,wrap:value=>value,sanitize:value=>JSON.parse(JSON.stringify(value)),refresh(){}});
  const resources={getExtensions:()=>({extensions,errors:[],runtime:createExtensionRuntime()}),getSkills:()=>({skills:[],diagnostics:[]}),getPrompts:()=>({prompts:[],diagnostics:[]}),getThemes:()=>({themes:[],diagnostics:[]}),getAgentsFiles:()=>({agentsFiles:[]}),getSystemPrompt:()=>'',getSystemPromptSource:()=>undefined,getAppendSystemPrompt:()=>[],getAppendSystemPromptSources:()=>[],extendResources(){},async reload(){}};
  ({session}=await createAgentSession({cwd:root,agentDir:root,modelRuntime:runtime,model:runtime.getModel('zelos','base'),sessionManager:SessionManager.inMemory(root),resourceLoader:resources,settingsManager:SettingsManager.inMemory({cacheWarming:'off'}),noTools:'all',tools:[]}));
  await session.bindExtensions({mode:'rpc'});assert.ok(runtime.getModel('isolated-provider','chat'));
  let prompts=0;await runtime.login('isolated-provider','api_key',{signal:controller.signal,notify(){},prompt:async input=>{prompts++;assert.equal(input.type,'secret');return 'own-provider-key';}});assert.equal(prompts,1);
  const model=runtime.getModel('isolated-provider','chat');let response=false;
  const stream=runtime.streamSimple(model,{messages:[{role:'user',content:'hello',timestamp:Date.now()}]},{onPayload:async value=>({...value,host:true}),onResponse:async()=>{response=true;}}),events=[];
  for await(const event of stream)events.push(event);const result=await stream.result();
  assert.equal(result.stopReason,'stop',result.errorMessage);assert.equal(response,true);assert.ok(events.some(event=>event.type==='text_delta'));
  assert.deepEqual(JSON.parse(result.content[0].text),{payload:{source:'worker',host:true},ambient:false,authenticated:true});
  const route=await runtime.resolveModel(runtime.getModel('isolated-router','auto'),[],{reason:'retry',thinkingLevel:'high',state:{n:3}});assert.equal(route.model.provider,'isolated-provider');assert.deepEqual(route.state,{n:4,reason:'retry'});
  const refresh=await runtime.refresh({providers:['isolated-provider'],allowNetwork:true});assert.equal(refresh.errors.size,0);assert.ok(runtime.getModel('isolated-provider','refreshed'));
  const cancel=new AbortController(),waiting=runtime.complete(model,{messages:[{role:'user',content:'wait',timestamp:Date.now()}]},{signal:cancel.signal});setTimeout(()=>cancel.abort(),100);const cancelled=await waiting;assert.ok(['aborted','error'].includes(cancelled.stopReason));assert.equal(worker.closed,false);
  await session.extensionRunner.getCommand('unregister-fixture').handler('',session.extensionRunner.createContext());assert.equal(runtime.getProvider('isolated-provider'),undefined);assert.equal(runtime.getModel('isolated-router','auto'),undefined);
 }finally{controller.abort();session?.dispose();await worker.close();const inside=relative(resolve(tmpdir()),resolve(root));assert.ok(inside.startsWith('zelos-provider-bridge-')&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});

test('provider publication rolls back an entire snapshot when a later registration fails',()=>{
 const providers=new Map(),routes=new Map();let reject=false;
 const registry={getProvider:id=>providers.get(id),find:()=>undefined,registerProvider:provider=>{if(reject&&provider.id==='bad')throw Error('injected publish failure');providers.set(provider.id,provider);},unregisterProvider:id=>providers.delete(id),registerVirtualModel:value=>routes.set(value.provider+'/'+value.id,value),unregisterVirtualModel:(provider,id)=>routes.delete(provider+'/'+id)};
 const bridge=pluginRegistrations({invoke:async()=>{},context:()=>({})}),provider=id=>({definition:{id,getModels:{$zelosAdapter:['getModels']}},models:[{id:'v1'}],allModels:[]});
 const before={revision:1,providers:[provider('existing')],virtual:[{definition:{provider:'router',id:'auto'}}]};bridge.sync(before,registry);const current=providers.get('existing');reject=true;
 assert.throws(()=>bridge.sync({revision:2,providers:[provider('replacement'),provider('bad')],virtual:[]},registry),/publish failure/);
 assert.deepEqual([...providers.keys()],['existing']);assert.equal(providers.get('existing'),current);assert.ok(routes.has('router/auto'));
 reject=false;bridge.sync({revision:2,providers:[provider('replacement')],virtual:[]},registry);assert.deepEqual([...providers.keys()],['replacement']);assert.equal(routes.size,0);
});
