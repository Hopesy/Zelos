import test from 'node:test';import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile,rename} from 'node:fs/promises';import {join} from 'node:path';
import {accountStorageMeasurements,bindStorageAccountSource} from '../dist/storage-account-index.mjs';
import {putStoredFile} from '../dist/storage.js';import {reserveWorkspaceWrite} from '../dist/storage-workspace.mjs';
import {storageLocation,reserveStorageWrite} from '../dist/storage-governance.mjs';import {openStorageLedger} from '../dist/storage-ledger.mjs';
import {rebindStorageScope} from '../dist/storage-scope-rebinding.mjs';
async function fixture(t){assert.ok(process.env.ZELOS_TEST_TEMP);const home=await mkdtemp(join(process.env.ZELOS_TEST_TEMP,'ai-'));await mkdir(join(home,'state'));await writeFile(join(home,'state/layout.json'),JSON.stringify({version:3,scope:'local'}));await writeFile(join(home,'settings.json'),JSON.stringify({storage:{cleanup:{enabled:false},budget:{limits:{accountMiB:1}}}}));return {home,ledger:async()=>openStorageLedger((await storageLocation(home)).directory)};}
test('database owner index separates project trees while retaining unknown project charge and shared resources',async t=>{
 const f=await fixture(t);for(const name of ['a-project','b-project','unknown']){await mkdir(join(f.home,'projects',name),{recursive:true});await writeFile(join(f.home,'projects',name,'data'),Buffer.alloc(name==='b-project'?650000:200000));}
 const release=bindStorageAccountSource(f.home,async()=>[{id:'a-project',owner_id:'a'},{id:'b-project',owner_id:'b'}]);t.after(release);
 await putStoredFile(f.home,'a',Buffer.alloc(600000,1));await assert.rejects(putStoredFile(f.home,'a',Buffer.alloc(100000,2)),{code:'STORAGE_BUDGET_EXCEEDED'});
 const ledger=await f.ledger();try{const root=ledger.db.prepare('SELECT * FROM roots').get(),usage=ledger.usage(root,{ownerId:'a'});assert.equal(usage.account.bytes,1000000);assert.equal(ledger.db.prepare('SELECT owner FROM storage_owner_projects WHERE project=?').get('b-project').owner,'b');}finally{ledger.close();}
 assert.equal((await readFile(join(f.home,'projects','b-project','data'))).length,650000);
});
test('old full-home account measurements rebind only at idle and retain an independent desktop mapping',async t=>{
 const f=await fixture(t),scope={ownerId:'a'},held=await reserveStorageWrite(f.home,{bytes:0,scope,settings:{storage:{budget:{limits:{accountMiB:2}}}},measurements:[{scope:{},relativePath:''},{scope,relativePath:''}]});
 await assert.rejects(accountStorageMeasurements(f.home,'a'),{code:'STORAGE_ROOT_BUSY'});await held.finish({actualBytes:0,actualFiles:0});
 const desktop=join(f.home,'desktop');await mkdir(desktop);await writeFile(join(desktop,'kept'),'desktop');const ledger=await f.ledger();
 try{const root=ledger.db.prepare('SELECT * FROM roots').get();await ledger.registerScopePaths(root.id,[{scope,relativePath:'desktop'}]);}finally{ledger.close();}
 await putStoredFile(f.home,'a',Buffer.alloc(600000));const final=await f.ledger();try{const paths=final.db.prepare('SELECT path FROM scope_paths WHERE scope=?').all(JSON.stringify(['account','a'])).map(row=>row.path);assert.ok(paths.includes('desktop'));assert.ok(paths.includes('objects/a'));assert.ok(!paths.includes(''));}finally{final.close();}
});

test('account indexing measures more than one registration batch of projects',async t=>{
 const f=await fixture(t),rows=[];for(let i=0;i<70;i++){const id=`project-${i}`;rows.push({id,owner_id:'a'});await mkdir(join(f.home,'projects',id),{recursive:true});await writeFile(join(f.home,'projects',id,'data'),Buffer.alloc(10000));}
 t.after(bindStorageAccountSource(f.home,async()=>rows));await putStoredFile(f.home,'a',Buffer.alloc(300000,1));await assert.rejects(putStoredFile(f.home,'a',Buffer.alloc(100000,2)),{code:'STORAGE_BUDGET_EXCEEDED'});
});

test('account admission keeps home-relative paths after an explicit parent-root consolidation',async t=>{
 const f=await fixture(t),home=join(f.home,'nested');await mkdir(join(home,'state'),{recursive:true});await writeFile(join(home,'state/layout.json'),JSON.stringify({version:3,scope:'local'}));await writeFile(join(home,'settings.json'),JSON.stringify({storage:{budget:{limits:{accountMiB:1}}}}));
 const location=await storageLocation(home),ledger=await openStorageLedger(location.directory);try{await ledger.registerAccountingRoot(f.home,{instanceId:location.instanceId,policy:{volume:{reserveMiB:0,warningMiB:0,resumeMiB:0}}});await putStoredFile(home,'a',Buffer.alloc(100));const root=ledger.db.prepare('SELECT * FROM roots').get();assert.equal(root.path,f.home);assert.equal(ledger.usage(root,{ownerId:'a'}).account.bytes,100);}finally{ledger.close();}
});
test('workspace host records project identity and rejects a second account claim',async t=>{
 const f=await fixture(t),scope={ownerId:'a',workspaceId:'project'},held=await reserveWorkspaceWrite(f.home,scope,{bytes:1});await held.finish({actualBytes:0,actualFiles:0});
 await assert.rejects(reserveWorkspaceWrite(f.home,{...scope,ownerId:'b'},{bytes:1}),{code:'STORAGE_SCOPE_CONFLICT'});
});
test('new workspace paths join an account with an already active writer',async t=>{
 const f=await fixture(t),a=await reserveWorkspaceWrite(f.home,{ownerId:'a',workspaceId:'one'},{bytes:10});
 try{const b=await reserveWorkspaceWrite(f.home,{ownerId:'a',workspaceId:'two'},{bytes:10});try{await a.check();await b.check();assert.equal(a.signal.aborted,false);}finally{await b.finish({actualBytes:0,actualFiles:0});}}finally{await a.finish({actualBytes:0,actualFiles:0});}
});
test('explicit scope directory rebinding replaces moved paths and clears conservative legacy snapshots',async t=>{
 const f=await fixture(t),old=join(f.home,'old'),next=join(f.home,'new');await mkdir(old);await writeFile(join(old,'data'),'retained');const ledger=await f.ledger();
 try{const {instanceId}=await storageLocation(f.home),root=await ledger.registerAccountingRoot(f.home,{instanceId,policy:{volume:{reserveMiB:0,warningMiB:0,resumeMiB:0}}});
 await rebindStorageScope(ledger,root.id,{ownerId:'a'},[old]);ledger.db.prepare('UPDATE usage SET paths_complete=0,bytes=900000').run();await rename(old,next);
 await rebindStorageScope(ledger,root.id,{ownerId:'a'},[next]);assert.equal(ledger.usage(ledger.root(root.id),{ownerId:'a'}).account.bytes,8);assert.equal(await readFile(join(next,'data'),'utf8'),'retained');
 }finally{ledger.close();}
});
