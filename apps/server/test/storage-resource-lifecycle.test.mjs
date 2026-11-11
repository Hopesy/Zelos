import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, readFile, lstat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { prepareCapability } from '../src/capability-artifacts.mjs';
import { StorageResourceUse, lockManagedResource } from '../src/storage-resource-lifecycle.mjs';
import { openStorageLedger } from '../src/storage-ledger.mjs';
import { StorageResources } from '../src/storage-resources.mjs';
import { collectStorageResources } from '../src/storage-gc.mjs';
import { resolveStorageRetention } from '../src/storage-retention.mjs';
import { capabilityFixture } from './helpers/capability-fixture.mjs';

const policy = resolveStorageRetention({ storage: { retention: { categories: { capability: { keepVersions: 0 } } } } });
const future = () => Date.now() + 40 * 86400000;

test('actual capability pipeline registers four shared resources, protects active users, repairs after release and collects the full closure', async t => {
  const f = await capabilityFixture(t); await f.seed();
  const uses = Array.from({ length: 4 }, () => new StorageResourceUse({ writer: 'host' }));
  f.beforeCleanup(() => Promise.all(uses.map(use => use.close())));
  const results = await Promise.all(uses.map(use => prepareCapability(f.ref, f.cache, undefined, undefined, { use })));
  const prepared = results[0], ledger = await openStorageLedger(prepared.resource.coordinator), resources = new StorageResources(ledger);
  try {
    const all = ledger.db.prepare("SELECT * FROM resources WHERE state='ready'").all(); assert.equal(all.length, 4);
    assert.ok(all.every(item => resources.leases(item.id) === 4));
    const runtime = all.find(item => item.family === 'capability-runtime');
    await Promise.all(uses.slice(0, 3).map(use => use.close())); assert.equal(resources.leases(runtime.id), 1);
    for (const root of ledger.db.prepare('SELECT id FROM roots').all()) assert.equal((await collectStorageResources(resources, root.id, { policy, now: future() })).deletedResources, 0);
    await writeFile(join(prepared.runtime, 'entry.mjs'), 'corrupted');
    await assert.rejects(prepareCapability(f.ref, f.cache), { code: 'STORAGE_RESOURCE_IN_USE' });
    assert.equal(await readFile(join(prepared.runtime, 'entry.mjs'), 'utf8'), 'corrupted');
    await uses[3].close();
    await prepareCapability(f.ref, f.cache);
    assert.equal(await readFile(join(prepared.runtime, 'entry.mjs'), 'utf8'), f.body);
    assert.equal(resources.resource(runtime.id).state, 'ready'); assert.ok(resources.resource(runtime.id).generation > runtime.generation);
    assert.equal(resources.references(runtime.id), 1);
    let deleted = 0;
    for (let pass = 0; pass < 2; pass++) for (const root of ledger.db.prepare('SELECT id FROM roots').all()) deleted += (await collectStorageResources(resources, root.id, { policy, now: future() })).deletedResources;
    assert.equal(deleted, 4); await assert.rejects(lstat(prepared.runtime), { code: 'ENOENT' });
    assert.equal(ledger.db.prepare('SELECT COUNT(*) AS count FROM resource_mutations').get().count, 0);
  } finally { ledger.close(); }
});

test('publication marker excludes GC and new leases; verified repair preserves dependency identities', async t => {
  const f = await capabilityFixture(t); await f.seed();
  const prepared = await prepareCapability(f.ref, f.cache);
  const ledger = await openStorageLedger(prepared.resource.coordinator), resources = new StorageResources(ledger);
  try {
    const row = ledger.db.prepare("SELECT * FROM resources WHERE family='capability-runtime'").get();
    const locked = await lockManagedResource(dirname(prepared.runtime), prepared.runtime, { category: 'capability', family: 'capability-runtime', version: row.version });
    try {
      await assert.rejects(resources.acquire([row.id], 'competing-consumer'), { code: 'STORAGE_RESOURCE_PREPARING' });
      assert.equal(resources.claim(row.id, row.generation, policy, future()), null);
      const consumer = new StorageResourceUse({ writer: 'host' });
      await locked.ready(consumer);
      assert.throws(() => locked.assertMutable(), { code: 'STORAGE_RESOURCE_IN_USE' });
      await consumer.close(); locked.assertMutable();
    } finally { await locked.release(); }
    const leases = await resources.acquire([row.id], 'after-publication'); resources.release(leases.map(item => item.token));
  } finally { ledger.close(); }
});

test('real Worker resource use is retained until termination is awaited and release follows', async t => {
  const f = await capabilityFixture(t); await f.seed();
  const use = new StorageResourceUse({ writer: 'host' }); f.beforeCleanup(() => use.close());
  const prepared = await prepareCapability(f.ref, f.cache, undefined, undefined, { use });
  const workerFile = join(f.root, 'resource-worker.mjs');
  await writeFile(workerFile, `import {parentPort,workerData} from 'node:worker_threads';import {readFile} from 'node:fs/promises';parentPort.postMessage(await readFile(workerData,'utf8'));parentPort.on('message',()=>{});`);
  const worker = new Worker(workerFile, { workerData: join(prepared.runtime, 'entry.mjs') }); f.beforeCleanup(() => worker.terminate());
  assert.equal((await once(worker, 'message'))[0], f.body);
  const ledger = await openStorageLedger(prepared.resource.coordinator), resources = new StorageResources(ledger);
  try {
    assert.equal(resources.leases(prepared.resource.resourceId), 1);
    assert.equal((await collectStorageResources(resources, prepared.resource.rootId, { policy, now: future() })).deletedResources, 0);
    await worker.terminate(); await use.close();
    assert.equal(resources.leases(prepared.resource.resourceId), 0);
    assert.equal((await collectStorageResources(resources, prepared.resource.rootId, { policy, now: future() })).deletedResources, 1);
  } finally { ledger.close(); }
});

test('unconfirmed external teardown retains leases and consumer renewal never recreates a missing coordinator', async t => {
  const f = await capabilityFixture(t); await f.seed();
  const use = new StorageResourceUse(), prepared = await prepareCapability(f.ref, f.cache, undefined, undefined, { use });
  await use.close({ reclaimed: false });
  const ledger = await openStorageLedger(prepared.resource.coordinator), resources = new StorageResources(ledger);
  try { assert.equal(resources.leases(prepared.resource.resourceId), 1); assert.equal(resources.reconcileExpired(future()).retained, 4); }
  finally { ledger.close(); }
  const other = new StorageResourceUse({ writer: 'host' }), missing = join(f.root, 'missing');
  await assert.rejects(other.retain({ coordinator: missing, resourceId: 'unknown' }), { code: 'ENOENT' });
  await assert.rejects(lstat(missing), { code: 'ENOENT' }); await other.close();
});

test('dead publisher mutation is recovered only after its real process exits', { timeout: 20000 }, async t => {
  const f = await capabilityFixture(t); await f.seed();
  const prepared = await prepareCapability(f.ref, f.cache), ledger = await openStorageLedger(prepared.resource.coordinator), resources = new StorageResources(ledger);
  const row = resources.resource(prepared.resource.resourceId), script = join(f.root, 'publisher.mjs');
  await writeFile(script, `import {openStorageLedger} from ${JSON.stringify(new URL('../src/storage-ledger.mjs', import.meta.url).href)};
import {StorageResources} from ${JSON.stringify(new URL('../src/storage-resources.mjs', import.meta.url).href)};
const ledger=await openStorageLedger(process.argv[2]),resources=new StorageResources(ledger);const token=resources.beginMutation(process.argv[3],process.argv[4]);process.send(token);setInterval(()=>{},1000);`);
  const child = spawn(process.execPath, [script, prepared.resource.coordinator, row.root, row.path], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  f.beforeCleanup(async()=>{if(child.exitCode===null&&child.signalCode===null){const done=once(child,'exit');child.kill();await done;}});
  const exited = once(child, 'exit');
  try {
    await once(child, 'message');
    assert.throws(() => resources.beginMutation(row.root, row.path), { code: 'STORAGE_RESOURCE_PREPARING' });
    assert.equal(resources.claim(row.id, row.generation, policy, future()), null);
    child.kill(); await exited;
    const recovered = resources.beginMutation(row.root, row.path); resources.endMutation(recovered);
    assert.equal(ledger.db.prepare('SELECT COUNT(*) AS count FROM resource_mutations').get().count, 0);
    assert.equal(await readFile(join(prepared.runtime, 'entry.mjs'), 'utf8'), f.body);
  } finally { ledger.close(); }
});

test('schema four upgrades preserve resource references and consumers', async t => {
  const f = await capabilityFixture(t); await f.seed();
  const use = new StorageResourceUse({ writer: 'host' }); f.beforeCleanup(() => use.close());
  const prepared = await prepareCapability(f.ref, f.cache, undefined, undefined, { use });
  let ledger = await openStorageLedger(prepared.resource.coordinator);
  const rows = ledger.db.prepare('SELECT * FROM resources ORDER BY id').all();
  ledger.db.exec('DROP TABLE resource_mutations; PRAGMA user_version=4'); ledger.close();
  ledger = await openStorageLedger(prepared.resource.coordinator);
  try {
    assert.equal(ledger.db.prepare('PRAGMA user_version').get().user_version, 13);
    assert.deepEqual(ledger.db.prepare('SELECT * FROM resources ORDER BY id').all(), rows);
    assert.equal(new StorageResources(ledger).leases(prepared.resource.resourceId), 1);
  } finally { ledger.close(); }
  await use.close();
});
