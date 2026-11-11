import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,lstat,rename} from 'node:fs/promises';import {join} from 'node:path';
import {openStorageLedger} from '../dist/storage-ledger.mjs';import {resolveStorageBudget} from '../dist/storage-budget.mjs';import {StorageResources} from '../dist/storage-resources.mjs';
import {relocateStorageControl} from '../dist/storage-control-migration.mjs';import {reserveStorageWrite} from '../dist/storage-governance.mjs';
async function fixture(){
 const base=await mkdtemp(join(process.env.ZELOS_TEST_TEMP,'cm-')),source=join(base,'control'),target=join(base,'new'),homes=[join(base,'a'),join(base,'b')],ids=[];
 const ledger=await openStorageLedger(source),policy=resolveStorageBudget();for(const home of homes){await mkdir(join(home,'cache'),{recursive:true});await writeFile(join(home,'cache/a'),'fixture');const root=await ledger.registerRoot(home,{instanceId:home,policy}),resources=new StorageResources(ledger),area=await resources.registerArea(root,'cache',['preview']),resource=await resources.register(area,'a',{category:'preview',scope:{ownerId:home}});resources.setReference(resource.id,'task');ids.push({root,resource:resource.id});}ledger.close();return {base,source,target,homes,ids};
}
test('shared coordinator rename freezes existing handles and preserves both instances',async()=>{
 const f=await fixture(),open=await openStorageLedger(f.source);assert.equal((await relocateStorageControl(f.source,f.target,{dryRun:true})).roots,2);
 await assert.rejects(relocateStorageControl(f.source,f.target,{onProgress:p=>{if(p.phase==='prepared'){assert.throws(()=>open.transaction(()=>{}),{code:'STORAGE_CONTROL_MOVING'});open.close();throw Error('stop');}}}),/stop/);
 await assert.rejects(openStorageLedger(f.source),{code:'STORAGE_CONTROL_MOVING'});await relocateStorageControl(f.source,f.target);
 const ledger=await openStorageLedger(f.target);for(const {root,resource}of f.ids){assert.ok(f.homes.includes(ledger.root(root).path));assert.equal(new StorageResources(ledger).references(resource),1);}ledger.close();
 await assert.rejects(openStorageLedger(f.source),{code:'STORAGE_CONTROL_MOVING'});assert.equal(await lstat(f.source).catch(()=>null),null);assert.equal((await relocateStorageControl(f.source,f.target)).reused,true);
});
test('shared coordinator copy recovers published target and keeps changed original intact', {timeout:25000},async()=>{
 const f=await fixture();await assert.rejects(relocateStorageControl(f.source,f.target,{copy:true,onProgress:p=>{if(p.phase==='cleanup')throw Error('stop-cleanup');}}),/stop-cleanup/);
 await writeFile(join(f.source,'sentinel'),'keep');await assert.rejects(relocateStorageControl(f.source,f.target),{code:'STORAGE_ROOT_CHANGED'});assert.equal(await readFile(join(f.source,'sentinel'),'utf8'),'keep');await rename(join(f.source,'sentinel'),join(f.base,'kept'));await relocateStorageControl(f.source,f.target);
 const ledger=await openStorageLedger(f.target);assert.equal(ledger.db.prepare('SELECT COUNT(*) AS n FROM roots').get().n,2);assert.equal(new StorageResources(ledger).references(f.ids[0].resource),1);assert.deepEqual(ledger.db.prepare('PRAGMA foreign_key_check').all(),[]);ledger.close();
});
test('coordinator refuses active leases before fencing and the actual CLI moves it after release', {timeout:10000},async()=>{
 const f=await fixture(),ledger=await openStorageLedger(f.source),resources=new StorageResources(ledger),leases=await resources.acquire([f.ids[0].resource],'active-consumer');
 await assert.rejects(relocateStorageControl(f.source,f.target),{code:'STORAGE_HOME_BUSY'});assert.equal(await lstat(f.source+'.zelos-control-move.json').catch(()=>null),null);resources.release(leases.map(x=>x.token));ledger.close();
 const {execFile}=await import('node:child_process'),{promisify}=await import('node:util'),{fileURLToPath}=await import('node:url');const run=await promisify(execFile)(process.execPath,[fileURLToPath(new URL('../cli-entry.mjs',import.meta.url)),'storage','relocate-control','--from',f.source,'--destination',f.target],{windowsHide:true,timeout:9000});assert.equal(JSON.parse(run.stdout).status,'completed');assert.equal(JSON.parse(run.stdout).next.ZELOS_STORAGE_CONTROL_DIR,f.target);
});
