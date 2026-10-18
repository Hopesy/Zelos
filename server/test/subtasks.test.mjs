import test from 'node:test';import assert from 'node:assert/strict';import {createServer} from 'node:http';import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,relative,resolve,isAbsolute} from 'node:path';import {randomUUID} from 'node:crypto';import {setTimeout as delay} from 'node:timers/promises';import {spawn} from 'node:child_process';import {once} from 'node:events';

import {runtimeRoot} from '../dist/executor/runtime-storage.mjs';
import {answerTitleRequest} from './helpers/model-title-fixture.mjs';

test('delegated tasks use real Pi sessions, inline permissions, isolated context and cancellation',{timeout:240000},async t=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-subtasks-')),requests=[],parallel=[];let activeParallel=0,maxParallel=0;
 const model=createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);if(answerTitleRequest(body,res))return;requests.push(body);
  const user=body.messages.find(m=>m.role==='user')?.content,initial=typeof user==='string'?user:JSON.stringify(user),tools=body.messages.filter(m=>m.role==='tool');
  const respond=(name,args,text)=>{if(res.destroyed)return;const delta=name?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{role:'assistant',content:text};res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:name?'tool_calls':'stop'}],usage:{prompt_tokens:50,completion_tokens:10,total_tokens:60}})}\n\ndata: [DONE]\n\n`);};
  const finish=()=>respond('finish_task',{outcome:'completed',summary:'已核验子任务结果',checks:[{label:'实际执行',passed:true,evidence:'工具结果已返回'}]});
  if(initial.includes('PARENT_ISOLATED')){
   if(!tools.length)return respond('delegate_tasks',{mode:'parallel',tasks:['A','B'].map(label=>({title:'识别 '+label,prompt:'CHILD_ISOLATED_'+label,workspace:'isolated',inputFiles:['source.pdf']}))});
   if(tools.length===1)return finish();return respond(null,null,'独立识别成果已核验。');
  }
  if(initial.includes('PARENT_SEQUENTIAL')){
   if(!tools.length)return respond('delegate_tasks',{mode:'sequential',tasks:[{title:'生成文件',prompt:'CHILD_WRITE'},{title:'核对要求',prompt:'CHILD_QUESTION',readOnly:true}]});
   if(tools.length===1)return finish();return respond(null,null,'父任务已汇总两个子任务结果。');
  }
  if(initial.includes('PARENT_PARALLEL')){
   if(!tools.length)return respond('delegate_tasks',{mode:'parallel',tasks:[{title:'研究甲',prompt:'CHILD_PARALLEL_A',readOnly:true},{title:'研究乙',prompt:'CHILD_PARALLEL_B',readOnly:true}]});
   if(tools.length===1)return finish();return respond(null,null,'并行研究已完成。');
  }
  if(initial.includes('PARENT_CANCEL')){
   if(!tools.length)return respond('delegate_tasks',{mode:'sequential',tasks:[{title:'等待中的子任务',prompt:'CHILD_SLOW',readOnly:true},{title:'尚未派发',prompt:'NEVER_DISPATCH',readOnly:true}]});
   return respond(null,null,'停止。');
  }
  if(initial.includes('PARENT_FAILURE')){
   if(!tools.length)return respond('delegate_tasks',{mode:'sequential',tasks:[{title:'缺少条件',prompt:'CHILD_FAILURE'}]});
   if(tools.length===1)return finish();return respond(null,null,'不能把未完成的子任务宣称为全部完成。');
  }
  assert.ok(!body.tools.some(tool=>tool.function.name==='delegate_tasks'),'child must not recursively delegate');
  assert.doesNotMatch(JSON.stringify(body),/PARENT_PRIVATE/,'child must not inherit the parent conversation');
  if(initial.includes('CHILD_ISOLATED')){
   if(!tools.length){activeParallel++;maxParallel=Math.max(maxParallel,activeParallel);parallel.push(()=>{activeParallel--;respond('read',{path:'input/source.pdf'});});if(parallel.length===2)for(const done of parallel.splice(0))done();return;}
   if(tools.length===1){assert.match(JSON.stringify(tools[0]),/drawing fixture/);return respond('write',{path:'result.json',content:JSON.stringify({source:initial})});}
   if(tools.length===2){assert.doesNotMatch(JSON.stringify(tools[1]),/error|失败/i);return finish();}return respond(null,null,'已交付独立成果。');
  }
  if(initial.includes('CHILD_WRITE')){if(!tools.length)return respond('write',{path:'child.txt',content:'written by child'});if(tools.length===1)return finish();return respond(null,null,'文件已写入并核验。');}
  if(initial.includes('CHILD_QUESTION')){if(!tools.length)return respond('ask_user',{title:'子任务需要确认的颜色？',options:['蓝色','绿色']});return respond(null,null,'已收到颜色选择。');}
  if(initial.includes('CHILD_PARALLEL')){
   assert.ok(body.tools.filter(tool=>['write','bash','powershell','mcp_call'].includes(tool.function.name)).length===0,'parallel workers must have readonly tool catalogs');
   activeParallel++;maxParallel=Math.max(maxParallel,activeParallel);parallel.push(()=>{activeParallel--;respond(null,null,'独立研究完成。');});if(parallel.length===2){for(const done of parallel.splice(0))done();}return;
  }
  if(initial.includes('CHILD_SLOW')){req.on('close',()=>{});return;}
  if(initial.includes('CHILD_FAILURE')){if(!tools.length)return respond('finish_task',{outcome:'blocked',summary:'测试缺少必要条件',checks:[{label:'必要条件',passed:false,evidence:'暂不具备'}]});return respond(null,null,'缺少必要条件，尚未完成。');}
  respond(null,null,'完成。');
 });await new Promise(done=>model.listen(0,'127.0.0.1',done));
 Object.assign(process.env,{DATA_DIR:join(directory,'data'),DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'subtask-secret',AGENT_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`});
 const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{TasksService}=await import('../dist/tasks.js'),{taskWorkspaceRoot}=await import('../dist/workspace-catalog.js');
 // Exercise the real inline permission path with a protected file write,
 // without requiring Docker/network side effects for the fixture.
 const {permissionTools}=await import('../dist/tool-permissions.js');permissionTools.write='写入受保护的验收文件';
 let app=await createApp(true),server=app.getHttpAdapter().getInstance(),db=app.get(Database),tasks=app.get(TasksService),cookie,worker;
 await app.listen(0,'127.0.0.1');const origin=await app.getUrl();
 const api=async(method,path,payload,expected=200,auth=cookie)=>{const r=await server.inject({method,url:'/api'+path,payload,headers:auth?{cookie:auth}:{}});assert.equal(r.statusCode,expected,r.body.slice(0,1000));return r;};
 const wait=async(fn)=>{for(let n=0;n<1200;n++){const result=await fn();if(result)return result;await delay(25);}throw Error('Timed out');};
 const children=async id=>(await api('GET',`/tasks/${id}/subtasks`)).json();
 const settled=id=>wait(async()=>{const value=(await api('GET','/tasks/'+id)).json();return !['queued','running'].includes(value.status)&&value;});
 try{
  const account=await api('POST','/auth/register',{email:'subtasks@test.example',password:'Subtasks-test-2026',name:'Subtasks'},201);cookie=account.headers['set-cookie'].split(';')[0];const owner=account.json().id;
  const other=await api('POST','/auth/register',{email:'other-subtasks@test.example',password:'Subtasks-test-2026',name:'Other'},201,''),otherCookie=other.headers['set-cookie'].split(';')[0];
  const {DeviceExecution}=await import('../dist/device-execution.js'),devices=app.get(DeviceExecution),device=await devices.register(owner,{name:'Subtasks local',platform:process.platform}),workspace=await devices.bind(owner,device.id,{id:randomUUID(),name:'Subtasks local'}),local=join(directory,'workspace');await mkdir(local);
  worker=spawn(process.execPath,[resolve('dist/executor/worker.js')],{stdio:['ignore','ignore','pipe','ipc'],windowsHide:true,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}});worker.stderr.resume();worker.send({type:'start',settings:{origin,token:device.token,stateDir:join(directory,'state'),grants:[{id:workspace.id,root:local,name:'Subtasks local'}]}});await wait(()=>devices.online(device.id));
  for(const target of ['cloud','local'])await t.test(target+' sequential children preserve inline permission and question flow, usage and durable results',async()=>{
   const parent=(await api('POST','/tasks',{prompt:'PARENT_SEQUENTIAL PARENT_PRIVATE',permissionMode:'default',workspaceId:target==='local'?workspace.id:undefined,scene:{id:'documents'}},201)).json();
   const pending=await wait(async()=> (await children(parent.id)).find(child=>child.question?.kind==='permission'));
   assert.equal(pending.question.tool,'write');await api('GET',`/tasks/${parent.id}/subtasks`,undefined,404,otherCookie);await api('GET','/tasks/'+pending.id,undefined,404,otherCookie);
   const longProgress='最初读取输入材料。'.repeat(160)+'最新进展：已完成版面核对，正在识别端子行。';
   await db.query('UPDATE tasks SET output=$2 WHERE id=$1',[pending.id,longProgress]);
   const preview=(await children(parent.id)).find(child=>child.id===pending.id);
   assert.equal(preview.output,longProgress.slice(-1200),'sidebar must retain the latest progress instead of freezing at the first 1200 characters');
   assert.equal(preview.output_truncated,true);
   await api('POST',`/tasks/${pending.id}/answer`,{questionId:pending.question.id,answer:'允许本次操作'},201);
   const question=await wait(async()=> (await children(parent.id)).find(child=>child.status==='waiting'&&child.question));
   await api('POST',`/tasks/${question.id}/messages`,{prompt:'不能解除只读',permissionMode:'full'},409);
   await api('POST',`/tasks/${question.id}/answer`,{questionId:question.question.id,answer:'蓝色'},201);
   const done=await settled(parent.id);assert.equal(done.status,'completed',done.error||done.agent_state?.summary);const list=await children(parent.id);assert.equal(list.length,2);assert.ok(list.every(c=>c.status==='completed'));
   for (const child of list) assert.deepEqual((await api('GET','/tasks/'+child.id)).json().scene_context,parent.scene_context);
   assert.equal(await readFile(join(target==='local'?local:taskWorkspaceRoot(process.env.DATA_DIR,{...parent,owner_id:owner}),'child.txt'),'utf8'),'written by child');
   const paths=await db.rows('SELECT session_path FROM tasks WHERE id=$1 OR parent_task_id=$1',[parent.id]);assert.equal(new Set(paths.map(r=>r.session_path)).size,3);
   for(const child of list)assert.ok((await db.rows('SELECT * FROM usage_entries WHERE resource_id=$1',[child.id])).length>0);
   assert.ok(!(await api('GET','/tasks')).json().some(row=>row.parent_task_id),'nested records do not clutter the main list');
   const before=requests.length,stored=await db.one('SELECT * FROM tasks WHERE id=$1',[parent.id]),nativeChildren=await db.rows('SELECT * FROM tasks WHERE parent_task_id=$1 ORDER BY subtask_index',[parent.id]);
   await db.query("UPDATE tasks SET status='running' WHERE id=$1",[parent.id]);
   try{const replay=await tasks.delegate(stored,nativeChildren[0].parent_tool_call_id,{mode:'sequential',tasks:nativeChildren.map(child=>{const {mode,...spec}=child.subtask_spec;return spec;})},new AbortController().signal);assert.equal(replay.length,2);assert.equal(requests.length,before);}
   finally{await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[parent.id]);}
  });
  await t.test('subtask process API paginates safe metadata, restores latest activity and enforces parent ownership',async()=>{
   const parent=await db.one("SELECT id FROM tasks WHERE prompt='PARENT_SEQUENTIAL PARENT_PRIVATE' AND parent_task_id IS NULL ORDER BY created LIMIT 1");
   const child=(await children(parent.id))[0];
   const marker=await db.one('SELECT COALESCE(max(id),0) AS id FROM events');
   for(let n=0;n<205;n++)await tasks.event(child.id,'message_patch',{id:'sidebar-projection',runId:'projection',role:'assistant',blocks:[{index:0,type:'thinking',text:'PRIVATE_REASONING_FIXTURE'}],version:n});
   await tasks.event(child.id,'tool_start',{id:'projection-call',runId:'projection',name:'read',input:{text:'PRIVATE_ARGUMENT_FIXTURE'},args:{path:'private'}});
   await tasks.event(child.id,'tool_end',{id:'projection-call',runId:'projection',name:'read',output:{text:'PRIVATE_OUTPUT_FIXTURE'},error:false});
   const path=`/tasks/${parent.id}/subtasks/${child.id}/activity`;
   const first=(await api('GET',`${path}?after=${marker.id}`)).json();assert.equal(first.events.length,200);assert.equal(first.hasMore,true);
   const second=(await api('GET',`${path}?after=${first.cursor}`)).json();assert.equal(second.events.length,7);assert.equal(second.hasMore,false);
   assert.equal(second.events.at(-1).type,'tool_end');assert.equal(second.events.at(-1).name,'read');
   const projected=JSON.stringify([first,second]);
   assert.match(projected,/"args":\{"path":"private"\}/);
   assert.doesNotMatch(projected,/PRIVATE_|input|output|blocks/);
   assert.equal((await children(parent.id)).find(row=>row.id===child.id).activity.id,second.cursor);
   await api('GET',path,undefined,404,otherCookie);
   await api('GET',`/tasks/${child.id}/subtasks/${parent.id}/activity`,undefined,404);
   await api('GET',`${path}?after=-1`,undefined,400);
  });
  await t.test('readonly child model requests actually overlap and stay isolated',async()=>{
   const parent=(await api('POST','/tasks',{prompt:'PARENT_PARALLEL PARENT_PRIVATE',permissionMode:'full'},201)).json(),done=await settled(parent.id);assert.equal(done.status,'completed',done.error||done.agent_state?.summary);assert.equal(maxParallel,2);assert.ok((await children(parent.id)).every(child=>child.permission_mode==='plan'));
  });
  for(const target of ['cloud','local'])await t.test(target+' writable children overlap with independent files and inherited resource selections',async()=>{
   const workspaceId=target==='local'?workspace.id:(await db.one("SELECT id FROM workspace_catalog WHERE owner_id=$1 AND is_default=true",[owner])).id;
   const root=target==='local'?local:taskWorkspaceRoot(process.env.DATA_DIR,{id:randomUUID(),owner_id:owner,workspace_id:workspaceId});await mkdir(root,{recursive:true});await writeFile(join(root,'source.pdf'),'drawing fixture');
   const parent=(await api('POST','/tasks',{prompt:'PARENT_ISOLATED PARENT_PRIVATE',permissionMode:'full',workspaceId,scene:{id:'documents'},resourceChoices:[]},201)).json(),done=await settled(parent.id);
   assert.equal(done.status,'completed',done.error||done.agent_state?.summary);const list=await db.rows('SELECT * FROM tasks WHERE parent_task_id=$1 ORDER BY subtask_index',[parent.id]);assert.equal(list.length,2);assert.equal(maxParallel,2);
   const storage=target==='local'?runtimeRoot(join(directory,'state'),root):join(root,'.zelos/runtime');
   for(const child of list){assert.equal(child.status,'completed');assert.equal(child.permission_mode,'full');assert.deepEqual(child.scene_context,parent.scene_context);assert.deepEqual(child.agent_state.resourceChoices,[]);const result=JSON.parse(await readFile(join(storage,'tasks',child.id,'result.json'),'utf8'));assert.match(result.source,new RegExp('CHILD_ISOLATED_'+(child.subtask_index===0?'A':'B')));const inputs=JSON.parse(await readFile(join(storage,'tasks',child.id,'subtask-inputs.json'),'utf8'));assert.equal(inputs.files[0].source,'source.pdf');assert.match(inputs.files[0].sha256,/^[a-f0-9]{64}$/);}
   assert.equal(await readFile(join(root,'source.pdf'),'utf8'),'drawing fixture');await assert.rejects(readFile(join(root,'result.json')),{code:'ENOENT'});
   const artifacts=await db.rows("SELECT * FROM files WHERE task_id IN (SELECT id FROM tasks WHERE parent_task_id=$1) AND kind='artifact' AND relative_path='result.json'",[parent.id]);assert.equal(artifacts.length,2);assert.equal(new Set(artifacts.map(file=>file.artifact_key)).size,2);assert.ok(artifacts.every(file=>file.version===1));
   if(target==='local'){const {FilesService}=await import('../dist/files.js');for(const file of artifacts){const location=await app.get(FilesService).location(owner,file.id);assert.equal(location.relativePath,`.zelos/runtime/tasks/${file.task_id}/result.json`);assert.equal(JSON.parse((await app.get(FilesService).bytes(owner,file.id)).toString()).source.includes('CHILD_ISOLATED'),true);}}
   const result=done.events.find(event=>event.type==='tool_end'&&event.data.name==='delegate_tasks');assert.match(JSON.stringify(result),/\.zelos\/runtime\/tasks/);
  });
  await t.test('cancelling the parent cancels active and undispatched children',async()=>{
   const parent=(await api('POST','/tasks',{prompt:'PARENT_CANCEL',permissionMode:'full'},201)).json();await wait(()=>requests.some(body=>JSON.stringify(body.messages).includes('CHILD_SLOW')));
   await api('POST',`/tasks/${parent.id}/cancel`,{},201);assert.equal((await settled(parent.id)).status,'cancelled');const list=await children(parent.id);assert.equal(list.length,2);assert.ok(list.every(child=>child.status==='cancelled'),JSON.stringify(list));assert.ok(!requests.some(body=>body.messages.some(m=>m.role==='user'&&JSON.stringify(m.content).includes('NEVER_DISPATCH'))));
  });
  await t.test('parent verification refuses incomplete children even if the model tries to claim success',async()=>{
   const parent=(await api('POST','/tasks',{prompt:'PARENT_FAILURE',permissionMode:'full'},201)).json(),done=await settled(parent.id);
   assert.equal(done.status,'blocked');assert.equal((await children(parent.id))[0].status,'blocked');
   assert.ok(done.events.some(event=>event.type==='tool_end'&&event.data.name==='finish_task'&&event.data.error&&event.data.output.text.includes('子任务尚未全部完成')));
  });
  await t.test('restart never dispatches abandoned children and encrypted backup preserves parent links',async()=>{
   const deviceExit=once(worker,'exit');worker.kill();await deviceExit;
   await app.close();const parent= randomUUID(),child=randomUUID();
   // Seed the crash state using an offline DB, after the scheduler has stopped.
   const {Config}=await import('../dist/config.js'),offline=new Database(new Config());await offline.onModuleInit();
   await offline.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES($1,$2,'Interrupted parent','PARENT_CRASH','running')",[parent,owner]);
   await offline.query("INSERT INTO tasks(id,owner_id,parent_task_id,title,prompt,status) VALUES($1,$2,$3,'Undispatched child','NEVER_DISPATCH','queued')",[child,owner,parent]);await offline.onApplicationShutdown();
   const {createBackup,restoreBackup}=await import('../dist/backup.js'),archive=await createBackup(process.env.DATA_DIR,'','Subtask-backup-2026');
   app=await createApp(true);db=app.get(Database);await delay(500);assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[child])).status,'interrupted');await app.close();
   process.env.DATA_DIR=join(directory,'restored');await restoreBackup(archive,'Subtask-backup-2026',process.env.DATA_DIR,'');app=await createApp(true);server=app.getHttpAdapter().getInstance();db=app.get(Database);tasks=app.get(TasksService);
   assert.equal((await db.one('SELECT parent_task_id,status FROM tasks WHERE id=$1',[child])).parent_task_id,parent);
   assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[child])).status,'interrupted');
   assert.ok(!requests.some(body=>body.messages.some(m=>m.role==='user'&&JSON.stringify(m.content).includes('NEVER_DISPATCH'))));
   const login=await api('POST','/auth/login',{email:'subtasks@test.example',password:'Subtasks-test-2026'},201,'');cookie=login.headers['set-cookie'].split(';')[0];
   const saved=await db.one("SELECT id FROM tasks WHERE prompt='PARENT_SEQUENTIAL PARENT_PRIVATE' AND parent_task_id IS NULL ORDER BY created LIMIT 1");assert.equal((await children(saved.id)).length,2);
   await api('DELETE','/tasks/'+saved.id);assert.equal((await db.rows('SELECT id FROM tasks WHERE parent_task_id=$1',[saved.id])).length,0);
  });
 }finally{if(worker&&worker.exitCode===null&&!worker.signalCode){const exited=once(worker,'exit');worker.kill();await exited;}await app.close();delete permissionTools.write;model.closeAllConnections();await new Promise(done=>model.close(done));const inside=relative(resolve(tmpdir()),resolve(directory));assert.ok(inside.startsWith('zelos-subtasks-')&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
