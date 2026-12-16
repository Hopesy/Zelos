import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile,rm,lstat} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {reserveOwnedDirectoriesWrite} from '../dist/storage-owned-write.mjs';
import {bindDesktopStorage,reserveDesktopWorkspaceWrite} from '../dist/storage-desktop.mjs';
import {cleanupStorageLocked} from '../dist/storage-cleanup.mjs';
import {storageLocation,reserveStorageWrite} from '../dist/storage-governance.mjs';
import {openStorageLedger} from '../dist/storage-ledger.mjs';
import {resolveStorageBudget} from '../dist/storage-budget.mjs';

async function fixture(t,limits={accountMiB:2}){
 const temporary=process.env.ZELOS_TEST_TEMP||tmpdir(),base=await mkdtemp(join(temporary,'owned-budget-'));
 const home=join(base,'home'),project=join(base,'project'),scope={ownerId:'owner',workspaceId:'workspace',taskId:'task'};
 await mkdir(join(home,'state'),{recursive:true});await mkdir(project);
 await writeFile(join(home,'state','layout.json'),JSON.stringify({version:3,scope:'local'}));
 await writeFile(join(home,'settings.json'),JSON.stringify({storage:{cleanup:{enabled:false},budget:{limits}}}));
 const saved=process.env.ZELOS_STORAGE_CONTROL_DIR;delete process.env.ZELOS_STORAGE_CONTROL_DIR;
 let ledger;
 t.after(async()=>{ledger?.close();if(saved===undefined)delete process.env.ZELOS_STORAGE_CONTROL_DIR;else process.env.ZELOS_STORAGE_CONTROL_DIR=saved;
  const rel=relative(resolve(temporary),base);assert.ok(rel&&!rel.startsWith('..')&&!isAbsolute(rel));assert.equal((await lstat(base)).isSymbolicLink(),false);
  await rm(base,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 const location=await storageLocation(home),policy=resolveStorageBudget(location.settings,{ownerId:scope.ownerId});
 ledger=await openStorageLedger(location.directory);
 const reserve=(targetRoot=project,write={bytes:1,files:1})=>reserveOwnedDirectoriesWrite(home,scope,{targetRoot,accountPaths:[home,project],workspacePaths:[project],taskPaths:[project],...write});
 return {home,project,base,scope,location,policy,ledger,reserve};
}
const finish=reservation=>reservation.finish({actualBytes:0,actualFiles:0});

test('a burst of shared CLI home revisions retries measurement and admits the project write once',async t=>{
 const f=await fixture(t),prototype=Object.getPrototypeOf(f.ledger);
 t.mock.method(prototype,'measure',async function(){
  throw Object.assign(Error('concurrent CLI reservation'),{code:'STORAGE_MEASUREMENT_CHANGED'});
 },{times:8});
 const reservation=await f.reserve();
 await finish(reservation);
 const rows=f.ledger.db.prepare('SELECT status FROM operations').all();
 assert.deepEqual(rows.map(row=>row.status),['settled']);
});

test('idle child roots widen atomically, preserving receipts and complete measured paths',async t=>{
 const f=await fixture(t,{workspaceMiB:null,taskMiB:null}),child=join(f.project,'old-runtime');await mkdir(child);
 const id=await f.ledger.registerRoot(child,{instanceId:f.location.instanceId,policy:f.policy});
 await f.ledger.registerScopePaths(id,[{scope:{},relativePath:''},...Object.keys(f.scope).map((_,index)=>({scope:Object.fromEntries(Object.entries(f.scope).slice(0,index+1)),relativePath:''}))]);
 const held=await f.ledger.reserve(id,{operationId:'old-operation',scope:f.scope,bytes:10,files:1,policy:f.policy});
 await writeFile(join(child,'data'),'0123456789');f.ledger.settle(held.token,{actualBytes:10,actualFiles:1});
 const root=await f.ledger.registerAccountingRoot(f.project,{instanceId:f.location.instanceId,policy:f.policy});
 assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM roots').get().n,1);
 assert.equal(f.ledger.db.prepare('SELECT root FROM operations').get().root,root.id);
 assert.equal((await f.ledger.reserve(root.id,{operationId:'old-operation',scope:f.scope,bytes:10,files:1,policy:f.policy})).status,'settled');
 assert.equal(f.ledger.db.prepare('SELECT paths_complete FROM usage WHERE scope=?').get(JSON.stringify(['task','owner','workspace','task'])).paths_complete,1);
 assert.equal(await readFile(join(child,'data'),'utf8'),'0123456789');
});

test('a second local session and cleanup reuse a project root containing the CLI home',async t=>{
 const f=await fixture(t),state=join(f.home,'state','executor'),binding={home:f.home,ownerId:f.scope.ownerId};
 await bindDesktopStorage(state,binding);
 await f.ledger.registerAccountingRoot(f.base,{instanceId:f.location.instanceId,policy:f.policy});
 await bindDesktopStorage(state,binding);
 await cleanupStorageLocked(f.home,{automatic:true});
 const rows=f.ledger.db.prepare('SELECT r.path AS base,s.path FROM roots r JOIN scope_paths s ON r.id=s.root WHERE s.exclusive=1').all();
 assert.deepEqual(rows.map(row=>resolve(row.base,row.path)),[state]);
});

test('legacy desktop snapshots remain writable after their accounting root widens',async t=>{
 const f=await fixture(t),state=join(f.home,'state','executor'),taskRoot=join(f.project,'.zelos','runtime','tasks','task');
 const reserve=()=>reserveDesktopWorkspaceWrite(state,{...f.scope,projectRoot:f.project},{home:f.home,taskRoot,workspaceLayout:2,bytes:10,files:1});
 await finish(await reserve());await finish(await f.reserve());await finish(await reserve());
 assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM roots').get().n,2);
 assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM operations WHERE status=\'held\'').get().n,0);
});

test('stale remote contributions refresh and account budgets combine all declared roots',async t=>{
 // The account also owns the existing 1 MiB emergency control reserve.
 const f=await fixture(t,{accountMiB:2});await writeFile(join(f.project,'large'),Buffer.alloc(600000));await finish(await f.reserve());
 f.ledger.db.prepare("UPDATE usage SET measured_at='2000-01-01T00:00:00.000Z'").run();
 await assert.rejects(f.reserve(f.project,{bytes:500000,files:1}),{code:'STORAGE_BUDGET_EXCEEDED'});
 await finish(await f.reserve(f.project,{bytes:100,files:1}));
 assert.equal(f.ledger.usage(f.ledger.db.prepare('SELECT * FROM roots').get(),f.scope).account.status,'complete');
});

test('a running writer refreshes immediately when another generation registers a shared scope path',async t=>{
 const f=await fixture(t),held=await f.reserve(),added=join(f.project,'new-generation');await mkdir(added);
 try{
  await f.ledger.registerScopePaths(held.rootId,[{scope:{ownerId:f.scope.ownerId,workspaceId:f.scope.workspaceId},relativePath:'new-generation'}]);
  assert.equal(f.ledger.usage(f.ledger.root(held.rootId),f.scope).workspace.status,'missing');
  await held.check();assert.equal(held.signal.aborted,false);
  assert.equal(f.ledger.usage(f.ledger.root(held.rootId),f.scope).workspace.status,'complete');
 }finally{await finish(held);}
});

test('active writers and overdrawn reservations keep their root and rollback widening',async t=>{
 const f=await fixture(t),child=join(f.project,'runtime');await mkdir(child);
 const id=await f.ledger.registerRoot(child,{instanceId:f.location.instanceId,policy:f.policy});
 const held=await f.ledger.reserve(id,{operationId:'active',scope:{},bytes:1,files:1,policy:f.policy});
 await assert.rejects(f.ledger.registerAccountingRoot(f.project,{instanceId:f.location.instanceId,policy:f.policy}),{code:'STORAGE_ROOT_BUSY'});
 f.ledger.observe(held.token,{actualBytes:2,actualFiles:1});
 await assert.rejects(f.ledger.registerAccountingRoot(f.project,{instanceId:f.location.instanceId,policy:f.policy}),{code:'STORAGE_ROOT_BUSY'});
 assert.equal(f.ledger.root(id).path,child);assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM roots').get().n,1);
 f.ledger.settle(held.token,{actualBytes:0,actualFiles:0,outcome:'failed'});
});

test('generic admissions reuse parent coordinates without widening an existing child',async t=>{
 const f=await fixture(t),child=join(f.project,'runtime');await mkdir(child);
 const parent=await f.ledger.registerRoot(f.project,{instanceId:f.location.instanceId,policy:f.policy});
 const reservation=await reserveStorageWrite(child,{bytes:1,files:1,scope:f.scope,location:{...f.location,root:child},measurements:Object.keys(f.scope).map((_,index)=>({scope:Object.fromEntries(Object.entries(f.scope).slice(0,index+1)),relativePath:''}))});
 assert.equal(reservation.rootId,parent);await finish(reservation);
 assert.deepEqual(f.ledger.db.prepare('SELECT path FROM scope_paths WHERE scope=?').all(JSON.stringify(['task','owner','workspace','task'])).map(row=>row.path),['runtime']);
 const changed={...f.policy,volume:{reserveMiB:64,warningMiB:128,resumeMiB:256}};
 await f.ledger.registerAccountingRoot(child,{instanceId:f.location.instanceId,policy:changed,widen:false});
 assert.deepEqual(JSON.parse(f.ledger.root(parent).policy),changed.volume);
});

test('maintenance, resource catalogs and cross-instance roots reject widening with original records intact',async t=>{
 const f=await fixture(t),child=join(f.project,'runtime');await mkdir(child);
 const id=await f.ledger.registerRoot(child,{instanceId:f.location.instanceId,policy:f.policy});
 f.ledger.db.prepare('INSERT INTO storage_maintenance_locks(root,token,actor,kind,started_at) VALUES(?,?,?,?,?)').run(id,'maintenance','{}','fixture',Date.now());
 await assert.rejects(f.ledger.registerAccountingRoot(f.project,{instanceId:f.location.instanceId,policy:f.policy}),{code:'STORAGE_ROOT_BUSY'});
 f.ledger.db.prepare('DELETE FROM storage_maintenance_locks').run();
 f.ledger.db.prepare('INSERT INTO resource_areas(id,root,path,categories) VALUES(?,?,?,?)').run('area',id,'cache','[]');
 await assert.rejects(f.ledger.registerAccountingRoot(f.project,{instanceId:f.location.instanceId,policy:f.policy}),{code:'STORAGE_ROOT_MIGRATION_REQUIRED'});
 await assert.rejects(f.ledger.registerAccountingRoot(f.project,{instanceId:'other',policy:f.policy}),{code:'STORAGE_ROOT_CHANGED'});
 assert.equal(f.ledger.db.prepare('SELECT root FROM resource_areas').get().root,id);assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM roots').get().n,1);
});

test('unknown legacy scope usage remains conservative after widening and remeasurement',async t=>{
 const f=await fixture(t),child=join(f.project,'runtime');await mkdir(child);
 const id=await f.ledger.registerRoot(child,{instanceId:f.location.instanceId,policy:f.policy}),key=JSON.stringify(['account','owner']);
 f.ledger.db.prepare('INSERT INTO usage(root,scope,bytes,files,measured_at,baseline,paths_complete) VALUES(?,?,?,?,?,?,?)').run(id,key,700000,3,new Date().toISOString(),0,0);
 const root=await f.ledger.registerAccountingRoot(f.project,{instanceId:f.location.instanceId,policy:f.policy});
 await f.ledger.measure(root.id,[{scope:{ownerId:'owner'},relativePath:''}]);
 assert.equal(f.ledger.usage(root,{ownerId:'owner'}).account.bytes,700000);assert.equal(f.ledger.db.prepare('SELECT paths_complete FROM usage WHERE root=? AND scope=?').get(root.id,key).paths_complete,0);
});
