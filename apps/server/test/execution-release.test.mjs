import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {SqliteDatabase} from '../dist/sqlite-database.mjs';
import {ExecutionReleaseQueue,reserveExecutionRelease,enqueueWorkspaceExecutionReleases,executionReleaseCapacity} from '../dist/execution-release.js';
import {DeviceExecution} from '../dist/device-execution.js';

async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'release-')),sqlite=new SqliteDatabase(join(root,'db.sqlite'));
 await sqlite.exec('SET LOCAL search_path TO public');
 const db={transaction:callback=>sqlite.transaction(callback),query:(...args)=>sqlite.query(...args),rows:async(...args)=>(await sqlite.query(...args)).rows,one:async(...args)=>(await sqlite.query(...args)).rows[0]};
 await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('owner','owner@test','Owner','hash'),('other','other@test','Other','hash')");
 await db.query("INSERT INTO execution_devices(id,owner_id,name,platform,token_hash) VALUES('device','owner','Device','win32','token'),('offline','owner','Offline','win32','offline')");
 await db.query("INSERT INTO workspace_catalog(id,owner_id,name,execution_target,device_id) VALUES('workspace','owner','Project','desktop','device')");
 await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status) VALUES('task','owner','workspace','Task','Prompt','completed')");
 await db.query("INSERT INTO execution_calls(id,owner_id,device_id,workspace_id,task_id,digest,status) VALUES('legacy-call','owner','device','workspace','task','legacy','completed')");
 let online=false,fail=false;const sent=[],queue=new ExecutionReleaseQueue(db,id=>online&&id==='device',async row=>{sent.push(row);if(fail)throw Error('OS stop unconfirmed');});
 t.after(async()=>{await queue.stop();await sqlite.close();const part=relative(resolve(tmpdir()),root);assert.ok(part&&!part.startsWith('..')&&!isAbsolute(part));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 return {db,sqlite,queue,sent,online:value=>online=value,fail:value=>fail=value};
}

test('release intent shares the task transaction, deduplicates and retains failed OS confirmation',async t=>{
 const f=await fixture(t);
 await assert.rejects(f.sqlite.transaction(async tx=>{await f.queue.enqueue('owner','workspace','task','rolled-back',tx);throw Error('rollback');}),/rollback/);
 await f.queue.enqueue('other','workspace','task','foreign');assert.equal((await f.db.rows('SELECT * FROM execution_releases')).length,0);
 await f.queue.enqueue('owner','workspace','task','run');await f.queue.enqueue('owner','workspace','task','run');
 await f.queue.flush();assert.equal(f.sent.length,0);assert.equal((await f.db.rows('SELECT * FROM execution_releases')).length,1);
 f.online(true);f.fail(true);await f.queue.flush();
 const [held]=await f.db.rows('SELECT * FROM execution_releases');assert.equal(held.attempts,1);assert.equal(held.last_error,'OS stop unconfirmed');
 await f.queue.flush();assert.equal(f.sent.length,1,'backoff retains the failed attempt');
 await f.db.query("UPDATE execution_releases SET retry_at='2000-01-01T00:00:00.000Z'");f.fail(false);await f.queue.flush();
 assert.equal(f.sent.length,2);assert.equal(f.sent[1].run_id,'run');assert.equal((await f.db.rows('SELECT * FROM execution_releases')).length,0);
});

test('offline backlog does not hide an online device and a fresh queue resumes committed intent',async t=>{
 const f=await fixture(t);
 await f.sqlite.transaction(async tx=>{for(let i=0;i<129;i++)await tx.query('INSERT INTO execution_releases(id,owner_id,device_id,workspace_id,task_id,run_id) VALUES($1,\'owner\',\'offline\',\'workspace\',\'task\',$1)',['old-'+i]);});
 await f.queue.enqueue('owner','workspace','task','online-run');await f.queue.stop();f.online(true);
 const resumed=new ExecutionReleaseQueue(f.db,id=>id==='device',async row=>f.sent.push(row));
 try{await resumed.flush();assert.equal(f.sent.length,1);assert.equal(f.sent[0].run_id,'online-run');assert.equal((await f.db.rows('SELECT * FROM execution_releases')).length,129);}finally{await resumed.stop();}
});

test('workspace transfer retains the original execution device from legacy receipts',async t=>{
 const f=await fixture(t);
 await f.db.query("INSERT INTO execution_calls(id,owner_id,device_id,workspace_id,task_id,digest,status) VALUES('call','owner','device','workspace','task','digest','completed')");
 await f.db.query("UPDATE workspace_catalog SET device_id='offline' WHERE id='workspace'");
 await f.queue.enqueue('owner','workspace','task','old-run');
 assert.deepEqual((await f.db.rows('SELECT device_id FROM execution_releases')).map(row=>row.device_id),['device']);
 f.online(true);await f.queue.flush();assert.equal(f.sent.length,1);assert.equal(f.sent[0].device_id,'device');
});

test('exact run receipts separate old and new devices through detach and task deletion',async t=>{
 const f=await fixture(t);
 await f.db.query('DELETE FROM execution_calls');
 await f.db.query("INSERT INTO execution_calls(id,owner_id,device_id,workspace_id,task_id,digest,status,run_id) VALUES('old','owner','offline','workspace','task','a','completed','old-run'),('new','owner','device','workspace','task','b','completed','new-run')");
 await f.db.query("UPDATE workspace_catalog SET device_id=NULL WHERE id='workspace'");
 await f.sqlite.transaction(async tx=>{await f.queue.enqueue('owner','workspace','task','old-run',tx);await f.queue.enqueue('owner','workspace','task','new-run',tx);await tx.query("DELETE FROM tasks WHERE id='task'");});
 const rows=await f.db.rows('SELECT device_id,run_id FROM execution_releases ORDER BY run_id');
 assert.deepEqual(rows,[{device_id:'device',run_id:'new-run'},{device_id:'offline',run_id:'old-run'}]);
 f.online(true);await f.queue.flush();assert.equal(f.sent.length,1);assert.equal(f.sent[0].run_id,'new-run');
});

test('mixed legacy and modern receipts retain both possible owners for the same run',async t=>{
 const f=await fixture(t);
 await f.db.query("INSERT INTO execution_calls(id,owner_id,device_id,workspace_id,task_id,digest,status,run_id) VALUES('modern','owner','offline','workspace','task','modern','completed','mixed-run')");
 await f.queue.enqueue('owner','workspace','task','mixed-run');
 assert.deepEqual((await f.db.rows('SELECT device_id FROM execution_releases ORDER BY device_id')).map(row=>row.device_id),['device','offline']);
});

test('admission reserves cleanup for legacy possible owners before moving execution',async t=>{
 const f=await fixture(t);
 await f.sqlite.transaction(tx=>reserveExecutionRelease(tx,{owner_id:'owner',device_id:'offline',workspace_id:'workspace',task_id:'task',run_id:'moved-run'}));
 assert.deepEqual(await f.db.rows('SELECT device_id,requested FROM execution_releases ORDER BY device_id'),[{device_id:'device',requested:false},{device_id:'offline',requested:false}]);
 await f.queue.enqueue('owner','workspace','task','moved-run');
 assert.ok((await f.db.rows('SELECT requested FROM execution_releases')).every(row=>row.requested));
});

test('cleanup slots are reserved before execution, bounded, and remain usable at capacity',async t=>{
 const f=await fixture(t),row={owner_id:'owner',device_id:'device',workspace_id:'workspace',task_id:'task',run_id:'reserved'};
 const reserve=value=>f.sqlite.transaction(tx=>reserveExecutionRelease(tx,value));
 await reserve(row);await reserve(row);f.online(true);await f.queue.flush();assert.equal(f.sent.length,0,'live runs are not released');
 await f.sqlite.transaction(async tx=>{for(let i=1;i<executionReleaseCapacity.device;i++)await reserveExecutionRelease(tx,{...row,run_id:'held-'+i});});
 await assert.rejects(reserve({...row,run_id:'overflow'}),{code:'EXECUTION_RELEASE_CAPACITY'});
 assert.equal((await f.db.rows('SELECT count(*) AS n FROM execution_releases'))[0].n,executionReleaseCapacity.device);
 await f.queue.enqueue('owner','workspace','task','reserved');
 await assert.rejects(reserve(row),{code:'EXECUTION_RUN_RELEASED'});
 await f.queue.flush();assert.equal(f.sent.length,1);assert.equal(f.sent[0].run_id,'reserved');
 await reserve({...row,run_id:'recovered'});
 assert.equal((await f.db.rows('SELECT count(*) AS n FROM execution_releases'))[0].n,executionReleaseCapacity.device);
});

test('reservation rollback leaves no cleanup debt and a run with no dispatch leaves no release record',async t=>{
 const f=await fixture(t);
 await assert.rejects(f.sqlite.transaction(async tx=>{await reserveExecutionRelease(tx,{owner_id:'owner',device_id:'device',workspace_id:'workspace',task_id:'task',run_id:'rollback'});throw Error('rollback');}),/rollback/);
 await f.db.query('DELETE FROM execution_calls');await f.queue.enqueue('owner','workspace','task','never-dispatched');
 assert.equal((await f.db.rows('SELECT * FROM execution_releases')).length,0);
});

test('workspace revocation marks live reservations without rebuilding already acknowledged history',async t=>{
 const f=await fixture(t);
 await f.db.query("UPDATE tasks SET agent_state='{\"runId\":\"historical\"}' WHERE id='task'");
 await f.db.query("INSERT INTO execution_calls(id,owner_id,device_id,workspace_id,task_id,digest,status,run_id) VALUES('history','owner','device','workspace','task','digest','completed','historical')");
 const live={owner_id:'owner',device_id:'device',workspace_id:'workspace',task_id:'task',run_id:'live'};
 await f.sqlite.transaction(async tx=>{await reserveExecutionRelease(tx,live);await enqueueWorkspaceExecutionReleases(tx,'owner','workspace','device');});
 assert.deepEqual((await f.db.rows('SELECT run_id,requested FROM execution_releases')),[{run_id:'live',requested:true}]);
});

test('device dispatch commits its run and cleanup slot, fences terminal effects, and permits host publication',async t=>{
 const f=await fixture(t),devices=new DeviceExecution(f.db),executed=[];
 t.after(()=>devices.onModuleDestroy());
 devices.embedded.set('device',{execute:async call=>{
  const receipt=await f.db.one('SELECT run_id FROM execution_calls WHERE id=$1',[call.id]);
  assert.equal(receipt.run_id,call.runId);executed.push(call);return {result:'done'};
 },cancel(){},revokeGrant(){},close:async()=>{}});
 await f.db.query("UPDATE tasks SET status='running',agent_state='{\"runId\":\"active\"}' WHERE id='task'");
 const call={id:'live-call',taskId:'task',runId:'active',workspaceId:'workspace',tool:'read',args:{path:'input.txt'}};
 assert.equal(await devices.call('owner',call),'done');
 assert.deepEqual(await f.db.rows('SELECT run_id,requested FROM execution_releases'),[{run_id:'active',requested:false}]);
 await f.sqlite.transaction(async tx=>{await tx.query("UPDATE tasks SET status='completed' WHERE id='task'");await f.queue.enqueue('owner','workspace','task','active',tx);});
 await assert.rejects(devices.call('owner',{...call,id:'late'}),{code:'EXECUTION_RUN_RELEASED'});
 assert.equal(await devices.call('owner',call),'done','completed receipts remain replayable');
 assert.equal(await devices.call('owner',{...call,id:'publication',runId:'project-output',tool:'project_output'}),'done');
 assert.equal(executed.length,2);assert.equal((await f.db.rows('SELECT * FROM execution_releases')).length,1);
 assert.equal(await f.db.one("SELECT id FROM execution_calls WHERE id='late'"),undefined);
});

test('cancellation winning the dispatch transaction leaves no receipt, slot or side effect',async t=>{
 const f=await fixture(t),devices=new DeviceExecution(f.db);let executions=0;
 t.after(()=>devices.onModuleDestroy());devices.embedded.set('device',{execute:async()=>{executions++;return {result:'unexpected'};},cancel(){},revokeGrant(){},close:async()=>{}});
 await f.db.query("UPDATE tasks SET status='running',agent_state='{\"runId\":\"active\"}' WHERE id='task'");
 t.mock.method(f.db,'transaction',async callback=>{
  await f.db.query("UPDATE tasks SET status='cancelled' WHERE id='task'");return f.sqlite.transaction(callback);
 });
 await assert.rejects(devices.call('owner',{id:'raced',taskId:'task',runId:'active',workspaceId:'workspace',tool:'read',args:{path:'input.txt'}}),{code:'EXECUTION_RUN_RELEASED'});
 assert.equal(executions,0);assert.equal(await f.db.one("SELECT id FROM execution_calls WHERE id='raced'"),undefined);
 assert.equal((await f.db.rows('SELECT * FROM execution_releases')).length,0);
});

test('a waiting run stays sealed after cleanup acknowledgement and a fresh run gets independent authority',async t=>{
 const f=await fixture(t),devices=new DeviceExecution(f.db);t.after(()=>devices.onModuleDestroy());let executed=0;
 devices.embedded.set('device',{execute:async call=>{await devices.authorizeExecutionRun('device',call.id);executed++;return {result:'authorized'};},cancel(){},revokeGrant(){},close:async()=>{}});
 await f.db.query("UPDATE tasks SET status='waiting',agent_state='{\"runId\":\"active\"}' WHERE id='task'");
 const call={id:'first-call',taskId:'task',runId:'active',workspaceId:'workspace',tool:'powershell',authorized:true,args:{command:'test'}};
 assert.equal(await devices.call('owner',call),'authorized');
 await f.queue.enqueue('owner','workspace','task','active');f.online(true);await f.queue.flush();assert.equal((await f.db.rows('SELECT * FROM execution_releases')).length,0);
 await assert.rejects(devices.call('owner',{...call,id:'late-call'}),{code:'EXECUTION_RUN_RELEASED'});assert.equal(executed,1);
 await f.db.query("UPDATE tasks SET agent_state='{\"runId\":\"next\"}' WHERE id='task'");
 await devices.retireExecutionRun('device',{taskId:'task',workspaceId:'workspace',runId:'active'});
 assert.equal(await devices.call('owner',{...call,id:'next-call',runId:'next'}),'authorized');assert.equal(executed,2);
 await assert.rejects(devices.authorizeExecutionRun('offline','next-call'),{code:'EXECUTION_RUN_RELEASED'});
});

test('workbench run authority follows persisted jobs, linked tasks and cancellation before shell execution',async t=>{
 const f=await fixture(t),devices=new DeviceExecution(f.db);t.after(()=>devices.onModuleDestroy());let executed=0,cancelBeforeAuthorization=false;
 devices.embedded.set('device',{execute:async call=>{
  if(cancelBeforeAuthorization)await f.db.query("UPDATE integration_jobs SET status='cancelled' WHERE id='job'");
  try{await devices.authorizeExecutionRun('device',call.id);}catch(error){return {error:{code:error.code,message:error.message}};}
  executed++;return {result:'authorized'};
 },cancel(){},revokeGrant(){},close:async()=>{}});
 await f.db.query("INSERT INTO integration_jobs(id,owner_id,kind,status,request) VALUES('job','owner','code','running','{\"workspaceId\":\"workspace\"}')");
 const call={id:'job-call',taskId:'job',runId:'workbench:job',workspaceId:'workspace',tool:'powershell',authorized:true,args:{command:'test'}};
 assert.equal(await devices.call('owner',call),'authorized');
 await assert.rejects(devices.call('owner',{...call,id:'wrong-task',taskId:'task'}),{code:'EXECUTION_RUN_RELEASED'});
 await f.db.query("UPDATE integration_jobs SET task_id='task' WHERE id='job'");
 assert.equal(await devices.call('owner',{...call,id:'linked',taskId:'task'}),'authorized','a linked completed conversation retains its independently submitted job');
 await f.db.query("UPDATE integration_jobs SET owner_id='other' WHERE id='job'");
 await assert.rejects(devices.call('owner',{...call,id:'foreign',taskId:'task'}),{code:'EXECUTION_RUN_RELEASED'});
 await f.db.query("UPDATE integration_jobs SET owner_id='owner' WHERE id='job'");cancelBeforeAuthorization=true;
 await assert.rejects(devices.call('owner',{...call,id:'cancelled',taskId:'task'}),{code:'EXECUTION_RUN_RELEASED'});
 assert.equal(executed,2);
 await assert.rejects(devices.call('owner',{...call,id:'after-cancel',taskId:'task'}),{code:'EXECUTION_RUN_RELEASED'});
 assert.equal(await devices.call('owner',call),'authorized','recorded results remain replayable without executing effects');
});

test('legacy marker retirement proves database ownership before forgetting deleted or foreign history',async t=>{
 const f=await fixture(t),devices=new DeviceExecution(f.db);t.after(()=>devices.onModuleDestroy());
 await f.db.query("UPDATE tasks SET status='waiting',agent_state='{\"runId\":\"legacy\"}' WHERE id='task'");
 await devices.retireExecutionRun('device',{taskId:'task',workspaceId:'workspace',runId:'legacy'});
 assert.equal((await f.db.one("SELECT execution_released_run_id FROM tasks WHERE id='task'")).execution_released_run_id,'legacy');
 await f.db.query("DELETE FROM tasks WHERE id='task'");
 await devices.retireExecutionRun('device',{taskId:'task',workspaceId:'workspace',runId:'legacy'});
 await assert.rejects(devices.retireExecutionRun('device',{taskId:'another-cli-schema',workspaceId:'workspace',runId:'legacy'}),/归属待核对/);
 await f.db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES('foreign','other','Foreign','Prompt','waiting')");
 await assert.rejects(devices.retireExecutionRun('device',{taskId:'foreign',workspaceId:'workspace',runId:'legacy'}),/归属不一致/);
});
