import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { SendMessageRequest, GetTaskRequest, TaskState } from '@a2a-js/sdk';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';

test('async project agents: real Pi contexts, parent questions, durable receipts, isolated artifacts and headless scheduling', {timeout:120000}, async t=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-coordination-'));
  let app,db,owner,parent,service,files,coordination;
  const requests=[],started=new Set(),recovered=new Set();let releaseB,maxChildren=0,parentFailures=0,childFailures=0;
  const model=createServer(async(req,res)=>{
    try{
      let raw='';for await(const chunk of req)raw+=chunk;
      const body=JSON.parse(raw);if(answerTitleRequest(body,res))return;requests.push(body);
      const text=body.messages.map(message=>typeof message.content==='string'?message.content:JSON.stringify(message.content)).join('\n');
      const tools=body.messages.filter(message=>message.role==='tool');
      const names=body.tools.map(tool=>tool.function.name);
      const respond=(name,args,answer)=>{
        if(res.destroyed)return;
        const delta=name?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{role:'assistant',content:answer};
        res.writeHead(200,{'Content-Type':'text/event-stream'});
        res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',model:'fixture',choices:[{index:0,delta,finish_reason:name?'tool_calls':'stop'}],usage:{prompt_tokens:80,completion_tokens:20,total_tokens:100}})}\n\ndata: [DONE]\n\n`);
      };
      const finish=()=>respond('finish_task',{outcome:'completed',summary:'Fixture delivery checked',checks:[{label:'Artifact',passed:true,evidence:'The isolated result was registered'}]});
      if(names.includes('spawn_agents')){
        const children=await db.rows('SELECT id,status FROM tasks WHERE parent_task_id=$1',[parent.id]);
        if(!children.length)return respond('spawn_agents',{mode:'parallel',tasks:['A','B'].map(label=>({title:'Drawing '+label,prompt:'WORKER_'+label,workspace:'isolated',inputFiles:['source-'+label+'.txt']}))});
        if(parentFailures++<3){res.statusCode=503;return res.end(JSON.stringify({error:{message:'503 temporarily unavailable'}}));}
        const question=await db.one("SELECT * FROM agent_messages m WHERE recipient_id=$1 AND kind='question' AND NOT EXISTS(SELECT 1 FROM agent_messages answer WHERE answer.request_id=m.id AND answer.kind='answer')",[parent.id]);
        if(question&&text.includes(question.id))return respond('send_agent_message',{to:question.sender_id,kind:'answer',requestId:question.id,content:'Use terminal group A.'});
        if(children.every(child=>child.status==='completed')){
          if(!tools.some(tool=>String(tool.content).includes('Fixture delivery checked')))return finish();
          return respond(null,null,'Project delivery complete.');
        }
        return respond(null,null,'Drawings are running; awaiting their messages.');
      }
      assert.ok(!names.includes('delegate_tasks')&&!names.includes('spawn_agents'));
      assert.doesNotMatch(text,/PARENT_PRIVATE|unrelated attachment/);
      const label=text.includes('WORKER_A')?'A':'B';
      started.add(label);maxChildren=Math.max(maxChildren,Number((await db.one("SELECT count(*) AS n FROM tasks WHERE parent_task_id=$1 AND status='running'",[parent.id])).n));
      if(label==='A')releaseB?.();
      if(label==='B'&&!started.has('A'))await new Promise(done=>{releaseB=done;});
      const own=await db.one('SELECT * FROM tasks WHERE parent_task_id=$1 AND title=$2',[parent.id,'Drawing '+label]);
      if(label==='A'){
        const question=await db.one("SELECT * FROM agent_messages WHERE sender_id=$1 AND kind='question'",[own.id]);
        if(!question)return respond('send_agent_message',{to:'parent',kind:'question',content:'Which terminal group should I use?'});
        const answer=await db.one("SELECT * FROM agent_messages WHERE recipient_id=$1 AND kind='answer'",[own.id]);
        if(!answer||!text.includes(answer.id))return respond(null,null,'Waiting for coordinator clarification.');
        if(!answer.processed_at)return respond('ack_agent_message',{messageId:answer.id});
      }
      if(!tools.some(tool=>String(tool.content).includes('source fixture '+label)))return respond('read',{path:'input/source-'+label+'.txt'});
      const artifact=await db.one("SELECT id FROM files WHERE task_id=$1 AND name='result.json'",[own.id]);
      if(!artifact)return respond('write',{path:'result.json',content:JSON.stringify({drawing:label})});
      if(label==='B'&&childFailures++<3){res.statusCode=503;return res.end(JSON.stringify({error:{message:'503 temporarily unavailable'}}));}
      if(!tools.some(tool=>String(tool.content).includes('Fixture delivery checked')))return finish();
      return respond(null,null,'Drawing '+label+' delivered.');
    }catch(error){res.statusCode=500;res.end(JSON.stringify({error:{message:String(error.stack)}}));}
  });
  await new Promise(done=>model.listen(0,'127.0.0.1',done));
  Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture',AGENT_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`,AGENT_CONCURRENCY:'2'});
  t.after(async()=>{releaseB?.();await app?.close();model.closeAllConnections();await new Promise(done=>model.close(done));assert.ok(relative(resolve(tmpdir()),resolve(directory)).startsWith('zelos-coordination-'));await rm(directory,{recursive:true,force:true,maxRetries:5});});
  const {createApp}=await import('../dist/app.js');
  const {Database}=await import('../dist/database.js');
  const {TasksService}=await import('../dist/tasks.js');
  const {FilesService}=await import('../dist/files.js');
  const {AgentCoordination}=await import('../dist/agent-coordination.js');
  const {taskWorkspaceRoot}=await import('../dist/workspace-catalog.js');
  const {A2AService}=await import('../dist/a2a-service.js');
  const {A2AAuth}=await import('../dist/a2a-auth.js');
  app=await createApp(true);db=app.get(Database);service=app.get(TasksService);files=app.get(FilesService);coordination=new AgentCoordination(db);
  // Keep dispatch deterministic while constructing the input workspace.
  clearInterval(service.timer);
  owner=randomUUID();await db.query('INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,$4)',[owner,'coordination@test.example','Fixture','unused']);
  const a2a=app.get(A2AService),credential=await app.get(A2AAuth).create(owner,'fixture','full');
  const context={tenant:'',state:new Map([['principal',{id:credential.id,owner_id:owner,permission_mode:'full'}]])};
  const unrelated=await a2a.upload(owner,'unrelated.txt',Buffer.from('unrelated attachment'));
  const submitted=await a2a.sendMessage(SendMessageRequest.fromJSON({message:{messageId:randomUUID(),role:'ROLE_USER',parts:[{text:'PARENT_PRIVATE: coordinate the fixture drawings'},{data:{type:'zelos.task.v1',executionMode:'project',fileIds:[unrelated.id]}}]},configuration:{returnImmediately:true}}),context);
  parent=await db.one('SELECT * FROM tasks WHERE id=$1',[submitted.id]);assert.equal(parent.workspace_id,null);
  const root=taskWorkspaceRoot(directory,parent);await mkdir(root,{recursive:true});
  await Promise.all(['A','B'].map(label=>writeFile(join(root,'source-'+label+'.txt'),'source fixture '+label)));
  const until=async(condition,ms=75000)=>{const end=Date.now()+ms;while(Date.now()<end){
    const retries=await db.rows("SELECT id,status,session_path,agent_state FROM tasks WHERE status='queued' AND agent_state->'projectRecovery'->>'status'='waiting' AND (agent_state->'projectRecovery'->>'retryAt')::numeric>0");
    for(const retry of retries){assert.equal(retry.status,'queued');assert.ok(retry.session_path);assert.equal(retry.agent_state.projectRecovery.attempt,1);assert.ok(retry.agent_state.projectRecovery.retryAt>Date.now());recovered.add(retry.id);
      // Advance only the durable retry deadline, without waiting 30 seconds in the test.
      await db.query("UPDATE tasks SET agent_state=jsonb_set(agent_state,'{projectRecovery,retryAt}','0') WHERE id=$1",[retry.id]);}
    await service.tick();const value=await condition();if(value)return value;await delay(50);}throw Error('timed out: '+JSON.stringify(await db.rows('SELECT id,title,status,error FROM tasks')));};
  await until(async()=>{const row=await db.one('SELECT * FROM tasks WHERE id=$1',[parent.id]);return row.status==='waiting'&&row.agent_state?.phase==='coordinating'&&row;});
  const inputKey=randomUUID(),userUpdate='USER_COORDINATOR_UPDATE: keep the original drawing scope and verify both deliveries.';
  await service.steer(owner,parent.id,userUpdate,'steer',inputKey);
  await service.steer(owner,parent.id,userUpdate,'steer',inputKey);
  const completed=await until(async()=>{const row=await db.one('SELECT * FROM tasks WHERE id=$1',[parent.id]);if(['failed','blocked'].includes(row.status))throw Error(JSON.stringify(row));return row.status==='completed'&&row;});
  assert.equal(completed.coordination_id,parent.coordination_id,'user input must retain the same project execution');
  assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='agent_input' AND data->>'key'=$2",[parent.id,inputKey])).length,1);
  assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='input_delivered' AND data->>'key'=$2",[parent.id,inputKey])).length,1);
  assert.ok(requests.some(body=>JSON.stringify(body.messages).includes('USER_COORDINATOR_UPDATE')),'the resumed coordinator must receive the user instruction');
  await assert.rejects(service.steer(owner,parent.id,'Do not reopen','steer',randomUUID()),/未运行/);
  assert.ok(completed.coordination_id);
  const children=await coordination.list(parent.id);assert.equal(children.length,2);assert.ok(children.every(child=>child.status==='completed'));assert.ok(maxChildren>=2,'worker execution intervals overlap');
  assert.ok(recovered.has(parent.id),'coordinator automatically continues after native retries are exhausted');
  assert.ok(children.some(child=>recovered.has(child.id)),'a child continues its existing session after request failure');
  assert.equal((await db.rows("SELECT id FROM events WHERE task_id IN (SELECT id FROM tasks WHERE parent_task_id=$1) AND type='tool_start' AND data->>'name'='write'",[parent.id])).length,2,'successful writes are not repeated on recovery');
  const originalOutput=children[0].output,longOutput='Earlier preflight progress. '.repeat(120)+'Latest delivery: verified terminal-result.json and terminal-result.xlsx.';
  try {
    await db.query('UPDATE tasks SET output=$2 WHERE id=$1',[children[0].id,longOutput]);
    const preview=(await coordination.list(parent.id)).find(child=>child.id===children[0].id);
    assert.equal(preview.output,longOutput.slice(-2000));assert.equal(preview.output_truncated,true);
  } finally {await db.query('UPDATE tasks SET output=$2 WHERE id=$1',[children[0].id,originalOutput]);}
  for(const child of children){
    const record=await db.one('SELECT * FROM tasks WHERE id=$1',[child.id]);assert.deepEqual(record.file_ids,[]);
    assert.ok(record.session_path&&record.session_path!==completed.session_path);
    const snapshot=JSON.parse(await readFile(join(taskWorkspaceRoot(directory,record),'subtask-inputs.json'),'utf8'));
    assert.equal(snapshot.files.length,1);assert.equal(snapshot.files[0].source,'source-'+child.title.at(-1)+'.txt');
    assert.equal(child.files.length,1);assert.equal(child.files[0].name,'result.json');
  }
  const question=await db.one("SELECT * FROM agent_messages WHERE kind='question'");
  const answer=await db.one("SELECT * FROM agent_messages WHERE kind='answer'");assert.equal(answer.request_id,question.id);assert.ok(answer.processed_at);
  assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='input_delivered' AND data->>'key'=$2",[answer.recipient_id,answer.id])).length,1);
  assert.equal((await db.rows("SELECT id FROM agent_messages WHERE kind='delivery'")).length,2);
  const states=await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='state' ORDER BY id",[parent.id]);
  assert.ok(states.some(row=>row.data.status==='waiting'));assert.ok(states.some(row=>row.data.source==='coordination'&&row.data.status==='queued'));
  await assert.rejects(coordination.send(owner,parent.id,'late',{to:children[0].id,kind:'information',content:'Do not reopen'}),/已结束|停止/);
  await assert.rejects(coordination.send(owner,children[0].id,'sibling',{to:children[1].id,kind:'information',content:'No peer messaging'}),/直属/);
  const detail=await service.detail(owner,parent.id);assert.equal(detail.files.filter(file=>children.some(child=>child.id===file.task_id)).length,2);
  for(const file of detail.files.filter(file=>children.some(child=>child.id===file.task_id)))assert.equal(file.task_title,children.find(child=>child.id===file.task_id).title);
  const artifactEvents=detail.events.filter(event=>event.type==='subtask_artifacts');
  assert.equal(artifactEvents.length,2,'each completed child publishes its artifacts to the parent stream');
  for(const event of artifactEvents){
    assert.ok(children.some(child=>child.id===event.data.taskId));
    assert.equal(event.data.files.length,1);
    assert.equal(event.data.files[0].task_id,event.data.taskId,'the original child owns its artifact');
    assert.equal(event.data.files[0].task_title,children.find(child=>child.id===event.data.taskId).title);
    assert.equal(event.data.files[0].name,'result.json');
    assert.ok(event.data.files[0].artifact_key);
    assert.equal(event.data.files[0].path,undefined,'private storage paths are not included');
  }
  await coordination.reconcile();
  assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='subtask_artifacts'",[parent.id])).length,2);
  const external=await a2a.getTask(GetTaskRequest.fromJSON({id:parent.id}),context);
  assert.equal(external.status.state,TaskState.TASK_STATE_COMPLETED);assert.equal(external.metadata.children.length,2);
  assert.equal(external.artifacts.length,2);
  const billed=await db.rows("SELECT resource_id,sum(output_tokens) AS tokens FROM usage_entries WHERE owner_id=$1 AND kind='tokens' GROUP BY resource_id",[owner]);
  assert.equal(billed.length,3);
  assert.equal(external.metadata.usage.output_tokens,billed.reduce((n,item)=>n+Number(item.tokens),0));
  for(const artifact of external.artifacts){assert.ok(children.some(child=>child.id===artifact.parts[0].metadata.sourceTaskId));await a2a.file(owner,artifact.artifactId);}
  assert.ok(requests.length>=8);
  // The desktop's Continue action resumes safe transient failures in-place,
  // without changing scope, completed siblings, task IDs or input snapshots.
  const failedChild=children.find(child=>child.title==='Drawing B');
  const beforeResume=await db.one('SELECT session_path,subtask_spec FROM tasks WHERE id=$1',[failedChild.id]);
  await db.query("UPDATE tasks SET source='chat',status='failed',error='Request timed out.' WHERE id=$1",[parent.id]);
  await db.query("UPDATE tasks SET status='failed',error='Request timed out.' WHERE id=$1",[failedChild.id]);
  const queuedChild=randomUUID();
  await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,parent_task_id,coordination_id,subtask_spec) VALUES($1,$2,'Queued drawing','Original input','queued',$3,$4,$5)",[queuedChild,owner,parent.id,parent.coordination_id,JSON.stringify({background:true,workspace:'isolated',mode:'parallel'})]);
  const resumeKey=randomUUID();await service.resume(owner,parent.id,resumeKey);await service.resume(owner,parent.id,resumeKey);
  assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[failedChild.id])).status,'queued');
  assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[queuedChild])).status,'queued','resuming a failed parent retains undispatched work');
  assert.deepEqual(await db.one('SELECT session_path,subtask_spec FROM tasks WHERE id=$1',[failedChild.id]),beforeResume);
  assert.equal((await db.one('SELECT coordination_id FROM tasks WHERE id=$1',[parent.id])).coordination_id,parent.coordination_id);
  assert.equal((await coordination.list(parent.id)).filter(child=>child.status==='completed').length,1);
  assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='resume' AND data->>'parentId'=$2",[failedChild.id,parent.id])).length,1);
});
