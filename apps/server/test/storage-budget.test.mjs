import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveStorageBudget, evaluateStorageBudget, evaluateStorageScopes, estimateStorageFootprint, assertStorageRequirements } from '../src/storage-budget.mjs';
import { resolveStorageRetention, evaluateStorageRetention, resolveCleanupPolicy } from '../src/storage-retention.mjs';

const MiB = 1024 * 1024, now = Date.parse('2026-11-08T00:00:00Z');
const policy = resolveStorageBudget({ storage: { budget: { volume: { reserveMiB: 2, warningMiB: 4, resumeMiB: 6 } } } });
const measure = (availableMiB, extra = {}) => ({
  volume: { availableBytes: availableMiB * MiB, measuredAt: new Date(now).toISOString() },
  scanStatus: 'complete', bytes: 0, reservedBytes: 0, now, ...extra,
});

test('budget defaults preserve workspace policy and inherit explicit overrides without mutating settings', () => {
  const defaults = resolveStorageBudget();
  assert.deepEqual(defaults.volume, { reserveMiB: 2048, warningMiB: 4096, resumeMiB: 6144 });
  assert.deepEqual(defaults.limits, { instanceMiB: null, accountMiB: null, workspaceMiB: 512, taskMiB: 512, instanceFiles: null, accountFiles: null, workspaceFiles: null, taskFiles: null, browserProfileMiB:256, browserProfileFiles:20000 });
  assert.equal(defaults.source, 'defaults');
  const settings = { storage: { cleanup: { cacheDays: 9 }, budget: { limits: { accountMiB: 100, taskMiB: null, taskFiles: 4000 } } }, desktop: {} };
  const before = structuredClone(settings), resolved = resolveStorageBudget(settings);
  assert.equal(resolved.source, 'settings.storage.budget');
  assert.equal(resolved.limits.accountMiB, 100); assert.equal(resolved.limits.workspaceMiB, 512);
  assert.equal(resolved.limits.taskMiB, null); assert.equal(resolved.limits.taskFiles, 4000);
  assert.equal(resolved.compatibility.cleanup, 'storage.cleanup-unchanged');
  assert.deepEqual(settings, before);
  resolved.volume.reserveMiB = 1;
  assert.equal(resolveStorageBudget().volume.reserveMiB, 2048);
});

test('budget configuration rejects ambiguous, misspelled and unsafe values', () => {
  for (const settings of [null, [], { storage: null }, { storage: [] }]) assert.throws(() => resolveStorageBudget(settings));
  const invalid = [null, [], { unknown: 1 }, { version: 2 }, { volume: null }, { limits: [] },
    { maxMeasurementAgeMs: null }, { maxMeasurementAgeMs: 0 }, { maxMeasurementAgeMs: 1.5 },
    { volume: { reserveMiB: '2' } }, { volume: { reserveMiB: 0 } }, { volume: { reserveMiB: Infinity } },
    { volume: { reserveMiB: 4096 } }, { volume: { warningMiB: 6144 } }, { volume: { resumedMiB: 7 } },
    { limits: { instanceMiB: -1 } }, { limits: { taskFiles: 1.1 } }, { limits: { workspaceMiB: Number.MAX_SAFE_INTEGER } }];
  for (const budget of invalid) assert.throws(() => resolveStorageBudget({ storage: { budget } }), JSON.stringify(budget));
});

test('volume warnings, refusal and recovery hysteresis have exact thresholds', () => {
  const evaluate = (free, extra) => evaluateStorageBudget(policy, measure(free, extra));
  assert.equal(evaluate(1).state, 'blocked'); assert.equal(evaluate(1).admission, 'refuse');
  assert.equal(evaluate(2).state, 'warning'); assert.equal(evaluate(4).state, 'normal');
  const waiting = evaluate(5, { previousState: 'blocked' });
  assert.equal(waiting.state, 'blocked'); assert.equal(waiting.availableToReserveBytes, 0);
  assert.ok(waiting.reasons.includes('recovery-threshold'));
  assert.equal(evaluate(6, { previousState: 'blocked' }).state, 'normal');
  assert.equal(evaluate(7, { reservedBytes: MiB, requestBytes: 3 * MiB }).state, 'warning');
  assert.equal(evaluate(7, { reservedBytes: 4 * MiB, requestBytes: 2 * MiB }).state, 'blocked');
});

test('missing reservation ledger and stale or incomplete measurements retain explicit uncertainty', () => {
  const advisory = evaluateStorageBudget(policy, measure(10, { reservedBytes: null }));
  assert.equal(advisory.state, 'normal'); assert.equal(advisory.mode, 'assessment-only');
  assert.equal(advisory.admission, 'awaiting-reservation-ledger'); assert.equal(advisory.availableToReserveBytes, null);
  for (const extra of [{ scanStatus: 'partial' }, { scanStatus: 'error' }, { volume: null },
    { volume: { availableBytes: 10 * MiB, measuredAt: new Date(now - 30001).toISOString() } },
    { volume: { availableBytes: 10 * MiB, measuredAt: new Date(now + 1).toISOString() } },
    { volume: { availableBytes: -1, measuredAt: new Date(now).toISOString() } }]) {
    const unknown = evaluateStorageBudget(policy, measure(10, extra));
    assert.equal(unknown.state, 'unknown'); assert.equal(unknown.admission, 'refuse');
    assert.equal(unknown.availableToReserveBytes, null);
  }
  assert.equal(evaluateStorageBudget(policy, measure(10, { now: now + 30000 })).state, 'normal');
});

test('instance capacity accounts for usage, reservations and request exactly once', () => {
  const limited = resolveStorageBudget({ storage: { budget: { volume: policy.volume, limits: { instanceMiB: 10 } } } });
  const usage = { bytes: 5 * MiB, reservedBytes: 2 * MiB, requestBytes: 3 * MiB };
  const exact = evaluateStorageBudget(limited, measure(100, usage));
  assert.equal(exact.state, 'normal'); assert.equal(exact.availableToReserveBytes, 0);
  const exceeded = evaluateStorageBudget(limited, measure(100, { ...usage, requestBytes: 3 * MiB + 1 }));
  assert.equal(exceeded.state, 'blocked'); assert.ok(exceeded.reasons.includes('instance-budget'));
  const spare = evaluateStorageBudget(limited, measure(100, { ...usage, requestBytes: 2 * MiB }));
  assert.equal(spare.availableToReserveBytes, MiB);
});

test('invalid usage and aggregate overflow fail before admission', () => {
  for (const extra of [{ bytes: -1 }, { reservedBytes: 1.5 }, { requestBytes: Infinity },
    { bytes: Number.MAX_SAFE_INTEGER, requestBytes: 1 },
    { reservedBytes: Number.MAX_SAFE_INTEGER, requestBytes: 1 }, { now: NaN }, { previousState: 'allowed' }]) {
    assert.throws(() => evaluateStorageBudget(policy, measure(10, extra)));
  }
});

test('administrative account overrides are isolated and every configured account is validated', () => {
  const settings = { storage: { budget: { limits: { instanceMiB: 50, accountMiB: 20 }, accounts: {
    a: { taskMiB: 2, workspaceFiles: 10 }, b: { accountMiB: 30, taskMiB: 4 },
  } } } };
  const a = resolveStorageBudget(settings, { ownerId: 'a' }), b = resolveStorageBudget(settings, { ownerId: 'b' });
  assert.equal(a.limits.instanceMiB, 50); assert.equal(a.limits.accountMiB, 20); assert.equal(a.limits.taskMiB, 2);
  assert.equal(b.limits.accountMiB, 30); assert.equal(b.limits.taskMiB, 4); assert.equal(b.limits.workspaceFiles, null);
  assert.equal(a.limitSources.taskMiB, 'account'); assert.equal(a.limitSources.accountMiB, 'instance');
  assert.equal(a.limitSources.taskFiles, 'default');
  for (const accounts of [{ a: { instanceMiB: 4 } }, { a: { taskMiB: -1 } }, { a: null }, { 'bad/id': {} }, JSON.parse('{"__proto__":{}}')]) {
    assert.throws(() => resolveStorageBudget({ storage: { budget: { accounts } } }, { ownerId: 'b' }));
  }
  settings.storage.budget.limits.taskMiB = -1;
  assert.throws(() => resolveStorageBudget(settings, { ownerId: 'a' }));
});

test('scope budgets enforce bytes and file counts with fresh complete measurements', () => {
  const scoped = resolveStorageBudget({ storage: { budget: { limits: { accountMiB: 4, taskMiB: 2, taskFiles: 10 } } } });
  const sample = { status: 'complete', measuredAt: new Date(now).toISOString(), bytes: MiB, files: 4, reservedBytes: 0, reservedFiles: 3 };
  const evaluate = (requestBytes, requestFiles, task = sample) => evaluateStorageScopes(scoped, { account: sample, task }, { now, requestBytes, requestFiles });
  assert.equal(evaluate(MiB, 3).admission, 'eligible');
  assert.ok(evaluate(MiB + 1, 3).reasons.includes('task-bytes-budget'));
  assert.ok(evaluate(0, 4).reasons.includes('task-files-budget'));
  assert.equal(evaluate(0, 0, { ...sample, status: 'partial' }).admission, 'refuse');
  assert.equal(evaluate(0, 0, { ...sample, measuredAt: new Date(now - 30001).toISOString() }).admission, 'refuse');
});

test('operation peak includes resident copies, deduplicates shared keys and reserves unknown streams in chunks', () => {
  const parts = [{ key: 'previous-version', present: true, bytes: 40, files: 3 }, { key: 'archive', present: false, bytes: 10, files: 1 },
    { key: 'expanded', present: false, bytes: 50, files: 7 }, { key: 'atomic-copy', present: false, bytes: 50, files: 7 }];
  const peak = estimateStorageFootprint([...parts, parts[1]], policy);
  assert.equal(peak.peakBytes, 150); assert.equal(peak.additionalBytes, 110); assert.equal(peak.additionalFiles, 15);
  const stream = estimateStorageFootprint([{ key: 'stream', present: false, bytes: null, files: 1 }], policy);
  assert.equal(stream.additionalBytes, 16 * MiB); assert.equal(stream.extendBeforeWrite, true);
  assert.throws(() => estimateStorageFootprint([parts[1], { ...parts[1], bytes: 11 }]));
  assert.throws(() => estimateStorageFootprint([{ key: 'a', present: false, bytes: Number.MAX_SAFE_INTEGER, files: 1 }, parts[1]]));
});

test('retention projection shares legacy defaults and protects references, recovery, durable and unknown resources', () => {
  const settings = { storage: { cleanup: { cacheDays: 9, logMaxMiB: 3 }, retention: { categories: { observation: { days: 2 } } } } };
  const retention = resolveStorageRetention(settings);
  assert.deepEqual(retention.legacyCleanup, resolveCleanupPolicy(settings.storage.cleanup));
  assert.equal(retention.categories.preview.days, 9); assert.equal(retention.categories.log.maxMiB, 3);
  assert.equal(retention.categories.observation.days, 2);
  const idle = { category: 'preview', registered: true, references: 0, leaseState: 'verified-idle', lastUsedAt: new Date(now - 10 * 86400000).toISOString() };
  assert.equal(evaluateStorageRetention(retention, idle, { now }).eligible, true);
  for (const patch of [{ registered: false }, { references: 1 }, { references: undefined }, { leaseState: 'expired' },
    { taskId: 't', taskState: 'running' }, { category: 'original' }, { category: 'deliverable' }, { category: 'unknown' },
    { offlineRequired: true }, { pinned: true }, { lastUsedAt: new Date(now).toISOString() }, { category: 'capability', newerVersions: 0 }]) {
    assert.equal(evaluateStorageRetention(retention, { ...idle, ...patch }, { now }).eligible, false, JSON.stringify(patch));
  }
  assert.throws(() => resolveStorageRetention({ storage: { retention: { categories: { original: { days: 1 } } } } }));
  assert.throws(() => resolveStorageRetention({ storage: { retention: { categories: { log: { maxFiles: -1 } } } } }));
});

test('strict quota requirements require verified backend capabilities', () => {
  const strict = resolveStorageBudget({ storage: { budget: { requirements: { hardBytes: true, hardFiles: true } } } });
  assert.throws(() => assertStorageRequirements(strict, { hardBytes: { verified: true }, hardFiles: { verified: false } }), { code: 'STORAGE_CAPABILITY_REQUIRED' });
  assert.doesNotThrow(() => assertStorageRequirements(strict, { hardBytes: { verified: true }, hardFiles: { verified: true } }));
  assert.doesNotThrow(() => assertStorageRequirements(policy, {}));
});
