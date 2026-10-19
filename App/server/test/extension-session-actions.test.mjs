import test from 'node:test';import assert from 'node:assert/strict';import {createServer} from 'node:http';import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,relative,resolve,isAbsolute} from 'node:path';import {randomUUID} from 'node:crypto';import {setTimeout as delay} from 'node:timers/promises';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';

test('native extension navigation/reload keep durable projections, hooks and fresh resources',{timeout:180000},async t=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-extension-actions-')),requests=[];
 const model=createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);if(answerTitleRequest(body,res))return;requests.push(body);
  const latest=body.messages.findLast(message=>message.role==='user'&&!JSON.stringify(message.content).includes('[ZELOS_TASK_CHECKPOINT]')),isNew=JSON.stringify(latest?.content).includes('NEW_CONTEXT_ONLY'),results=body.messages.filter(message=>message.role==='tool');
  const name=isNew&&results.length<2?(results.length?'finish_task':'write'):null,args=results.length?{outcome:'completed',summary:'新会话文件已写入',checks:[{label:'文件核验',passed:true,evidence:'已读取并核对工具返回'}]}:{path:'replacement.txt',content:'owned by replacement'};
  const text=JSON.stringify(latest?.content).includes('Beta')?'Beta reply':'Alpha reply';res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta:name?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{role:'assistant',content:text},finish_reason:name?'tool_calls':'stop'}]})}\n\ndata: [DONE]\n\n`);});await new Promise(done=>model.listen(0,'127.0.0.1',done));
 Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture-private',AGENT_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`});
 const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{AgentService}=await import('../dist/agent.js'),{ExtensionSessionActions}=await import('../dist/extension-session-actions.js'),{taskWorkspaceRoot}=await import('../dist/workspace-catalog.js');
 let app=await createApp(true),db=app.get(Database),server=app.getHttpAdapter().getInstance(),cookie,cancelTree=false,target,withNewCommand=false,switchPath;const hooks=[];
 const agent=app.get(AgentService),acquire=agent.runtimes.acquire.bind(agent.runtimes);
 agent.runtimes.acquire=(key,configuration,options,...rest)=>{
  const loader=options.resourceLoader,original=loader.getExtensions.bind(loader);
  loader.getExtensions=()=>{const base=original();return {...base,extensions:[...base.extensions,{path:'<actions-fixture>',resolvedPath:'<actions-fixture>',tools:new Map(),messageRenderers:new Map(),flags:new Map(),shortcuts:new Map(),
   commands:new Map([['host',{name:'host',description:'宿主测试',handler:async(args,ctx)=>{await ctx.waitForIdle();
    if(args==='reload')await ctx.reload();
    else if(args==='new')await ctx.newSession({setup:async manager=>{manager.appendCustomEntry('fixture-setup',{value:'NEW_CONTEXT_ONLY'});},withSession:async fresh=>{await fresh.sendUserMessage('NEW_CONTEXT_ONLY');}});
    else if(args==='fork')await ctx.fork(target,{position:'at',withSession:async fresh=>{await fresh.sendUserMessage('AFTER_FORK');}});
    else if(args==='switch')await ctx.switchSession(switchPath,{withSession:async fresh=>{await fresh.sendUserMessage('SWITCH_MESSAGE');}});
    else if(args==='open')await ctx.switchSession(switchPath);
    else await ctx.navigateTree(target,{label:'原生标签'});
   }}],...(withNewCommand?[['new-command',{name:'new-command',description:'重载新增指令',handler:async()=>{}}]]:[])]),
   handlers:new Map([['session_before_tree',[()=>{hooks.push('before-tree');return cancelTree?{cancel:true}:undefined;}]],['session_tree',[()=>{hooks.push('tree');}]],['session_start',[(event)=>{hooks.push('start:'+event.reason);}]],['session_shutdown',[(event)=>{hooks.push('stop:'+event.reason);}]]])}]};};return acquire(key,configuration,options,...rest);
 };
 const api=async(method,path,payload,expected=200)=>{const r=await server.inject({method,url:'/api'+path,payload,headers:cookie?{cookie}:{}});assert.equal(r.statusCode,expected,r.body.slice(0,1000));return r;};
 const settled=async id=>{for(let n=0;n<1000;n++){const value=(await api('GET','/tasks/'+id)).json();if(!['queued','running'].includes(value.status))return value;await delay(25);}throw Error('Timed out');};
 const follow=async(id,prompt)=>{await api('POST',`/tasks/${id}/messages`,{prompt},201);return settled(id);};
 try{
  const account=await api('POST','/auth/register',{email:'actions@fixture.test',password:'Actions-test-2026',name:'Actions'},201);cookie=account.headers['set-cookie'].split(';')[0];const owner=account.json().id;
  const task=(await api('POST','/tasks',{prompt:'Alpha',permissionMode:'default',scene:{id:'documents'}},201)).json();assert.equal((await settled(task.id)).status,'completed');await follow(task.id,'Beta');
  let native=await db.one('SELECT * FROM tasks WHERE id=$1',[task.id]);const entries=(await readFile(native.session_path,'utf8')).trim().split('\n').map(JSON.parse);target=entries.find(entry=>entry.type==='message'&&entry.message.role==='assistant').id;
  const before=requests.length;
  await t.test('native cancellation hook leaves the current conversation intact',async()=>{
   cancelTree=true;const done=await follow(task.id,'/host navigate');assert.equal(done.status,'completed',done.error);assert.equal(done.conversation_view_id,null);assert.ok(done.messages.some(message=>message.content==='Beta'));assert.equal((await db.one('SELECT extension_operation FROM tasks WHERE id=$1',[task.id])).extension_operation.status,'cancelled');assert.equal(requests.length,before);cancelTree=false;
  });
  await t.test('native tree action persists its branch, label, desktop projection and original history',async()=>{
   const done=await follow(task.id,'/host navigate');assert.equal(done.status,'completed',done.error);assert.ok(done.conversation_view_id);assert.ok(done.messages.some(message=>message.content==='Alpha'));assert.ok(!done.messages.some(message=>message.content==='Beta'));assert.equal(requests.length,before);assert.ok(hooks.includes('tree'));
   const jsonl=(await readFile(native.session_path,'utf8')).trim().split('\n').map(JSON.parse);assert.ok(jsonl.some(entry=>entry.type==='label'&&entry.label==='原生标签'));assert.ok(entries.every(entry=>jsonl.some(saved=>saved.id===entry.id)),'navigation retains every original native entry');assert.equal(jsonl.at(-1).customType,'zelos:extension-position');
  });
  await t.test('reload updates native resource prompt and command catalog immediately without a model call',async()=>{
   const root=taskWorkspaceRoot(directory,native);await mkdir(join(root,'.pi','prompts'),{recursive:true});await writeFile(join(root,'AGENTS.md'),'RESOURCE_AFTER_RELOAD');await writeFile(join(root,'.pi','prompts','brand.md'),'BRAND_TEMPLATE');withNewCommand=true;
   const done=await follow(task.id,'/host reload');assert.equal(done.status,'completed',done.error);assert.equal(requests.length,before);const session=agent.runtimes.entries.get(task.id).session;
   assert.match(session.systemPrompt,/RESOURCE_AFTER_RELOAD/);assert.ok(session.extensionRunner.getRegisteredCommands().some(command=>command.invocationName==='new-command'));assert.ok(hooks.includes('stop:reload'));assert.ok(hooks.includes('start:reload'));
   assert.equal((await follow(task.id,'继续回答')).status,'completed');assert.match(JSON.stringify(requests.at(-1)),/RESOURCE_AFTER_RELOAD/);
  });
  await t.test('newSession and fork use fresh task-bound runtimes and keep callback messages out of the source',async()=>{
   const beforeNew=requests.length,permissions=(await import('../dist/tool-permissions.js')).permissionTools;permissions.write='写入新会话文件';
   await api('POST',`/tasks/${task.id}/messages`,{prompt:'/host new'},201);
   let pending;for(let n=0;n<800;n++){const rows=await db.rows("SELECT id FROM tasks WHERE owner_id=$1 AND id<>$2 AND status IN ('running','waiting','failed','completed')",[owner,task.id]);for(const row of rows){const value=(await api('GET','/tasks/'+row.id)).json();if(value.agent_state?.question)pending={...value,question:value.agent_state.question};}if(pending)break;await delay(25);}
   assert.ok(pending?.question,'replacement exposes its own inline permission');assert.equal((await api('GET','/tasks/'+task.id)).json().agent_state.question??null,null);
   await api('POST',`/tasks/${pending.id}/answer`,{questionId:pending.question.id,answer:'允许本次操作'},201);delete permissions.write;
   const done=await settled(task.id);assert.equal(done.status,'completed',done.error);
   const changed=done.events.filter(event=>event.type==='extension_session_switch').at(-1);assert.ok(changed);assert.notEqual(changed.data.taskId,task.id);
   const created=(await api('GET','/tasks/'+changed.data.taskId)).json();assert.equal(created.status,'completed',created.error);assert.ok(created.messages.some(message=>message.role==='user'&&message.content==='NEW_CONTEXT_ONLY'));assert.ok(!done.messages.some(message=>message.content==='NEW_CONTEXT_ONLY'));
   assert.equal(created.scene_context,null);
   assert.equal(requests.length,beforeNew+3);const newRequest=JSON.stringify(requests.at(-1).messages.filter(message=>message.role==='user'));assert.match(newRequest,/NEW_CONTEXT_ONLY/);assert.doesNotMatch(newRequest,/Alpha|Beta/);
   assert.equal(await readFile(join(taskWorkspaceRoot(directory,native),'replacement.txt'),'utf8'),'owned by replacement');
   assert.ok(created.events.some(event=>event.type==='tool_end'&&event.data.name==='write'));assert.ok(!done.events.some(event=>event.type==='tool_end'&&event.data.name==='write'));
   assert.ok(hooks.includes('stop:new'));assert.ok(hooks.includes('start:new'));
   const forked=await follow(task.id,'/host fork');assert.equal(forked.status,'completed',forked.error);const forkId=forked.events.filter(event=>event.type==='extension_session_switch').at(-1).data.taskId;
   const branch=(await api('GET','/tasks/'+forkId)).json();assert.ok(branch.messages.some(message=>message.content==='Alpha'));assert.ok(branch.messages.some(message=>message.content==='AFTER_FORK'));assert.ok(!branch.messages.some(message=>message.content==='Beta'));
   assert.equal(branch.scene_context.id,'documents');
   const branchRequest=JSON.stringify(requests.at(-1).messages.filter(message=>message.role==='user'));assert.match(branchRequest,/Alpha/);assert.match(branchRequest,/AFTER_FORK/);assert.doesNotMatch(branchRequest,/Beta|NEW_CONTEXT_ONLY/);
   assert.ok(hooks.includes('stop:fork'));assert.ok(hooks.includes('start:fork'));switchPath=(await db.one('SELECT session_path FROM tasks WHERE id=$1',[created.id])).session_path;
  });
  await t.test('switchSession resumes only an owned saved task and preserves idle state when no callback sends a message',async()=>{
   const done=await follow(task.id,'/host switch');assert.equal(done.status,'completed',done.error);const changed=done.events.filter(event=>event.type==='extension_session_switch').at(-1).data.taskId;
   const resumed=(await api('GET','/tasks/'+changed)).json();assert.ok(resumed.messages.some(message=>message.content==='NEW_CONTEXT_ONLY'));assert.ok(resumed.messages.some(message=>message.content==='SWITCH_MESSAGE'));
   assert.doesNotMatch(JSON.stringify(requests.at(-1).messages.filter(message=>message.role==='user')),/Beta|AFTER_FORK/);
   const beforeOpen=requests.length,prior=await db.one('SELECT status,output,agent_state FROM tasks WHERE id=$1',[changed]);assert.equal((await follow(task.id,'/host open')).status,'completed');
   assert.deepEqual(await db.one('SELECT status,output,agent_state FROM tasks WHERE id=$1',[changed]),prior);assert.equal(requests.length,beforeOpen);
   switchPath=join(directory,'not-an-owned-session.jsonl');const denied=await follow(task.id,'/host switch');assert.equal(denied.status,'failed');assert.match(denied.error,/会话不存在/);assert.equal(requests.length,beforeOpen);
  });
  await t.test('restart reconciles a committed native branch after desktop projection acknowledgement fails',async()=>{
   const actions=app.get(ExtensionSessionActions),present=actions.present.bind(actions);actions.present=async()=>{throw Error('fixture projection unavailable');};
   const done=await follow(task.id,'/host navigate');assert.equal(done.status,'failed');assert.equal((await db.one('SELECT extension_operation FROM tasks WHERE id=$1',[task.id])).extension_operation.status,'running');actions.present=present;
   const requestCount=requests.length;await app.close();app=await createApp(true);db=app.get(Database);server=app.getHttpAdapter().getInstance();const login=await api('POST','/auth/login',{email:'actions@fixture.test',password:'Actions-test-2026'},201);cookie=login.headers['set-cookie'].split(';')[0];
   const row=(await api('GET','/tasks/'+task.id)).json();assert.ok(row.conversation_view_id);assert.ok(!row.messages.some(message=>message.content==='Beta'));assert.equal((await db.one('SELECT extension_operation FROM tasks WHERE id=$1',[task.id])).extension_operation.status,'completed');assert.equal(requests.length,requestCount);
  });
 }finally{await app.close();model.closeAllConnections();await new Promise(done=>model.close(done));const inside=relative(resolve(tmpdir()),resolve(directory));assert.ok(inside.startsWith('zelos-extension-actions-')&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
