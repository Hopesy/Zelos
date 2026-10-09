import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve,isAbsolute} from 'node:path';

test('assistant audit: cancelled work, duplicate triggers, searches and delayed browser operations', {timeout:60000}, async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-assistant-audit-'));
  Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:process.env.ASSISTANT_AUDIT_DATABASE_URL||'',NODE_ENV:'test'});
  const {Config}=await import('../dist/config.js'),{Database}=await import('../dist/database.js');
  const {AssistantStore}=await import('../dist/assistant-store.js');
  const {AssistantBrowser}=await import('../dist/assistant-browser.js');
  const {WorkspacesService}=await import('../dist/workspaces.js');
  const {RuntimeCapacity}=await import('../dist/runtime-capacity.js');
  const config=new Config(),db=new Database(config);await db.onModuleInit();
  const store=new AssistantStore(db,{resolve:async()=>({model:'fixture'})}),work=store.work;
  const fixture=async()=>{
    const owner=randomUUID();await db.query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Audit','unused')",[owner,owner+'@fixture.test']);
    const a=await store.initialize(owner);await db.query("UPDATE tasks SET status='running',permission_mode='full' WHERE id=$1",[a.main_task_id]);
    const main=await db.one('SELECT * FROM tasks WHERE id=$1',[a.main_task_id]);
    const value={title:'Track report',goal:'Verify changes',criteria:'Report verified changes'};
    const r=await work.save(owner,randomUUID(),value,main);
    const f=await work.followup(owner,randomUUID(),{responsibilityId:r.id,responsibilityVersion:1,reason:'Check report',timing:{frequency:'每天',time:'09:00',timezone:'Asia/Shanghai'}},main);
    const event=async()=>{const id=randomUUID();await db.query("INSERT INTO assistant_events(id,assistant_id,source_key,kind,payload,authorization_version,state) VALUES($1,$2,$1,'followup',$3,1,'delivered')",[id,a.id,JSON.stringify({followupId:f.id,responsibilityId:r.id,responsibilityVersion:r.version})]);return id;};
    return{owner,a,main,r,f,event,value};
  };
  try{
    await t.test('one followup occurrence returns its original task even after completion and a new tool call',async()=>{
      const f=await fixture(),event=await f.event(),input={title:'Check',prompt:'Check the report',responsibilityId:f.r.id,responsibilityVersion:1,triggerEventId:event};
      const first=await store.startTask(f.main,'first',input);
      await db.query("UPDATE tasks SET status='completed',output='done' WHERE id=$1",[first.id]);
      const repeated=await store.startTask(f.main,'another-call',input);
      assert.equal(repeated.id,first.id);assert.equal(repeated.duplicate,true);
      assert.equal((await db.one('SELECT count(*)::int AS n FROM tasks WHERE trigger_event_id=$1',[event])).n,1);
    });
    await t.test('cancel and goal-version changes reject an event already delivered to the model',async()=>{
      const f=await fixture(),event=await f.event();
      await work.cancel(f.owner,'cancel',{kind:'periodic',id:f.f.id},f.main);
      await assert.rejects(store.startTask(f.main,'late',{title:'Late',prompt:'Late',responsibilityId:f.r.id,responsibilityVersion:1,triggerEventId:event}),/取消/);
      const other=await fixture(),old=await other.event();
      await work.save(other.owner,'change',{...other.value,id:other.r.id,version:1,goal:'Revised goal'},other.main);
      await assert.rejects(store.startTask(other.main,'stale',{title:'Old event',prompt:'Old',responsibilityId:other.r.id,responsibilityVersion:2,triggerEventId:old}),/过期/);
      await assert.rejects(work.cancel(other.owner,'cross',{kind:'periodic',id:f.f.id},other.main),/不存在/);
    });
    await t.test('coordinator goal updates do not wake themselves; user changes still notify',async()=>{
      const f=await fixture();
      assert.equal((await db.rows('SELECT id FROM assistant_events WHERE assistant_id=$1',[f.a.id])).length,0);
      await work.save(f.owner,'user-change',{...f.value,id:f.r.id,version:1,goal:'User correction'});
      assert.equal((await db.rows("SELECT id FROM assistant_events WHERE assistant_id=$1 AND kind='responsibility_changed'",[f.a.id])).length,1);
      const wake=await store.wakeup(f.main,'wake',{at:new Date(Date.now()+600000).toISOString(),reason:'One check'});
      await work.cancel(f.owner,'cancel-once',{kind:'once',id:wake.id},f.main);
      assert.equal((await db.one('SELECT state FROM assistant_wakeups WHERE id=$1',[wake.id])).state,'cancelled');
    });
    await t.test('search and pagination reach older goals beyond the first page with account isolation',async()=>{
      const f=await fixture(),other=await fixture();let oldest;
      await db.transaction(async tx=>{for(let i=0;i<105;i++){const id=randomUUID();if(i===0)oldest=id;await tx.query("INSERT INTO assistant_responsibilities(id,assistant_id,title,goal,criteria,updated) VALUES($1,$2,$3,'Verify data','Read the real file',$4)",[id,f.a.id,i===0?'Older needle':'History '+i,new Date(1700000000000+i*1000)]);}});
      const first=await work.list(f.owner),second=await work.list(f.owner,'',undefined,first.next);
      assert.equal(first.responsibilities.length,100);assert.equal(second.responsibilities.length,6);assert.equal(second.next,null);
      assert.equal(new Set([...first.responsibilities,...second.responsibilities].map(v=>v.id)).size,106);
      assert.equal(first.activeCount,106);
      assert.equal((await work.list(f.owner,'NEEDLE')).responsibilities[0].id,oldest);
      assert.equal((await work.list(f.owner,'',oldest)).responsibilities.length,1);
      assert.equal((await work.list(other.owner,'needle')).responsibilities.length,0);
      await assert.rejects(work.list(f.owner,'',undefined,NaN),/分页/);
    });
    await t.test('a service cannot admit work after closure or execute a command cancelled during startup',async()=>{
      const capacity=new RuntimeCapacity(1);capacity.close();await assert.rejects(capacity.acquire('late'),/重启/);
      const controller=new AbortController(),workspace=new WorkspacesService(config,{});
      workspace.ensure=async()=>{controller.abort();return{name:'never-run',busy:false};};
      await assert.rejects(workspace.run({id:randomUUID(),owner_id:randomUUID()},{kind:'code',language:'shell',code:'should not run'},controller.signal),/abort/i);
      await workspace.onApplicationShutdown();
    });
    await t.test('revocation while a browser is starting blocks a queued human operation',async()=>{
      const f=await fixture(),browser=new AssistantBrowser(db,config,{}, {},{onRevoked:()=>()=>{}});
      const lease=await browser.takeover(f.owner,1);let commands=0;
      browser.ensure=async()=>{await db.query('UPDATE assistants SET authorization_version=authorization_version+1 WHERE id=$1',[f.a.id]);return{grant:1};};
      browser.command=async()=>{commands++;return{};};
      await assert.rejects(browser.act(f.owner,{action:'navigate',url:'https://example.com'},lease.lease),/授权已变化/);
      assert.equal(commands,0);await browser.onModuleDestroy();
    });
  }finally{await db.onApplicationShutdown();const within=relative(resolve(tmpdir()),root);assert.ok(within.startsWith('zelos-assistant-audit-')&&!isAbsolute(within)&&!within.startsWith('..'));await rm(root,{recursive:true,force:true});}
});
