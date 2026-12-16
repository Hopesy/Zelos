import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,unlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,relative} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

test('project completion, blocked delivery and waiting cancellation publish fixed output; failures remain retryable',{timeout:60000},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-output-lifecycle-'));
  Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture',AGENT_BASE_URL:'http://127.0.0.1:1/v1'});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{TasksService}=await import('../dist/tasks.js');
  const {AgentService}=await import('../dist/agent.js'),{taskWorkspaceRoot}=await import('../dist/workspace-catalog.js');
  const app=await createApp(true),db=app.get(Database),tasks=app.get(TasksService);clearInterval(tasks.timer);
  t.after(async()=>{await app.close();assert.ok(relative(resolve(tmpdir()),resolve(directory)).startsWith('zelos-output-lifecycle-'));await rm(directory,{recursive:true,force:true,maxRetries:5});});
  const owner=randomUUID();await db.query('INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,$4)',[owner,'output-lifecycle@test.example','Fixture','unused']);
  app.get(AgentService).run=async()=>({outcome:'completed'});
  const create=async(status='queued',disposition='reference')=>{
    const id=randomUUID(),bytes=Buffer.from('source'),sha256=createHash('sha256').update(bytes).digest('hex');
    const sources={schemaVersion:'zelos.project-sources.v1',revision:1,sources:[{sourceId:'sha256:'+sha256,sha256,bytes:bytes.length,scope:'whole-original',references:[{path:'source.txt'}],disposition,...disposition==='reference'?{reason:'Project reference'}:{}}]};
    await db.query('INSERT INTO tasks(id,owner_id,title,prompt,status,project_sources) VALUES($1,$2,$3,$3,$4,$5)',[id,owner,'Output lifecycle',status,JSON.stringify(sources)]);
    const root=taskWorkspaceRoot(directory,{id,owner_id:owner});await mkdir(root,{recursive:true});await writeFile(join(root,'source.txt'),bytes);
    return {id,root,manifest:join(root,'deliverables',id,'manifest.json')};
  };
  const event=async id=>(await db.one("SELECT data FROM events WHERE task_id=$1 AND type='project_output' ORDER BY id DESC LIMIT 1",[id]))?.data;
  const settled=async item=>{
    for(let n=0;n<300;n++){await tasks.tick();const value=await event(item.id);if(value&&!tasks.active.has(item.id))return value;await delay(20);}
    throw Error('Output lifecycle timeout: '+JSON.stringify(await db.rows('SELECT id,status,error FROM tasks')));
  };
  const complete=await create();assert.equal((await settled(complete)).status,'ready');
  const completeManifest=JSON.parse(await readFile(complete.manifest,'utf8'));
  assert.equal(completeManifest.executionStatus,'completed');assert.equal(completeManifest.deliveryStatus,'complete');assert.equal(completeManifest.entries.length,1);
  const coordinator=await create();
  await db.query('UPDATE tasks SET coordination_id=id WHERE id=$1',[coordinator.id]);
  assert.equal((await settled(coordinator)).status,'ready','coordinated tasks publish after their execution lease closes');
  assert.equal((await db.one('SELECT state FROM task_attempts WHERE task_id=$1',[coordinator.id])).state,'finished');
  assert.equal(JSON.parse(await readFile(coordinator.manifest,'utf8')).deliveryStatus,'complete');
  assert.equal((await tasks.projectDelivery(owner,coordinator.id)).output.status,'ready');
  const missing=await create('queued','process');assert.equal((await settled(missing)).status,'ready');
  const incomplete=JSON.parse(await readFile(missing.manifest,'utf8'));assert.equal(incomplete.executionStatus,'blocked');assert.equal(incomplete.deliveryStatus,'incomplete');
  assert.equal(incomplete.entries[0].deliveryStatus,'missing');assert.deepEqual(incomplete.files,[]);
  const waiting=await create('waiting','pending');await tasks.cancel(owner,waiting.id);
  assert.equal((await event(waiting.id)).status,'ready');assert.equal(JSON.parse(await readFile(waiting.manifest,'utf8')).executionStatus,'cancelled');
  const broken=await create();await writeFile(join(broken.root,'deliverables'),'existing file blocks export');
  await db.query('UPDATE tasks SET coordination_id=id WHERE id=$1',[broken.id]);
  const failed=await settled(broken);assert.equal(failed.status,'failed');assert.equal(failed.retry,`POST /api/tasks/${broken.id}/project-output`);
  assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[broken.id])).status,'completed','export failure preserves the execution result');
  assert.equal((await tasks.projectOutput(owner,broken.id)).deliveryStatus,'complete','the API index remains available');
  await unlink(join(broken.root,'deliverables'));await tasks.exportProjectOutput(owner,broken.id);
  assert.equal((await event(broken.id)).status,'ready');assert.equal(JSON.parse(await readFile(broken.manifest,'utf8')).projectTaskId,broken.id);
  await tasks.event(broken.id,'project_output',{status:'publishing',version:1});
  assert.equal((await tasks.projectDelivery(owner,broken.id)).output.status,'failed','restart exposes interrupted publication as retryable');
  const {reconcileProjectDelivery}=await import('../dist/project-delivery.js');
  const blocked=async(extra=[])=>{
    const item=await create('blocked');
    const state={runId:randomUUID(),phase:'blocked',outcome:'blocked',steps:[],checks:[{label:'标准交付入口 deliverables/<主任务ID>/manifest.json 与 ZIP 仍未生成',passed:false,evidence:'宿主尚未发布'},...extra]};
    await db.query('UPDATE tasks SET agent_state=$2,error=$3 WHERE id=$1',[item.id,JSON.stringify(state),'标准目录待生成']);
    await db.transaction(async tx=>reconcileProjectDelivery(tx,(await tx.query('SELECT * FROM tasks WHERE id=$1',[item.id])).rows[0],'blocked'));
    return {...item,state};
  };
  const repair=await blocked();
  const {A2AAuth}=await import('../dist/a2a-auth.js'),{A2AService}=await import('../dist/a2a-service.js');
  const credential=await app.get(A2AAuth).create(owner,'State synchronization','full');
  await db.query('INSERT INTO a2a_tasks(task_id,owner_id,credential_id,context_id,request) VALUES($1,$2,$3,$4,$5)',[repair.id,owner,credential.id,randomUUID(),JSON.stringify({type:'zelos.task.v1',executionMode:'project'})]);
  const bridge=app.get(A2AService),priorSnapshot=await bridge.snapshot(owner,repair.id);
  const {TaskState,ListTasksRequest}=await import('@a2a-js/sdk');
  const context={tenant:'',state:new Map([['principal',{id:credential.id,owner_id:owner,permission_mode:'full'}]])};
  for(const failWrite of [false,true]) {
    const item=await blocked(),agent=app.get(AgentService),run=agent.run,emit=tasks.event;
    if(failWrite)await writeFile(join(item.root,'deliverables'),'prevents publication');
    await db.query("UPDATE tasks SET source='a2a',status='queued',coordination_id=id WHERE id=$1",[item.id]);
    await db.query('INSERT INTO a2a_tasks(task_id,owner_id,credential_id,context_id,request) VALUES($1,$2,$3,$4,$5)',[item.id,owner,credential.id,randomUUID(),JSON.stringify({type:'zelos.task.v1',executionMode:'agent'})]);
    agent.run=async()=>({outcome:'blocked',summary:'Awaiting publication'});
    let during,listed;
    tasks.event=async function(id,type,data){
      const saved=await emit.call(tasks,id,type,data);
      if(id===item.id&&type==='project_output'&&data.status==='publishing'){
        during=(await bridge.snapshot(owner,id)).status.state;
        listed=(await bridge.listTasks(ListTasksRequest.fromJSON({status:'TASK_STATE_WORKING'}),context)).tasks.some(t=>t.id===id);
      }
      return saved;
    };
    try{
      assert.equal((await settled(item)).status,failWrite?'failed':'ready');
      assert.equal(during,TaskState.TASK_STATE_WORKING);
      assert.equal(listed,true);
      assert.equal((await bridge.snapshot(owner,item.id)).status.state,failWrite?TaskState.TASK_STATE_FAILED:TaskState.TASK_STATE_COMPLETED);
    }finally{agent.run=run;tasks.event=emit;}
  }
  assert.ok((await db.one('SELECT final_snapshot FROM a2a_tasks WHERE task_id=$1',[repair.id])).final_snapshot);
  await tasks.exportProjectOutput(owner,repair.id);
  const repaired=await tasks.get(owner,repair.id),published=JSON.parse(await readFile(repair.manifest,'utf8'));
  assert.equal(repaired.status,'completed');assert.equal(repaired.error,null);assert.equal(repaired.agent_state.outcome,'completed');
  assert.equal(repaired.agent_state.checks[0].passed,true);assert.match(repaired.agent_state.checks[0].evidence,/revision/);
  assert.equal(repaired.project_delivery.executionStatus,'completed');assert.equal(repaired.project_delivery.reviewStatus,'pending');
  assert.equal(published.executionStatus,'completed');assert.equal(published.version,repaired.project_delivery.version);assert.equal(published.version,2);
  const currentSnapshot=await bridge.snapshot(owner,repair.id);
  assert.notEqual(currentSnapshot.status.state,priorSnapshot.status.state);
  assert.equal(currentSnapshot.metadata.projectDelivery.executionStatus,'completed');
  assert.equal(currentSnapshot.metadata.projectDelivery.reviewStatus,'pending');
  assert.match(JSON.stringify(currentSnapshot.status.message),/项目交付已完成/);
  assert.deepEqual(published,JSON.parse(JSON.stringify(await tasks.projectOutput(owner,repair.id))));
  const audit=await db.one("SELECT data FROM events WHERE task_id=$1 AND type='project_completion'",[repair.id]);
  assert.deepEqual(audit.data.previousChecks,repair.state.checks);assert.equal((await event(repair.id)).status,'ready');
  await tasks.exportProjectOutput(owner,repair.id);assert.deepEqual(JSON.parse(JSON.stringify(await tasks.projectOutput(owner,repair.id))),published);
  assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='project_completion'",[repair.id])).length,1);
  const failedRepair=await blocked();await writeFile(join(failedRepair.root,'deliverables'),'blocks publication');
  await assert.rejects(tasks.exportProjectOutput(owner,failedRepair.id));
  assert.equal((await tasks.get(owner,failedRepair.id)).status,'blocked');assert.equal((await tasks.get(owner,failedRepair.id)).agent_state.checks[0].passed,false);
  const other=await blocked([{label:'端子编号重复',passed:false,evidence:'X1:7 重复'}]);await tasks.exportProjectOutput(owner,other.id);
  assert.equal((await tasks.get(owner,other.id)).status,'blocked');assert.equal(JSON.parse(await readFile(other.manifest,'utf8')).executionStatus,'blocked');
  const unfinished=await blocked();await db.query("UPDATE tasks SET agent_state=jsonb_set(agent_state,'{steps}',$2) WHERE id=$1",[unfinished.id,JSON.stringify([{id:'1',title:'识别',status:'pending'}])]);
  await tasks.exportProjectOutput(owner,unfinished.id);assert.equal((await tasks.get(owner,unfinished.id)).status,'blocked');
  const raced=await blocked(),originalBytes=tasks.files.bytes,originalEvent=tasks.event.bind(tasks);
  tasks.event=async(id,type,data)=>{const result=await originalEvent(id,type,data);if(id===raced.id&&type==='project_output'&&data.status==='publishing')await db.query("UPDATE tasks SET status='interrupted',updated=now() WHERE id=$1",[id]);return result;};
  try{await assert.rejects(tasks.exportProjectOutput(owner,raced.id),/状态已变化|项目结束/);assert.equal((await tasks.get(owner,raced.id)).status,'interrupted');}
  finally{tasks.event=originalEvent;tasks.files.bytes=originalBytes;}
  for(const status of ['blocked','failed','cancelled','interrupted','completed']){
    const conversation=await create(status);
    await db.query('UPDATE tasks SET coordination_id=id WHERE id=$1',[conversation.id]);
    const before=await tasks.get(owner,conversation.id);
    await db.transaction(tx=>reconcileProjectDelivery(tx,before,status));
    await tasks.exportProjectOutput(owner,conversation.id);
    const original=await readFile(conversation.manifest),summary=(await tasks.get(owner,conversation.id)).project_delivery;
    const next=await tasks.followup(owner,conversation.id,'请继续核对交付中的待复核项');
    assert.equal(next.id,conversation.id);assert.equal(next.status,'queued');assert.equal(next.coordination_id,conversation.id);
    assert.deepEqual(next.project_sources,before.project_sources);assert.deepEqual(next.project_delivery,summary);
    assert.deepEqual(await readFile(conversation.manifest),original,'a dialogue message preserves the published revision');
    assert.equal((await db.one("SELECT content FROM messages WHERE task_id=$1 AND role='user' ORDER BY created DESC LIMIT 1",[next.id])).content,'请继续核对交付中的待复核项');
  }
});
