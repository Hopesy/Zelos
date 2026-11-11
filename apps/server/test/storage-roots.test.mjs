import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, rm, lstat, symlink, readdir } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverStorageRoots } from '../src/storage-roots.mjs';
import { storageLocation } from '../src/storage-governance.mjs';
import { openStorageLedger } from '../src/storage-ledger.mjs';
import { resolveStorageBudget } from '../src/storage-budget.mjs';
import { StorageResources } from '../src/storage-resources.mjs';
import { inspectStorageControl } from '../src/storage-control.mjs';
import { sweepStorageMaintenance, StorageMaintenance } from '../src/storage-maintenance.mjs';
import { requestStorageMaintenance } from '../src/storage-maintenance-events.mjs';

const DAY=86400000;
const temporary=process.env.ZELOS_TEST_TEMP?join(process.env.ZELOS_TEST_TEMP,'roots'):fileURLToPath(new URL('../../../.Zelos-temp/storage-roots/',import.meta.url));
async function fixture(t){
  await mkdir(temporary,{recursive:true});const base=await mkdtemp(join(temporary,'run-')),root=join(base,'executor');await mkdir(root);
  const env={ZELOS_CAPABILITY_CACHE:process.env.ZELOS_CAPABILITY_CACHE,ZELOS_STORAGE_CONTROL_DIR:process.env.ZELOS_STORAGE_CONTROL_DIR};
  delete process.env.ZELOS_CAPABILITY_CACHE;delete process.env.ZELOS_STORAGE_CONTROL_DIR;
  const cleanups=[];
  t.after(async()=>{for(const cleanup of cleanups.reverse())await cleanup();for(const [key,value]of Object.entries(env))if(value===undefined)delete process.env[key];else process.env[key]=value;
    const rel=relative(resolve(temporary),resolve(base));assert.ok(rel&&!rel.startsWith('..')&&!isAbsolute(rel));await rm(base,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  const register=async(path,{active=false}={})=>{
    await mkdir(path,{recursive:true});await writeFile(join(path,'fixture'),'registered');
    const location=await storageLocation(path),ledger=await openStorageLedger(location.directory);
    const rootId=await ledger.registerRoot(location.root,{instanceId:location.instanceId,policy:resolveStorageBudget()});
    const resources=new StorageResources(ledger),area=await resources.registerArea(rootId,relative(location.root,path),['preview']);
    const resource=await resources.register(area,'fixture',{category:'preview',lastUsedAt:Date.now()-40*DAY});
    const leases=active?await resources.acquire([resource.id],'live'):[];ledger.close();
    return {path,location,rootId,resource,leases};
  };
  return {base,root,register,cleanups};
}

test('standalone executor discovers existing native and capability coordinators without enrolling unknown paths',async t=>{
  const f=await fixture(t),areas=['cache/native-runtimes','cache/capabilities/objects','cache/capabilities/runtimes','cache/capabilities/prepared'];
  const registered=[];for(const [index,area]of areas.entries())registered.push(await f.register(join(f.root,area),{active:index===0}));
  await mkdir(join(f.root,'unregistered'));await writeFile(join(f.root,'unregistered','original'),'original');
  const paths=await discoverStorageRoots(f.root);assert.equal(paths.errors.length,0);assert.equal(paths.locations.length,2);
  const state=await inspectStorageControl(f.root);assert.equal(state.roots.length,4);assert.equal(state.roots.reduce((n,row)=>n+row.activeLeases,0),1);
  const preview=await inspectStorageControl(f.root,{collect:true,dryRun:true});assert.equal(preview.roots.reduce((n,row)=>n+row.collection.candidateCount,0),3);
  for(const item of registered)assert.equal(await readFile(join(item.path,'fixture'),'utf8'),'registered');
  const swept=await sweepStorageMaintenance(f.root,{reason:'startup',maxDurationMs:30000});assert.equal(swept.reports.reduce((n,row)=>n+row.deletedResources,0),3);
  assert.equal(await readFile(join(registered[0].path,'fixture'),'utf8'),'registered');
  assert.equal(await readFile(join(f.root,'unregistered','original'),'utf8'),'original');
  assert.equal(await lstat(join(f.root,'unregistered','.zelos-storage-control')).catch(()=>null),null);
});

test('external configured cache is covered while another root in its shared coordinator stays outside scope',async t=>{
  const f=await fixture(t);process.env.ZELOS_CAPABILITY_CACHE=join(f.base,'external-cache');process.env.ZELOS_STORAGE_CONTROL_DIR=join(f.base,'shared-control');
  const selected=await f.register(join(process.env.ZELOS_CAPABILITY_CACHE,'objects')),other=await f.register(join(f.base,'other-project'));
  const report=await inspectStorageControl(f.root);assert.equal(report.roots.length,1);assert.equal(report.detachedRoots.length,1);
  assert.equal(report.detachedRoots[0].id,other.rootId);
  const swept=await sweepStorageMaintenance(f.root,{reason:'startup'});assert.equal(swept.reports.length,1);assert.equal(swept.reports[0].deletedResources,1);
  assert.equal(await lstat(join(selected.path,'fixture')).catch(()=>null),null);assert.equal(await readFile(join(other.path,'fixture'),'utf8'),'registered');
});

test('known-path discovery reports junctions and absent roots without creating directories',async t=>{
  const f=await fixture(t),outside=join(f.base,'outside');await mkdir(outside);await writeFile(join(outside,'original'),'original');
  await mkdir(join(f.root,'cache'));await symlink(outside,join(f.root,'cache','capabilities'),process.platform==='win32'?'junction':'dir');
  const report=await discoverStorageRoots(f.root);assert.equal(report.locations.length,0);assert.ok(report.errors.length>0);
  assert.equal((await inspectStorageControl(f.root)).status,'partial');assert.equal((await sweepStorageMaintenance(f.root)).status,'partial');
  const missing=join(f.base,'missing');assert.equal((await inspectStorageControl(missing)).status,'uninitialized');assert.equal(await lstat(missing).catch(()=>null),null);
  assert.deepEqual(await readdir(outside),['original']);assert.equal(await readFile(join(outside,'original'),'utf8'),'original');
});

test('maintenance remembers every discovered coordinator and accepts release hints from the external cache',async t=>{
  const f=await fixture(t);process.env.ZELOS_CAPABILITY_CACHE=join(f.base,'external-cache');
  const external=await f.register(join(process.env.ZELOS_CAPABILITY_CACHE,'objects'));
  const maintenance=new StorageMaintenance(f.root,{debounceMs:0});f.cleanups.push(()=>maintenance.close());maintenance.start();await maintenance.drain();
  assert.ok(maintenance.coordinators.includes(external.location.directory));
  requestStorageMaintenance({coordinator:external.location.directory,reason:'resource-released'});
  assert.ok(maintenance.pending.has('resource-released'));
  requestStorageMaintenance({path:external.path,reason:'pressure'});assert.ok(maintenance.pending.has('pressure'));
  await maintenance.drain();await maintenance.close();
  assert.equal(maintenance.stopped,true);
});
