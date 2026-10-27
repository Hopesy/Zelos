import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {SessionManager} from '@earendil-works/pi-coding-agent';

test('assistant recovery and controls use durable facts and reject stale execution', {timeout:60000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-assistant-recovery-'));
  Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:process.env.ASSISTANT_RECOVERY_DATABASE_URL||'',NODE_ENV:'test',PI_OFFLINE:'1'});
  const {Config}=await import('../dist/config.js'),{Database,ExecutionLeaseLost}=await import('../dist/database.js');
  const {AssistantStore}=await import('../dist/assistant-store.js'),{TaskAttempts}=await import('../dist/task-attempts.js');
  const db=new Database(new Config());await db.onModuleInit();
  const store=new AssistantStore(db,{resolve:async()=>({model:'fixture'})}),attempts=new TaskAttempts(db,store);
  const get=id=>db.one('SELECT * FROM tasks WHERE id=$1',[id]);
  const fixture=async()=>{
    const owner=randomUUID();await db.query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Recovery','unused')",[owner,owner+'@fixture.test']);
    const assistant=await store.initialize(owner);
    await db.query("UPDATE tasks SET status='running',permission_mode='full' WHERE id=$1",[assistant.main_task_id]);
    const main=await get(assistant.main_task_id);
    const child=await store.startTask(main,randomUUID(),{title:'Research',prompt:'Research a fact'});
    await db.query("UPDATE tasks SET status='running' WHERE id=$1",[child.id]);
    return {owner,assistant,main,child:await get(child.id)};
  };
  try{
    await t.test('expired epochs fence writes through any injected service and roll back terminal transactions',async()=>{
      const {child}=await fixture(),fence=await db.transaction(tx=>attempts.claim(tx,child));
      await db.withExecution(fence,()=>db.query("UPDATE tasks SET output='accepted' WHERE id=$1",[child.id]));
      await assert.rejects(db.withExecution(fence,()=>db.transaction(async tx=>{
        await tx.query("UPDATE tasks SET output='uncommitted' WHERE id=$1",[child.id]);
        await tx.query("UPDATE task_attempts SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",[fence.id]);
      })),ExecutionLeaseLost);
      assert.equal((await get(child.id)).output,'accepted');
      await db.query("UPDATE task_attempts SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",[fence.id]);
      await assert.rejects(db.withExecution(fence,()=>db.query("INSERT INTO events(task_id,type,data) VALUES($1,'stale','{}')",[child.id])),ExecutionLeaseLost);
      await attempts.recover(new Set([child.id]));
      assert.equal((await get(child.id)).status,'running','do not admit another session while old writer lives');
      await attempts.recover();assert.equal((await get(child.id)).status,'queued');
      await db.query("UPDATE tasks SET status='running' WHERE id=$1",[child.id]);
      const current=await get(child.id),next=await db.transaction(tx=>attempts.claim(tx,current));
      assert.equal(next.epoch,fence.epoch+1);
      await assert.rejects(db.withExecution(fence,()=>db.query("UPDATE tasks SET output='stale' WHERE id=$1",[child.id])),ExecutionLeaseLost);
      let release,late;
      const gate=new Promise(resolve=>{release=resolve;});
      await db.withExecution(next,()=>db.transaction(async tx=>{
        late=gate.then(()=>db.query("UPDATE tasks SET output='late callback' WHERE id=$1",[child.id]));
        await tx.query("UPDATE tasks SET status='completed' WHERE id=$1",[child.id]);await attempts.finish(tx,next);
      }));
      release();await assert.rejects(late,ExecutionLeaseLost);
      assert.equal((await db.one('SELECT state FROM task_attempts WHERE id=$1',[next.id])).state,'finished');
    });
    await t.test('restart distinguishes an original approval, unknown effects, user stop and safe reads',async()=>{
      const waiting=await fixture(),unknown=await fixture(),stopped=await fixture(),safe=await fixture();
      const question={id:randomUUID(),kind:'permission',title:'Original request',tool:'bash',callId:'call_1',digest:'digest'};
      await db.query('UPDATE tasks SET agent_state=$2 WHERE id=$1',[waiting.child.id,JSON.stringify({question})]);
      await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'tool_receipt',$2)",[unknown.child.id,JSON.stringify({key:'bash:call_1',name:'bash',status:'started'})]);
      await db.query('UPDATE tasks SET stop_requested_at=now() WHERE id=$1',[stopped.child.id]);
      await attempts.recover(new Set(),true);
      assert.equal((await get(waiting.child.id)).status,'waiting');assert.deepEqual((await get(waiting.child.id)).agent_state.question,question);
      assert.equal((await get(unknown.child.id)).status,'blocked');
      assert.equal((await get(stopped.child.id)).status,'cancelled');
      assert.equal((await get(safe.child.id)).status,'queued');
      const notices=await db.rows('SELECT * FROM notifications WHERE task_id=ANY($1::text[])',[[waiting.child.id,unknown.child.id,stopped.child.id,safe.child.id]]);
      assert.equal(notices.find(n=>n.task_id===waiting.child.id)?.kind,'permission');
      assert.equal(notices.find(n=>n.task_id===unknown.child.id)?.kind,'failure');
      assert.equal(notices.some(n=>[stopped.child.id,safe.child.id].includes(n.task_id)),false,'stop and automatic recovery are quiet');
      const before=(await db.rows("SELECT id FROM events WHERE type='task_recovery'")).length;
      await attempts.recover(new Set(),true);
      assert.equal((await db.rows("SELECT id FROM events WHERE type='task_recovery'")).length,before);
    });
    await t.test('a lost coordinator tool result is repaired from its committed operation without redispatch',async()=>{
      const {main}=await fixture(),manager=SessionManager.create(root,join(root,'sessions',randomUUID()));
      manager.appendMessage({role:'user',content:'Create one task',timestamp:Date.now()});
      const args={title:'Exactly one task',prompt:'Do the accepted work',readOnly:true};
      const entryId=manager.appendMessage({role:'assistant',api:'openai-completions',provider:'zelos',model:'fixture',
        content:[{type:'toolCall',id:'call_1',name:'start_background_task',arguments:args}],stopReason:'toolUse',timestamp:Date.now(),
        usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}});
      const dispatched=await store.startTask(main,entryId+':call_1',args);
      await db.query('UPDATE tasks SET session_path=$2 WHERE id=$1',[main.id,manager.getSessionFile()]);
      await attempts.recover(new Set(),true);
      const restored=SessionManager.open(manager.getSessionFile());
      const results=restored.getBranch().filter(e=>e.type==='message'&&e.message.role==='toolResult');
      assert.equal(results.length,1);assert.equal(JSON.parse(results[0].message.content[0].text).id,dispatched.id);
      assert.equal((await db.one("SELECT count(*)::int AS n FROM tasks WHERE assistant_id=$1 AND title='Exactly one task'",[main.assistant_id])).n,1);
      await attempts.recover(new Set(),true);assert.equal(SessionManager.open(manager.getSessionFile()).getBranch().filter(e=>e.type==='message'&&e.message.role==='toolResult').length,1);
    });
    await t.test('corrupt native history and executable plugins require review; resource-only plans can recover',async()=>{
      const broken=await fixture(),extension=await fixture(),plan=await fixture();
      const path=join(root,'damaged.jsonl');await writeFile(path,'{invalid');await db.query('UPDATE tasks SET session_path=$2 WHERE id=$1',[broken.child.id,path]);
      // Minimal registered account package; never installs or runs any package.
      for(const item of [extension,plan])await db.query("INSERT INTO pi_packages(id,owner_id,scope,source,revision,enabled) VALUES($1,$2,'account','fixture','one',true)",[randomUUID(),item.owner]);
      await db.query("UPDATE tasks SET permission_mode='plan' WHERE id=$1",[plan.child.id]);
      await attempts.recover(new Set(),true);
      assert.equal((await get(broken.child.id)).status,'blocked');assert.equal((await get(extension.child.id)).status,'blocked');assert.equal((await get(plan.child.id)).status,'queued');
    });
    await t.test('task controls are account-scoped, versioned and idempotent; stopping persists before runtime abort',async()=>{
      const {main,child}=await fixture(),other=await fixture();
      const request={taskId:child.id,action:'steer',prompt:'Add a second requirement',version:1};
      const one=await store.controlTask(main,'turn:call',request),retry=await store.controlTask(main,'turn:call',request);
      assert.deepEqual(one,retry);assert.equal(one.version,2);
      assert.equal((await db.one("SELECT count(*)::int AS n FROM events WHERE task_id=$1 AND type='agent_input'",[child.id])).n,1);
      await assert.rejects(store.controlTask(main,'turn:call',{...request,prompt:'Conflicting retry'}));
      await assert.rejects(store.controlTask(main,'new:call',{...request,version:1}));
      await assert.rejects(store.controlTask(main,'other:call',{...request,taskId:other.child.id}));
      await db.query("UPDATE tasks SET permission_mode='plan' WHERE id=$1",[main.id]);
      await assert.rejects(store.controlTask(main,'plan:call',{...request,version:2}));
      const stop=await store.controlTask(main,'stop:call',{taskId:child.id,action:'stop',version:2});
      assert.equal(stop.status,'stopping');assert.ok((await get(child.id)).stop_requested_at);
      await attempts.recover(new Set(),true);assert.equal((await get(child.id)).status,'cancelled');
      await assert.rejects(store.controlTask(main,'late:call',{...request,version:2}));
    });
    await t.test('withdrawn authorization and restored pause prevent queued work from reviving',async()=>{
      const {assistant,child}=await fixture();
      await db.query("UPDATE assistants SET state='paused' WHERE id=$1",[assistant.id]);
      await attempts.recover(new Set(),true);assert.equal((await get(child.id)).status,'cancelled');
    });
    await t.test('an executable extension cannot replace an assistant task identity',async()=>{
      const {ExtensionSessionActions}=await import('../dist/extension-session-actions.js'),{child}=await fixture();
      const actions=new ExtensionSessionActions(db,new Config(),{});
      await assert.rejects(actions.replace(child,{waitForIdle:async()=>{},sessionFile:'source.jsonl'},
        {kind:'resume',path:'another.jsonl'},new AbortController().signal,[],async()=>{throw Error('must not execute');},async()=>{}),/保持原会话/);
    });
  }finally{await db.onApplicationShutdown();await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
