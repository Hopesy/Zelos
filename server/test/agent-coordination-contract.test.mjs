import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { SendMessageRequest, GetTaskRequest, ListTasksRequest, TaskState } from '@a2a-js/sdk';

test('project coordination contracts: messages, A2A questions, retries, cancellation and restart', {timeout:90000}, async t=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-coordination-contract-'));
  Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture',AGENT_BASE_URL:'http://127.0.0.1:1/v1'});
  const {createApp}=await import('../dist/app.js');
  const {Database}=await import('../dist/database.js');
  const {TasksService}=await import('../dist/tasks.js');
  const {AgentService}=await import('../dist/agent.js');
  const {AgentResources}=await import('../dist/agent-resources.js');
  const {A2AService}=await import('../dist/a2a-service.js');
  const {A2AAuth}=await import('../dist/a2a-auth.js');
  const {AgentCoordination}=await import('../dist/agent-coordination.js');
  const {TaskAttempts}=await import('../dist/task-attempts.js');
  const {prepareSubtaskWorkspace}=await import('../dist/subtask-workspace.js');
  const {taskWorkspaceRoot}=await import('../dist/workspace-catalog.js');
  let app,db,tasks,a2a,coordination;
  const start=async()=>{app=await createApp(true);db=app.get(Database);tasks=app.get(TasksService);clearInterval(tasks.timer);a2a=app.get(A2AService);coordination=new AgentCoordination(db);};
  await start();
  t.after(async()=>{await app.close();assert.ok(relative(resolve(tmpdir()),resolve(directory)).startsWith('zelos-coordination-contract-'));await rm(directory,{recursive:true,force:true,maxRetries:5});});
  const owner=randomUUID();await db.query('INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,$4)',[owner,'contract@test.example','Fixture','unused']);
  const credential=await app.get(A2AAuth).create(owner,'fixture','full');
  const context={tenant:'',state:new Map([['principal',{id:credential.id,owner_id:owner,permission_mode:'full'}]])};
  const request=(text,options={},extra={})=>SendMessageRequest.fromJSON({message:{messageId:randomUUID(),role:'ROLE_USER',parts:[{text},{data:{type:'zelos.task.v1',...options}}],...extra},configuration:{returnImmediately:true}});
  const create=async()=>{const result=await a2a.sendMessage(request('Coordinate drawings',{executionMode:'project'}),context);return db.one('SELECT * FROM tasks WHERE id=$1',[result.id]);};
  const state=async(id,status,agentState={})=>db.query('UPDATE tasks SET status=$2,agent_state=$3 WHERE id=$1',[id,status,JSON.stringify(agentState)]);
  const dispatch=async(parent,specs)=>{await state(parent.id,'running');return tasks.delegate(parent,randomUUID(),{mode:'parallel',background:true,tasks:specs.map(spec=>({title:'Drawing',prompt:'Explicit input',workspace:'isolated',...spec}))},new AbortController().signal);};
  const get=id=>a2a.getTask(GetTaskRequest.fromJSON({id,historyLength:0}),context);
  const list=status=>a2a.listTasks(ListTasksRequest.fromJSON({status,historyLength:0}),context);

  await t.test('passive progress, idempotency, correlation, processing and external user questions',async()=>{
    const parent=await create(),[child,other]=await dispatch(parent,[{},{}]);
    await state(parent.id,'waiting',{phase:'coordinating'});await state(child.id,'running');
    const progress={to:'parent',kind:'progress',content:'Reading original drawing'};
    const saved=await coordination.send(owner,child.id,'progress',progress);
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[parent.id])).status,'waiting');
    assert.equal((await get(parent.id)).status.state,TaskState.TASK_STATE_WORKING);
    assert.ok((await list('TASK_STATE_WORKING')).tasks.some(task=>task.id===parent.id));
    assert.equal((await coordination.send(owner,child.id,'progress',progress)).messageId,saved.messageId);
    await assert.rejects(coordination.send(owner,child.id,'progress',{...progress,content:'Different'}),/不同内容/);
    await assert.rejects(coordination.acknowledge(owner,parent.id,saved.messageId),/进入本会话/);
    await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'input_delivered',$2)",[parent.id,JSON.stringify({key:saved.messageId})]);
    assert.ok((await coordination.acknowledge(owner,parent.id,saved.messageId)).processed_at);
    const question=await coordination.send(owner,child.id,'question',{to:'parent',kind:'question',content:'Which group?'});
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[parent.id])).status,'queued');
    await state(parent.id,'running');await state(child.id,'waiting',{phase:'coordinating'});
    await assert.rejects(coordination.send(owner,parent.id,'wrong-answer',{to:other.id,kind:'answer',requestId:question.messageId,content:'A'}),/关联/);
    await coordination.send(owner,parent.id,'answer',{to:child.id,kind:'answer',requestId:question.messageId,content:'A'});
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[child.id])).status,'queued');
    const humanQuestion={id:randomUUID(),title:'Confirm source group',kind:'text',options:['A','B']};
    await state(parent.id,'waiting',{phase:'coordinating'});await state(child.id,'waiting',{phase:'waiting',question:humanQuestion});
    const external=await get(parent.id);assert.equal(external.status.state,TaskState.TASK_STATE_INPUT_REQUIRED);assert.equal(external.status.message.metadata.question.taskId,child.id);
    assert.ok((await list('TASK_STATE_INPUT_REQUIRED')).tasks.some(task=>task.id===parent.id));
    await a2a.sendMessage(request('A',{questionId:humanQuestion.id},{taskId:parent.id}),context);
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[child.id])).status,'queued');
    await tasks.cancel(owner,parent.id);await coordination.reconcile();
    assert.ok((await db.rows('SELECT status FROM tasks WHERE id=$1 OR parent_task_id=$1',[parent.id])).every(task=>task.status==='cancelled'));
    await assert.rejects(coordination.send(owner,child.id,'late',{to:'parent',kind:'information',content:'Late result'}),/结束|停止/);
    assert.equal((await get(parent.id)).status.state,TaskState.TASK_STATE_CANCELED);
  });

  await t.test('retry preserves original bytes and rejects uncertain effects; current run excludes history',async()=>{
    const parent=await create(),[child]=await dispatch(parent,[{inputFiles:['source.txt']}]);
    const root=taskWorkspaceRoot(directory,parent);await mkdir(root,{recursive:true});await writeFile(join(root,'source.txt'),'original bytes');
    const previous=await prepareSubtaskWorkspace(root,child.id,['source.txt']);
    await mkdir(join(root,'.zelos/prompts'),{recursive:true});await writeFile(join(root,'.zelos/prompts/drawing-context.md'),'Shared project guidance');
    const childRecord=await db.one('SELECT * FROM tasks WHERE id=$1',[child.id]);
    const resources=await app.get(AgentResources).snapshot(childRecord,'fixture-resources');
    assert.ok(resources.prompts.some(prompt=>prompt.name==='drawing-context'&&prompt.content==='Shared project guidance'));
    await state(child.id,'failed');
    await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'tool_receipt',$2)",[child.id,JSON.stringify({key:'effect',status:'started'})]);
    await assert.rejects(dispatch(parent,[{retryOf:child.id,inputFiles:['source.txt']}]),/未.*操作/);
    await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'tool_receipt',$2)",[child.id,JSON.stringify({key:'effect',status:'completed'})]);
    const [retry]=await dispatch(parent,[{retryOf:child.id,inputFiles:['source.txt']}]);
    await writeFile(join(root,'source.txt'),'changed original');
    const retryRoot=await prepareSubtaskWorkspace(root,retry.id,['source.txt'],undefined,child.id);
    assert.equal(await readFile(join(retryRoot,'input/source.txt'),'utf8'),'original bytes');
    assert.equal((await coordination.list(parent.id)).find(task=>task.id===child.id).superseded_by,retry.id);
    await writeFile(join(previous,'input/source.txt'),'damaged snapshot');
    await assert.rejects(prepareSubtaskWorkspace(root,randomUUID(),['source.txt'],undefined,child.id),/快照已变更/);
    await tasks.cancel(owner,parent.id);
    await db.query('UPDATE tasks SET coordination_id=$2 WHERE id=$1',[parent.id,randomUUID()]);
    assert.deepEqual(await coordination.list(parent.id),[]);
  });

  await t.test('fenced coordinator failure atomically stops descendants before finishing its attempt',async()=>{
    const parent=await create(),[queued,running,waiting,completed,previous]=await dispatch(parent,[{},{},{},{},{}]);
    await state(running.id,'running');await state(waiting.id,'waiting',{phase:'waiting',question:{id:randomUUID()}});
    await state(completed.id,'completed');
    await db.query('UPDATE tasks SET coordination_id=$2 WHERE id=$1',[previous.id,randomUUID()]);
    const agent=app.get(AgentService),original=agent.run,attempts=app.get(TaskAttempts),finish=attempts.finish;
    const fence=await db.transaction(tx=>attempts.claim(tx,parent));
    const controller=new AbortController();
    tasks.active.set(running.id,{controller,done:Promise.resolve(),epoch:0});
    agent.run=async()=>{throw Error('fixture provider unavailable');};
    attempts.finish=async(tx,current)=>{
      assert.equal(controller.signal.aborted,false,'abort must wait for commit');
      assert.equal((await tx.query('SELECT status FROM tasks WHERE id=$1',[queued.id])).rows[0].status,'cancelled');
      assert.ok((await tx.query('SELECT stop_requested_at FROM tasks WHERE id=$1',[running.id])).rows[0].stop_requested_at);
      return finish.call(attempts,tx,current);
    };
    try {await db.withExecution(fence,()=>tasks.execute(parent,new AbortController(),undefined,fence));}
    finally {agent.run=original;attempts.finish=finish;tasks.active.delete(running.id);}
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[parent.id])).status,'failed');
    for(const child of [queued,waiting]){
      const row=await db.one('SELECT * FROM tasks WHERE id=$1',[child.id]);
      assert.equal(row.status,'cancelled');assert.ok(row.stop_requested_at);assert.equal(row.agent_state.question,undefined);
      assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='state' AND data->>'status'='cancelled'",[child.id])).length,1);
    }
    assert.equal(controller.signal.aborted,true);
    assert.equal((await db.one('SELECT state FROM task_attempts WHERE id=$1',[fence.id])).state,'finished');
    for(const [child,status] of [[completed,'completed'],[previous,'queued']]){
      const row=await db.one('SELECT status,stop_requested_at FROM tasks WHERE id=$1',[child.id]);
      assert.equal(row.status,status);assert.equal(row.stop_requested_at,null);
    }
    await state(running.id,'cancelled');await tasks.cancel(owner,previous.id);
  });

  await t.test('failed final commit does not cancel or abort descendants',async()=>{
    const parent=await create(),[queued,running]=await dispatch(parent,[{},{}]);await state(running.id,'running');
    const agent=app.get(AgentService),original=agent.run,attempts=app.get(TaskAttempts),finish=attempts.finish;
    const fence=await db.transaction(tx=>attempts.claim(tx,parent)),controller=new AbortController();
    tasks.active.set(running.id,{controller,done:Promise.resolve(),epoch:0});
    agent.run=async()=>{throw Error('fixture provider unavailable');};
    attempts.finish=async()=>{throw Error('fixture final commit failed');};
    try {await assert.rejects(db.withExecution(fence,()=>tasks.execute(parent,new AbortController(),undefined,fence)),/fixture final commit failed/);}
    finally {agent.run=original;attempts.finish=finish;tasks.active.delete(running.id);}
    assert.equal(controller.signal.aborted,false);
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[parent.id])).status,'running');
    assert.equal((await db.one('SELECT state FROM task_attempts WHERE id=$1',[fence.id])).state,'active');
    for(const [child,status] of [[queued,'queued'],[running,'running']]){
      const row=await db.one('SELECT status,stop_requested_at FROM tasks WHERE id=$1',[child.id]);
      assert.equal(row.status,status);assert.equal(row.stop_requested_at,null);
      assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='state' AND data->>'status'='cancelled'",[child.id])).length,0);
    }
    await db.transaction(tx=>finish.call(attempts,tx,fence));
    await state(parent.id,'failed');await state(running.id,'cancelled');await tasks.cancel(owner,queued.id);
  });

  await t.test('a stale coordinator attempt cannot stop a newly claimed project',async()=>{
    const parent=await create(),[child]=await dispatch(parent,[{}]),attempts=app.get(TaskAttempts);
    const stale=await db.transaction(tx=>attempts.claim(tx,parent));
    await db.transaction(tx=>attempts.finish(tx,stale));
    const current=await db.transaction(tx=>attempts.claim(tx,parent));
    await assert.rejects(db.withExecution(stale,()=>tasks.execute(parent,new AbortController(),undefined,stale)),/失去运行资格/);
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[parent.id])).status,'running');
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[child.id])).status,'queued');
    assert.equal((await db.one('SELECT stop_requested_at FROM tasks WHERE id=$1',[child.id])).stop_requested_at,null);
    await db.transaction(tx=>attempts.finish(tx,current));await state(parent.id,'failed');await tasks.cancel(owner,child.id);
  });

  await t.test('restart preserves queued children and messages; running attempts become interrupted',async()=>{
    const parent=await create(),[queued,running]=await dispatch(parent,[{},{}]);
    await state(parent.id,'waiting',{phase:'coordinating'});await state(running.id,'running');
    const message=await coordination.send(owner,running.id,'restart-progress',{to:'parent',kind:'progress',content:'Durable progress'});
    await db.transaction(async tx=>{const current=(await tx.query('SELECT * FROM tasks WHERE id=$1',[running.id])).rows[0];await app.get(TaskAttempts).claim(tx,current);});
    await app.close();await start();
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[queued.id])).status,'queued');
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[running.id])).status,'interrupted');
    assert.equal((await db.one('SELECT state FROM task_attempts WHERE task_id=$1',[running.id])).state,'interrupted');
    assert.equal((await db.rows('SELECT id FROM agent_messages WHERE id=$1',[message.messageId])).length,1);
    await coordination.reconcile();await coordination.reconcile();
    assert.equal((await db.rows("SELECT id FROM agent_messages WHERE sender_id=$1 AND kind='failure'",[running.id])).length,1);
    await tasks.cancel(owner,parent.id);
  });
});
