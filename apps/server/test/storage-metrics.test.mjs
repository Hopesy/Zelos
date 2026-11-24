import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { openStorageLedger } from '../src/storage-ledger.mjs';
import { resolveStorageBudget } from '../src/storage-budget.mjs';
import { storageMetricNames } from '../src/storage-metrics.mjs';
import { StorageResources } from '../src/storage-resources.mjs';
import { collectStorageResources } from '../src/storage-gc.mjs';

const policy = resolveStorageBudget({ storage: { budget: { volume: { reserveMiB: 1, warningMiB: 2, resumeMiB: 3 }, limits: { instanceMiB: 1 } } } });
async function fixture(t) {
  assert.ok(process.env.ZELOS_TEST_TEMP);
  const base = await mkdtemp(join(process.env.ZELOS_TEST_TEMP, 'metrics-')), root = join(base, 'data'), control = join(base, 'control');
  await mkdir(root);
  const ledger = await openStorageLedger(control), id = await ledger.registerRoot(root, { instanceId: 'fixture', policy });
  t.after(async () => { ledger.close(); await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  return { root, control, ledger, id };
}

test('admission counters count committed checks, preserve idempotency, and survive readonly reopen', async t => {
  const f = await fixture(t); await f.ledger.measure(f.id);
  const first = await f.ledger.reserve(f.id, { operationId: 'one', bytes: 700000, policy });
  assert.equal((await f.ledger.reserve(f.id, { operationId: 'one', bytes: 700000, policy })).reused, true);
  assert.equal((await f.ledger.reserve(f.id, { operationId: 'over', bytes: 700000, policy })).rejection.code, 'STORAGE_BUDGET_EXCEEDED');
  const before = f.ledger.metrics(f.id);
  assert.equal(before.counters.admissionChecks, 2); assert.equal(before.counters.budgetRefusals, 1);
  assert.equal(before.counters.reservedBytesPeak, 700000); assert.equal(before.counters.measurements, 1);
  const reader = await openStorageLedger(f.control, { readOnly: true });
  try { assert.deepEqual(reader.metrics(f.id), before); assert.equal(reader.db.prepare('SELECT COUNT(*) AS n FROM storage_metrics').get().n, 1); }
  finally { reader.close(); }
  f.ledger.settle(first.token, { actualBytes: 0 });
  assert.equal(f.ledger.metrics(f.id).counters.admissionChecks, 2);
});

test('metrics use fixed keys, saturate safely and roll back with their transaction', async t => {
  const f = await fixture(t);
  assert.throws(() => f.ledger.recordMetrics(f.id, { gcRuns: 1 }), /transaction/);
  assert.throws(() => f.ledger.transaction(() => { f.ledger.recordMetrics(f.id, { gcRuns: 1 }); throw Error('rollback'); }), /rollback/);
  assert.equal(f.ledger.metrics(f.id).status, 'unrecorded');
  for (const invalid of [{ userPath: 1 }, { gcRuns: -1 }, { gcRuns: 0.5 }, { gcRuns: Infinity }]) assert.throws(() => f.ledger.transaction(() => f.ledger.recordMetrics(f.id, invalid)), /Invalid bounded/);
  f.ledger.transaction(() => {
    f.ledger.recordMetrics(f.id, { gcRuns: Number.MAX_SAFE_INTEGER });
    for(let n=0;n<3000;n++)f.ledger.recordMetrics(f.id, { gcRuns: 1 }, { measuredBytesPeak: n });
  });
  const value = f.ledger.metrics(f.id);
  assert.equal(value.counters.gcRuns, Number.MAX_SAFE_INTEGER); assert.equal(value.counters.measuredBytesPeak, 2999);
  assert.equal(Object.keys(value.counters).length, storageMetricNames.length);
  assert.ok(f.ledger.db.prepare('SELECT length(counters) AS n FROM storage_metrics').get().n < 2048);
  assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM storage_metrics').get().n, 1);
  assert.ok((await stat(join(f.control, 'control.sqlite'))).size < 1024 * 1024);
});

test('schema thirteen upgrade keeps active ownership and initializes a new bounded metrics epoch', async t => {
  const f = await fixture(t); await f.ledger.measure(f.id);
  const live = await f.ledger.reserve(f.id, { operationId: 'active', bytes: 10, policy });
  f.ledger.db.exec('DROP TABLE storage_metrics; PRAGMA user_version=13');
  const upgraded = await openStorageLedger(f.control);
  try {
    assert.equal(upgraded.db.prepare('PRAGMA user_version').get().user_version, 14);
    assert.equal(upgraded.owned(live.token).status, 'held');
    assert.equal(upgraded.metrics(f.id).status, 'unrecorded');
    upgraded.observe(live.token, { actualBytes: 11, actualFiles: 0 });
    assert.equal(upgraded.metrics(f.id).counters.overrunSamples, 1);
    upgraded.settle(live.token, { actualBytes: 11 });
  } finally { upgraded.close(); }
});

test('online collection counters outlive the bounded detailed history; dry run preserves counters', async t => {
  const f = await fixture(t); await mkdir(join(f.root, 'cache'));
  await writeFile(join(f.root, 'cache/free'), 'garbage'); await writeFile(join(f.root, 'cache/keep'), 'original');
  const resources = new StorageResources(f.ledger), area = await resources.registerArea(f.id, 'cache', ['preview']);
  await resources.register(area, 'free', { category: 'preview', lastUsedAt: Date.now() - 50 * 86400000 });
  const retained = await resources.register(area, 'keep', { category: 'preview', lastUsedAt: Date.now() - 50 * 86400000 });
  resources.setReference(retained.id, 'original');
  const before = f.ledger.metrics(f.id);
  await collectStorageResources(resources, f.id, { dryRun: true }); assert.deepEqual(f.ledger.metrics(f.id), before);
  for(let n=0;n<52;n++)await collectStorageResources(resources, f.id);
  const after = f.ledger.metrics(f.id);
  assert.equal(after.counters.gcRuns, 52); assert.equal(after.counters.gcDeletedResources, 1);
  assert.equal(after.counters.gcUnlinkedBytes, 7); assert.equal(after.counters.gcSkippedCandidates, 52);
  assert.equal(after.counters.gcFailures, 0);
  assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM storage_gc_runs').get().n, 50);
  assert.equal((await stat(join(f.root, 'cache/keep'))).size, 8);
});

test('GC records protected changed-resource failures without deleting newer bytes',async t=>{
  const f=await fixture(t);await mkdir(join(f.root,'cache'));const path=join(f.root,'cache/item');await writeFile(path,'old');
  const resources=new StorageResources(f.ledger),area=await resources.registerArea(f.id,'cache',['preview']);
  await resources.register(area,'item',{category:'preview',lastUsedAt:Date.now()-50*86400000});
  await writeFile(path,'new user content');
  const report=await collectStorageResources(resources,f.id);
  assert.equal(report.items[0].status,'changed');assert.equal(f.ledger.metrics(f.id).counters.gcFailures,1);
  assert.equal((await stat(path)).size,16);
});
