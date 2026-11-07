import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import './helpers/no-container-bootstrap.mjs';
import {installLocalProcessWorkspace} from './helpers/local-process-workspace.mjs';
import {answerTitleRequest} from './helpers/model-title-fixture.mjs';

test('real Pi project keeps four workers and coordinator live, queues fifth, resumes failed child and preserves partial delivery on cancellation',{timeout:150000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-project-pi-')),labels=['A','B','C','D','E'];
  const held=new Map(),released=new Set(),seen=new Set(),sha=b=>createHash('sha256').update(b).digest('hex');
  let app,db,tasks,coordination,parent,owner,restore,fixtureError,coordinatedWithFour=false,resumedB=false,beforeRetry,peak=0;
  const model=createServer(async(req,res)=>{
    try{
      let raw='';for await(const part of req)raw+=part;
      const request=JSON.parse(raw);if(answerTitleRequest(request,res))return;
      const text=JSON.stringify(request.messages),names=request.tools.map(tool=>tool.function.name);
      const respond=(name,args,answer='Awaiting remaining workers.')=>{
        if(res.destroyed)return;
        const delta=name?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{role:'assistant',content:answer};
        res.writeHead(200,{'Content-Type':'text/event-stream'});
        res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',model:'fixture',choices:[{index:0,delta,finish_reason:name?'tool_calls':'stop'}]})}\n\ndata: [DONE]\n\n`);
      };
      if(names.includes('spawn_agents')){
        const children=await db.rows('SELECT * FROM tasks WHERE parent_task_id=$1',[parent.id]);
        if(!children.length)return respond('spawn_agents',{mode:'parallel',tasks:labels.map(label=>({title:'Drawing '+label,prompt:'WORKER_'+label,workspace:'isolated',inputFiles:['source-'+label+'.txt']}))});
        if(text.includes('COORDINATOR_WHILE_FOUR')&&held.size===4)coordinatedWithFour=true;
        const failed=children.find(child=>child.title==='Drawing B'&&child.status==='failed');
        if(failed&&resumedB)throw Error('Recovery call did not resume B: '+JSON.stringify(await recentTools()));
        if(failed&&!resumedB){
          assert.equal(failed.agent_state.toolRecovery.status,'exhausted');
          const input=await readFile(join(taskRoot(failed),'subtask-inputs.json'));
          beforeRetry={id:failed.id,session:failed.session_path,inputSha256:sha(input)};resumedB=true;
          return respond('spawn_agents',{mode:'parallel',tasks:[{title:'Drawing B',prompt:'Verify the existing result and use the registered tools.',workspace:'isolated',inputFiles:['source-B.txt'],retryOf:failed.id}]});
        }
        const question=await db.one("SELECT * FROM agent_messages m WHERE recipient_id=$1 AND kind='question' AND NOT EXISTS(SELECT 1 FROM agent_messages a WHERE a.request_id=m.id AND a.kind='answer')",[parent.id]);
        if(question&&text.includes(question.id))return respond('send_agent_message',{to:question.sender_id,kind:'answer',requestId:question.id,content:'Verify the retained B artifact.'});
        return respond();
      }
      const label=text.match(/WORKER_([A-E])/)?.[1];assert.ok(label,'child retains its own original prompt');seen.add(label);
      const active=Number((await db.one("SELECT count(*) AS n FROM tasks WHERE parent_task_id=$1 AND status='running'",[parent.id])).n);
      peak=Math.max(peak,active);assert.ok(active<=4,'project child capacity stays at four');
      if(!released.has(label))await new Promise(done=>{
        const finish=()=>{held.delete(label);res.off('close',finish);done();};held.set(label,finish);res.once('close',finish);
      });
      if(res.destroyed)return;
      const own=await db.one('SELECT * FROM tasks WHERE parent_task_id=$1 AND title=$2',[parent.id,'Drawing '+label]);
      if(!request.messages.some(message=>message.role==='tool'&&String(message.content).includes('source fixture '+label)))return respond('read',{path:'input/source-'+label+'.txt'});
      const file=await db.one("SELECT * FROM files WHERE task_id=$1 AND name='result.json'",[own.id]);
      if(!file)return respond('write',{path:'result.json',content:JSON.stringify({drawing:label,source:'source fixture '+label})});
      if(label==='B'&&!resumedB)return respond('codemodule_placeholder',{});
      if(label==='B'){
        const question=await db.one("SELECT * FROM agent_messages WHERE sender_id=$1 AND kind='question'",[own.id]);
        if(!question)return respond('send_agent_message',{to:'parent',kind:'question',content:'Confirm whether to retain the existing B result.'});
        const answer=await db.one("SELECT * FROM agent_messages WHERE recipient_id=$1 AND kind='answer'",[own.id]);
        if(!answer||!text.includes(answer.id))return respond();
        if(!answer.processed_at)return respond('ack_agent_message',{messageId:answer.id});
      }
      if(!request.messages.some(message=>message.role==='tool'&&String(message.content).includes('Fixture checked '+label)))return respond('finish_task',{outcome:'completed',summary:'Fixture checked '+label,checks:[{label:'Result',passed:true,evidence:'Original source read and result.json retained.'}]});
      return respond(null,null,'Drawing '+label+' completed.');
    }catch(error){fixtureError=error;if(!res.headersSent){res.writeHead(500);res.end('fixture error');}else res.destroy();}
  });
  await new Promise(done=>model.listen(0,'127.0.0.1',done));
  Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_CONCURRENCY:'4',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture',AGENT_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{TasksService}=await import('../dist/tasks.js'),{AgentCoordination}=await import('../dist/agent-coordination.js'),{taskWorkspaceRoot}=await import('../dist/workspace-catalog.js');
  const taskRoot=task=>taskWorkspaceRoot(root,task);
  t.after(async()=>{
    model.closeAllConnections();for(const done of held.values())done();
    await app?.close();restore?.();await new Promise(done=>model.close(done));
    const inside=relative(resolve(tmpdir()),resolve(root));assert.ok(inside.startsWith('zelos-project-pi-')&&!inside.includes('..')&&!isAbsolute(inside));await rm(root,{recursive:true,force:true,maxRetries:5});
  });
  app=await createApp(true);db=app.get(Database);tasks=app.get(TasksService);coordination=new AgentCoordination(db);restore=installLocalProcessWorkspace(app,{dataDir:root});clearInterval(tasks.timer);
  owner=randomUUID();await db.query('INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,$4)',[owner,'project-pi@example.test','Fixture','unused']);
  parent=await tasks.create(owner,{prompt:'Coordinate five complete fixture sources.',permissionMode:'full'},false,false,{source:'a2a',created:async(tx,task)=>tx.query('UPDATE tasks SET coordination_id=id WHERE id=$1',[task.id])});
  await mkdir(taskRoot(parent),{recursive:true});for(const label of labels)await writeFile(join(taskRoot(parent),'source-'+label+'.txt'),'source fixture '+label);
  const recentTools=async()=>(await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='tool_end' ORDER BY id DESC LIMIT 4",[parent.id])).map(({data})=>({name:data.name,error:data.error,output:data.output?.text?.slice(0,1200)}));
  const until=async(condition)=>{const deadline=Date.now()+90000;while(Date.now()<deadline){if(fixtureError)throw fixtureError;await tasks.tick();const value=await condition();if(value)return value;await delay(30);}throw Error('Timed out: '+JSON.stringify({resumedB,beforeRetry,held:[...held.keys()],tasks:await db.rows('SELECT title,status,error FROM tasks'),tools:await recentTools(),messages:await db.rows('SELECT sender_id,recipient_id,kind,content,processed_at FROM agent_messages ORDER BY created DESC LIMIT 12')}));};
  const release=label=>{released.add(label);held.get(label)?.();};
  await until(()=>held.size===4);
  assert.equal(seen.size,4);const queuedLabel=labels.find(label=>!seen.has(label)),firstLabel=[...held.keys()].find(label=>label!=='B');
  assert.ok(queuedLabel&&firstLabel);assert.equal((await db.one('SELECT status FROM tasks WHERE parent_task_id=$1 AND title=$2',[parent.id,'Drawing '+queuedLabel])).status,'queued');
  await until(async()=>['waiting','running'].includes((await db.one('SELECT status FROM tasks WHERE id=$1',[parent.id])).status));
  await tasks.steer(owner,parent.id,'COORDINATOR_WHILE_FOUR: retain the source scope.','steer',randomUUID());
  await until(()=>coordinatedWithFour);assert.equal(held.size,4);
  release(firstLabel);await until(()=>held.has(queuedLabel));assert.equal(held.size,4);
  await until(async()=>(await db.one('SELECT status FROM tasks WHERE parent_task_id=$1 AND title=$2',[parent.id,'Drawing '+firstLabel])).status==='completed');
  release('B');
  const recovered=await until(async()=>{const row=await db.one("SELECT * FROM tasks WHERE parent_task_id=$1 AND title='Drawing B'",[parent.id]);return row.status==='completed'&&row;});
  assert.equal(peak,4);assert.equal(recovered.id,beforeRetry.id);assert.equal(recovered.session_path,beforeRetry.session);
  assert.equal(sha(await readFile(join(taskRoot(recovered),'subtask-inputs.json'))),beforeRetry.inputSha256);
  assert.equal((await db.rows("SELECT id FROM events WHERE task_id=$1 AND type='tool_start' AND data->>'name'='write'",[recovered.id])).length,1);
  const recoveries=await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='tool_recovery' ORDER BY id",[recovered.id]);assert.deepEqual(recoveries.map(e=>e.data.status),['requested','exhausted']);
  assert.ok((await db.one("SELECT * FROM agent_messages WHERE recipient_id=$1 AND kind='answer'",[recovered.id])).processed_at);
  await tasks.cancel(owner,parent.id);
  await until(async()=>(await db.rows('SELECT status FROM tasks WHERE id=$1 OR parent_task_id=$1',[parent.id])).every(row=>['completed','cancelled'].includes(row.status)));
  const children=await db.rows('SELECT * FROM tasks WHERE parent_task_id=$1',[parent.id]);assert.equal(children.length,5);
  assert.deepEqual(children.filter(c=>c.status==='completed').map(c=>c.title).sort(),['Drawing '+firstLabel,'Drawing B'].sort());
  assert.equal(children.filter(c=>c.status==='cancelled').length,3);
  for(const child of children.filter(c=>c.status==='completed'))assert.deepEqual(JSON.parse(await readFile(join(taskRoot(child),'result.json'))),{drawing:child.title.at(-1),source:'source fixture '+child.title.at(-1)});
  await assert.rejects(coordination.send(owner,children.find(c=>c.status==='cancelled').id,'late',{to:'parent',kind:'information',content:'Late result after cancellation'}),/结束|停止/);
  assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[parent.id])).status,'cancelled');
  t.diagnostic(JSON.stringify({model:'controlled local HTTP provider',runtime:'real Pi and local process workspace',peakWorkers:peak,coordinatedWithFour,queuedLabel,resumedSameTask:recovered.id===beforeRetry.id,retainedSession:recovered.session_path===beforeRetry.session,completed:2,cancelled:3,lateMessageRejected:true}));
});
