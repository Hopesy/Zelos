import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('persistent responsibilities, followups and work notes', {timeout:60000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-assistant-work-'));
  Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:process.env.ASSISTANT_WORK_DATABASE_URL||'',NODE_ENV:'test',PI_OFFLINE:'1'});
  const {Config}=await import('../dist/config.js'),{Database}=await import('../dist/database.js');
  const {AssistantStore}=await import('../dist/assistant-store.js');
  const {revokeAssistantAuthorization}=await import('../dist/assistant-authorization.js');
  const db=new Database(new Config());await db.onModuleInit();
  const store=new AssistantStore(db,{resolve:async()=>({model:'fixture'})}),work=store.work;
  const get=id=>db.one('SELECT * FROM tasks WHERE id=$1',[id]);
  const fixture=async()=>{
    const owner=randomUUID();await db.query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Work','unused')",[owner,owner+'@fixture.test']);
    const a=await store.initialize(owner);await db.query("UPDATE tasks SET status='running',permission_mode='full' WHERE id=$1",[a.main_task_id]);
    const main=await db.one('SELECT * FROM tasks WHERE id=$1',[a.main_task_id]);
    const value={title:'Monitor a public report',goal:'Track the requested report',criteria:'Report verified changes',state:'active'};
    const r=await work.save(owner,randomUUID(),value,main);return{owner,a,main,r,value};
  };
  try{
    await t.test('goal changes use optimistic versions, ownership and replay-safe operation keys',async()=>{
      const {owner,r,main,value}=await fixture(),other=await fixture();
      const edit={...value,id:r.id,version:1,goal:'Only the revised goal'};
      const saved=await work.save(owner,'edit',edit,main);
      assert.equal(saved.version,2);assert.deepEqual(await work.save(owner,'edit',edit,main),JSON.parse(JSON.stringify(saved)));
      await assert.rejects(work.save(owner,'stale',edit,main),/已更新/);
      await assert.rejects(work.save(other.owner,'cross',edit,other.main),/不存在/);
      await assert.rejects(work.save(owner,'plan',value,{...main,permission_mode:'plan'}),/当前模式/);
      await assert.rejects(store.startTask(main,'old-goal',{title:'Old',prompt:'Old',responsibilityId:r.id,responsibilityVersion:1}),/已变化/);
    });
    await t.test('completion requires current successful task evidence, not a stale goal or claimed file',async()=>{
      const {owner,r,main,value}=await fixture();
      const child=await store.startTask(main,'child',{title:'Check',prompt:'Check actual output',responsibilityId:r.id,responsibilityVersion:1});
      await assert.rejects(store.startTask(main,'overlap',{title:'Duplicate',prompt:'Check again',responsibilityId:r.id,responsibilityVersion:1}),/已有任务/);
      const proof={taskId:child.id,instructionVersion:1,summary:'Verified report',fileIds:[]};
      const finish={...value,id:r.id,version:1,state:'completed',evidence:[proof]};
      await assert.rejects(work.save(owner,'finish',finish,main),/尚未完成/);
      await db.query("UPDATE tasks SET status='completed',output='Verified result' WHERE id=$1",[child.id]);
      await assert.rejects(work.save(owner,'bad-file',{...finish,evidence:[{...proof,fileIds:[randomUUID()]}]},main),/文件/);
      const done=await work.save(owner,'finish',finish,main);assert.equal(done.state,'completed');
      const second=await fixture(),old=await store.startTask(second.main,'work',{title:'old',prompt:'old',responsibilityId:second.r.id,responsibilityVersion:1});
      await db.query("UPDATE tasks SET status='completed',output='Previous result' WHERE id=$1",[old.id]);
      await work.save(second.owner,'change',{...second.value,id:second.r.id,version:1,criteria:'New criteria'},second.main);
      await assert.rejects(work.save(second.owner,'stale-finish',{...second.value,id:second.r.id,version:2,state:'completed',evidence:[{...proof,taskId:old.id}]},second.main),/过期/);
    });
    await t.test('missed periods coalesce, respect the original timezone and do not overlap',async()=>{
      const {owner,r,main}=await fixture();
      const f=await work.followup(owner,'weekly',{responsibilityId:r.id,responsibilityVersion:1,reason:'Check authorized report',timing:{frequency:'每天',time:'09:00',timezone:'America/New_York'}},main);
      await db.query("UPDATE assistant_events SET state='delivered' WHERE assistant_id=$1",[main.assistant_id]);
      await db.query('UPDATE assistant_followups SET next_run=$2 WHERE id=$1',[f.id,'2026-03-06T14:00:00Z']);
      await work.tick(new Date('2026-03-08T15:00:00Z'));await work.tick(new Date('2026-03-08T15:00:00Z'));
      const row=await db.one('SELECT * FROM assistant_followups WHERE id=$1',[f.id]);
      assert.equal(new Date(row.next_run).toISOString(),'2026-03-09T13:00:00.000Z');
      assert.equal((await db.rows("SELECT id FROM assistant_events WHERE assistant_id=$1 AND kind='followup'",[main.assistant_id])).length,1);
      const child=await store.startTask(main,'check',{title:'Check',prompt:'Check',responsibilityId:r.id,responsibilityVersion:1});
      await work.tick(new Date('2026-03-10T15:00:00Z'));
      assert.equal((await db.rows("SELECT id FROM assistant_events WHERE assistant_id=$1 AND kind='followup'",[main.assistant_id])).length,1);
      await db.query("UPDATE tasks SET status='completed',output='No change' WHERE id=$1",[child.id]);
      await db.query("UPDATE assistant_events SET state='delivered' WHERE assistant_id=$1",[main.assistant_id]);
      await work.tick(new Date('2026-03-10T15:00:00Z'));
      assert.equal((await db.rows("SELECT id FROM assistant_events WHERE assistant_id=$1 AND kind='followup'",[main.assistant_id])).length,2);
    });
    await t.test('pause and revocation stop tasks, discard pending followups, and never revive old grants',async()=>{
      const {owner,r,main,value}=await fixture();
      const f=await work.followup(owner,'schedule',{responsibilityId:r.id,responsibilityVersion:1,reason:'Check',timing:{frequency:'每天',time:'09:00',timezone:'Asia/Shanghai'}},main);
      const child=await store.startTask(main,'child',{title:'Check',prompt:'Check',responsibilityId:r.id,responsibilityVersion:1});
      await work.save(owner,'pause',{...value,id:r.id,version:1,state:'paused'},main);
      assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[child.id])).status,'cancelled');
      assert.equal((await db.one('SELECT enabled FROM assistant_followups WHERE id=$1',[f.id])).enabled,false);
      await work.save(owner,'resume',{...value,id:r.id,version:2},main);
      assert.equal((await db.one('SELECT enabled FROM assistant_followups WHERE id=$1',[f.id])).enabled,false);
      const fresh=await work.followup(owner,'new-schedule',{responsibilityId:r.id,responsibilityVersion:3,reason:'Check again',timing:{frequency:'每天',time:'09:00',timezone:'Asia/Shanghai'}},main);
      await db.transaction(tx=>revokeAssistantAuthorization(tx,owner));
      assert.equal((await db.one('SELECT enabled FROM assistant_followups WHERE id=$1',[fresh.id])).enabled,false);
    });
    await t.test('forgetting leaves a tombstone and rejects stale writes and cached operation content',async()=>{
      const {owner,r,main}=await fixture();
      const input={key:'decision/report-source',kind:'decision',content:'Use the approved source',memoryVersion:1,responsibilityId:r.id,sourceTaskId:main.id};
      const note=await work.note(owner,'note',input,main);assert.equal(note.memoryVersion,2);
      await work.forget(owner,note.id,1);
      assert.equal((await work.list(owner)).notes.length,0);
      await assert.rejects(work.note(owner,'stale',{...input,key:'old-summary'},main),/遗忘/);
      await assert.rejects(work.note(owner,'restore',{...input,memoryVersion:3,version:2},main),/不能从旧上下文恢复/);
      assert.equal((await work.note(owner,'note',input,main)).forgotten,true);
      const context=await work.context(owner);assert.match(context,/list_assistant_work/);assert.doesNotMatch(context,/decision\/report-source/);assert.ok(context.length<1000,'forgotten-key history cannot grow every model request');
      assert.equal((await db.one('SELECT content FROM assistant_notes WHERE id=$1',[note.id])).content,'');
    });
    await t.test('successful periodic checks with identical facts update activity without repeat reports',async()=>{
      const {owner,r,main}=await fixture();
      const f=await work.followup(owner,'observe-followup',{responsibilityId:r.id,responsibilityVersion:1,reason:'Check',timing:{frequency:'每天',time:'09:00',timezone:'Asia/Shanghai'}},main);
      for(const [index,facts]of ['{"version":"one"}','{"version":"one"}','{"version":"two"}'].entries()){
        const event=randomUUID();await db.query("INSERT INTO assistant_events(id,assistant_id,source_key,kind,payload,authorization_version,state) VALUES($1,$2,$1,'followup',$3,1,'delivered')",[event,main.assistant_id,JSON.stringify({followupId:f.id,responsibilityId:r.id,responsibilityVersion:1})]);
        const request={title:'Check',prompt:'Check',responsibilityId:r.id,responsibilityVersion:1,triggerEventId:event,readOnly:true};
        const child=await store.startTask(main,'check-'+index,request);await db.query("UPDATE tasks SET status='running' WHERE id=$1",[child.id]);
        const task=await get(child.id);await work.observation(owner,'observation-'+index,{facts,summary:'Checked report'},task);
        await db.query("UPDATE tasks SET status='completed',output='Verified report' WHERE id=$1",[child.id]);
        const relevant=await db.transaction(tx=>store.taskResult(tx,task,'result-'+index,'completed'));
        assert.equal(relevant===false,index===1,'the notification producer receives the same unchanged-result decision');
      }
      assert.equal((await db.rows("SELECT id FROM assistant_events WHERE assistant_id=$1 AND kind='task_result'",[main.assistant_id])).length,2);
    });
  }finally{await db.onApplicationShutdown();await rm(root,{recursive:true,force:true});}
});
