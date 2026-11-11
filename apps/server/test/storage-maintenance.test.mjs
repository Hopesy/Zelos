import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, rm, lstat, readdir, utimes } from 'node:fs/promises';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { openStorageLedger } from '../src/storage-ledger.mjs';
import { storageLocation, reserveStorageWrite } from '../src/storage-governance.mjs';
import { resolveStorageBudget } from '../src/storage-budget.mjs';
import { StorageResources } from '../src/storage-resources.mjs';
import { StorageMaintenance, sweepStorageMaintenance } from '../src/storage-maintenance.mjs';
import { requestStorageMaintenance, onStorageMaintenanceRequest } from '../src/storage-maintenance-events.mjs';
import { beginStorageMaintenance } from '../src/storage-maintenance-coordination.mjs';
import { collectStorageResources } from '../src/storage-gc.mjs';
import { cleanupStorage } from '../src/storage-cleanup.mjs';
import { localDatabase } from '../src/local-database.mjs';

const DAY=86400000;
const temporary=process.env.ZELOS_TEST_TEMP?join(process.env.ZELOS_TEST_TEMP,'maintenance'):fileURLToPath(new URL('../../../.Zelos-temp/storage-maintenance/',import.meta.url));
async function fixture(t) {
  await mkdir(temporary,{recursive:true});
  const base=await mkdtemp(join(temporary,'run-')), root=join(base,'data'), cache=join(root,'cache','previews');
  await mkdir(cache,{recursive:true});await mkdir(join(root,'state'),{recursive:true});
  await writeFile(join(root,'state','layout.json'),JSON.stringify({version:3,scope:'local'}));
  const location=await storageLocation(root), ledger=await openStorageLedger(location.directory);
  const rootId=await ledger.registerRoot(root,{instanceId:location.instanceId,policy:resolveStorageBudget()});
  const resources=new StorageResources(ledger), area=await resources.registerArea(rootId,'cache/previews',['preview']);
  const cleanups=[];
  t.after(async()=>{
    for(const cleanup of cleanups.reverse())await cleanup();
    ledger.close();const rel=relative(resolve(temporary),resolve(base));assert.ok(rel&&!rel.startsWith('..')&&!isAbsolute(rel));
    await rm(base,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  });
  const add=async(name,options={})=>{
    await writeFile(join(cache,name),'small-fixture');
    await utimes(join(cache,name),new Date(Date.now()-40*DAY),new Date(Date.now()-40*DAY));
    return resources.register(area,name,{category:'preview',lastUsedAt:Date.now()-40*DAY,...options});
  };
  const child=script=>{
    const process=spawn(globalThis.process.execPath,['--input-type=module','-e',script],{windowsHide:true,stdio:['ignore','pipe','pipe']});
    let output='',error='';process.stdout.on('data',data=>output+=data);process.stderr.on('data',data=>error+=data);
    const done=once(process,'exit');
    cleanups.push(async()=>{if(process.exitCode===null&&process.signalCode===null){process.kill();await done;}});
    return {process,done,result:async()=>{const [code]=await done;assert.equal(code,0,error);return JSON.parse(output);}};
  };
  return {base,root,cache,location,ledger,rootId,resources,add,cleanups,child};
}
async function until(check){for(let i=0;i<100;i++){if(await check())return;await delay(25);}assert.fail('expected lifecycle transition within 2.5 seconds');}

test('live database connection permits automatic collection and four live consumers keep their shared bytes',async t=>{
  const f=await fixture(t), shared=await f.add('shared'), stale=await f.add('stale');
  const leases=await Promise.all([0,1,2,3].map(i=>f.resources.acquire([shared.id],'consumer-'+i)));
  const db=await localDatabase(f.root);f.cleanups.push(()=>db.close());
  const maintenance=new StorageMaintenance(f.root,{intervalMs:50,debounceMs:5});f.cleanups.push(()=>maintenance.close());maintenance.start();
  await until(()=>lstat(join(f.cache,'stale')).then(()=>false,error=>error.code==='ENOENT'));
  await maintenance.drain();
  await maintenance.close();
  assert.equal(await readFile(join(f.cache,'shared'),'utf8'),'small-fixture');
  assert.equal(f.resources.resource(stale.id).state,'deleted');
  const report=f.ledger.db.prepare('SELECT report FROM storage_gc_runs').get();assert.equal(JSON.parse(report.report).trigger,'startup');
  for(const group of leases.slice(0,3))f.resources.release(group.map(item=>item.token));
  f.ledger.db.prepare('UPDATE storage_maintenance_schedule SET last_started=0,next_at=0').run();
  assert.equal((await sweepStorageMaintenance(f.root,{reason:'task-ended'})).reports[0].deletedResources,0);
  assert.equal(await readFile(join(f.cache,'shared'),'utf8'),'small-fixture');
  f.resources.release(leases[3].map(item=>item.token));
  // Consumer acquisition is itself use; preserve the minimum quiet day, then exercise a later sweep.
  f.ledger.db.prepare('UPDATE resources SET last_used=? WHERE id=?').run(Date.now()-40*DAY,shared.id);
  f.ledger.db.prepare('UPDATE storage_maintenance_schedule SET last_started=0,next_at=0').run();
  await maintenance.close();
  const result=await sweepStorageMaintenance(f.root,{reason:'resource-released'});
  assert.equal(result.reports[0].deletedResources,1);
  assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM storage_maintenance_locks').get().n,0);
});

test('four independent service processes coalesce scheduled collection in one persistent coordinator',async t=>{
  const f=await fixture(t);await f.add('stale');
  const module=new URL('../src/storage-maintenance.mjs',import.meta.url).href;
  const script=`import {sweepStorageMaintenance} from ${JSON.stringify(module)};console.log(JSON.stringify(await sweepStorageMaintenance(${JSON.stringify(f.root)},{reason:'startup'})));`;
  const reports=await Promise.all(Array.from({length:4},()=>f.child(script).result()));
  assert.equal(reports.reduce((sum,report)=>sum+report.reports.reduce((n,r)=>n+r.deletedResources,0),0),1);
  assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM storage_gc_runs').get().n,1);
  assert.ok(reports.some(report=>report.reports.some(row=>['maintenance-busy','not-due'].includes(row.reason))));
});

test('legacy maintenance hands enrolled areas to leases and excludes online collection and registration',async t=>{
  const f=await fixture(t), resource=await f.add('active');
  const lease=await f.resources.acquire([resource.id],'live');
  const release=beginStorageMaintenance(f.ledger,f.rootId,'legacy');
  try {
    assert.equal((await collectStorageResources(f.resources,f.rootId)).reason,'maintenance-busy');
    await mkdir(join(f.root,'other'));
    await assert.rejects(f.resources.registerArea(f.rootId,'other',['preview']),{code:'STORAGE_MAINTENANCE_BUSY'});
  }finally{release();}
  const before=f.ledger.db.prepare('SELECT * FROM resources').all();
  const plan=await cleanupStorage(f.root,{dryRun:true});assert.ok(plan.skipped.some(row=>row.reason==='registered-area'));
  assert.deepEqual(f.ledger.db.prepare('SELECT * FROM resources').all(),before);
  const collected=await cleanupStorage(f.root);assert.equal(collected.files,0);
  assert.equal(await readFile(join(f.cache,'active'),'utf8'),'small-fixture');
  f.resources.release(lease.map(item=>item.token));
});

test('dead maintenance process is reclaimed after process exit; live owner keeps exclusion',async t=>{
  const f=await fixture(t);await f.add('stale');
  const ledgerUrl=new URL('../src/storage-ledger.mjs',import.meta.url).href, coordinationUrl=new URL('../src/storage-maintenance-coordination.mjs',import.meta.url).href;
  const ready=join(f.base,'ready');
  const child=f.child(`import {openStorageLedger} from ${JSON.stringify(ledgerUrl)};import {beginStorageMaintenance} from ${JSON.stringify(coordinationUrl)};import {writeFile} from 'node:fs/promises';const ledger=await openStorageLedger(${JSON.stringify(f.location.directory)});beginStorageMaintenance(ledger,${JSON.stringify(f.rootId)},'online');await writeFile(${JSON.stringify(ready)},'ready');setInterval(()=>{},1000);`);
  await until(()=>lstat(ready).then(()=>true,()=>false));
  assert.equal((await sweepStorageMaintenance(f.root,{reason:'startup'})).reports[0].reason,'maintenance-busy');
  child.process.kill();await child.done;
  assert.equal((await sweepStorageMaintenance(f.root,{reason:'startup'})).reports[0].deletedResources,1);
});

test('requests coalesce during a batch; shutdown aborts and waits for active work and prevents later runs',async t=>{
  const f=await fixture(t);let runs=0,active=0,maxActive=0,finish;
  const maintenance=new StorageMaintenance(f.root,{intervalMs:60000,debounceMs:5,sweep:async(path,{signal,reason})=>{
    runs++;maxActive=Math.max(maxActive,++active);
    await new Promise(resolve=>{finish=resolve;signal.addEventListener('abort',resolve,{once:true});});
    active--;return {status:signal.aborted?'cancelled':'completed',reports:[],afterRoot:'',reason};
  }});
  f.cleanups.push(()=>maintenance.close());maintenance.start();
  await until(()=>runs===1);
  for(let i=0;i<100;i++)requestStorageMaintenance({path:f.root,reason:'task-ended'});
  assert.equal(runs,1);finish();
  await until(()=>runs===2);assert.equal(maxActive,1);
  await maintenance.close();assert.equal(active,0);assert.equal(maintenance.last.status,'cancelled');
  requestStorageMaintenance({path:f.root,reason:'pressure'});await delay(20);assert.equal(runs,2);
});

test('disabled and uninitialized homes preserve bytes; budget pressure emits a bounded recovery hint',async t=>{
  const f=await fixture(t);await f.add('stale');
  await writeFile(join(f.root,'settings.json'),JSON.stringify({storage:{cleanup:{enabled:false}}}));
  assert.equal((await sweepStorageMaintenance(f.root,{reason:'startup'})).reports[0].reason,'disabled');
  assert.equal(await readFile(join(f.cache,'stale'),'utf8'),'small-fixture');
  const missing=join(f.base,'missing');assert.equal((await sweepStorageMaintenance(missing)).status,'uninitialized');assert.equal(await lstat(missing).catch(()=>null),null);
  const hints=[];const unsubscribe=onStorageMaintenanceRequest(event=>hints.push(event));t.after(unsubscribe);
  const location=await storageLocation(f.root);
  await assert.rejects(reserveStorageWrite(f.root,{location,bytes:Number.MAX_SAFE_INTEGER}),{code:'STORAGE_BUDGET_EXCEEDED'});
  assert.deepEqual(hints.map(event=>event.reason),['pressure']);
  assert.equal(f.ledger.db.prepare("SELECT COUNT(*) AS n FROM operations WHERE status='held'").get().n,0);
});

test('actual server and desktop lifecycle hooks start and stop registered cache maintenance',async t=>{
  const f=await fixture(t);await f.add('server');
  const {StorageMaintenanceService}=await import('../dist/storage-maintenance-service.js');
  const server=new StorageMaintenanceService({dataDir:f.root});f.cleanups.push(()=>server.beforeApplicationShutdown());server.onApplicationBootstrap();
  await until(()=>lstat(join(f.cache,'server')).then(()=>false,error=>error.code==='ENOENT'));
  await server.beforeApplicationShutdown();
  await f.add('desktop');f.ledger.db.prepare('UPDATE storage_maintenance_schedule SET last_started=0,next_at=0').run();
  const state=join(f.root,'state','executors','test');await mkdir(state,{recursive:true});
  const {LocalExecutor}=await import('../dist/executor/local.js');
  const executor=new LocalExecutor(state,[],async()=>true);f.cleanups.push(()=>executor.close());
  await until(()=>lstat(join(f.cache,'desktop')).then(()=>false,error=>error.code==='ENOENT'));
  await executor.close();
  assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM storage_maintenance_locks').get().n,0);
});
