import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile,readdir,rm,lstat} from 'node:fs/promises';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {LocalExecutor} from '../dist/executor/local.js';
import {runtimeRoot} from '../dist/executor/runtime-storage.mjs';
import {openStorageLedger} from '../dist/storage-ledger.mjs';
import {storageLocation} from '../dist/storage-governance.mjs';

async function fixture(t,limits={accountMiB:8,workspaceMiB:4,taskMiB:2}){
  const temporary=process.env.ZELOS_TEST_TEMP||tmpdir(),base=await mkdtemp(join(temporary,'desktop-budget-'));
  const home=join(base,'home'),project=join(base,'external-project'),ownerId=randomUUID(),workspaceId=randomUUID(),executors=[];
  await mkdir(join(home,'state'),{recursive:true});await mkdir(project);
  await writeFile(join(home,'state','layout.json'),JSON.stringify({version:3,scope:'local'}));
  await writeFile(join(home,'settings.json'),JSON.stringify({storage:{cleanup:{enabled:false},budget:{limits}}}));
  const saved=process.env.ZELOS_STORAGE_CONTROL_DIR;delete process.env.ZELOS_STORAGE_CONTROL_DIR;
  t.after(async()=>{
    for(const executor of executors)await executor.close();
    if(saved===undefined)delete process.env.ZELOS_STORAGE_CONTROL_DIR;else process.env.ZELOS_STORAGE_CONTROL_DIR=saved;
    const part=relative(resolve(temporary),resolve(base));assert.ok(part&&!part.startsWith('..')&&!isAbsolute(part));
    assert.equal((await lstat(base)).isSymbolicLink(),false);
    await rm(base,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  });
  const make=(name='device-a',owner=ownerId)=>{
    const state=join(home,'state','executors',name),grant={id:workspaceId,root:project,name:'fixture'};
    const executor=new LocalExecutor(state,[grant],async()=>false,{storage:{home,ownerId:owner}});executors.push(executor);
    return {state,executor};
  };
  const call=(extra={})=>({version:2,id:randomUUID(),taskId:randomUUID(),runId:randomUUID(),workspaceId,tool:'workspace_info',args:{},deadline:null,subtaskInputs:['source.pdf'],subtaskLayout:3,...extra});
  const ledger=async()=>openStorageLedger((await storageLocation(home)).directory);
  // Snapshot reservations carry a task scope; receipt writes carry the account scope.
  const records=async()=>{const db=await ledger();try{return db.db.prepare('SELECT * FROM operations').all().filter(row=>JSON.parse(row.scope).taskId);}finally{db.close();}};
  return {base,home,project,ownerId,workspaceId,make,call,ledger,records};
}
const absent=async path=>assert.equal(await lstat(path).catch(error=>{if(error.code==='ENOENT')return null;throw error;}),null);
async function until(predicate){for(let n=0;n<500;n++){if(await predicate())return;await delay(10);}throw Error('fixture did not reach expected state');}

test('desktop snapshots use trusted account scope, retain originals and reuse verified input after restart',async t=>{
  const f=await fixture(t),{executor,state}=f.make(),request=f.call(),bytes=Buffer.alloc(270000,7);
  await writeFile(join(f.project,'source.pdf'),bytes);
  const reply=await executor.execute(request);assert.equal(reply.status,'completed',JSON.stringify(reply.error));
  const root=join(runtimeRoot(state,f.project),'tasks',request.taskId);assert.equal(reply.result.cwd,root);
  assert.deepEqual(await readFile(join(root,'input/source.pdf')),bytes);assert.deepEqual(await readdir(f.project),['source.pdf']);
  const receipt=await readFile(join(root,'subtask-inputs.json'));
  const records=await f.records();assert.equal(records.length,1);assert.equal(records[0].status,'settled');
  assert.equal(records[0].actual_bytes,bytes.length+receipt.length);assert.equal(records[0].actual_files,2);
  assert.deepEqual(JSON.parse(records[0].scope),{ownerId:f.ownerId,workspaceId:f.workspaceId,taskId:request.taskId});
  await executor.close();await writeFile(join(f.project,'source.pdf'),'new source revision');
  const restarted=f.make();assert.equal((await restarted.executor.execute({...request,id:randomUUID()})).status,'completed');
  assert.equal((await f.records()).length,1);assert.deepEqual(await readFile(join(root,'input/source.pdf')),bytes);
});

test('task quota rejects before copying any source bytes',async t=>{
  const f=await fixture(t,{taskMiB:1}),{executor,state}=f.make(),request=f.call();
  await writeFile(join(f.project,'source.pdf'),Buffer.alloc(1100000,1));
  const reply=await executor.execute(request);assert.equal(reply.status,'failed');assert.equal(reply.error.code,'STORAGE_BUDGET_EXCEEDED');
  assert.match(reply.error.message,/task-bytes-budget/);
  await absent(join(runtimeRoot(state,f.project),'tasks',request.taskId,'input/source.pdf'));
  assert.equal((await f.records()).length,0);assert.equal((await lstat(join(f.project,'source.pdf'))).size,1100000);
});

test('two desktop devices charge one account and reject the second snapshot after a fresh scan',async t=>{
  const f=await fixture(t,{accountMiB:3,taskMiB:2}),first=f.make('first'),second=f.make('second');
  await Promise.all([first.executor.bindStorage(),second.executor.bindStorage()]);
  await writeFile(join(f.project,'source.pdf'),Buffer.alloc(600000,3));
  const initial=await first.executor.execute(f.call());assert.equal(initial.status,'completed',JSON.stringify(initial.error));
  const request=f.call(),reply=await second.executor.execute(request);
  assert.equal(reply.status,'failed');assert.equal(reply.error.code,'STORAGE_BUDGET_EXCEEDED');assert.match(reply.error.message,/account-bytes-budget/);
  await absent(join(runtimeRoot(second.state,f.project),'tasks',request.taskId,'input/source.pdf'));
  const db=await f.ledger();try{
    const paths=db.db.prepare('SELECT path FROM scope_paths WHERE scope=?').all(JSON.stringify(['account',f.ownerId]));assert.equal(paths.length,2);
    assert.ok(db.usage(db.db.prepare('SELECT * FROM roots').get(),{ownerId:f.ownerId}).account.bytes>=600000);
  }finally{db.close();}
});

test('concurrent task snapshots share the workspace quota and preserve exactly one accepted input',async t=>{
  const f=await fixture(t,{workspaceMiB:1,taskMiB:2}),{executor}=f.make();
  await writeFile(join(f.project,'source.pdf'),Buffer.alloc(600000,3));
  const replies=await Promise.all([executor.execute(f.call()),executor.execute(f.call())]);
  assert.equal(replies.filter(reply=>reply.status==='completed').length,1,JSON.stringify(replies));
  assert.equal(replies.find(reply=>reply.status==='failed').error.code,'STORAGE_BUDGET_EXCEEDED');
  const records=await f.records();assert.equal(records.length,1);assert.equal(records[0].status,'settled');
});

test('an executor directory bound to another account rejects receipt replay and snapshot reads before changing state',async t=>{
  const f=await fixture(t),first=f.make(),request=f.call();await writeFile(join(f.project,'source.pdf'),'account A source');
  assert.equal((await first.executor.execute(request)).status,'completed');await first.executor.close();
  const before=await readFile(join(first.state,'receipts',request.id+'.json')),other=f.make('device-a',randomUUID());
  for(const call of [request,{...request,id:randomUUID(),tool:'workspace_resources'}]){
    const reply=await other.executor.execute(call);assert.equal(reply.status,'failed');assert.equal(reply.error.code,'STORAGE_SCOPE_CONFLICT');
  }
  assert.deepEqual(await readFile(join(first.state,'receipts',request.id+'.json')),before);assert.equal((await f.records()).length,1);
});

for(const layout of [1,2])test(`legacy layout ${layout} measures only the managed runtime namespace plus private state`,async t=>{
  const f=await fixture(t,{accountMiB:2,taskMiB:2}),{executor}=f.make();await writeFile(join(f.project,'source.pdf'),Buffer.alloc(600000,8));
  await writeFile(join(f.project,'unrelated-large-file'),Buffer.alloc(1500000));
  const request=f.call({subtaskLayout:layout}),reply=await executor.execute(request);assert.equal(reply.status,'completed',JSON.stringify(reply.error));
  const workspace=join(f.project,layout===1?'.zelos-tasks':'.zelos/runtime'),root=join(workspace,...(layout===1?[request.taskId]:['tasks',request.taskId]));
  assert.equal(reply.result.cwd,root);assert.equal((await lstat(join(root,'input/source.pdf'))).size,600000);
  const second=await executor.execute(f.call({subtaskLayout:layout}));assert.equal(second.error.code,'STORAGE_BUDGET_EXCEEDED');
  assert.equal((await lstat(join(f.project,'unrelated-large-file'))).size,1500000);
  const db=await f.ledger();try{assert.deepEqual(db.db.prepare('SELECT path FROM roots').all().map(row=>row.path).sort(),[f.home,workspace].sort());}finally{db.close();}
});

test('shutdown during account binding waits for initialization and admits no later tool effects',async t=>{
  const f=await fixture(t),{executor}=f.make();let release,started=false,closed=false,effects=0;
  const gate=new Promise(resolve=>{release=resolve;}),bind=executor.bindStorage.bind(executor);
  t.mock.method(executor,'bindStorage',async()=>{started=true;await gate;return bind();});
  t.mock.method(executor,'invoke',async()=>{effects++;return {};});
  const work=executor.execute(f.call({subtaskInputs:undefined}));await until(()=>started);
  const closing=executor.close().then(()=>{closed=true;});
  try{await delay(30);assert.equal(closed,false,'shutdown owns pending account initialization');}
  finally{release();await Promise.allSettled([work,closing]);}
  assert.equal(effects,0);assert.equal((await work).status,'failed');
});

for(const cancelAll of [false,true])test(`shared snapshot preparation ${cancelAll?'closes after all subscribers cancel':'continues for the remaining subscriber'}`,{timeout:15000},async t=>{
  const f=await fixture(t),{executor,state}=f.make(),request=f.call({tool:'read',args:{path:'input/source.pdf'}});await writeFile(join(f.project,'source.pdf'),Buffer.alloc(10000,4));
  // Pause immediately after a real SQLite reservation; no publication has begun.
  const db=await f.ledger(),prototype=Object.getPrototypeOf(db),reserve=prototype.reserve;db.close();
  let held=false,release;const gate=new Promise(resolve=>{release=resolve;});
  const mock=t.mock.method(prototype,'reserve',async function(...args){const result=await reserve.apply(this,args);held=true;await gate;return result;});
  let first,second,close,closed=false;
  try{
  first=executor.execute(request);await until(()=>held);
  let grants=0;const original=executor.executionGrant.bind(executor);
  t.mock.method(executor,'executionGrant',(...args)=>{grants++;return original(...args);});
  const secondRequest={...request,id:randomUUID()};second=executor.execute(secondRequest);await until(()=>grants===1);
  // executionGrant awaits the cached account binding before subscribing.
  await delay(20);executor.cancel(request.id);assert.equal((await first).status,'failed');
    if(cancelAll){executor.cancel(secondRequest.id);assert.equal((await second).status,'failed');close=executor.close().then(()=>{closed=true;});await delay(20);assert.equal(closed,false);}
  }finally{release();mock.mock.restore();await Promise.allSettled([first,second]);}
  if(cancelAll){await close;await absent(join(runtimeRoot(state,f.project),'tasks',request.taskId,'input/source.pdf'));}
  else assert.equal((await second).status,'completed');
  await until(async()=>!(await f.records()).some(row=>row.status==='held'));
  const records=await f.records();assert.equal(records.length,1);assert.equal(records[0].status,'settled');
  assert.equal(records[0].outcome,cancelAll?'cancelled':'completed');assert.equal(records[0].actual_files,cancelAll?0:2);
  assert.equal((await lstat(join(f.project,'source.pdf'))).size,10000);
});
