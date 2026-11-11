import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile,readdir,rm,lstat,rename,symlink} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {FileCheckpoints} from '../dist/file-checkpoints.js';
import {reserveOwnedDirectoriesWrite} from '../dist/storage-owned-write.mjs';
import {storageLocation} from '../dist/storage-governance.mjs';
import {openStorageLedger} from '../dist/storage-ledger.mjs';
import {StorageWriteError} from '../dist/storage-errors.mjs';
import {setTimeout as delay} from 'node:timers/promises';

async function fixture(t,limits={accountMiB:8,workspaceMiB:4,taskMiB:4}){
 const temporary=process.env.ZELOS_TEST_TEMP||tmpdir(),base=await mkdtemp(join(temporary,'checkpoint-budget-'));
 const home=join(base,'home'),root=join(base,'project'),storage=join(home,'history'),scope={ownerId:'owner',workspaceId:'workspace',taskId:'task'};
 await mkdir(join(home,'state'),{recursive:true});await mkdir(root);
 await writeFile(join(home,'state','layout.json'),JSON.stringify({version:3,scope:'local'}));
 await writeFile(join(home,'settings.json'),JSON.stringify({storage:{cleanup:{enabled:false},budget:{limits}}}));
 const saved=process.env.ZELOS_STORAGE_CONTROL_DIR;delete process.env.ZELOS_STORAGE_CONTROL_DIR;
 t.after(async()=>{if(saved===undefined)delete process.env.ZELOS_STORAGE_CONTROL_DIR;else process.env.ZELOS_STORAGE_CONTROL_DIR=saved;
  const rel=relative(resolve(temporary),base);assert.ok(rel&&!rel.startsWith('..')&&!isAbsolute(rel));assert.equal((await lstat(base)).isSymbolicLink(),false);
  await rm(base,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 const budget=(destination,request)=>reserveOwnedDirectoriesWrite(home,scope,{...request,targetRoot:destination==='history'?storage:root,accountPaths:[home,...destination==='workspace'?[root]:[]],workspacePaths:[storage,...destination==='workspace'?[root]:[]],taskPaths:[storage,...destination==='workspace'?[root]:[]]});
 const records=async()=>{const db=await openStorageLedger((await storageLocation(home)).directory);try{return db.db.prepare('SELECT * FROM operations').all();}finally{db.close();}};
 const clean=async()=>assert.deepEqual((await readdir(storage,{recursive:true}).catch(()=>[])).filter(path=>/\.tmp$|\.write-lock$|\.checkpoint.lock$/.test(path)),[]);
 return {base,home,root,storage,scope,budget,records,clean,history:new FileCheckpoints(root,storage,undefined,budget)};
}

test('concurrent captures deduplicate blobs, replay IDs and settle retained bytes exactly',async t=>{
 const f=await fixture(t),bytes=Buffer.alloc(30000,7);await writeFile(join(f.root,'a'),bytes);await writeFile(join(f.root,'b'),bytes);
 const id=randomUUID(),saved=await Promise.all([f.history.capture('same',id),f.history.capture('same',id)]);assert.deepEqual(saved[0],saved[1]);
 const restarted=new FileCheckpoints(f.root,f.storage,undefined,f.budget);await restarted.capture('second');
 const names=await readdir(join(f.storage,'blobs'),{recursive:true}),blobs=names.filter(name=>name.split(/[\\/]/).at(-1).length===64);assert.equal(blobs.length,1);
 const manifests=await readdir(join(f.storage,'manifests'));assert.equal(manifests.length,2);
 let expected=bytes.length;for(const name of manifests)expected+=(await readFile(join(f.storage,'manifests',name))).length;
 const rows=await f.records();assert.equal(rows.length,2);assert.equal(rows.reduce((n,row)=>n+row.actual_bytes,0),expected);assert.equal(rows.reduce((n,row)=>n+row.actual_files,0),3);await f.clean();
});

test('capture quota rejection occurs before copying blobs and preserves the workspace',async t=>{
 const f=await fixture(t,{accountMiB:1});const bytes=Buffer.alloc(1100000,4);await writeFile(join(f.root,'a'),bytes);
 await assert.rejects(f.history.capture('over quota'),{code:'STORAGE_BUDGET_EXCEEDED'});
 assert.deepEqual(await readFile(join(f.root,'a')),bytes);assert.deepEqual(await f.history.list(),[]);assert.equal((await f.records()).length,0);await f.clean();
});

test('checkpoint growth observations prevent refreshed measurements from charging copied blobs twice',async t=>{
 const f=await fixture(t,{workspaceMiB:1}),settingsPath=join(f.home,'settings.json'),settings=JSON.parse(await readFile(settingsPath,'utf8'));
 settings.storage.budget.maxMeasurementAgeMs=400;await writeFile(settingsPath,JSON.stringify(settings));
 await writeFile(join(f.root,'a'),Buffer.alloc(450000,1));await writeFile(join(f.root,'b'),Buffer.alloc(450000,2));
 const history=new FileCheckpoints(f.root,f.storage,undefined,async(destination,request)=>{const reservation=await f.budget(destination,request);return {...reservation,check:async()=>{await delay(220);await reservation.check();}};});
 const saved=await history.capture('observed');assert.equal(saved.bytes,900000);
 const rows=await f.records();assert.equal(rows.length,1);assert.equal(rows[0].status,'settled');assert.ok(rows[0].actual_bytes>900000&&rows[0].actual_bytes<910000);await f.clean();
});

test('changed inputs and cancellation clean unpublished history and release reservations',async t=>{
 for(const cancel of [false,true]){
  const f=await fixture(t);await writeFile(join(f.root,'a'),'original');const controller=new AbortController();let checks=0;
  const history=new FileCheckpoints(f.root,f.storage,undefined,async(destination,request)=>{const reservation=await f.budget(destination,request);return {...reservation,check:async()=>{await reservation.check();if(++checks===1){if(cancel)controller.abort();else await writeFile(join(f.root,'a'),'different');}}};});
  await assert.rejects(history.capture('interrupted',randomUUID(),controller.signal));assert.deepEqual(await history.list(),[]);
  assert.equal((await readdir(f.storage,{recursive:true})).filter(path=>path.split(/[\\/]/).at(-1).length===64).length,0);
  const rows=await f.records();assert.equal(rows.length,1);assert.equal(rows[0].status,'settled');assert.equal(rows[0].actual_bytes,0);await f.clean();
 }
});

test('workspace and journal admission failures preserve originals and a usable undo snapshot',async t=>{
 for(const denied of ['workspace','journal']){
  const f=await fixture(t);await writeFile(join(f.root,'a'),'original');const target=await f.history.capture('target');await writeFile(join(f.root,'a'),'current');
  const preview=await f.history.preview(target.id);let historyCalls=0;
  const history=new FileCheckpoints(f.root,f.storage,undefined,async(destination,request)=>{
   if(destination==='history')historyCalls++;
   if(denied==='workspace'&&destination==='workspace'||denied==='journal'&&destination==='history'&&historyCalls===2)throw new StorageWriteError('STORAGE_BUDGET_EXCEEDED','quota fixture');
   return f.budget(destination,request);
  });
  await assert.rejects(history.restore(target.id,preview.version,randomUUID()),{code:'STORAGE_BUDGET_EXCEEDED'});
  assert.equal(await readFile(join(f.root,'a'),'utf8'),'current');assert.equal((await history.list()).length,2);
  const rows=await f.records();assert.ok(rows.every(row=>row.status==='settled'));await f.clean();
 }
});

test('partial restore retains an interrupted journal, accounts actual bytes and supports undo',async t=>{
 const f=await fixture(t);await writeFile(join(f.root,'a'),'large original');await writeFile(join(f.root,'b'),'another original');const target=await f.history.capture('target');
 await writeFile(join(f.root,'a'),'x');await writeFile(join(f.root,'b'),'y');const preview=await f.history.preview(target.id),operation=randomUUID();
 const history=new FileCheckpoints(f.root,f.storage,undefined,async(destination,request)=>{const reservation=await f.budget(destination,request);return destination==='workspace'?{...reservation,observe:async sample=>{await reservation.observe(sample);throw Error('injected interruption');}}:reservation;});
 await assert.rejects(history.restore(target.id,preview.version,operation),/injected interruption/);
 const journal=JSON.parse(await readFile(join(f.storage,'operations',operation+'.json'),'utf8'));assert.equal(journal.status,'interrupted');
 assert.equal(await readFile(join(f.root,'a'),'utf8'),'large original');assert.equal(await readFile(join(f.root,'b'),'utf8'),'y');
 const rows=await f.records();assert.ok(rows.every(row=>row.status==='settled'));const workspace=rows.find(row=>JSON.parse(row.scope).taskId==='task'&&row.bytes===30);assert.equal(workspace.actual_bytes,13);
 const undo=await f.history.preview(journal.undo);await f.history.restore(journal.undo,undo.version,randomUUID());
 assert.equal(await readFile(join(f.root,'a'),'utf8'),'x');assert.equal(await readFile(join(f.root,'b'),'utf8'),'y');await f.clean();
});

test('history directory junctions reject both capture and restore without following external blobs',async t=>{
 const f=await fixture(t);await writeFile(join(f.root,'a'),'original');const target=await f.history.capture('target'),outside=join(f.base,'outside');
 await rename(join(f.storage,'blobs'),outside);await symlink(outside,join(f.storage,'blobs'),process.platform==='win32'?'junction':'dir');
 await assert.rejects(f.history.capture('linked'),{code:'STORAGE_UNSAFE_PATH'});
 await writeFile(join(f.root,'a'),'changed');const preview=await f.history.preview(target.id);
 await assert.rejects(f.history.restore(target.id,preview.version,randomUUID()),{code:'STORAGE_UNSAFE_PATH'});
 assert.equal(await readFile(join(f.root,'a'),'utf8'),'changed');await rm(join(f.storage,'blobs'));await f.clean();
});
