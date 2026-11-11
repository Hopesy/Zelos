import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, rm, link } from 'node:fs/promises';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { openStorageLedger } from '../src/storage-ledger.mjs';
import { StorageResources } from '../src/storage-resources.mjs';
import { resolveStorageBudget } from '../src/storage-budget.mjs';
import { resolveStorageRetention } from '../src/storage-retention.mjs';

const DAY = 86400000;
const temporary = process.env.ZELOS_TEST_TEMP ? join(process.env.ZELOS_TEST_TEMP, 'resources') : fileURLToPath(new URL('../../../.Zelos-temp/storage-resources/', import.meta.url));
async function fixture(t) {
  await mkdir(temporary, { recursive: true });
  const base = await mkdtemp(join(temporary, 'run-')), root = join(base, 'data'), cache = join(root, 'cache'), directory = join(base, 'control'), children = [];
  await mkdir(cache, { recursive: true });
  const ledger = await openStorageLedger(directory), rootId = await ledger.registerRoot(root, { instanceId: 'resource-test', policy: resolveStorageBudget() });
  const resources = new StorageResources(ledger), area = await resources.registerArea(rootId, 'cache', ['preview', 'download', 'capability', 'original']);
  t.after(async () => {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) { child.kill(); await once(child, 'exit'); }
    ledger.close(); const rel = relative(resolve(temporary), resolve(base)); assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel));
    await rm(base, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const add = async (name, options = {}, bytes = 'fixture') => {
    await writeFile(join(cache, name), bytes);
    return resources.register(area, name, { category: 'preview', family: 'test', lastUsedAt: Date.now() - 40 * DAY, ...options });
  };
  return { base, root, cache, directory, ledger, rootId, resources, area, add, children };
}

test('four consumers keep shared resources alive until the last release and collection claim excludes new leases', async t => {
  const f = await fixture(t), item = await f.add('shared'), policy = resolveStorageRetention(), later = Date.now() + 40 * DAY;
  const leases = await Promise.all(Array.from({ length: 4 }, (_, i) => f.resources.acquire([item.id], 'consumer-' + i)));
  for (const group of leases.slice(0, 3)) f.resources.release(group.map(item => item.token));
  const protectedItem = f.resources.candidates(f.rootId, policy, later)[0];
  assert.equal(protectedItem.activeLeases, 1); assert.equal(protectedItem.eligible, false);
  f.resources.release(leases[3].map(item => item.token)); f.resources.release(leases[3].map(item => item.token));
  const eligible = f.resources.candidates(f.rootId, policy, later)[0]; assert.equal(eligible.eligible, true);
  const claim = f.resources.claim(item.id, eligible.generation, policy, later); assert.ok(claim);
  await assert.rejects(f.resources.acquire([item.id], 'late'), { code: 'STORAGE_RESOURCE_BUSY' });
  assert.throws(() => f.resources.setReference(item.id, 'late-checkpoint'), { code: 'STORAGE_RESOURCE_BUSY' });
  assert.equal(await readFile(join(f.cache, 'shared'), 'utf8'), 'fixture');
});

test('persistent references and dependency closure protect resources and reject cycles', async t => {
  const f = await fixture(t), parent = await f.add('manifest'), child = await f.add('archive');
  f.resources.setDependencies(parent.id, [child.id]);
  f.resources.setReference(parent.id, 'plugin:owner-a:version-1');
  const leases = await f.resources.acquire([parent.id], 'tool-call');
  assert.equal(leases.length, 2); assert.equal(f.resources.leases(child.id), 1);
  f.resources.release(leases.map(item => item.token));
  const candidates = f.resources.candidates(f.rootId, resolveStorageRetention(), Date.now() + 40 * DAY);
  assert.ok(candidates.every(item => !item.eligible && item.references === 1));
  assert.throws(() => f.resources.setDependencies(child.id, [parent.id]), { code: 'STORAGE_DEPENDENCY_CYCLE' });
  f.resources.setReference(parent.id, 'plugin:owner-a:version-1', false); f.resources.setDependencies(parent.id, []);
  assert.ok(f.resources.candidates(f.rootId, resolveStorageRetention(), Date.now() + 40 * DAY).every(item => item.eligible));
});

test('expired leases require explicit acquisition and an old release cannot close the new token', async t => {
  const f = await fixture(t), item = await f.add('lease'), now = Date.now();
  const first = await f.resources.acquire([item.id], 'retry', { ttlMs: 1000, now });
  assert.throws(() => f.resources.renew(first.map(item => item.token), { now: now + 1001 }), { code: 'STORAGE_LEASE_LOST' });
  assert.equal(f.resources.reconcileExpired(now + 1001).retained, 1);
  const second = await f.resources.acquire([item.id], 'retry', { ttlMs: 1000, now: now + 1001 });
  assert.notEqual(second[0].token, first[0].token);
  f.resources.release(first.map(item => item.token)); assert.equal(f.resources.leases(item.id), 1);
  f.resources.release(second.map(item => item.token)); assert.equal(f.resources.leases(item.id), 0);
});

test('dead host writers reconcile expired leases while external process ownership remains protected', { timeout: 30000 }, async t => {
  const f = await fixture(t), item = await f.add('process'), worker = join(f.base, 'worker.mjs');
  await writeFile(worker, `import {openStorageLedger} from ${JSON.stringify(new URL('../src/storage-ledger.mjs', import.meta.url).href)};
import {StorageResources} from ${JSON.stringify(new URL('../src/storage-resources.mjs', import.meta.url).href)};
const ledger=await openStorageLedger(process.argv[2]),resources=new StorageResources(ledger);
await resources.acquire([process.argv[3]],process.argv[4],{ttlMs:1000,writer:process.argv[4]});process.send('ready');await new Promise(()=>{});`);
  for (const writer of ['host', 'external']) {
    const child = spawn(process.execPath, [worker, f.directory, item.id, writer], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
    f.children.push(child); const done = once(child, 'exit'); await once(child, 'message');
    child.kill(); await done;
  }
  const result = f.resources.reconcileExpired(Date.now() + 2000);
  assert.equal(result.recovered, 1); assert.equal(result.retained, 1);
  assert.equal(f.resources.leases(item.id), 1);
});

test('shared file identities are charged once and durable categories stay outside reclamation', async t => {
  const f = await fixture(t), payload = Buffer.alloc(600 * 1024);
  await writeFile(join(f.cache, 'first'), payload); await link(join(f.cache, 'first'), join(f.cache, 'second'));
  for (const name of ['first', 'second']) await f.resources.register(f.area, name, { category: 'preview', lastUsedAt: Date.now() - 2 * DAY });
  const policy = resolveStorageRetention({ storage: { cleanup: { cacheDays: 30, cacheMaxMiB: 1 } } });
  assert.ok(f.resources.candidates(f.rootId, policy).every(item => !item.eligible));
  await f.add('third', { lastUsedAt: Date.now() - 2 * DAY }, payload);
  assert.ok(f.resources.candidates(f.rootId, policy).every(item => item.eligible));
  const original = await f.add('original', { category: 'original' });
  assert.equal(f.resources.candidates(f.rootId, policy).find(item => item.id === original.id).reason, 'durable');
  await assert.rejects(f.resources.register(f.area, '../escape', { category: 'preview' }), { code: 'STORAGE_UNSAFE_RESOURCE' });
});
