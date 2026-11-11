import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStorageLedger } from '../src/storage-ledger.mjs';
import { resolveStorageBudget } from '../src/storage-budget.mjs';
import { pruneStorageHistory, storageHistoryLimits } from '../src/storage-history.mjs';
import { StorageResources } from '../src/storage-resources.mjs';

const DAY=86400000;
const temporary=process.env.ZELOS_TEST_TEMP?join(process.env.ZELOS_TEST_TEMP,'history'):fileURLToPath(new URL('../../../.Zelos-temp/storage-history/',import.meta.url));
const policy=resolveStorageBudget({storage:{budget:{limits:{workspaceMiB:null,taskMiB:null}}}});
async function fixture(t){
  await mkdir(temporary,{recursive:true});const base=await mkdtemp(join(temporary,'run-')),root=join(base,'data');await mkdir(root);
  const ledger=await openStorageLedger(join(base,'control')),rootId=await ledger.registerRoot(root,{instanceId:'history',policy});
  t.after(async()=>{ledger.close();const rel=relative(resolve(temporary),resolve(base));assert.ok(rel&&!rel.startsWith('..')&&!isAbsolute(rel));await rm(base,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  return {base,root,ledger,rootId};
}

test('bounded receipt expiry preserves all scope charges, live reservations and recent idempotency',async t=>{
  const {root,rootId,ledger}=await fixture(t),scope={ownerId:'account',workspaceId:'workspace',taskId:'task'};
  const projections=[{}, {ownerId:'account'}, {ownerId:'account',workspaceId:'workspace'},scope].map(scope=>({scope,relativePath:''}));
  await ledger.measure(rootId,projections);
  const terminal=[];
  for(const [operationId,bytes]of [['old-one',3],['old-two',5],['recent',7]]){
    const item=await ledger.reserve(rootId,{operationId,scope,bytes,files:1,policy});
    await writeFile(join(root,operationId),Buffer.alloc(bytes,7));ledger.settle(item.token,{actualBytes:bytes,actualFiles:1});terminal.push(item);
  }
  const held=await ledger.reserve(rootId,{operationId:'held',scope,bytes:20,files:1,policy});
  ledger.db.prepare("UPDATE operations SET completed_at=? WHERE id LIKE '%old-%'").run(Date.now()-40*DAY);
  const before=ledger.usage(ledger.root(rootId),scope);
  assert.equal(before.instance.bytes,15);assert.equal(before.task.reservedBytes,20);
  assert.equal(pruneStorageHistory(ledger,{rootId,maxOperations:1}).operations,1);
  assert.deepEqual(ledger.usage(ledger.root(rootId),scope),before);
  assert.equal(pruneStorageHistory(ledger,{rootId,maxOperations:1}).operations,1);
  assert.deepEqual(ledger.usage(ledger.root(rootId),scope),before);
  assert.equal((await ledger.reserve(rootId,{operationId:'recent',scope,bytes:7,files:1,policy})).reused,true);
  assert.equal(ledger.owned(held.token).status,'held');
  await writeFile(join(root,'held'),Buffer.alloc(11,7));ledger.settle(held.token,{actualBytes:11,actualFiles:1});
  await ledger.measure(rootId,projections);
  const refreshed=ledger.usage(ledger.root(rootId),scope);assert.equal(refreshed.task.bytes,26);
  assert.equal(pruneStorageHistory(ledger,{rootId,now:Date.now()+40*DAY}).operations,2);
  assert.deepEqual(ledger.usage(ledger.root(rootId),scope),refreshed);
  assert.equal((await readFile(join(root,'old-one'))).length,3);
});

test('expiry keeps unmeasured ownership unknown and preserves overdrawn receipts for reconciliation',async t=>{
  const {ledger,rootId}=await fixture(t),scope={ownerId:'account',taskId:'task'};
  await ledger.measure(rootId);
  const item=await ledger.reserve(rootId,{operationId:'unmeasured',scope,bytes:8,files:1,policy});ledger.settle(item.token,{actualBytes:8,actualFiles:1});
  const overdrawn=await ledger.reserve(rootId,{operationId:'overdrawn',bytes:1,policy});ledger.settle(overdrawn.token,{actualBytes:2});
  const held=await ledger.reserve(rootId,{operationId:'still-running',bytes:9,policy});
  ledger.db.prepare("UPDATE operations SET completed_at=?,heartbeat=?").run(Date.now()-40*DAY,Date.now()-40*DAY);
  assert.equal(pruneStorageHistory(ledger,{rootId}).operations,1);
  const usage=ledger.usage(ledger.root(rootId),scope);assert.equal(usage.account.status,'missing');assert.equal(usage.account.bytes,8);
  assert.equal(usage.instance.bytes,10);assert.equal(usage.instance.reservedBytes,9);
  assert.equal(ledger.owned(overdrawn.token).status,'overdrawn');assert.equal(ledger.owned(held.token).status,'held');
});

test('released lease history trims to its bound while live leases, deletion manifests and references survive',async t=>{
  const {ledger,rootId,root}=await fixture(t);await mkdir(join(root,'cache'));await writeFile(join(root,'cache','retained'),'keep');
  const resources=new StorageResources(ledger),area=await resources.registerArea(rootId,'cache',['preview']);
  const retained=await resources.register(area,'retained',{category:'preview'}),lease=(await resources.acquire([retained.id],'active'))[0];
  ledger.transaction(()=>{
    const insert=ledger.db.prepare('INSERT INTO resource_leases(token,resource,consumer,actor,state,expires,heartbeat,released_at) VALUES(?,?,?,?,?,?,?,?)');
    for(let i=0;i<4200;i++)insert.run('released-'+i,retained.id,'consumer-'+i,'{}','released',Date.now(),Date.now(),Date.now()+i);
  });
  const first=pruneStorageHistory(ledger,{rootId,maxLeases:50});assert.equal(first.leases,50);
  const second=pruneStorageHistory(ledger,{rootId,maxLeases:512});assert.equal(second.leases,54);
  assert.equal(ledger.db.prepare("SELECT COUNT(*) AS n FROM resource_leases WHERE state='released'").get().n,4096);
  assert.equal(resources.leases(retained.id),1);resources.renew([lease.token]);
  const old=await resources.acquire([retained.id],'old');resources.release(old.map(item=>item.token));
  pruneStorageHistory(ledger,{rootId,now:Date.now()+40*DAY,maxLeases:8192});
  assert.equal(resources.leases(retained.id),1);resources.release(old.map(item=>item.token));
  assert.throws(()=>resources.renew(old.map(item=>item.token)),{code:'STORAGE_LEASE_LOST'});
  resources.release([lease.token]);
  const original=resources.resource(retained.id);
  ledger.transaction(()=>{
    // Model old terminal metadata only; original file content stays under the separate active resource.
    const columns=Object.keys(original),insert=ledger.db.prepare(`INSERT INTO resources(${columns.join(',')}) VALUES(${columns.map(()=>'?').join(',')})`);
    for(let i=0;i<2010;i++){
      const row={...original,id:'tombstone-'+i,path:'cache/old-'+i,path_key:'cache/old-'+i,state:'deleted',closed_at:Date.now()+i};
      insert.run(...columns.map(key=>row[key]));
    }
    ledger.db.prepare('INSERT INTO resource_refs(resource,consumer) VALUES(?,?)').run('tombstone-0','recovery:kept');
    ledger.db.prepare("INSERT INTO resource_gc_entries VALUES(?,'',0,'file','identity','fingerprint',0)").run('tombstone-1');
  });
  const pruned=pruneStorageHistory(ledger,{rootId,maxResources:256});assert.equal(pruned.resources,8);
  assert.equal(resources.resource('tombstone-0').state,'deleted');assert.equal(resources.resource('tombstone-1').state,'deleted');
  assert.equal(await readFile(join(root,'cache','retained'),'utf8'),'keep');
});

test('receipt capacity rejects growth while preserving queries and replay of existing receipts',async t=>{
  const {ledger,rootId}=await fixture(t);await ledger.measure(rootId);
  const first=await ledger.reserve(rootId,{operationId:'existing',bytes:1,policy});ledger.settle(first.token,{actualBytes:0});
  const row=ledger.db.prepare('SELECT * FROM operations').get(),columns=Object.keys(row);
  ledger.transaction(()=>{
    const insert=ledger.db.prepare(`INSERT INTO operations(${columns.join(',')}) VALUES(${columns.map(()=>'?').join(',')})`);
    for(let i=1;i<storageHistoryLimits.maxOperations;i++){
      const next={...row,seq:row.seq+i,id:JSON.stringify(['history','batch-'+i]),token:'token-'+i};insert.run(...columns.map(key=>next[key]));
    }
  });
  await assert.rejects(ledger.reserve(rootId,{operationId:'new',bytes:1,policy}),{code:'STORAGE_HISTORY_CAPACITY'});
  assert.equal((await ledger.reserve(rootId,{operationId:'existing',bytes:1,policy})).reused,true);
  assert.equal(ledger.status(rootId).activeOperations,0);
  ledger.db.prepare('UPDATE operations SET completed_at=?').run(Date.now()-40*DAY);
  const next=await ledger.reserve(rootId,{operationId:'new',bytes:1,policy});assert.equal(next.status,'held');
  assert.equal(ledger.db.prepare('SELECT COUNT(*) AS n FROM operations').get().n,19745);
});

test('schema six upgrades add terminal timestamps while preserving references and active ownership',async t=>{
  const f=await fixture(t);await mkdir(join(f.root,'cache'));await writeFile(join(f.root,'cache','file'),'keep');
  const resources=new StorageResources(f.ledger),area=await resources.registerArea(f.rootId,'cache',['preview']);
  const row=await resources.register(area,'file',{category:'preview'});resources.setReference(row.id,'checkpoint');
  const leases=await resources.acquire([row.id],'live');
  f.ledger.db.exec('ALTER TABLE resources DROP COLUMN closed_at; PRAGMA user_version=6');
  const oldRows=f.ledger.db.prepare('SELECT * FROM resources').all().map(row=>({...row}));
  const upgraded=await openStorageLedger(join(f.base,'control'));
  try{
    assert.equal(upgraded.db.prepare('PRAGMA user_version').get().user_version,13);
    assert.deepEqual(upgraded.db.prepare('SELECT * FROM resources').all().map(({closed_at,...row})=>row),oldRows);
    assert.equal(new StorageResources(upgraded).references(row.id),1);
    assert.equal(new StorageResources(upgraded).leases(row.id),1);
  }finally{upgraded.close();}
  resources.renew(leases.map(item=>item.token));resources.release(leases.map(item=>item.token));
});
