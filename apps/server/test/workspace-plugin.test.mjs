import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {PluginProcess} from '../dist/plugin-process.js';import {pluginExtensions} from '../dist/plugin-bridge.js';
import {WorkspaceViews,bindWorkspaceViews} from '../dist/workspace-views.js';import {AgentSessions} from '../dist/agent-sessions.js';
import {createModelRuntime} from '../dist/model-runtime.js';
import {SessionManager,SettingsManager,createExtensionRuntime} from '@earendil-works/pi-coding-agent';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {answerTitleRequest} from './helpers/model-title-fixture.mjs';

test('real Pi extension tool declares and reveals a host view through the isolated worker event bus',async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-workspace-plugin-')),pkg=join(root,'package'),pool=new AgentSessions();await mkdir(pkg);
 await writeFile(join(root,'settings.json'),JSON.stringify({packages:[pkg]}));
 await writeFile(join(pkg,'package.json'),JSON.stringify({name:'workspace-fixture',version:'1.0.0',type:'module',pi:{extensions:['index.ts']}}));
 await writeFile(join(pkg,'index.ts'),`export default pi=>{
 const pending=new Map();let id=0;pi.events.on('zelos.workspace.response',reply=>{pending.get(reply.requestId)?.(reply);pending.delete(reply.requestId);});
 const request=value=>new Promise(resolve=>{const requestId='r'+(++id);pending.set(requestId,resolve);pi.events.emit('zelos.workspace.request',{version:1,requestId,...value});});
 pi.on('session_start',async()=>{const reply=await request({action:'register',viewId:'report',title:'插件报告',renderer:'file'});if(reply.status!=='accepted')throw Error(reply.error);});
 pi.registerTool({name:'show_fixture',label:'报告',description:'展示测试报告',parameters:{type:'object',properties:{}},execute:async()=>({content:[{type:'text',text:JSON.stringify(await request({action:'reveal',viewId:'report',resource:{fileId:'verified-file'}}))}],details:{}})});
 }`);
 const worker=PluginProcess.local(root),events=[],controller=new AbortController();let session,lease;
 try{
  const catalog=await worker.request({type:'load',cwd:root,packages:[{directory:root}]});
  const hostOptions={taskId:'task',runId:()=> 'run',signal:controller.signal,emit:async(type,data)=>events.push({type,data}),authorize:async(renderer,resource)=>assert.equal(resource.fileId,'verified-file')};
  let host=new WorkspaceViews(hostOptions);
  const createExtensions=()=>pluginExtensions(catalog,worker.request.bind(worker),{session:()=>session,signal:controller.signal,wrap:tool=>tool,sanitize:value=>value,refresh:()=>{},workspace:{start:g=>host.start(g),request:(owner,g,value)=>host.request(owner,g,value),dispose:g=>host.dispose(g)}});
  let extensions=createExtensions();
  const loader={getExtensions:()=>({extensions,errors:[],runtime:createExtensionRuntime()}),getSkills:()=>({skills:[],diagnostics:[]}),getPrompts:()=>({prompts:[],diagnostics:[]}),getThemes:()=>({themes:[],diagnostics:[]}),getAgentsFiles:()=>[],getSystemPrompt:()=>'',getAppendSystemPrompt:()=>[],extendResources(){},async reload(){}};
  const runtime=await createModelRuntime({provider:'openai-completions',model:'fixture',baseUrl:'http://127.0.0.1:1/v1',apiKey:'fixture'},root,4096);
  const options={cwd:root,agentDir:root,modelRuntime:runtime,model:runtime.getModel('zelos','fixture'),settingsManager:SettingsManager.inMemory(),sessionManager:SessionManager.inMemory(root),resourceLoader:loader,noTools:'builtin'};
  lease=await pool.acquire('task',{owner:'owner'},options);session=lease.session;host=bindWorkspaceViews(session,host);
  const errors=[];await lease.bind({mode:'rpc',onError:error=>errors.push(error)});assert.deepEqual(errors,[]);assert.equal(host.catalog().length,1);
  const result=await session.getToolDefinition('show_fixture').execute('call',{},controller.signal,()=>{},session.extensionRunner.createContext());
  const receipt=JSON.parse(result.content[0].text);assert.equal(receipt.status,'accepted');assert.equal(receipt.presentation,'requested');
  assert.equal(events.filter(event=>event.type==='workspace_present').length,1);assert.equal(events.at(-1).data.taskId,'task');
  const firstSession=session;await lease.release();extensions=createExtensions();
  lease=await pool.acquire('task',{owner:'owner'},options);session=lease.session;assert.equal(session,firstSession);
  host=bindWorkspaceViews(session,new WorkspaceViews({...hostOptions,runId:()=> 'second-run'}));await lease.bind({mode:'rpc',onError:error=>errors.push(error)});
  await session.extensionRunner.emitBeforeAgentStart({messageType:'user',prompt:'continue'},{cwd:root});
  const next=await session.getToolDefinition('show_fixture').execute('next-call',{},controller.signal,()=>{},session.extensionRunner.createContext());
  assert.equal(JSON.parse(next.content[0].text).status,'accepted');assert.deepEqual(errors,[]);
  assert.equal(host.catalog().length,1);assert.equal(events.filter(event=>event.type==='workspace_present').length,2);assert.equal(events.at(-1).data.runId,'second-run');
 }finally{await lease?.release();await pool.close();await worker.close();await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});

test('local task API persists authorized plugin views across two actual Agent runs', {timeout:70000}, async t=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-workspace-host-'));
 const requests=[];let round=1,step=0,fileId,foreignId,app,worker,catalog,loads=0,cookie='',resourceDiagnostics=[];
 const model=createServer(async(req,res)=>{
  try{
   let raw='';for await(const chunk of req)raw+=chunk;const input=JSON.parse(raw);
   if(answerTitleRequest(input,res))return;requests.push(input);
   const next=[['workspace_show',{fileId:foreignId}],['workspace_show',{fileId}],['finish_task',{outcome:'completed',summary:'Workspace run '+round,checks:[{label:'view receipt',passed:true,evidence:'Authorized view accepted'}]}]][step++];
   const delta=next?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name:next[0],arguments:JSON.stringify(next[1])}}]}:{role:'assistant',content:'Workspace run '+round+' complete'};
   res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:next?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n');
  }catch(error){res.writeHead(500);res.end(String(error));}
 });
 await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
 const env={DATA_DIR:directory,ZELOS_HOME:directory,HOME:directory,USERPROFILE:directory,DATABASE_URL:'',NODE_ENV:'test',ZELOS_LAUNCHER:'1',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'workspace-fixture-only',AGENT_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`};
 const previous=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));Object.assign(process.env,env);
 try{
  const {createApp}=await import('../dist/app.js'),{PluginPackages}=await import('../dist/plugin-packages.js'),{FilesService}=await import('../dist/files.js');
  const {SandboxService}=await import('../dist/sandbox.js'),{WorkspacesService}=await import('../dist/workspaces.js');
  // This fixture has its own native worker and no container resources to recover.
  for(const Type of [SandboxService,WorkspacesService,PluginPackages])t.mock.method(Type.prototype,'onApplicationBootstrap',async()=>{});
  app=await createApp(true);await app.listen(0,'127.0.0.1');const base=await app.getUrl(),plugins=app.get(PluginPackages),files=app.get(FilesService);
  const {AgentResources}=await import('../dist/agent-resources.js'),resources=app.get(AgentResources),snapshot=resources.snapshot.bind(resources);
  resources.snapshot=async(...args)=>{const value=await snapshot(...args);resourceDiagnostics=value.metadata.diagnostics;return value;};
  const api=async(method,path,payload,auth=cookie)=>{const response=await fetch(base+'/api'+path,{method,headers:{...(auth?{cookie:auth}:{}),...(payload?{'content-type':'application/json'}:{})},body:payload?JSON.stringify(payload):undefined,signal:AbortSignal.timeout(10000)});const text=await response.text();assert.ok(response.ok,text);return {data:JSON.parse(text),cookie:response.headers.get('set-cookie')?.split(';')[0]};};
  const registered=await api('POST','/auth/register',{email:'workspace@fixture.test',name:'Workspace',password:randomUUID()});cookie=registered.cookie;const owner=registered.data.id;
  const other=await api('POST','/auth/register',{email:'workspace-other@fixture.test',name:'Other',password:randomUUID()},'');
  foreignId=(await files.put(other.data.id,'foreign.html',Buffer.from('<p>foreign</p>'),{kind:'artifact'})).id;
  const install=join(directory,'fixture'),pkg=join(install,'package');await mkdir(pkg,{recursive:true});
  await writeFile(join(install,'settings.json'),JSON.stringify({packages:[pkg]}));
  await writeFile(join(pkg,'package.json'),JSON.stringify({name:'workspace-host-fixture',version:'1.0.0',type:'module',pi:{extensions:['index.ts']}}));
  await writeFile(join(pkg,'index.ts'),`export default pi=>{
   const pending=new Map();let starts=0;pi.events.on('zelos.workspace.response',reply=>{pending.get(reply.requestId)?.(reply);pending.delete(reply.requestId);});
   const request=value=>new Promise(resolve=>{const requestId=crypto.randomUUID();pending.set(requestId,resolve);pi.events.emit('zelos.workspace.request',{version:1,requestId,...value});});
   pi.on('session_start',async()=>{starts++;const reply=await request({action:'register',viewId:'review',title:'本机复核',renderer:'html'});if(reply.status!=='accepted')throw Error(reply.error);});
   pi.registerTool({name:'workspace_show',label:'展示复核',description:'Display the authorized HTML file',parameters:{type:'object',properties:{fileId:{type:'string'}},required:['fileId']},execute:async(_id,args)=>({content:[{type:'text',text:JSON.stringify({starts,receipt:await request({action:'reveal',viewId:'review',resource:args})})}],details:{}})});
  };`);
  plugins.enabled=async()=>[{source:'workspace-fixture',revision:'1'}];
  plugins.prepare=async()=>{if(!worker){loads++;worker=PluginProcess.local(directory);catalog=await worker.request({type:'load',cwd:directory,packages:[{directory:install}]});}return {catalog,signature:'workspace-host-fixture',request:worker.request,commit(){},release:async()=>{}};};
  const task=(await api('POST','/tasks',{prompt:'Verify workspace first run',permissionMode:'full'})).data;
  fileId=(await files.put(owner,'workspace-proof.html',Buffer.from('<h1>Workspace proof</h1>'),{taskId:task.id,kind:'artifact'})).id;
  const finished=async()=>{for(let n=0;n<1800;n++){const value=(await api('GET','/tasks/'+task.id)).data;if(!['running','queued'].includes(value.status)){assert.equal(value.status,'completed',JSON.stringify({error:value.error,resourceDiagnostics,events:value.events.filter(event=>['extension_error','tool_end'].includes(event.type))}));return value;}await delay(20);}throw Error('Workspace task timed out');};
  const first=await finished();round=2;step=0;await api('POST',`/tasks/${task.id}/messages`,{prompt:'Verify workspace second run'});const second=await finished();
  const firstViews=first.events.filter(event=>event.type==='workspace_present'),views=second.events.filter(event=>event.type==='workspace_present');
  assert.equal(firstViews.length,1);assert.equal(views.length,2);assert.notEqual(views[0].data.runId,views[1].data.runId);assert.equal(views[0].data.generation,views[1].data.generation);
  assert.ok(views.every(event=>event.data.taskId===task.id&&event.data.view.resource.fileId===fileId));assert.equal(loads,1);
  const receipts=requests.flatMap(input=>input.messages.filter(message=>message.role==='tool').map(message=>message.content)).flatMap(value=>{try{const parsed=JSON.parse(value);return parsed.receipt?[parsed]:[];}catch{return [];}});
  assert.ok(receipts.some(value=>value.receipt.status==='error'));assert.ok(receipts.some(value=>value.receipt.status==='accepted'));assert.ok(receipts.every(value=>value.starts===1));
  assert.ok(second.events.some(event=>event.type==='capability_catalog'&&event.data.views?.some(view=>view.id==='review')));
  const denied=await fetch(base+'/api/tasks/'+task.id,{headers:{cookie:other.cookie}});assert.equal(denied.status,404);
 }finally{
  await app?.close();await worker?.close();model.closeAllConnections();await new Promise(resolve=>model.close(resolve));
  for(const [key,value]of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;
  await rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100});
 }
});
