import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve,relative} from 'node:path';import {randomUUID} from 'node:crypto';import {setTimeout as delay} from 'node:timers/promises';
import {SessionManager} from '@earendil-works/pi-coding-agent';

test('project scheduling with one worker: coordinator progress, permission waits, sequential failure and capacity cancellation',{timeout:60000},async t=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-project-scheduling-'));
 Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:'',NODE_ENV:'test',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture',AGENT_BASE_URL:'http://127.0.0.1:1/v1',AGENT_CONCURRENCY:'1'});
 const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{TasksService}=await import('../dist/tasks.js'),{AgentService}=await import('../dist/agent.js');
 const {AgentCoordination}=await import('../dist/agent-coordination.js'),{AgentInputs}=await import('../dist/agent-inputs.js'),{RuntimeCapacity}=await import('../dist/runtime-capacity.js');
 const app=await createApp(true),db=app.get(Database),tasks=app.get(TasksService),agent=app.get(AgentService),coordination=new AgentCoordination(db);clearInterval(tasks.timer);
 const owner=randomUUID(),started=[],managers=new Map(),pool=new RuntimeCapacity(1);pool.restore('occupied');let releasePermission;
 t.after(async()=>{releasePermission?.();pool.release('occupied');await app.close();assert.ok(relative(resolve(tmpdir()),resolve(root)).startsWith('zelos-project-scheduling-'));await rm(root,{recursive:true,force:true,maxRetries:5});});
 await db.query('INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,$4)',[owner,'scheduling@test.example','Fixture','unused']);
 const until=async check=>{for(let i=0;i<500;i++){await tasks.tick();const value=await check();if(value)return value;await delay(15);}throw Error('Scheduling timeout: '+JSON.stringify(await db.rows('SELECT title,status,error FROM tasks')));};
 const consume=async task=>{
  let manager=managers.get(task.id);if(!manager){manager=SessionManager.create(root,join(root,randomUUID()));manager.appendMessage({role:'user',content:task.prompt,timestamp:1});managers.set(task.id,manager);}
  const queue=new AgentInputs(db,task.id,{sessionFile:manager.getSessionFile(),sessionManager:manager,isIdle:true,isStreaming:false,_pendingNextTurnMessages:[],clearQueue(){},sendCustomMessage:async value=>{manager.appendCustomMessageEntry(value.customType,value.content,value.display,value.details);}});
  try{let input;while(input=await queue.next())await queue.deliver(input,false);}finally{queue.dispose();}
 };
 agent.run=async(task,signal)=>{
  started.push(task.title);await consume(task);
  if(!task.parent_task_id){
   const questions=(await tasks.agentMessages(owner,task.id,{unresolvedOnly:true,limit:100})).messages;
   for(const question of questions)await coordination.send(owner,task.id,'answer:'+question.id,{to:question.sender_id,kind:'answer',requestId:question.id,content:'Continue with X1'});
   return {outcome:'completed'};
  }
  if(task.title==='Permission'){
   await db.query('UPDATE tasks SET agent_state=$2 WHERE id=$1',[task.id,JSON.stringify({question:{id:randomUUID(),title:'Fixture permission',kind:'permission',options:[]}})]);
   await new Promise((resolve,reject)=>{releasePermission=resolve;signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});
   await db.query("UPDATE tasks SET agent_state='{}' WHERE id=$1",[task.id]);throw Error('injected single drawing failure');
  }
  if(task.title==='Question'){
   const question=await coordination.send(owner,task.id,'question',{to:'parent',kind:'question',content:'Need X1 while this worker slot is occupied'});
   for(let i=0;i<500;i++){signal.throwIfAborted();if(await db.one("SELECT id FROM agent_messages WHERE request_id=$1 AND kind='answer'",[question.messageId]))return {outcome:'completed'};await delay(15);}throw Error('Coordinator starved');
  }
  if(task.title==='Capacity'){await pool.acquire(task.id,signal);pool.release(task.id);}
  return {outcome:'completed'};
 };
 const project=async(title,mode,labels)=>{
  const id=randomUUID();await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,source,coordination_id,permission_mode) VALUES($1,$2,$3,'Project fixture','running','a2a',$1,'full')",[id,owner,title]);
  const parent=await db.one('SELECT * FROM tasks WHERE id=$1',[id]);
  const children=await tasks.delegate(parent,randomUUID(),{mode,background:true,tasks:labels.map(title=>({title,prompt:'Scheduling boundary fixture',workspace:'isolated'}))},new AbortController().signal);
  await db.query("UPDATE tasks SET status='waiting',agent_state='{\"phase\":\"coordinating\"}' WHERE id=$1",[id]);return {id,children};
 };
 await t.test('synchronous compatibility delegation releases and reacquires the single worker slot',async()=>{
  const root=await tasks.create(owner,{prompt:'One synchronous batch',permissionMode:'full'},false,false);
  const original=agent.run;
  let running=0,peak=0,result;
  agent.run=async(task,signal,emit,host)=>{
   if(task.id===root.id){
    result=await host.delegate(randomUUID(),{mode:'parallel',tasks:['one','two','three'].map(title=>({title,prompt:'Inspect',workspace:'isolated'}))},signal);
   }else{
    peak=Math.max(peak,++running);
    await delay(80);running--;
   }
   return {outcome:'completed'};
  };
  try{
   await until(async()=>['completed','failed'].includes((await tasks.get(owner,root.id)).status));
   assert.deepEqual(result.map(item=>item.status),['completed','completed','completed']);
   assert.equal(peak,1);
  }finally{agent.run=original;}
 });
 const first=await project('First','sequential',['Permission','After failure']),second=await project('Second','parallel',['Question']);
 await until(async()=>{const row=await db.one('SELECT status FROM tasks WHERE id=$1',[second.id]);return row.status==='completed';});
 assert.ok(started.includes('Permission'));assert.ok(started.includes('Question'));assert.ok(started.includes('Second'));
 assert.ok(!started.includes('After failure'),'sequential successor waits behind an active permission question');
 assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[first.children[0].id])).status,'running');
 releasePermission();
 await until(async()=>['blocked','failed'].includes((await db.one('SELECT status FROM tasks WHERE id=$1',[first.id])).status));
 assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[first.children[1].id])).status,'completed','one drawing failure does not cancel its independent successor');
 assert.equal(started.filter(title=>title==='After failure').length,1);
 const stopped=await project('Stopped','sequential',['Capacity','Must not start']);
 await until(()=>pool.waiting===1);await tasks.cancel(owner,stopped.id);
 await until(async()=>{const row=await db.one('SELECT status FROM tasks WHERE id=$1',[stopped.children[0].id]);return row.status==='cancelled';});
 assert.equal(pool.waiting,0);pool.release('occupied');await tasks.tick();
 assert.ok(!started.includes('Must not start'));assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[stopped.id])).status,'cancelled');
});
