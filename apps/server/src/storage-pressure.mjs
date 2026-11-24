import { evaluateStorageBudget, evaluateStorageScopes } from './storage-budget.mjs';

const MiB = 1024 * 1024;

/** A read-only forecast. Admission still reserves under the coordinator's write lock. */
export function assessStoragePressure(policy, { volume, reservedBytes, previousState = 'normal', scopes = {}, requestBytes = 0, requestFiles = 0, now = Date.now() }) {
  const volumePolicy = { ...policy, limits: { ...policy.limits, instanceMiB: null } };
  const input = { volume, scanStatus: 'complete', bytes: 0, reservedBytes, previousState, now };
  const observed = evaluateStorageBudget(volumePolicy, input);
  const decision = evaluateStorageBudget(volumePolicy, { ...input, requestBytes });
  const scopeDecision = evaluateStorageScopes(policy, scopes, { requestBytes, requestFiles, now });
  const reasons = [...decision.reasons, ...scopeDecision.reasons];
  const conditions = [];
  if (decision.state === 'unknown') conditions.push({ reason: 'volume-unavailable-or-stale', action: 'refresh-volume', scope: 'volume' });
  if (decision.reasons.some(reason => reason === 'volume-reserve' || reason === 'recovery-threshold')) {
    const threshold = (observed.state === 'blocked' ? policy.volume.resumeMiB : policy.volume.reserveMiB) * MiB;
    const required = reservedBytes + requestBytes + threshold;
    conditions.push({ reason: decision.reasons.includes('recovery-threshold') ? 'recovery-threshold' : 'volume-reserve', action: 'release-space', scope: 'volume', unit: 'bytes', required, available: volume.availableBytes, shortfall: Math.max(0, required - volume.availableBytes) });
  }
  for (const check of scopeDecision.checks) {
    if (check.state === 'unknown') conditions.push({ reason: `${check.scope}-${check.unit}-measurement`, action: 'refresh-usage', scope: check.scope, unit: check.unit });
    if (check.state === 'blocked') conditions.push({ reason: `${check.scope}-${check.unit}-budget`, action: 'release-or-adjust-budget', scope: check.scope, unit: check.unit, limit: check.limit, projected: check.projected, shortfall: check.projected - check.limit });
  }
  const refused = decision.admission === 'refuse' || scopeDecision.admission === 'refuse';
  const unknown = decision.state === 'unknown' || scopeDecision.checks.some(check => check.state === 'unknown');
  return {
    state: unknown ? 'unknown' : refused ? 'blocked' : decision.state,
    admission: refused ? 'refuse' : 'eligible',
    mode: 'snapshot-not-reservation', reasons, observedVolumeState: observed.state,
    volume: { state: decision.state, availableBytes: volume?.availableBytes ?? null, reservedBytes,
      remainingBytes: decision.observedRemainingBytes, availableToReserveBytes: decision.availableToReserveBytes,
      measuredAt: volume?.measuredAt ?? null, source: 'filesystem-statfs-bavail',
      thresholds: { reserveBytes: policy.volume.reserveMiB * MiB, warningBytes: policy.volume.warningMiB * MiB, resumeBytes: policy.volume.resumeMiB * MiB } },
    checks: scopeDecision.checks,
    recovery: { automaticRetry: false, recheckBeforeWrite: true, conditions },
  };
}

/** The account receives its own quotas and aggregate host pressure, never another scope's usage. */
export function publicStoragePressure(assessment) {
  const { observedVolumeState, checks, ...value } = assessment;
  return { ...value, checks: checks.filter(check => check.scope !== 'instance'),
    recovery: { ...value.recovery, conditions: value.recovery.conditions.map(condition => condition.scope === 'instance'
      ? { reason: condition.reason, action: 'contact-operator', scope: 'instance', unit: condition.unit }
      : condition) } };
}
