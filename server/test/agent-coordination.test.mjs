import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { SendMessageRequest, GetTaskRequest, TaskState } from '@a2a-js/sdk';

test('async project agents: real Pi contexts, parent questions, durable receipts, isolated artifacts and headless scheduling', {timeout:120000}, async t=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-coordination-'));
  let app,db,owner,parent,service,files,coordination;
  const requests=[],started=new Set();let releaseB,maxChildren=0;
  const model=createServer(async(req,res)=>{
    try{
      let raw='';for await(const chunk of req)raw+=chunk;
      const body=JSON.parse(raw);requests.push(body);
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
  const until=async(condition,ms=75000)=>{const end=Date.now()+ms;while(Date.now()<end){await service.tick();const value=await condition();if(value)return value;await delay(50);}throw Error('timed out: '+JSON.stringify(await db.rows('SELECT id,title,status,error,agent_state FROM tasks')));};
  const completed=await until(async()=>{const row=await db.one('SELECT * FROM tasks WHERE id=$1',[parent.id]);if(['failed','blocked'].includes(row.status))throw Error(JSON.stringify(row));return row.status==='completed'&&row;});
  assert.ok(completed.coordination_id);
  const children=await coordination.list(parent.id);assert.equal(children.length,2);assert.ok(children.every(child=>child.status==='completed'));assert.ok(maxChildren>=2,'worker execution intervals overlap');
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
  const external=await a2a.getTask(GetTaskRequest.fromJSON({id:parent.id}),context);
  assert.equal(external.status.state,TaskState.TASK_STATE_COMPLETED);assert.equal(external.metadata.children.length,2);
  assert.equal(external.artifacts.length,2);
  for(const artifact of external.artifacts){assert.ok(children.some(child=>child.id===artifact.parts[0].metadata.sourceTaskId));await a2a.file(owner,artifact.artifactId);}
  assert.ok(requests.length>=8);
});
