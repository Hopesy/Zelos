import { PI_COMPATIBILITY_VERSION } from '../dist/pi/contracts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {PluginProcess} from '../dist/plugin-process.js';
import {PluginPackages} from '../dist/plugin-packages.js';
import {AgentSessions} from '../dist/agent-sessions.js';
import {createModelRuntime} from '../dist/model-runtime.js';
import {SessionManager,SettingsManager,createExtensionRuntime} from '@earendil-works/pi-coding-agent';

test('native reload validates before shutdown so failed staging leaves the old command context usable',async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-native-reload-')),pool=new AgentSessions();let lease,broken=false,staged=false,generation=1;const lifecycle=[];
 const extension=()=>({path:'fixture',resolvedPath:'fixture',handlers:new Map([['session_start',[()=>lifecycle.push('start')]],['session_shutdown',[()=>lifecycle.push('shutdown')]]]),tools:new Map(),commands:new Map([['alive',{name:'alive',description:'alive',handler:()=>generation}]]),flags:new Map(),shortcuts:new Map(),messageRenderers:new Map()});
 const loader={getExtensions:()=>({extensions:[extension()],errors:[],runtime:createExtensionRuntime()}),getSkills:()=>({skills:[],diagnostics:[]}),getPrompts:()=>({prompts:[],diagnostics:[]}),getThemes:()=>({themes:[],diagnostics:[]}),getAgentsFiles:()=>({agentsFiles:[]}),getSystemPrompt:()=>'',getAppendSystemPrompt:()=>[],extendResources(){},prepareReload:async()=>{if(broken)throw Error('Invalid staged plugin');staged=true;return async()=>{staged=false;};},reload:async()=>{assert.equal(staged,true);generation++;}};
 try{
  const runtime=await createModelRuntime({provider:'openai-completions',model:'fixture',baseUrl:'http://127.0.0.1:1/v1',apiKey:'fixture'},root,4096);
  lease=await pool.acquire('reload',{owner:'owner'}, {cwd:root,agentDir:root,modelRuntime:runtime,model:runtime.getModel('zelos','fixture'),settingsManager:SettingsManager.inMemory({}),sessionManager:SessionManager.inMemory(root),resourceLoader:loader,noTools:'builtin'});await lease.bind({mode:'rpc'});
  const session=lease.session,runner=session.extensionRunner,ctx=runner.createContext();broken=true;
  await assert.rejects(session.reload(),/Invalid staged plugin/);assert.equal(session.extensionRunner,runner);assert.deepEqual(lifecycle,['start']);assert.equal(await runner.getCommand('alive').handler('',ctx),1);
  session.setActiveToolsByName(['bash']);assert.throws(()=>session.getToolDefinition('bash').execute('unsafe',{command:'echo must-not-run'},new AbortController().signal,()=>{},ctx),/工具已停用/);
  broken=false;await session.reload();assert.equal(staged,false);assert.deepEqual(lifecycle,['start','shutdown','start']);assert.equal(await session.extensionRunner.getCommand('alive').handler('',session.extensionRunner.createContext()),2);
 }finally{await lease?.release();await pool.close();await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});

test('reload validates flags and restores the previous runtime and listeners on failure',async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-reload-')),pkg=join(root,'package');await mkdir(pkg);
 await writeFile(join(root,'settings.json'),JSON.stringify({packages:[pkg]}));
 await writeFile(join(pkg,'package.json'),JSON.stringify({name:'reload-fixture',version:'1.0.0',type:'module',pi:{extensions:['index.ts']}}));
 await writeFile(join(pkg,'index.ts'),`export default pi=>{
  pi.registerFlag('token',{type:'string',default:'private-default'});
  pi.registerFlag('enabled',{type:'boolean',default:true});
  pi.events.on('check',data=>pi.events.emit('checked',{data,token:pi.getFlag('token')}));
  pi.registerCommand('alive',{handler:(_args,ctx)=>({cwd:ctx.cwd,token:pi.getFlag('token')})});
 }`);
 const worker=PluginProcess.local(root),load={type:'load',cwd:root,packages:[{directory:root}],flags:{token:'configured-secret',enabled:true}};
 try{
  const first=await worker.request(load);assert.equal(first.compatibility.sdkVersion,PI_COMPATIBILITY_VERSION);assert.equal(first.compatibility.target,'desktop');
  assert.equal(JSON.stringify(first.compatibility).includes('secret'),false);assert.equal(JSON.stringify(first.compatibility).includes('private-default'),false);
  await assert.rejects(worker.request({...load,cloud:true,cwd:pkg,flags:{token:'replacement',enabled:'incorrect'}}),/enabled.*boolean/);
  assert.deepEqual(await worker.request({type:'command',extension:0,name:'alive',args:'',snapshot:{sessionId:'stable'}}),{cwd:root,token:'configured-secret'});
  const calls=[],host=async call=>calls.push(call);
  await worker.request({type:'eventbus',channel:'check',value:1,snapshot:{sessionId:'stable'}},undefined,host);
  assert.equal(calls.filter(call=>call.method==='events.emit').length,1);assert.equal(calls[0].args[1].token,'configured-secret');
  await worker.request({...load,flags:{token:'reloaded',enabled:false}});
  calls.length=0;await worker.request({type:'eventbus',channel:'check',value:2,snapshot:{sessionId:'new'}},undefined,host);
  assert.equal(calls.filter(call=>call.method==='events.emit').length,1);assert.equal(calls[0].args[1].token,'reloaded');
  await assert.rejects(worker.request({...load,packages:[{directory:join(root,'missing')}]}),/ENOENT/);
  assert.equal((await worker.request({type:'command',extension:0,name:'alive',args:'',snapshot:{sessionId:'new'}})).token,'reloaded');
 }finally{await worker.close();await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});

test('changing host flags stages a replacement and preserves the active worker when validation fails',async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-host-reload-')),pkg=join(root,'package');await mkdir(pkg);
 await writeFile(join(root,'settings.json'),JSON.stringify({packages:[pkg]}));await writeFile(join(pkg,'package.json'),JSON.stringify({name:'host-reload',version:'1',type:'module',pi:{extensions:['index.ts']}}));
 await writeFile(join(pkg,'index.ts'),`export default pi=>{pi.registerFlag('enabled',{type:'boolean'});pi.registerCommand('alive',{handler:()=>pi.getFlag('enabled')});};`);
 const workers=new Map(),closed=[],devices={call:async(_owner,input,signal)=>{
  const {sessionId,message}=input.args;if(input.tool==='plugin_poll')return [];
  if(input.tool==='plugin_close'){closed.push(sessionId);await workers.get(sessionId)?.close();workers.delete(sessionId);return;}
  assert.equal(input.tool,'plugin_rpc');let worker=workers.get(sessionId);if(!worker){worker=PluginProcess.local(root);workers.set(sessionId,worker);}return worker.request(message.type==='load'?{...message,cwd:root,packages:[{directory:root}]}:message,signal);
 }};
 const service=new PluginPackages({one:async()=>({execution_target:'desktop'}),query:async()=>({rows:[]})},{dataDir:root},{},devices),task={id:'task',owner_id:'owner',workspace_id:'workspace'},packages=[{id:'fixture',revision:'stable'}],signal=new AbortController().signal;let old,next;
 try{
  old=await service.prepare(task,packages,signal,false,{enabled:true});old.commit();const first=service.sessions.get(task.id);
  await assert.rejects(service.prepare(task,packages,signal,false,{enabled:'invalid'}),/boolean/);
  assert.equal(service.sessions.get(task.id),first);assert.equal(closed.length,1);assert.equal(await old.request({type:'command',extension:0,name:'alive'}),true);
  next=await service.prepare(task,packages,signal,false,{enabled:false});next.commit();assert.notEqual(service.sessions.get(task.id),first);assert.equal(closed.length,2);
  await old.release();assert.equal(await next.request({type:'command',extension:0,name:'alive'}),false);assert.equal(workers.size,1);
 }finally{await next?.release();await old?.release();await service.onModuleDestroy();for(const worker of workers.values())await worker.close();await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
