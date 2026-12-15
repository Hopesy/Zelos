import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {ClientFactory,JsonRpcTransportFactory} from '@a2a-js/sdk/client';
import {SendMessageRequest,GetTaskRequest,ListTasksRequest,CancelTaskRequest,TaskState} from '@a2a-js/sdk';

test('A2A project questions: independent routing, receipts, restart and effective children',{timeout:90000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-a2a-questions-'));
  Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture',PI_OFFLINE:'1'});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{TasksService}=await import('../dist/tasks.js');
  let app,db,base,client,token,owner;
  const connect=()=>new ClientFactory({transports:[new JsonRpcTransportFactory({fetchImpl:async(url,init={})=>{
    const headers=new Headers(init.headers);headers.set('Authorization','Bearer '+token);return fetch(url,{...init,headers});
  }})]}).createFromUrl(base);
  async function start(){app=await createApp(true);db=app.get(Database);clearInterval(app.get(TasksService).timer);await app.listen(0,'127.0.0.1');base=await app.getUrl();process.env.A2A_PUBLIC_URL=base;if(token)client=await connect();}
  t.after(async()=>{await app?.close();assert.ok(relative(resolve(tmpdir()),resolve(root)).startsWith('zelos-a2a-questions-'));await rm(root,{recursive:true,force:true,maxRetries:5});});
  await start();
  const registered=await fetch(base+'/api/auth/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Questions',email:'questions@test.example',password:'Questions-test-2026!'})});
  assert.equal(registered.status,201);const cookie=registered.headers.get('set-cookie').split(';')[0];owner=(await db.one('SELECT id FROM users WHERE email=$1',['questions@test.example'])).id;
  const credentials=await fetch(base+'/api/a2a/credentials',{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify({name:'questions',permissionMode:'full'})});
  assert.equal(credentials.status,201);token=(await credentials.json()).token;client=await connect();
  const request=(text,options={},extra={})=>SendMessageRequest.fromJSON({message:{messageId:randomUUID(),role:'ROLE_USER',parts:[{text},{data:{type:'zelos.task.v1',...options}}],...extra},configuration:{returnImmediately:true,historyLength:0}});
  const get=id=>client.getTask(GetTaskRequest.fromJSON({id,historyLength:0}));
  const send=message=>client.sendMessage(message);
  const answer=(project,id,text)=>request(text,{questionId:id},{taskId:project.id,contextId:project.contextId});
  async function project(){const task=await send(request('等待多个原件确认',{executionMode:'project'}));await db.query("UPDATE tasks SET status='waiting',agent_state=$2 WHERE id=$1",[task.id,JSON.stringify({phase:'coordinating'})]);return task;}
  async function child(parent,title,{status='waiting',coordination=parent.id,spec={},question={id:randomUUID(),kind:'text',title:'请确认柜号'}}={}){
    const id=randomUUID();await db.query('INSERT INTO tasks(id,owner_id,parent_task_id,coordination_id,title,prompt,status,source,model,agent_state,subtask_spec) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      [id,owner,parent.id,coordination,title,'继续识别',status,'a2a','fixture',JSON.stringify({question}),JSON.stringify(spec)]);return {id,question};
  }
  await t.test('all live questions carry task/source identity; any question can be answered first',async()=>{
    const p=await project(),rootQuestion={id:randomUUID(),kind:'text',title:'确认项目范围'};
    await db.query('UPDATE tasks SET agent_state=$2 WHERE id=$1',[p.id,JSON.stringify({question:rootQuestion})]);
    const a=await child(p,'原件 A',{spec:{sourceId:'sha256:'+'a'.repeat(64)}}),b=await child(p,'原件 B',{spec:{sourceId:'sha256:'+'b'.repeat(64)}});
    await child(p,'已取消',{status:'cancelled'});await child(p,'其他协调组',{coordination:randomUUID()});
    const old=await child(p,'旧尝试',{status:'interrupted'});await child(p,'替代尝试',{status:'queued',spec:{retryOf:old.id}});
    const before=await get(p.id);assert.equal(before.status.state,TaskState.TASK_STATE_INPUT_REQUIRED);
    assert.deepEqual(before.metadata.questions.map(q=>q.id),[rootQuestion.id,a.question.id,b.question.id]);
    assert.equal(before.metadata.questions[2].taskTitle,'原件 B');assert.equal(before.metadata.questions[2].sourceId,'sha256:'+'b'.repeat(64));
    assert.equal(before.status.message.metadata.question.id,rootQuestion.id);
    const message=answer(p,b.question.id,'B01');await Promise.all([send(message),send(message)]);
    assert.deepEqual((await get(p.id)).metadata.questions.map(q=>q.id),[rootQuestion.id,a.question.id]);
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[b.id])).status,'queued');
    assert.equal((await db.one("SELECT count(*) AS n FROM events WHERE task_id=$1 AND type='question_answer'",[b.id])).n,1);
    await send(answer(p,b.question.id,'B01'));
    await assert.rejects(()=>send(answer(p,b.question.id,'different')),/不同内容/);
    await assert.rejects(()=>send(answer(p,old.question.id,'旧答复')),/问题已变化/);
    await send(answer(p,a.question.id,'A01'));await send(answer(p,rootQuestion.id,'确认'));
    assert.deepEqual((await get(p.id)).metadata.questions,[]);
  });
  await t.test('pending questions and a lost answer response survive server restart',async()=>{
    const p=await project(),a=await child(p,'原件 A'),b=await child(p,'原件 B');
    const message=answer(p,b.question.id,'B02');await send(message);
    await app.close();await start();
    assert.deepEqual((await get(p.id)).metadata.questions.map(q=>q.id),[a.question.id]);
    await send(message);await send(answer(p,a.question.id,'A02'));
    assert.equal(Number((await db.one("SELECT count(*) AS n FROM events WHERE task_id=$1 AND type='question_answer'",[b.id])).n),1);
    const other=await project();await assert.rejects(()=>send(answer(other,a.question.id,'跨项目')),/问题已变化/);
  });
  await t.test('replacement or cancellation between snapshot and transaction blocks stale answers',async()=>{
    const p=await project(),a=await child(p,'原件 A');
    const tasks=app.get(TasksService),original=tasks.answer.bind(tasks);
    tasks.answer=async(...args)=>{await child(p,'新尝试',{status:'queued',spec:{retryOf:a.id}});return original(...args);};
    try{await assert.rejects(()=>send(answer(p,a.question.id,'stale')),/已替换/);}finally{tasks.answer=original;}
    assert.equal(Number((await db.one("SELECT count(*) AS n FROM events WHERE task_id=$1 AND type='question_answer'",[a.id])).n),0);
    const q=await project(),b=await child(q,'原件 B');
    tasks.answer=async(...args)=>{await db.query('UPDATE tasks SET stop_requested_at=now() WHERE id=$1',[q.id]);return original(...args);};
    try{await assert.rejects(()=>send(answer(q,b.question.id,'cancel race')),/已结束/);}finally{tasks.answer=original;}
    assert.deepEqual((await get(q.id)).metadata.questions,[]);
  });
  await t.test('status pages count the same open questions as GetTask during cancellation',async()=>{
    const p=await project(),a=await child(p,'原件');
    const list=status=>client.listTasks(ListTasksRequest.fromJSON({contextId:p.contextId,status,historyLength:0}));
    assert.equal((await list('TASK_STATE_INPUT_REQUIRED')).totalSize,1);
    for(const id of [a.id,p.id]){
      await db.query('UPDATE tasks SET stop_requested_at=now() WHERE id=$1',[id]);
      assert.equal((await get(p.id)).status.state,TaskState.TASK_STATE_WORKING);
      assert.equal((await list('TASK_STATE_INPUT_REQUIRED')).totalSize,0);
      assert.deepEqual((await list('TASK_STATE_WORKING')).tasks.map(task=>task.id),[p.id]);
      await db.query('UPDATE tasks SET stop_requested_at=NULL WHERE id=$1',[id]);
    }
  });
  await t.test('completed cancellation clears questions and preserves a previously committed receipt',async()=>{
    const p=await project(),a=await child(p,'原件 A'),b=await child(p,'原件 B');const message=answer(p,b.question.id,'committed');await send(message);
    const canceled=await client.cancelTask(CancelTaskRequest.fromJSON({id:p.id}));assert.equal(canceled.status.state,TaskState.TASK_STATE_CANCELED);
    assert.deepEqual(canceled.metadata.questions,[]);assert.equal((await send(message)).status.state,TaskState.TASK_STATE_CANCELED);
    await assert.rejects(()=>send(answer(p,a.question.id,'late')),/任务已结束/);
  });
  await t.test('a restart keeps questions answerable and cancellation settles both interrupted owners',async()=>{
    const p=await project(),a=await child(p,'子任务',{status:'running'});
    const single=await send(request('等待确认'));
    await db.query("UPDATE tasks SET status='running' WHERE id=$1",[p.id]);
    await db.query("UPDATE tasks SET status='running',agent_state=$2 WHERE id=$1",
      [single.id,JSON.stringify({question:{id:randomUUID(),kind:'text',title:'确认'}})]);
    await app.close();await start();
    for(const task of [p,single]){
      assert.equal((await get(task.id)).status.state,TaskState.TASK_STATE_INPUT_REQUIRED);
      const cancelled=await client.cancelTask(CancelTaskRequest.fromJSON({id:task.id}),{signal:AbortSignal.timeout(5000)});
      assert.equal(cancelled.status.state,TaskState.TASK_STATE_CANCELED);
      assert.equal((await get(task.id)).status.state,TaskState.TASK_STATE_CANCELED);
    }
    const row=await db.one('SELECT status,agent_state FROM tasks WHERE id=$1',[a.id]);
    assert.equal(row.status,'cancelled');assert.equal(row.agent_state.question,undefined);
  });
});
