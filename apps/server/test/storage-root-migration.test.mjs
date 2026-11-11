import test from 'node:test';import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile,lstat,rename} from 'node:fs/promises';import {join} from 'node:path';import {spawn} from 'node:child_process';import {once} from 'node:events';import {setTimeout as delay} from 'node:timers/promises';
import {openStorageLedger} from '../dist/storage-ledger.mjs';import {storageLocation,reserveStorageWrite} from '../dist/storage-governance.mjs';import {resolveStorageBudget} from '../dist/storage-budget.mjs';import {StorageResources} from '../dist/storage-resources.mjs';
import {relocateStorageRoot,consolidateStorageRoots} from '../dist/storage-root-migration.mjs';import {collectStorageResources} from '../dist/storage-gc.mjs';import {resolveStorageRetention} from '../dist/storage-retention.mjs';
import {inspectStorageControl} from '../dist/storage-control.mjs';
async function fixture(t){
 assert.ok(process.env.ZELOS_TEST_TEMP);const base=await mkdtemp(join(process.env.ZELOS_TEST_TEMP,'mr-')),home=join(base,'home'),parent=join(base,'cache'),source=join(parent,'old'),target=join(parent,'new');await mkdir(join(home,'state'),{recursive:true});await mkdir(join(source,'objects'),{recursive:true});await writeFile(join(home,'state/layout.json'),JSON.stringify({version:3,scope:'local'}));await writeFile(join(source,'objects','data'),'original');
 const location=await storageLocation(home),ledger=await openStorageLedger(location.directory),policy=resolveStorageBudget(),id=await ledger.registerRoot(source,{instanceId:location.instanceId,policy}),resources=new StorageResources(ledger),area=await resources.registerArea(id,'objects',['capability']),resource=await resources.register(area,'data',{category:'capability',lastUsedAt:Date.now()-40*86400000});t.after(()=>ledger.close());
 return {base,home,parent,source,target,location,ledger,policy,id,resources,area,resource};
}
test('root relocation waits for resource consumers, preserves identities/references and supports later admission',async t=>{
 const f=await fixture(t);f.resources.setReference(f.resource.id,'kept');const leases=await f.resources.acquire([f.resource.id],'live');
 await assert.rejects(relocateStorageRoot(f.home,f.source,f.target),{code:'STORAGE_ROOT_BUSY'});f.resources.release(leases.map(row=>row.token));
 assert.equal((await relocateStorageRoot(f.home,f.source,f.target,{dryRun:true})).status,'ready');assert.equal(await readFile(join(f.source,'objects/data'),'utf8'),'original');
 const moved=await relocateStorageRoot(f.home,f.source,f.target);assert.equal(moved.rootId,f.id);assert.equal(f.resources.references(f.resource.id),1);assert.equal(f.resources.path(f.resources.resource(f.resource.id)),join(f.target,'objects/data'));assert.equal(await f.ledger.registerRoot(f.target,{instanceId:f.location.instanceId,policy:f.policy}),f.id);
 const held=await reserveStorageWrite(f.target,{bytes:4,scope:{},location:{...f.location,root:f.target}});await held.finish({actualBytes:0,actualFiles:0});assert.equal((await relocateStorageRoot(f.home,f.source,f.target)).reused,true);
 const next=await f.resources.acquire([f.resource.id],'after');f.resources.release(next.map(row=>row.token));assert.equal(await readFile(f.resources.path(f.resource),'utf8'),'original');
 await mkdir(f.source);const reusedPath=await f.ledger.registerRoot(f.source,{instanceId:f.location.instanceId,policy:f.policy});assert.notEqual(reusedPath,f.id);
});
test('real killed relocation host resumes after rename while preserving replaced-path sentinels',{timeout:12000},async t=>{
 const f=await fixture(t),marker=join(f.base,'moved'),module=new URL('../dist/storage-root-migration.mjs',import.meta.url).href;
 const code=`import{relocateStorageRoot}from ${JSON.stringify(module)};import{writeFile}from'node:fs/promises';await relocateStorageRoot(${JSON.stringify(f.home)},${JSON.stringify(f.source)},${JSON.stringify(f.target)},{onProgress:async value=>{if(value.phase==='moved'){await writeFile(${JSON.stringify(marker)},'ready');await new Promise(()=>setInterval(()=>{},1000));}}});`;
 const child=spawn(process.execPath,['--input-type=module','-e',code],{windowsHide:true,stdio:['ignore','ignore','pipe']});let errors='';child.stderr.on('data',bytes=>errors+=bytes);t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){const done=once(child,'exit');child.kill();await done;}});
 for(let n=0;n<200;n++){if(await lstat(marker).catch(()=>null))break;await delay(20);}assert.ok(await lstat(marker).catch(()=>null),errors);
 await assert.rejects(relocateStorageRoot(f.home,f.source,f.target),{code:'STORAGE_ROOT_BUSY'});assert.throws(()=>f.ledger.root(f.id),{code:'STORAGE_ROOT_MOVING'});await assert.rejects(f.resources.acquire([f.resource.id],'during'),{code:'STORAGE_ROOT_MOVING'});
 await assert.rejects(reserveStorageWrite(f.source,{bytes:1,location:{...f.location,root:f.source}}),{code:'STORAGE_ROOT_MOVING'});assert.equal(await lstat(f.source).catch(()=>null),null);
 const state=await inspectStorageControl(f.home);assert.equal(state.migrations[0].phase,'pending');assert.equal(state.migrations[0].destination,f.target);
 const done=once(child,'exit');child.kill();await done;const original=f.target+'-saved';await rename(f.target,original);await mkdir(f.target);await writeFile(join(f.target,'sentinel'),'foreign');
 await assert.rejects(relocateStorageRoot(f.home,f.source,f.target),{code:'STORAGE_ROOT_CHANGED'});assert.equal(await readFile(join(f.target,'sentinel'),'utf8'),'foreign');await rename(f.target,f.target+'-foreign');await rename(original,f.target);
 await relocateStorageRoot(f.home,f.source,f.target);assert.equal(f.ledger.root(f.id).path,f.target);assert.equal(await readFile(join(f.target,'objects/data'),'utf8'),'original');
});
test('explicit managed-root consolidation preserves resource IDs, dependencies, leases history and owner scopes',async t=>{
 const f=await fixture(t),scope={ownerId:'owner'};await f.ledger.registerScopePaths(f.id,[{scope,relativePath:'objects'}]);await f.ledger.measure(f.id,[{scope,relativePath:'objects'}]);f.ledger.db.prepare('INSERT INTO scope_path_sources(root,scope,path,source) VALUES(?,?,?,?)').run(f.id,JSON.stringify(['account','owner']),'objects','service-account');f.ledger.db.prepare('INSERT INTO storage_owner_projects(root,project,owner) VALUES(?,?,?)').run(f.id,'project','owner');
 f.resources.setReference(f.resource.id,'project');const leases=await f.resources.acquire([f.resource.id],'use');await assert.rejects(consolidateStorageRoots(f.home,f.parent),{code:'STORAGE_ROOT_BUSY'});f.resources.release(leases.map(row=>row.token));
 await writeFile(join(f.source,'objects/index'),'index');const parentResource=await f.resources.register(f.area,'index',{category:'capability'});f.resources.setDependencies(parentResource.id,[f.resource.id]);
 await assert.rejects(f.ledger.registerAccountingRoot(f.parent,{instanceId:f.location.instanceId,policy:f.policy}),{code:'STORAGE_ROOT_MIGRATION_REQUIRED'});
 const merged=await consolidateStorageRoots(f.home,f.parent),row=f.resources.resource(f.resource.id);assert.equal(row.root,merged.rootId);assert.equal(row.path,'old/objects/data');assert.equal(f.resources.references(row.id),2);assert.equal(f.ledger.db.prepare('SELECT state FROM resource_leases WHERE token=?').get(leases[0].token).state,'released');assert.equal(await f.resources.registerArea(merged.rootId,'old/objects',['capability']),f.area);assert.equal((await f.resources.register(f.area,'data',{category:'capability'})).id,row.id);
 assert.equal(f.ledger.db.prepare('SELECT path FROM scope_path_sources').get().path,'old/objects');assert.equal(f.ledger.db.prepare('SELECT owner FROM storage_owner_projects').get().owner,'owner');
 assert.equal(f.ledger.db.prepare('SELECT child FROM resource_edges WHERE parent=?').get(parentResource.id).child,row.id);
 assert.deepEqual(f.ledger.db.prepare('PRAGMA foreign_key_check').all(),[]);
 f.resources.setReference(row.id,'project',false);const policy=resolveStorageRetention({storage:{retention:{categories:{capability:{keepVersions:0}}}}}),collect=()=>collectStorageResources(f.resources,merged.rootId,{policy,now:Date.now()+40*86400000});assert.equal((await collect()).deletedResources+(await collect()).deletedResources,2);
});
test('CLI dry run and execution use the same registered root migration',async t=>{
 const f=await fixture(t),module=new URL('../dist/cli/storage.js',import.meta.url).href;
 const run=async dry=>{const child=spawn(process.execPath,['--input-type=module','-e',`import{storageCommand}from ${JSON.stringify(module)};await storageCommand(${JSON.stringify(['relocate','--home',f.home,'--from',f.source,'--destination',f.target])}.concat(${JSON.stringify(dry?['--dry-run']:[])}));`],{windowsHide:true,stdio:['ignore','pipe','pipe']});let out='',err='';child.stdout.on('data',bytes=>out+=bytes);child.stderr.on('data',bytes=>err+=bytes);const [code]=await once(child,'exit');assert.equal(code,0,err);return JSON.parse(out);};
 assert.equal((await run(true)).status,'ready');assert.equal((await run(false)).status,'completed');assert.equal(await readFile(join(f.target,'objects/data'),'utf8'),'original');
});
