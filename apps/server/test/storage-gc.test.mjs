import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, rm, lstat, symlink, rename, readdir } from 'node:fs/promises';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { openStorageLedger } from '../src/storage-ledger.mjs';
import { StorageResources } from '../src/storage-resources.mjs';
import { collectStorageResources } from '../src/storage-gc.mjs';
import { resolveStorageBudget } from '../src/storage-budget.mjs';

const DAY = 86400000;
const temporary = process.env.ZELOS_TEST_TEMP ? join(process.env.ZELOS_TEST_TEMP, 'gc') : fileURLToPath(new URL('../../../.Zelos-temp/storage-gc/', import.meta.url));
async function fixture(t) {
  await mkdir(temporary, { recursive: true });
  const base = await mkdtemp(join(temporary, 'run-')), root = join(base, 'data'), cache = join(root, 'cache'), directory = join(base, 'control'), children = [];
  await mkdir(cache, { recursive: true });
  const ledger = await openStorageLedger(directory), rootId = await ledger.registerRoot(root, { instanceId: 'gc-test', policy: resolveStorageBudget() });
  const resources = new StorageResources(ledger), area = await resources.registerArea(rootId, 'cache', ['preview', 'original']);
  t.after(async () => {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) { const done = once(child, 'exit'); child.kill(); await done; }
    ledger.close(); const rel = relative(resolve(temporary), resolve(base)); assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel));
    await rm(base, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const add = async (name, { tree = false, ...options } = {}) => {
    if (tree) { await mkdir(join(cache, name)); await mkdir(join(cache, name, 'nested')); await writeFile(join(cache, name, 'nested', 'a'), 'alpha'); await writeFile(join(cache, name, 'b'), 'beta'); }
    else await writeFile(join(cache, name), 'fixture');
    return resources.register(area, name, { category: 'preview', lastUsedAt: Date.now() - 40 * DAY, ...options });
  };
  const run = options => collectStorageResources(resources, rootId, { maxDurationMs: 10000, ...options });
  return { base, root, cache, directory, ledger, rootId, resources, area, add, run, children };
}

test('dry run is read-only; last consumer release permits file and postorder directory reclamation', async t => {
  const f = await fixture(t), shared = await f.add('shared'), tree = await f.add('tree', { tree: true });
  const original = await f.add('original', { category: 'original' }), checkpoint = await f.add('checkpoint');
  f.resources.setReference(checkpoint.id, 'checkpoint:live');
  const leases = await Promise.all(Array.from({ length: 4 }, (_, i) => f.resources.acquire([shared.id], `consumer-${i}`)));
  const now = Date.now() + 40 * DAY;
  const snapshot = f.ledger.db.prepare('SELECT * FROM resources ORDER BY id').all();
  const dry = await f.run({ dryRun: true, now });
  assert.equal(dry.candidateCount, 1); assert.equal(dry.items[0].id, tree.id);
  assert.deepEqual(f.ledger.db.prepare('SELECT * FROM resources ORDER BY id').all(), snapshot);
  assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM storage_gc_runs').get().n, 0);
  assert.equal((await readdir(f.root)).includes('.storage-trash'), false);
  for (const group of leases.slice(0, 3)) f.resources.release(group.map(item => item.token));
  const first = await f.run({ now }); assert.equal(first.deletedResources, 1); assert.equal(first.unlinkedBytes, 9); assert.equal(first.deletedDirectories, 2);
  assert.equal(await readFile(join(f.cache, 'shared'), 'utf8'), 'fixture');
  f.resources.release(leases[3].map(item => item.token));
  const second = await f.run({ now }); assert.equal(second.deletedResources, 1); assert.equal(second.unlinkedBytes, 7);
  assert.equal((await f.run({ now })).deletedResources, 0);
  assert.equal(f.resources.resource(original.id).state, 'ready');
  assert.equal(await readFile(join(f.cache, 'original'), 'utf8'), 'fixture');
  assert.equal(await readFile(join(f.cache, 'checkpoint'), 'utf8'), 'fixture');
  assert.equal(typeof second.volumeAfter.availableBytes, 'number'); assert.equal(second.measurement.physicalReclaimedBytes, null);
});

test('same-size replacement and directory junction preserve changed resources and external sentinels', async t => {
  const f = await fixture(t), changed = await f.add('changed'), linked = await f.add('linked', { tree: true });
  await writeFile(join(f.cache, 'changed'), 'changed');
  const outside = join(f.base, 'external'); await mkdir(outside); await writeFile(join(outside, 'sentinel'), 'keep');
  await rename(join(f.cache, 'linked'), join(f.base, 'previous'));
  await symlink(outside, join(f.cache, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  const result = await f.run(); assert.equal(result.deletedResources, 0); assert.equal(result.unlinkedBytes, 0);
  assert.equal(f.resources.resource(changed.id).state, 'changed'); assert.equal(f.resources.resource(linked.id).state, 'changed');
  assert.equal(await readFile(join(outside, 'sentinel'), 'utf8'), 'keep');
  assert.equal(await readFile(join(f.cache, 'changed'), 'utf8'), 'changed');
});

test('bounded and cancelled collection resumes persisted entries while unknown additions survive', async t => {
  const f = await fixture(t), item = await f.add('tree', { tree: true });
  const limited = await f.run({ maxEntries: 1 }); assert.equal(limited.entries, 1); assert.equal(limited.stopReason, 'entry-limit');
  let row = f.resources.resource(item.id); assert.equal(row.state, 'retry'); assert.equal(row.gc_stage, 'quarantined');
  const controller = new AbortController();
  const cancelled = await f.run({ signal: controller.signal, onProgress: event => { if (event.phase === 'entry-deleted') controller.abort(); } });
  assert.equal(cancelled.stopReason, 'cancelled');
  row = f.resources.resource(item.id); const trash = join(f.root, row.trash);
  await writeFile(join(trash, 'new-unknown'), 'preserve');
  const blocked = await f.run(); assert.equal(blocked.deletedResources, 0); assert.equal(blocked.items[0].status, 'retry');
  assert.ok(['ENOTEMPTY', 'EEXIST'].includes(blocked.items[0].reason));
  assert.equal(await readFile(join(trash, 'new-unknown'), 'utf8'), 'preserve');
  assert.equal((await f.run()).items[0].reason, 'concurrent-owner-or-policy');
});

test('a recreated original path remains intact when quarantined deletion resumes', async t => {
  const f = await fixture(t), old = await f.add('tree', { tree: true });
  await f.run({ maxEntries: 1 });
  const current = await f.add('tree', { tree: true }); assert.notEqual(current.id, old.id);
  f.resources.setReference(current.id, 'current-version');
  const result = await f.run(); assert.equal(result.deletedResources, 1); assert.equal(f.resources.resource(old.id).state, 'deleted');
  assert.equal(await readFile(join(f.cache, 'tree', 'nested', 'a'), 'utf8'), 'alpha');
  await assert.rejects(f.resources.register(f.area, 'tree/b', { category: 'preview' }), { code: 'STORAGE_RESOURCE_OVERLAP' });
});

test('process death after quarantine recovers from the durable manifest', { timeout: 30000 }, async t => {
  const f = await fixture(t), item = await f.add('tree', { tree: true }), worker = join(f.base, 'collector.mjs');
  await writeFile(worker, `import {openStorageLedger} from ${JSON.stringify(new URL('../src/storage-ledger.mjs', import.meta.url).href)};
import {StorageResources} from ${JSON.stringify(new URL('../src/storage-resources.mjs', import.meta.url).href)};
import {collectStorageResources} from ${JSON.stringify(new URL('../src/storage-gc.mjs', import.meta.url).href)};
const ledger=await openStorageLedger(process.argv[2]);
await collectStorageResources(new StorageResources(ledger),process.argv[3],{onProgress:async event=>{if(event.phase==='quarantined'){process.send('ready');setInterval(()=>{},1000);await new Promise(()=>{});}}});`);
  const child = spawn(process.execPath, [worker, f.directory, f.rootId], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
  f.children.push(child); const exited = once(child, 'exit'); await once(child, 'message');
  assert.equal(f.resources.resource(item.id).state, 'quarantined'); child.kill(); await exited;
  const result = await f.run(); assert.equal(result.deletedResources, 1); assert.equal(result.unlinkedBytes, 9);
  assert.equal(f.resources.resource(item.id).state, 'deleted');
  assert.deepEqual(await readdir(join(f.root, '.storage-trash')), []);
});

test('Windows exclusive file handle persists a retry and reclaims after the owner exits', { skip: process.platform !== 'win32', timeout: 30000 }, async t => {
  const f = await fixture(t), item = await f.add('locked'), script = join(f.base, 'hold.ps1');
  await writeFile(script, "$handle = [System.IO.File]::Open($env:ZELOS_GC_LOCK_FILE, 'Open', 'ReadWrite', 'None')\ntry { [Console]::Out.WriteLine('ready'); [Console]::Out.Flush(); [Console]::In.ReadLine() | Out-Null } finally { $handle.Dispose() }\n");
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', script], { env: { ...process.env, ZELOS_GC_LOCK_FILE: join(f.cache, 'locked') }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  f.children.push(child); const exited = once(child, 'exit');
  assert.match(String((await once(child.stdout, 'data'))[0]), /ready/);
  const first = await f.run(); assert.equal(first.deletedResources, 0); assert.equal(first.items[0].status, 'retry');
  assert.ok(['EPERM', 'EBUSY', 'EACCES'].includes(first.items[0].reason));
  assert.equal(f.resources.resource(item.id).state, 'retry'); child.stdin.end('\n'); await exited;
  const second = await f.run({ now: Date.now() + 10000 }); assert.equal(second.deletedResources, 1); assert.equal(second.unlinkedBytes, 7);
  await assert.rejects(lstat(join(f.cache, 'locked')), { code: 'ENOENT' });
});

test('real CLI reports reservations and leases, dry run preserves the ledger and online execution reclaims only eligible resources', async t => {
  const f = await fixture(t), eligible = await f.add('eligible'), protectedItem = await f.add('active');
  const leases = await f.resources.acquire([protectedItem.id], 'active-cli-consumer');
  const entry = fileURLToPath(new URL('../cli-entry.mjs', import.meta.url)), unusedHome = join(f.base, 'unused-home');
  const run = args => {
    const child = spawnSync(process.execPath, [entry, 'storage', ...args, '--home', f.root], {
      env: { ...process.env, ZELOS_STORAGE_CONTROL_DIR: f.directory, ZELOS_HOME: unusedHome, DATABASE_URL: '' }, encoding: 'utf8', timeout: 15000,
    });
    assert.equal(child.status, 0, child.stderr); return JSON.parse(child.stdout);
  };
  const before = f.ledger.db.prepare('SELECT * FROM resources ORDER BY id').all();
  const status = run(['status']); assert.equal(status.roots.length, 1); assert.equal(status.roots[0].activeLeases, 1); assert.equal(status.roots[0].eligibleResources, 1);
  const dry = run(['gc', '--online', '--dry-run']); assert.equal(dry.roots[0].collection.candidateCount, 1);
  assert.deepEqual(f.ledger.db.prepare('SELECT * FROM resources ORDER BY id').all(), before);
  assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM storage_gc_runs').get().n, 0);
  const collected = run(['gc', '--online']); assert.equal(collected.roots[0].collection.deletedResources, 1);
  assert.equal(f.resources.resource(eligible.id).state, 'deleted');
  assert.equal(await readFile(join(f.cache, 'active'), 'utf8'), 'fixture');
  assert.equal(run(['status']).roots[0].recent[0].unlinkedBytes, 7);
  await assert.rejects(lstat(unusedHome), { code: 'ENOENT' });
  f.resources.release(leases.map(item => item.token));
});

test('independent lease and GC processes commit only one winner and retain the live consumer bytes', { timeout: 30000 }, async t => {
  const f = await fixture(t), item = await f.add('race'), worker = join(f.base, 'race.mjs');
  await writeFile(worker, `import {openStorageLedger} from ${JSON.stringify(new URL('../src/storage-ledger.mjs', import.meta.url).href)};
import {StorageResources} from ${JSON.stringify(new URL('../src/storage-resources.mjs', import.meta.url).href)};
import {collectStorageResources} from ${JSON.stringify(new URL('../src/storage-gc.mjs', import.meta.url).href)};
const [directory,root,id,kind]=process.argv.slice(2),ledger=await openStorageLedger(directory),resources=new StorageResources(ledger);
const start=new Promise(resolve=>process.once('message',resolve));process.send({phase:'ready'});await start;
try { const result=kind==='lease'?await resources.acquire([id],'race-consumer'):await collectStorageResources(resources,root);process.send({phase:'result',result}); }
catch(error) {process.send({phase:'result',error:error.code});}
await new Promise(resolve=>process.once('message',resolve));ledger.close();process.disconnect();`);
  const started = ['lease', 'gc'].map(kind => {
    const child = spawn(process.execPath, [worker, f.directory, f.rootId, item.id, kind], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    f.children.push(child); return { child, ready: once(child, 'message'), done: once(child, 'exit') };
  });
  await Promise.all(started.map(item => item.ready));
  const responses = started.map(item => once(item.child, 'message')); started.forEach(item => item.child.send('go'));
  const [lease, gc] = (await Promise.all(responses)).map(items => items[0]);
  if (lease.result) {
    assert.equal(gc.result.deletedResources, 0); assert.equal(await readFile(join(f.cache, 'race'), 'utf8'), 'fixture');
  } else {
    assert.ok(['STORAGE_RESOURCE_BUSY', 'ENOENT'].includes(lease.error)); assert.equal(gc.result.deletedResources, 1);
  }
  started.forEach(item => item.child.send('finish')); await Promise.all(started.map(item => item.done));
});

test('crashes between filesystem mutation and its receipt preserve recovery and never overstate reclaimed bytes', async t => {
  const f = await fixture(t), worker = join(f.base, 'crash-window.mjs');
  await writeFile(worker, `import {openStorageLedger} from ${JSON.stringify(new URL('../src/storage-ledger.mjs', import.meta.url).href)};
import {StorageResources} from ${JSON.stringify(new URL('../src/storage-resources.mjs', import.meta.url).href)};
import {collectStorageResources} from ${JSON.stringify(new URL('../src/storage-gc.mjs', import.meta.url).href)};
const ledger=await openStorageLedger(process.argv[2]),resources=new StorageResources(ledger);
resources[process.argv[4]]=()=>process.exit(91);
await collectStorageResources(resources,process.argv[3]);`);
  for (const method of ['quarantine', 'entryDeleted']) {
    const item = await f.add(method);
    const child = spawnSync(process.execPath, [worker, f.directory, f.rootId, method], { windowsHide: true, encoding: 'utf8', timeout: 15000 });
    assert.equal(child.status, 91, child.stderr);
    assert.equal(f.resources.resource(item.id).gc_stage, method === 'quarantine' ? 'prepared' : 'quarantined');
    const result = await f.run(); assert.equal(result.deletedResources, 1);
    assert.equal(result.unlinkedBytes, method === 'quarantine' ? 7 : 0);
    assert.equal(result.missingEntries, method === 'entryDeleted' ? 1 : 0);
    assert.equal(f.resources.resource(item.id).state, 'deleted');
  }
});

test('collection history rotates at fifty compact reports', async t => {
  const f = await fixture(t);
  f.ledger.transaction(() => {
    const insert = f.ledger.db.prepare('INSERT INTO storage_gc_runs VALUES(?,?,?,?)');
    for (let i = 0; i < 55; i++) insert.run('old-' + i, f.rootId, i, JSON.stringify({ id: 'old-' + i }));
  });
  const current = await f.run();
  assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS count FROM storage_gc_runs').get().count, 50);
  assert.equal(f.ledger.db.prepare('SELECT 1 FROM storage_gc_runs WHERE id=?').get('old-5'), undefined);
  assert.ok(f.ledger.db.prepare('SELECT 1 FROM storage_gc_runs WHERE id=?').get(current.id));
});
