import test from 'node:test';
import './helpers/no-container-bootstrap.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { SendMessageRequest, GetTaskRequest, ListTasksRequest, TaskState } from '@a2a-js/sdk';

test('project coordination contracts: messages, A2A questions, retries, cancellation and restart', {timeout:90000}, async t=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-coordination-contract-'));
  Object.assign(process.env,{DATA_DIR:directory,ZELOS_HOME:directory,DATABASE_URL:'',NODE_ENV:'test',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture',AGENT_BASE_URL:'http://127.0.0.1:1/v1'});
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

  await t.test('one policy controls ordinary requests, nested questions, replay and in-place recovery',async()=>{
    const limits=tasks.config.agentLimits;
    let now=Date.now()+5000;
    const configure=async agent=>{
      await writeFile(limits.file,JSON.stringify({agent}));
      await limits.refresh(now+=4000);
    };
    const {id}=await a2a.sendMessage(request('General work'),context);
    const parent=await db.one('SELECT * FROM tasks WHERE id=$1',[id]);
    const spec={workspace:'isolated',title:'Evidence',prompt:'Read the supplied evidence'};
    try{
      await configure({maxConcurrency:16,maxChildren:0});
      await assert.rejects(dispatch(parent,[spec]),/关闭子任务/);
      assert.equal((await db.one('SELECT coordination_id FROM tasks WHERE id=$1',[id])).coordination_id,null);
      await configure({maxConcurrency:20,maxChildren:2,maxDepth:2});
      await state(id,'running');
      const callId=randomUUID(),spawn=()=>tasks.delegate(parent,callId,{background:true,mode:'parallel',tasks:[spec]},new AbortController().signal);
      const [a]=await spawn(),[b]=await dispatch(parent,[spec]);
      assert.equal((await spawn())[0].id,a.id);
      await assert.rejects(dispatch(parent,[spec]),/上限 2/);
      await state(b.id,'failed');
      assert.equal((await dispatch(parent,[{...spec,retryOf:b.id}]))[0].id,b.id);
      const direct=await db.one('SELECT * FROM tasks WHERE id=$1',[a.id]);
      const [leaf]=await dispatch(direct,[spec]);
      await assert.rejects(dispatch(await db.one('SELECT * FROM tasks WHERE id=$1',[leaf.id]),[spec]),/最大委派深度/);
      const question={id:randomUUID(),title:'Continue?',options:[]};
      await state(leaf.id,'waiting',{question,phase:'waiting'});
      await state(a.id,'waiting',{phase:'coordinating'});
      await state(id,'waiting',{phase:'coordinating'});
      assert.equal((await get(id)).metadata.questions[0].taskId,leaf.id);
      assert.ok((await list('TASK_STATE_INPUT_REQUIRED')).tasks.some(item=>item.id===id));
      await a2a.sendMessage(request('yes',{questionId:question.id},{taskId:id}),context);
      assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[leaf.id])).status,'queued');
    }finally{
      await tasks.cancel(owner,id);
      await rm(limits.file,{force:true});
      await limits.refresh(now+4000);
    }
  });

  await t.test('output truncation closes outstanding dispatches and old questions',async()=>{
    const parent=await create(),[queued,waiting]=await dispatch(parent,[{},{}]);
    await state(waiting.id,'waiting',{phase:'waiting',question:{id:randomUUID(),title:'Pending'}});
    const agent=app.get(AgentService),original=agent.run;
    agent.run=async()=>{
      await state(parent.id,'running',{responseIncomplete:true});
      return {outcome:'blocked',summary:'truncated'};
    };
    try{await tasks.execute(parent,new AbortController());}finally{agent.run=original;}
    assert.equal((await get(parent.id)).status.state,TaskState.TASK_STATE_FAILED);
    for(const child of [queued,waiting]){
      const row=await db.one('SELECT status,agent_state FROM tasks WHERE id=$1',[child.id]);
      assert.equal(row.status,'cancelled');
      assert.equal(row.agent_state.question,undefined);
    }
  });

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
    assert.equal(external.metadata.children.find(item=>item.taskId===child.id).provider,'zelos');assert.equal(external.metadata.children.find(item=>item.taskId===child.id).model,'fixture');
    assert.ok((await list('TASK_STATE_INPUT_REQUIRED')).tasks.some(task=>task.id===parent.id));
    await a2a.sendMessage(request('A',{questionId:humanQuestion.id},{taskId:parent.id}),context);
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[child.id])).status,'queued');
    await tasks.cancel(owner,parent.id);await coordination.reconcile();
    assert.ok((await db.rows('SELECT status FROM tasks WHERE id=$1 OR parent_task_id=$1',[parent.id])).every(task=>task.status==='cancelled'));
    await assert.rejects(coordination.send(owner,child.id,'late',{to:'parent',kind:'information',content:'Late result'}),/结束|停止/);
    assert.equal((await get(parent.id)).status.state,TaskState.TASK_STATE_CANCELED);
  });

  await t.test('question threads survive long history, deduplicate answers and invalidate stopped requests',async()=>{
    const parent=await create(),[a,b]=await dispatch(parent,[{},{}]);
    await state(a.id,'running');await state(b.id,'running');
    const qa=await coordination.send(owner,a.id,'question-a',{to:'parent',kind:'question',content:'Source A?'});
    const qb=await coordination.send(owner,b.id,'question-b',{to:'parent',kind:'question',content:'Source B?'});
    for(let i=0;i<25;i++)await coordination.send(owner,a.id,`progress-${i}`,{to:'parent',kind:'progress',content:`page ${i}`});
    const pending=await coordination.messages(owner,parent.id,{unresolvedOnly:true});
    assert.equal(pending.total,2);assert.ok(pending.messages.every(m=>m.question_status==='awaiting_answer'));
    const first=await coordination.messages(owner,parent.id,{limit:7});
    const seen=new Set(first.messages.map(m=>m.id));let cursor=first.nextCursor;
    await coordination.send(owner,a.id,'new-progress',{to:'parent',kind:'progress',content:'later'});
    while(cursor){const page=await coordination.messages(owner,parent.id,{limit:7,before:cursor});for(const m of page.messages){assert.ok(!seen.has(m.id));seen.add(m.id);}cursor=page.nextCursor;}
    assert.equal(seen.size,27);assert.ok(seen.has(qa.messageId)&&seen.has(qb.messageId));
    assert.equal((await coordination.messages(owner,b.id,{})).total,1,'siblings cannot read each other');
    await assert.rejects(coordination.messages(randomUUID(),parent.id,{}),/任务不存在/);
    await assert.rejects(coordination.messages(owner,b.id,{before:qa.messageId}),/游标/);
    await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'input_delivered',$2)",[parent.id,JSON.stringify({key:qa.messageId})]);
    await coordination.acknowledge(owner,parent.id,qa.messageId);
    assert.equal((await coordination.messages(owner,parent.id,{unresolvedOnly:true})).total,2,'acknowledging a question does not answer it');
    await state(a.id,'waiting',{phase:'coordinating'});await state(b.id,'waiting',{phase:'coordinating'});
    const answer={to:a.id,kind:'answer',requestId:qa.messageId,content:'Use A'};
    const results=await Promise.all([coordination.send(owner,parent.id,'answer-a',answer),coordination.send(owner,parent.id,'answer-a-again',answer)]);
    assert.equal(results[0].messageId,results[1].messageId);
    assert.equal((await db.one("SELECT count(*) AS n FROM agent_messages WHERE request_id=$1 AND kind='answer'",[qa.messageId])).n,1);
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[b.id])).status,'waiting');
    await assert.rejects(coordination.send(owner,parent.id,'conflicting-answer',{...answer,content:'Use B'}),/已有不同答复/);
    await assert.rejects(coordination.send(owner,parent.id,'answer-a',{...answer,requestId:qb.messageId}),/不同内容/);
    assert.equal((await coordination.messages(owner,parent.id,{unresolvedOnly:true})).total,1);
    await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'input_delivered',$2)",[a.id,JSON.stringify({key:results[0].messageId})]);
    await coordination.acknowledge(owner,a.id,results[0].messageId);
    assert.equal((await coordination.messages(owner,parent.id,{questionsOnly:true})).messages.find(m=>m.id===qa.messageId).question_status,'processed');
    await tasks.cancel(owner,b.id);
    await dispatch(parent,[{retryOf:b.id}]);
    assert.equal((await coordination.messages(owner,parent.id,{questionsOnly:true})).messages.find(m=>m.id===qb.messageId).question_status,'invalidated');
    await assert.rejects(coordination.send(owner,parent.id,'late-answer',{to:b.id,kind:'answer',requestId:qb.messageId,content:'B'}),/失效/);
  });

  await t.test('retry continues the same ID, title, session and snapshot; rejects uncertain effects',async()=>{
    const parent=await create(),[child]=await dispatch(parent,[{inputFiles:['source.txt']}]);
    const root=taskWorkspaceRoot(directory,parent);await mkdir(root,{recursive:true});await writeFile(join(root,'source.txt'),'original bytes');
    const previous=await prepareSubtaskWorkspace(root,child.id,['source.txt']);
    await mkdir(join(root,'.zelos/prompts'),{recursive:true});await writeFile(join(root,'.zelos/prompts/drawing-context.md'),'Shared project guidance');
    const childRecord=await db.one('SELECT * FROM tasks WHERE id=$1',[child.id]);
    const resources=await app.get(AgentResources).snapshot(childRecord,'fixture-resources');
    assert.ok(resources.prompts.some(prompt=>prompt.name==='drawing-context'&&prompt.content==='Shared project guidance'));
    await state(child.id,'failed');
    const manager=SessionManager.create(previous,join(directory,'sessions',child.id));
    manager.appendMessage({role:'user',content:'Recognize this original drawing',timestamp:Date.now()});
    manager.appendMessage({role:'assistant',content:[{type:'text',text:'Partial work retained'}],api:'openai-completions',provider:'fixture',model:'fixture',stopReason:'stop',timestamp:Date.now(),usage:{input:1,output:1,cacheRead:0,cacheWrite:0,totalTokens:2,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}});
    await db.query("UPDATE tasks SET session_path=$2,output='Partial work retained' WHERE id=$1",[child.id,manager.getSessionFile()]);
    await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'tool_receipt',$2)",[child.id,JSON.stringify({key:'effect',status:'started'})]);
    await assert.rejects(dispatch(parent,[{retryOf:child.id,inputFiles:['source.txt']}]),/未.*操作/);
    await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'tool_receipt',$2)",[child.id,JSON.stringify({key:'effect',status:'completed'})]);
    const callId=randomUUID(),request={mode:'parallel',background:true,tasks:[{title:'Drawing - 重发1',prompt:'Continue from the saved result',workspace:'isolated',retryOf:child.id,inputFiles:['source.txt']}]};
    const [retry]=await tasks.delegate(parent,callId,request,new AbortController().signal);
    assert.equal(retry.id,child.id);assert.equal(retry.title,'Drawing');assert.equal(retry.status,'queued');
    const continued=await db.one('SELECT * FROM tasks WHERE id=$1',[child.id]);
    assert.equal(continued.session_path,manager.getSessionFile());assert.equal(continued.output,'Partial work retained');
    assert.equal(continued.agent_state.resume,true);assert.equal(continued.subtask_spec.retryOf,undefined);
    assert.equal((await coordination.list(parent.id)).length,1);
    assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='agent_input'",[child.id])).length,1);
    assert.equal((await tasks.delegate(parent,callId,request,new AbortController().signal))[0].id,child.id);
    assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='resume'",[child.id])).length,1);
    await assert.rejects(tasks.delegate(parent,callId,{...request,tasks:[{...request.tasks[0],prompt:'Different request'}]},new AbortController().signal),/参数冲突/);
    await writeFile(join(root,'source.txt'),'changed original');
    const retryRoot=await prepareSubtaskWorkspace(root,retry.id,['source.txt']);
    assert.equal(await readFile(join(retryRoot,'input/source.txt'),'utf8'),'original bytes');
    assert.equal((await coordination.list(parent.id))[0].superseded_by,null);
    await writeFile(join(previous,'input/source.txt'),'damaged snapshot');
    await assert.rejects(prepareSubtaskWorkspace(root,randomUUID(),['source.txt'],undefined,child.id),/快照已变更/);
    await tasks.cancel(owner,parent.id);
    await db.query('UPDATE tasks SET coordination_id=$2 WHERE id=$1',[parent.id,randomUUID()]);
    assert.deepEqual(await coordination.list(parent.id),[]);
  });

  await t.test('startup input failure is replaced atomically under the original title; old calls stay idempotent',async()=>{
    const parent=await create(),callId=randomUUID();await state(parent.id,'running');
    const original={mode:'parallel',background:true,tasks:[{title:'PDF-220B',prompt:'Recognize original PDF',workspace:'isolated',inputFiles:['wrong.pdf']}]};
    const [child]=await tasks.delegate(parent,callId,original,new AbortController().signal);
    const modelBefore=await tasks.models.profiles.task(owner,child.id);
    assert.ok(modelBefore);
    await db.query("INSERT INTO task_resource_bindings(task_id,owner_id,payload,metadata) VALUES($1,$2,'frozen',$3)",[child.id,owner,JSON.stringify({revision:7})]);
    const root=taskWorkspaceRoot(directory,parent);await mkdir(root,{recursive:true});
    await writeFile(join(root,'correct.pdf'),'original PDF bytes');
    await assert.rejects(prepareSubtaskWorkspace(root,child.id,['wrong.pdf']),/ENOENT/);
    await state(child.id,'failed');
    const failedAttempt=await db.one('SELECT * FROM tasks WHERE id=$1',[child.id]);
    await db.transaction(tx=>coordination.publishResult(tx,failedAttempt,'startup-failed','failed'));
    const failure=await db.one("SELECT id FROM agent_messages WHERE sender_id=$1 AND kind='failure'",[child.id]);
    assert.ok(failure);
    const spec={title:'PDF-220B - 重发1',prompt:'Recognize correct PDF',workspace:'isolated',inputFiles:['correct.pdf'],retryOf:child.id};
    await assert.rejects(dispatch(parent,[spec]),/replaceFailedStartup/);
    assert.ok(await db.one('SELECT id FROM tasks WHERE id=$1',[child.id]));
    // Simulate a task dispatched by the old host, which had no durable call receipt.
    await db.query("DELETE FROM events WHERE task_id=$1 AND type='subtask_dispatch'",[parent.id]);
    const replaceCall=randomUUID(),replacement={mode:'parallel',background:true,tasks:[{...spec,replaceFailedStartup:true}]};
    const [next]=await tasks.delegate(parent,replaceCall,replacement,new AbortController().signal);
    assert.deepEqual(await tasks.models.profiles.task(owner,next.id),modelBefore);
    assert.deepEqual(await db.one('SELECT payload,metadata FROM task_resource_bindings WHERE task_id=$1',[next.id]),{payload:'frozen',metadata:{revision:7}});
    assert.notEqual(next.id,child.id);assert.equal(next.title,'PDF-220B');assert.equal(next.retryOf,undefined);
    assert.equal(await db.one('SELECT id FROM tasks WHERE id=$1',[child.id]),undefined);
    assert.deepEqual((await coordination.list(parent.id)).map(c=>c.id),[next.id]);
    assert.ok(await db.one("SELECT id FROM events WHERE task_id=$1 AND type='input_cancelled' AND data->>'key'=$2",[parent.id,failure.id]));
    const replacementRoot=await prepareSubtaskWorkspace(root,next.id,['correct.pdf']);
    assert.equal(await readFile(join(replacementRoot,'input/correct.pdf'),'utf8'),'original PDF bytes');
    assert.equal((await tasks.delegate(parent,replaceCall,replacement,new AbortController().signal))[0].id,next.id);
    assert.equal((await tasks.delegate(parent,callId,original,new AbortController().signal))[0].id,next.id);
    assert.equal((await coordination.list(parent.id)).length,1);
    await state(next.id,'completed');assert.equal((await get(parent.id)).metadata.children.length,1);
    await tasks.cancel(owner,parent.id);
  });

  await t.test('startup retry without changed inputs reuses the original task and name',async()=>{
    const parent=await create(),[child]=await dispatch(parent,[{inputFiles:['source.txt']}]);
    await state(child.id,'failed');
    const [continued]=await dispatch(parent,[{title:'New name ignored',retryOf:child.id,inputFiles:['source.txt']}]);
    assert.equal(continued.id,child.id);assert.equal(continued.title,'Drawing');
    assert.equal((await db.one('SELECT agent_state FROM tasks WHERE id=$1',[child.id])).agent_state.resume,false);
    assert.equal((await coordination.list(parent.id)).length,1);await tasks.cancel(owner,parent.id);
  });

  await t.test('replacement refuses execution evidence, artifacts, active attempts and other projects',async()=>{
    for(const evidence of ['session','receipt','artifact','active','other-project']){
      const parent=await create(),[child]=await dispatch(parent,[{inputFiles:['source.txt']}]);
      await state(child.id,'failed');
      if(evidence==='session')await db.query("UPDATE tasks SET session_path='missing-session.jsonl' WHERE id=$1",[child.id]);
      if(evidence==='receipt')await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'tool_receipt',$2)",[child.id,JSON.stringify({key:'write',status:'completed'})]);
      if(evidence==='artifact')await db.query("INSERT INTO files(id,owner_id,task_id,name,path,size,kind) VALUES($1,$2,$3,'result.json','result.json',10,'artifact')",[randomUUID(),owner,child.id]);
      if(evidence==='active')await db.transaction(tx=>app.get(TaskAttempts).claim(tx,child));
      if(evidence==='other-project')await db.query('UPDATE tasks SET coordination_id=$2 WHERE id=$1',[child.id,randomUUID()]);
      await assert.rejects(dispatch(parent,[{retryOf:child.id,replaceFailedStartup:true,inputFiles:['source.txt']}]),/仅允许|尚未结束|本项目/);
      assert.ok(await db.one('SELECT id FROM tasks WHERE id=$1',[child.id]));
      await db.query("UPDATE task_attempts SET state='finished',finished=now() WHERE task_id=$1 AND state='active'",[child.id]);
      await tasks.cancel(owner,parent.id);
    }
  });

  await t.test('a later invalid item rolls back replacement and its old failure notice',async()=>{
    const parent=await create(),[child]=await dispatch(parent,[{inputFiles:['wrong.pdf']}]);await state(child.id,'failed');
    await assert.rejects(dispatch(parent,[{retryOf:child.id,replaceFailedStartup:true,inputFiles:['correct.pdf']},{retryOf:randomUUID()}]),/本项目/);
    assert.ok(await db.one('SELECT id FROM tasks WHERE id=$1',[child.id]));
    assert.deepEqual((await coordination.list(parent.id)).map(c=>c.id),[child.id]);
    await tasks.cancel(owner,parent.id);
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

  await t.test('message crash windows, repeated native compaction and late epochs preserve the question ledger',async()=>{
    const {AgentInputs}=await import('../dist/agent-inputs.js'),{AgentCheckpoint}=await import('../dist/agent-checkpoint.js'),{AgentExecution}=await import('../dist/agent-execution.js');
    const parent=await create(),[child]=await dispatch(parent,[{}]);await state(child.id,'running');
    const question=await coordination.send(owner,child.id,'durable-question',{to:'parent',kind:'question',content:'Original unresolved question'});
    assert.equal((await tasks.agentMessages(owner,parent.id,{unresolvedOnly:true})).messages[0].injected,false,'committed outbox is not a native receipt');
    let manager=SessionManager.create(directory,join(directory,randomUUID()));
    manager.appendMessage({role:'user',content:'Start project',timestamp:1});
    const native=()=>({_pendingNextTurnMessages:[],get sessionFile(){return manager.getSessionFile();},get sessionManager(){return manager;},isIdle:true,isStreaming:false,clearQueue(){},
      sendCustomMessage:async value=>{manager.appendCustomMessageEntry(value.customType,value.content,value.display,value.details);}});
    let failAck=true;
    const broken=new Proxy(db,{get(target,key){if(key==='query')return async(sql,values)=>{if(failAck&&sql.includes("'input_delivered'")){failAck=false;throw Error('crash after native append');}return target.query(sql,values);};const value=target[key];return typeof value==='function'?value.bind(target):value;}});
    let queue=new AgentInputs(broken,parent.id,native());
    const pending=await queue.next();assert.equal(pending.key,question.messageId);
    await assert.rejects(queue.deliver(pending,false),/crash after native append/);queue.dispose();
    manager=SessionManager.open(manager.getSessionFile());queue=new AgentInputs(db,parent.id,native());
    assert.equal(await queue.next(),undefined,'native receipt repairs missing DB acknowledgement without replay');
    assert.equal(manager.getEntries().filter(entry=>entry.type==='custom_message'&&entry.details?.zelosInput?.key===question.messageId).length,1);
    assert.ok((await tasks.agentMessages(owner,parent.id,{unresolvedOnly:true})).messages[0].injected_at);
    for(let i=0;i<45;i++)await coordination.send(owner,child.id,'older-'+i,{to:'parent',kind:'question',content:'Question '+i});
    for(let i=0;i<3;i++){const keep=manager.appendMessage({role:'user',content:'Later history '+i,timestamp:10+i});manager.appendCompaction('Fixture compacted project history '+i,keep,10000);}
    queue.dispose();manager=SessionManager.open(manager.getSessionFile());
    assert.equal(manager.getEntries().filter(entry=>entry.type==='compaction').length,3);
    const execution=new AgentExecution(db,parent,{autoCompact:true,retries:0},async()=>{},()=>{});
    assert.match(await new AgentCheckpoint(db,parent.id,execution,[],8192).context(),/"unansweredAgentQuestions":46/);
    const found=new Set();let before;
    do{const page=await tasks.agentMessages(owner,parent.id,{unresolvedOnly:true,limit:7,before});for(const item of page.messages){assert.ok(!found.has(item.id));found.add(item.id);}before=page.nextCursor;}while(before);
    assert.equal(found.size,46);assert.ok(found.has(question.messageId),'oldest question remains reachable outside recent native context');
    await state(parent.id,'running');await state(child.id,'waiting',{phase:'coordinating'});
    const answer=await coordination.send(owner,parent.id,'answer-after-compaction',{to:child.id,kind:'answer',requestId:question.messageId,content:'Use X1'});
    const childManager=SessionManager.create(directory,join(directory,randomUUID()));childManager.appendMessage({role:'user',content:'Resume child',timestamp:1});
    const childNative={_pendingNextTurnMessages:[],sessionManager:childManager,sessionFile:childManager.getSessionFile(),isIdle:true,isStreaming:false,clearQueue(){},sendCustomMessage:async value=>{childManager.appendCustomMessageEntry(value.customType,value.content,value.display,value.details);}};
    const childQueue=new AgentInputs(db,child.id,childNative),answerInput=await childQueue.next();assert.equal(answerInput.key,answer.messageId);await childQueue.deliver(answerInput,false);childQueue.dispose();
    const reopened=SessionManager.open(childManager.getSessionFile()),resumed=new AgentInputs(db,child.id,{...childNative,sessionManager:reopened,sessionFile:reopened.getSessionFile()});
    assert.equal(await resumed.next(),undefined);resumed.dispose();await coordination.acknowledge(owner,child.id,answer.messageId);
    assert.equal((await tasks.agentMessages(owner,parent.id,{questionsOnly:true,limit:100})).messages.find(item=>item.id===question.messageId).question_status,'processed');
    await state(child.id,'completed');const old=await db.one('SELECT * FROM tasks WHERE id=$1',[child.id]);
    await db.query('UPDATE tasks SET execution_epoch=execution_epoch+1 WHERE id=$1',[child.id]);
    await db.transaction(tx=>coordination.publishResult(tx,old,'late-old-epoch','completed'));
    assert.equal((await db.rows("SELECT id FROM agent_messages WHERE sender_id=$1 AND operation_key='late-old-epoch'",[child.id])).length,0);
    const fresh=await db.one('SELECT * FROM tasks WHERE id=$1',[child.id]);
    await state(parent.id,'waiting',{phase:'coordinating'});await tasks.cancel(owner,parent.id);await db.transaction(tx=>coordination.publishResult(tx,fresh,'late-after-cancel','completed'));
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[parent.id])).status,'cancelled');
    assert.equal((await db.rows("SELECT id FROM agent_messages WHERE sender_id=$1 AND operation_key='late-after-cancel'",[child.id])).length,0);
  });
  await t.test('restart preserves queued children and messages; running attempts become interrupted',async()=>{
    const parent=await create(),[queued,running]=await dispatch(parent,[{},{}]);
    await state(parent.id,'waiting',{phase:'coordinating'});await state(running.id,'running');
    const device=randomUUID(),workspace=randomUUID(),runId=randomUUID(),ordinary=randomUUID(),ordinaryRun=randomUUID();
    await db.query("INSERT INTO execution_devices(id,owner_id,name,platform,token_hash) VALUES($1,$2,'Offline recovery','win32',$1)",[device,owner]);
    await db.query("INSERT INTO workspace_catalog(id,owner_id,name,execution_target,device_id) VALUES($1,$2,'Recovery','desktop',$3)",[workspace,owner,device]);
    await db.query('UPDATE tasks SET workspace_id=$2,agent_state=$3 WHERE id=$1',[running.id,workspace,JSON.stringify({runId})]);
    await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status,agent_state) VALUES($1,$2,$3,'Interrupted ordinary','fixture','running',$4)",[ordinary,owner,workspace,JSON.stringify({runId:ordinaryRun})]);
    // Device cleanup follows actual dispatch ownership. These receipts represent
    // commands sent before the crash; an undispatched run only needs sealing.
    for(const [task,run] of [[running.id,runId],[ordinary,ordinaryRun]])await db.query(
      "INSERT INTO execution_calls(id,owner_id,device_id,workspace_id,task_id,run_id,digest,status) VALUES($1,$2,$3,$4,$5,$6,'fixture','completed')",
      [randomUUID(),owner,device,workspace,task,run]);
    const undispatched=randomUUID(),undispatchedRun=randomUUID();
    await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status,agent_state) VALUES($1,$2,$3,'No dispatched command','fixture','running',$4)",[undispatched,owner,workspace,JSON.stringify({runId:undispatchedRun})]);
    const message=await coordination.send(owner,running.id,'restart-progress',{to:'parent',kind:'progress',content:'Durable progress'});
    await db.transaction(async tx=>{const current=(await tx.query('SELECT * FROM tasks WHERE id=$1',[running.id])).rows[0];await app.get(TaskAttempts).claim(tx,current);});
    await app.close();await start();
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[queued.id])).status,'queued');
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[running.id])).status,'interrupted');
    assert.equal((await db.one('SELECT state FROM task_attempts WHERE task_id=$1',[running.id])).state,'interrupted');
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[ordinary])).status,'interrupted');
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[undispatched])).status,'interrupted');
    for(const [task,run] of [[running.id,runId],[ordinary,ordinaryRun],[undispatched,undispatchedRun]])
      assert.equal((await db.one('SELECT execution_released_run_id FROM tasks WHERE id=$1',[task])).execution_released_run_id,run);
    assert.deepEqual((await db.rows('SELECT run_id FROM execution_releases WHERE device_id=$1',[device])).map(row=>row.run_id).sort(),[runId,ordinaryRun].sort());
    assert.equal((await db.rows('SELECT id FROM agent_messages WHERE id=$1',[message.messageId])).length,1);
    await coordination.reconcile();await coordination.reconcile();
    assert.equal((await db.rows("SELECT id FROM agent_messages WHERE sender_id=$1 AND kind='failure'",[running.id])).length,1);
    await tasks.cancel(owner,parent.id);
  });
});
