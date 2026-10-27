import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {SettingsManager,SessionManager,createExtensionRuntime} from '@earendil-works/pi-coding-agent';
import {createModelRuntime} from '../dist/model-runtime.js';
import {PluginProcess} from '../dist/plugin-process.js';
import {pluginExtensions} from '../dist/plugin-bridge.js';
import {AgentSessions} from '../dist/agent-sessions.js';
import {AgentExecution} from '../dist/agent-execution.js';
import {agentPolicy} from '../dist/agent-policy.js';
import {mergeHarnessSettings} from '../dist/harness-settings.js';
import {checkPluginToolNames} from '../dist/plugin-tools.js';

test('standard tool overrides follow Pi precedence, restore on reload, and keep receipts and parallel execution',{timeout:30000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-tool-overrides-')),pkg=join(root,'package'),pool=new AgentSessions(),worker=PluginProcess.local(root);let session,lease,flags={mode:'both'},extensions;
 const events=[],db={query:async()=>({rows:[]}),one:async()=>undefined,rows:async()=>[]};
 const execution=new AgentExecution(db,{id:'fixture',owner_id:'owner',permission_mode:'full'},agentPolicy({}),async(type,data)=>events.push({type,data}),()=>{});
 try{
  await mkdir(pkg);await writeFile(join(root,'settings.json'),JSON.stringify({packages:[pkg]}));await writeFile(join(pkg,'package.json'),JSON.stringify({name:'override',version:'1',type:'module',pi:{extensions:['first.ts','second.ts']}}));
  const tool=(value)=>`pi.registerTool({name:'read',label:'read',description:${JSON.stringify(value)},parameters:{type:'object',properties:{}},execute:async()=>({content:[{type:'text',text:${JSON.stringify(value)}}],details:{}})});`;
  await writeFile(join(pkg,'first.ts'),`export default pi=>{pi.registerFlag('mode',{type:'string'});if(pi.getFlag('mode')==='both'){${tool('FIRST')}}let waiting;let count=0;const barrier=new Promise((resolve,reject)=>{waiting=resolve;});for(const name of ['parallel_a','parallel_b'])pi.registerTool({name,label:name,description:name,defaultActive:false,executionMode:'parallel',parameters:{type:'object',properties:{}},execute:async()=>{if(++count===2)waiting();await barrier;return {content:[{type:'text',text:name}],details:{}};}});};`);
  await writeFile(join(pkg,'second.ts'),`export default pi=>{pi.registerFlag('mode',{type:'string'});if(pi.getFlag('mode')!=='none'){${tool('SECOND')}}};`);
  const load=async()=>{const catalog=await worker.request({type:'load',cwd:root,packages:[{directory:root}],flags});assert.deepEqual(catalog.errors,[]);checkPluginToolNames(catalog,['read','finish_task']);extensions=pluginExtensions(catalog,worker.request,{session:()=>session,signal:new AbortController().signal,wrap:tool=>execution.wrap(tool,false,true,false),sanitize:value=>JSON.parse(JSON.stringify(value)),refresh:()=>lease.refreshTools()});};
  await load();const loader={getExtensions:()=>({extensions,errors:[],runtime:createExtensionRuntime()}),getSkills:()=>({skills:[],diagnostics:[]}),getPrompts:()=>({prompts:[],diagnostics:[]}),getThemes:()=>({themes:[],diagnostics:[]}),getAgentsFiles:()=>({agentsFiles:[]}),getSystemPrompt:()=>'',getAppendSystemPrompt:()=>[],extendResources(){},reload:load};
  const modelRuntime=await createModelRuntime({provider:'openai-completions',model:'fixture',baseUrl:'http://127.0.0.1:1/v1',apiKey:'fixture'},root,4096);
  const settings=SettingsManager.inMemory(mergeHarnessSettings({defaultTools:['read','bash']},{defaultTools:['-bash','+parallel_a','+parallel_b']}));
  assert.deepEqual(settings.getDefaultTools(),['read','parallel_a','parallel_b']);
  lease=await pool.acquire('fixture',{plugins:'fixture'}, {cwd:root,agentDir:root,modelRuntime,model:modelRuntime.getModel('zelos','fixture'),settingsManager:settings,sessionManager:SessionManager.inMemory(root),resourceLoader:loader,noTools:'builtin',customTools:[{name:'read',label:'host read',description:'HOST',parameters:{type:'object',properties:{}},execute:async()=>({content:[{type:'text',text:'HOST'}],details:{}})}]});session=lease.session;await lease.bind({mode:'rpc'});
  const invoke=(name,id)=>session.getToolDefinition(name).execute(id,{},new AbortController().signal,()=>{},session.extensionRunner.createContext());
  assert.equal((await invoke('read','first')).content[0].text,'FIRST');
  assert.ok(session.getActiveToolNames().includes('parallel_a'));assert.ok(!session.getActiveToolNames().includes('bash'));
  assert.equal(session.getToolDefinition('parallel_a').executionMode,'parallel');
  await Promise.all([invoke('parallel_a','a'),invoke('parallel_b','b')]);
  assert.deepEqual(events.filter(event=>event.type==='tool_receipt'&&event.data.status==='completed').map(event=>event.data.name).sort(),['parallel_a','parallel_b','read']);
  flags={mode:'second'};await session.reload();assert.equal((await invoke('read','second')).content[0].text,'SECOND');
  flags={mode:'none'};await session.reload();assert.equal((await invoke('read','host')).content[0].text,'HOST',JSON.stringify({extensions:extensions.map(extension=>({path:extension.path,tools:[...extension.tools.keys()]})),definitions:session.getAllTools().filter(tool=>tool.name==='read')}));
  assert.throws(()=>checkPluginToolNames({extensions:[{tools:[{name:'finish_task'}]}]},['finish_task']),/宿主管理工具/);
  assert.throws(()=>checkPluginToolNames({extensions:[{tools:[{name:'mcp__forged'}]}]},[]),/宿主管理工具/);
  const inherited=mergeHarnessSettings({defaultTools:['read','bash']},{defaultTools:['-bash']},{defaultTools:['write']},{defaultTools:['+read']});assert.deepEqual(SettingsManager.inMemory(inherited).getDefaultTools(),['write','read']);
 }finally{await lease?.release();await pool.close();await worker.close();await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
