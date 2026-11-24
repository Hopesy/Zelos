import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, rm, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { assessStoragePressure, publicStoragePressure } from '../src/storage-pressure.mjs';
import { resolveStorageBudget } from '../src/storage-budget.mjs';
import { openStorageLedger } from '../src/storage-ledger.mjs';
import { storageLocation, reserveStorageWrite } from '../src/storage-governance.mjs';
import { accountStorageStatus } from '../src/storage-account-status.mjs';
import { inspectStorageControl } from '../src/storage-control.mjs';
import { StorageResources } from '../src/storage-resources.mjs';

const MiB = 1048576, now = Date.parse('2026-11-13T00:00:00Z');
const settings = { storage: { budget: { volume: { reserveMiB: 2, warningMiB: 4, resumeMiB: 6 }, limits: { accountMiB: 1, accountFiles: 4 } } } };
const policy = resolveStorageBudget(settings);
const sample = { status: 'complete', measuredAt: new Date(now).toISOString(), bytes: 0, files: 0, reservedBytes: 0, reservedFiles: 0 };
const input = (free, extra = {}) => ({ volume: { availableBytes: free * MiB, measuredAt: new Date(now).toISOString() }, reservedBytes: 0, scopes: { account: sample }, now, ...extra });

test('pressure explains exact volume warning, shared reservations and recovery hysteresis', () => {
  assert.equal(assessStoragePressure(policy, input(3)).state, 'warning');
  const blocked = assessStoragePressure(policy, input(3, { reservedBytes: 2 * MiB }));
  assert.equal(blocked.admission, 'refuse');
  assert.equal(blocked.recovery.conditions[0].required, 8 * MiB);
  assert.equal(blocked.recovery.conditions[0].shortfall, 5 * MiB);
  assert.equal(blocked.recovery.automaticRetry, false);
  const pending = assessStoragePressure(policy, input(5, { previousState: 'blocked' }));
  assert.equal(pending.recovery.conditions[0].reason, 'recovery-threshold');
  assert.equal(pending.recovery.conditions[0].shortfall, MiB);
  assert.equal(assessStoragePressure(policy, input(6, { previousState: 'blocked' })).admission, 'eligible');
  const proposal = assessStoragePressure(policy, input(10, { requestBytes: 9 * MiB }));
  assert.equal(proposal.observedVolumeState, 'normal');
  assert.equal(proposal.recovery.conditions[0].required, 11 * MiB);
});

test('scope byte and file deficits include pending reservations and the proposed write once', () => {
  const value = assessStoragePressure(policy, input(100, { scopes: { account: { ...sample, bytes: 700000, reservedBytes: 200000, files: 2, reservedFiles: 1 } }, requestBytes: 200000, requestFiles: 2 }));
  assert.equal(value.state, 'blocked');
  assert.deepEqual(value.recovery.conditions.map(c => [c.scope, c.unit, c.shortfall]), [['account', 'bytes', 1100000 - MiB], ['account', 'files', 1]]);
  const exact = assessStoragePressure(policy, input(100, { scopes: { account: { ...sample, bytes: MiB, files: 4 } } }));
  assert.equal(exact.admission, 'eligible'); // A zero-growth operation remains possible.
  assert.equal(assessStoragePressure(policy, input(100, { scopes: { account: { ...sample, bytes: MiB } }, requestBytes: 1 })).admission, 'refuse');
});

test('missing and stale measurements require refresh; public pressure hides instance usage', () => {
  const unknown = assessStoragePressure(policy, input(10, { volume: null, scopes: { account: { ...sample, measuredAt: new Date(now - 30001).toISOString() } } }));
  assert.equal(unknown.state, 'unknown');
  assert.deepEqual(unknown.recovery.conditions.map(c => c.action), ['refresh-volume', 'refresh-usage', 'refresh-usage']);
  const limited = resolveStorageBudget({ storage: { budget: { volume: policy.volume, limits: { instanceMiB: 1 } } } });
  const value = publicStoragePressure(assessStoragePressure(limited, input(100, { scopes: { instance: { ...sample, bytes: 2345678 } } })));
  assert.equal(value.state, 'blocked'); assert.deepEqual(value.checks, []);
  assert.deepEqual(value.recovery.conditions, [{ reason: 'instance-bytes-budget', action: 'contact-operator', scope: 'instance', unit: 'bytes' }]);
  assert.ok(!JSON.stringify(value).includes('2345678'));
});

async function fixture(t) {
  assert.ok(process.env.ZELOS_TEST_TEMP, 'Use the bounded storage test runner');
  const base = await mkdtemp(join(process.env.ZELOS_TEST_TEMP, 'pressure-')), home = join(base, 'home');
  await mkdir(join(home, 'state'), { recursive: true });
  await writeFile(join(home, 'state/layout.json'), JSON.stringify({ version: 3, scope: 'accounts' }));
  await writeFile(join(home, 'settings.json'), JSON.stringify(settings));
  for (const owner of ['a', 'b']) await mkdir(join(home, owner));
  const location = await storageLocation(home), ledger = await openStorageLedger(location.directory);
  const rootId = await ledger.registerRoot(home, { instanceId: location.instanceId, policy });
  await ledger.measure(rootId, [{ scope: {}, relativePath: '' }, ...['a', 'b'].map(ownerId => ({ scope: { ownerId }, relativePath: ownerId }))]);
  t.after(async () => { ledger.close(); await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  return { home, base, location, ledger, rootId };
}

test('account API projection and operator status share admission, preserve read-only state and isolate owners', async t => {
  const f = await fixture(t), { ledger, rootId } = f;
  const held = await ledger.reserve(rootId, { operationId: 'held-a', scope: { ownerId: 'a' }, bytes: 700000, files: 2, policy });
  const other = await ledger.reserve(rootId, { operationId: 'secret-operation-b', scope: { ownerId: 'b' }, bytes: 900000, files: 1, policy });
  const before = ledger.db.prepare('SELECT * FROM volumes').all();
  const a = await accountStorageStatus(f.home, 'a'), b = await accountStorageStatus(f.home, 'b');
  assert.equal(a.usage.reservedBytes, 700000); assert.equal(b.usage.reservedBytes, 900000);
  assert.equal(a.pressure.length, 1); assert.equal(a.pressure[0].volume.reservedBytes, 1600000);
  assert.equal(a.pressure[0].checks[0].reserved, 700000);
  assert.ok(!JSON.stringify(a).includes(f.home)); assert.ok(!JSON.stringify(a).includes('secret-operation-b'));
  assert.deepEqual(ledger.db.prepare('SELECT * FROM volumes').all(), before);
  const rejected = await ledger.reserve(rootId, { operationId: 'too-large', scope: { ownerId: 'a' }, bytes: 400000, policy });
  assert.equal(rejected.rejection.pressure.recovery.conditions[0].shortfall, 1100000 - MiB);
  assert.equal(ledger.db.prepare('SELECT COUNT(*) AS n FROM operations').get().n, 2);
  const cli = await inspectStorageControl(f.home);
  assert.equal(cli.roots[0].pressure.volume.reservedBytes, a.pressure[0].volume.reservedBytes);
  assert.deepEqual(cli.roots[0].pressure.volume.thresholds, a.pressure[0].volume.thresholds);
  ledger.settle(held.token, { actualBytes: 0 }); ledger.settle(other.token, { actualBytes: 0 });
});

test('persisted blocked volume clears only on write admission and oversized requests do not latch it', async t => {
  const f = await fixture(t), { ledger, rootId } = f, root = ledger.root(rootId);
  const original = ledger.volume.bind(ledger);
  ledger.volume = async () => ({ device: root.device, availableBytes: MiB, measuredAt: new Date().toISOString() });
  const blocked = await ledger.reserve(rootId, { operationId: 'blocked', bytes: 1, policy });
  assert.equal(blocked.rejection.volume, 'blocked');
  ledger.volume = async () => ({ device: root.device, availableBytes: 5 * MiB, measuredAt: new Date().toISOString() });
  assert.equal(ledger.assess(root, {}, 0, 0, policy, await ledger.volume()).recovery.conditions[0].shortfall, MiB);
  ledger.volume = async () => ({ device: root.device, availableBytes: 8 * MiB, measuredAt: new Date().toISOString() });
  assert.equal(ledger.assess(root, {}, 0, 0, policy, await ledger.volume()).state, 'normal');
  assert.equal(ledger.db.prepare('SELECT state FROM volumes').get().state, 'blocked');
  const recovered = await ledger.reserve(rootId, { operationId: 'recovered', bytes: 1, policy });
  assert.equal(recovered.status, 'held'); ledger.settle(recovered.token, { actualBytes: 0 });
  const oversized = await ledger.reserve(rootId, { operationId: 'oversized', bytes: 8 * MiB, policy });
  assert.equal(oversized.rejection.volume, 'blocked');
  assert.equal(ledger.db.prepare('SELECT state FROM volumes').get().state, 'normal');
  ledger.volume = original;
});

test('read-only account CLI uses the same projection and does not enroll unrelated roots', async t => {
  const f = await fixture(t);
  const otherPath = join(f.base, 'unrelated-private-root'); await mkdir(otherPath);
  await f.ledger.registerRoot(otherPath, { instanceId: 'other-instance', policy });
  const result = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `import {storageCommand} from './apps/server/dist/cli/storage.js';await storageCommand(process.argv.slice(1));`, 'status', '--home', f.home, '--account', 'a'], { windowsHide: true, cwd: fileURLToPath(new URL('../../../', import.meta.url)) });
  const cli = JSON.parse(result.stdout), direct = await accountStorageStatus(f.home, 'a');
  assert.equal(cli.pressure.length, 1); assert.deepEqual(cli.budget, direct.budget);
  assert.deepEqual(cli.pressure[0].checks, direct.pressure[0].checks);
  assert.ok(!result.stdout.includes('unrelated-private-root'));
  assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM operations').get().n, 0);
  const inspected=await promisify(execFile)(process.execPath,['scripts/zelos.mjs','storage','inspect','--home',f.home],{windowsHide:true,cwd:fileURLToPath(new URL('../../../',import.meta.url))});
  const summary=JSON.parse(inspected.stdout).governance;
  assert.equal(summary.status,'ready');assert.equal(summary.roots.length,1);assert.ok(summary.roots[0].metrics.counters.measurements>=1);
  assert.equal(summary.roots[0].metrics.counters.admissionChecks,0);
  assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM operations').get().n,0);
});

test('real write, retained original, rejected capacity, online collection and re-admission form a small closed loop', async t => {
  const f = await fixture(t), { ledger, rootId, home } = f;
  const original = Buffer.from('retained original'), hash = bytes => createHash('sha256').update(bytes).digest('hex');
  await writeFile(join(home, 'original'), original);
  const pending = await reserveStorageWrite(home, { bytes: 700000, files: 1, scope: { ownerId: 'a' }, measurements: [{ scope: { ownerId: 'a' }, relativePath: 'a' }] });
  await writeFile(join(home, 'a/cache'), Buffer.alloc(700000, 7));
  await pending.finish({ actualBytes: 700000, actualFiles: 1 });
  await assert.rejects(reserveStorageWrite(home, { bytes: 400000, files: 1, scope: { ownerId: 'a' } }), error => error.code === 'STORAGE_BUDGET_EXCEEDED' && error.details.pressure.recovery.conditions[0].shortfall === 1100000 - MiB);
  const resources = new StorageResources(ledger), area = await resources.registerArea(rootId, 'a', ['preview']);
  await resources.register(area, 'cache', { category: 'preview', scope: { ownerId: 'a' }, lastUsedAt: Date.now() - 50 * 86400000 });
  const collected = await inspectStorageControl(home, { collect: true, dryRun: false, maxDurationMs: 3000 });
  assert.equal(collected.roots[0].collection.items.find(item => item.status === 'deleted').unlinkedBytes, 700000);
  assert.ok(Number.isSafeInteger(collected.roots[0].postCollection.availableBytesChange));
  assert.equal(collected.roots[0].postCollection.hostVhdxReclaimedBytes, null);
  await ledger.measure(rootId, [{ scope: { ownerId: 'a' }, relativePath: 'a' }]);
  const next = await reserveStorageWrite(home, { bytes: 400000, files: 1, scope: { ownerId: 'a' } });
  await writeFile(join(home, 'a/result'), Buffer.from('published result'));
  await next.finish({ actualBytes: 16, actualFiles: 1 });
  assert.equal(hash(await readFile(join(home, 'original'))), hash(original));
  assert.equal(await readFile(join(home, 'a/result'), 'utf8'), 'published result');
  assert.equal(ledger.status(rootId).activeOperations, 0);
  assert.equal((await accountStorageStatus(home, 'a')).usage.reservedBytes, 0);
  assert.ok((await statfs(home)).bavail > 0);
});
