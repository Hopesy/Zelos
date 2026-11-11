const MiB = 1024 * 1024;
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const storageBudgetDefaults = Object.freeze({
  version: 1,
  volume: Object.freeze({ reserveMiB: 2048, warningMiB: 4096, resumeMiB: 6144 }),
  limits: Object.freeze({ instanceMiB: null, accountMiB: null, workspaceMiB: 512, taskMiB: 512, instanceFiles: null, accountFiles: null, workspaceFiles: null, taskFiles: null, browserProfileMiB: 256, browserProfileFiles: 20000 }),
  maxMeasurementAgeMs: 30000,
  streamChunkMiB: 16,
  requirements: Object.freeze({ hardBytes: false, hardFiles: false }),
});

function keys(value, allowed, path) {
  if (!plain(value) || Object.keys(value).some(key => !allowed.includes(key))) throw Error(`${path} 的配置字段无效`);
}
function positive(value, path, nullable = false, maximum = Number.MAX_SAFE_INTEGER) {
  if (nullable && value === null) return;
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw Error(`${path} 应为安全范围内的正整数${nullable ? '或 null' : ''}`);
}

/** Configuration only. Existing cache retention remains owned by storage.cleanup. */
export function resolveStorageBudget(settings = {}, { ownerId } = {}) {
  if (!plain(settings)) throw Error('settings.json 应为对象');
  if (settings.storage !== undefined && !plain(settings.storage)) throw Error('storage 应为对象');
  const configured = settings.storage?.budget;
  const raw = configured === undefined ? {} : configured;
  keys(raw, ['version', 'volume', 'limits', 'maxMeasurementAgeMs', 'streamChunkMiB', 'accounts', 'requirements'], 'storage.budget');
  if (raw.version !== undefined && raw.version !== 1) throw Error('storage.budget.version 应为 1');
  if (raw.volume !== undefined) keys(raw.volume, Object.keys(storageBudgetDefaults.volume), 'storage.budget.volume');
  if (raw.limits !== undefined) keys(raw.limits, Object.keys(storageBudgetDefaults.limits), 'storage.budget.limits');
  for (const [key, number] of Object.entries(raw.limits || {})) positive(number, `storage.budget.limits.${key}`, true, key.endsWith('MiB') ? Math.floor(Number.MAX_SAFE_INTEGER / MiB) : Number.MAX_SAFE_INTEGER);
  const accountKeys = ['accountMiB', 'workspaceMiB', 'taskMiB', 'accountFiles', 'workspaceFiles', 'taskFiles', 'browserProfileMiB', 'browserProfileFiles'];
  if (raw.accounts !== undefined) {
    if (!plain(raw.accounts) || Object.keys(raw.accounts).length > 10000) throw Error('storage.budget.accounts 配置无效');
    for (const [id, limits] of Object.entries(raw.accounts)) {
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id) || ['__proto__', 'constructor', 'prototype'].includes(id)) throw Error('storage.budget.accounts 账号标识无效');
      keys(limits, accountKeys, 'storage.budget.accounts');
      for (const [key, number] of Object.entries(limits)) positive(number, `storage.budget.accounts.${key}`, true, key.endsWith('MiB') ? Math.floor(Number.MAX_SAFE_INTEGER / MiB) : Number.MAX_SAFE_INTEGER);
    }
  }
  const account = ownerId && Object.hasOwn(raw.accounts || {}, ownerId) ? raw.accounts[ownerId] : {};
  if (raw.requirements !== undefined) keys(raw.requirements, ['hardBytes', 'hardFiles'], 'storage.budget.requirements');
  const value = { version: 1, volume: { ...storageBudgetDefaults.volume, ...raw.volume },
    limits: { ...storageBudgetDefaults.limits, ...raw.limits, ...account },
    maxMeasurementAgeMs: raw.maxMeasurementAgeMs === undefined ? storageBudgetDefaults.maxMeasurementAgeMs : raw.maxMeasurementAgeMs,
    streamChunkMiB: raw.streamChunkMiB === undefined ? storageBudgetDefaults.streamChunkMiB : raw.streamChunkMiB,
    requirements: { ...storageBudgetDefaults.requirements, ...raw.requirements } };
  for (const [key, number] of Object.entries(value.volume)) positive(number, `storage.budget.volume.${key}`, false, Math.floor(Number.MAX_SAFE_INTEGER / MiB));
  for (const [key, number] of Object.entries(value.limits)) positive(number, `storage.budget.limits.${key}`, true, key.endsWith('MiB') ? Math.floor(Number.MAX_SAFE_INTEGER / MiB) : Number.MAX_SAFE_INTEGER);
  positive(value.maxMeasurementAgeMs, 'storage.budget.maxMeasurementAgeMs');
  positive(value.streamChunkMiB, 'storage.budget.streamChunkMiB', false, Math.floor(Number.MAX_SAFE_INTEGER / MiB));
  for (const number of Object.values(value.requirements)) if (typeof number !== 'boolean') throw Error('storage.budget.requirements 应为布尔值');
  if (!(value.volume.reserveMiB < value.volume.warningMiB && value.volume.warningMiB < value.volume.resumeMiB)) throw Error('磁盘阈值应满足 reserveMiB < warningMiB < resumeMiB');
  return { ...value, source: configured === undefined ? 'defaults' : 'settings.storage.budget',
    ownerId: ownerId || null, limitSources: Object.fromEntries(Object.keys(value.limits).map(key => [key, Object.hasOwn(account, key) ? 'account' : Object.hasOwn(raw.limits || {}, key) ? 'instance' : 'default'])),
    compatibility: { workspaceLimit: raw.limits?.workspaceMiB === undefined && account.workspaceMiB === undefined ? 'existing-512-MiB-policy' : 'configured', cleanup: 'storage.cleanup-unchanged' } };
}

/** Snapshot usage plus outstanding reservations; the registry supplies complete, fresh scope measurements. */
export function evaluateStorageScopes(policy, scopes, { requestBytes = 0, requestFiles = 0, now = Date.now() } = {}) {
  const checks = [], reasons = [];
  for (const value of [requestBytes, requestFiles, now]) if (!Number.isSafeInteger(value) || value < 0) throw Error('范围预算参数无效');
  for (const name of ['instance', 'account', 'workspace', 'task']) {
    const scope = scopes[name];
    for (const [unit, key, multiplier] of [['bytes', `${name}MiB`, MiB], ['files', `${name}Files`, 1]]) {
      const limit = policy.limits[key];
      if (limit === null) continue;
      // An absent owner/workspace/task is an explicit shared host operation.
      if (!scope && name !== 'instance') continue;
      const age = now - Date.parse(scope?.measuredAt);
      const used = scope?.[unit], reserved = scope?.[unit === 'bytes' ? 'reservedBytes' : 'reservedFiles'];
      const request = unit === 'bytes' ? requestBytes : requestFiles;
      const complete = scope?.status === 'complete' && Number.isFinite(age) && age >= 0 && age <= policy.maxMeasurementAgeMs &&
        Number.isSafeInteger(used) && used >= 0 && Number.isSafeInteger(reserved) && reserved >= 0;
      if (!complete) { reasons.push(`${name}-${unit}-measurement`); checks.push({ scope: name, unit, state: 'unknown' }); continue; }
      const projected = used + reserved + request;
      if (!Number.isSafeInteger(projected)) throw Error('范围预算合计超过安全整数范围');
      const exceeded = projected > limit * multiplier;
      if (exceeded) reasons.push(`${name}-${unit}-budget`);
      checks.push({ scope: name, unit, limit: limit * multiplier, used, reserved, request, projected, state: exceeded ? 'blocked' : 'normal' });
    }
  }
  return { admission: reasons.length ? 'refuse' : 'eligible', reasons, checks };
}

/** Sum simultaneously resident copies, with existing versions already charged to measured usage. */
export function estimateStorageFootprint(components, policy = storageBudgetDefaults) {
  if (!Array.isArray(components) || components.length > 100000) throw Error('存储操作组成无效');
  const seen = new Map(); let existingBytes = 0, additionalBytes = 0, additionalFiles = 0, unknown = false;
  for (const item of components) {
    if (!plain(item) || typeof item.key !== 'string' || !item.key || item.key.length > 1000 || typeof item.present !== 'boolean' ||
      !Number.isSafeInteger(item.files) || item.files < 0 || item.bytes !== null && (!Number.isSafeInteger(item.bytes) || item.bytes < 0)) throw Error('存储操作组成字段无效');
    if (item.present && item.bytes === null) throw Error('已有资源需提供实际用量');
    const prior = seen.get(item.key);
    if (prior) { if (prior.bytes !== item.bytes || prior.files !== item.files || prior.present !== item.present) throw Error('同一物理资源用量冲突'); continue; }
    seen.set(item.key, item);
    const bytes = item.bytes === null ? policy.streamChunkMiB * MiB : item.bytes;
    unknown ||= item.bytes === null;
    if (item.present) existingBytes += bytes;
    else { additionalBytes += bytes; additionalFiles += item.files; }
    if (![existingBytes, additionalBytes, additionalFiles, existingBytes + additionalBytes].every(Number.isSafeInteger)) throw Error('操作峰值超过安全整数范围');
  }
  return { existingBytes, additionalBytes, additionalFiles, peakBytes: existingBytes + additionalBytes,
    unknownLength: unknown, extendBeforeWrite: unknown, chunkBytes: policy.streamChunkMiB * MiB };
}

export function assertStorageRequirements(policy, capabilities) {
  const missing = ['hardBytes', 'hardFiles'].filter(key => policy.requirements[key] && capabilities?.[key]?.verified !== true);
  if (missing.length) throw Object.assign(Error('当前存储后端尚未验证所要求的硬配额：' + missing.join(', ')), { code: 'STORAGE_CAPABILITY_REQUIRED', missing });
}

/** The caller supplies authoritative usage/reservations; inspection deliberately has no live reservation ledger. */
export function evaluateStorageBudget(policy, { volume, scanStatus, bytes, reservedBytes = null, requestBytes = 0, previousState = 'normal', now = Date.now() }) {
  for (const [key, value] of Object.entries({ bytes, requestBytes, ...(reservedBytes === null ? {} : { reservedBytes }) })) {
    if (!Number.isSafeInteger(value) || value < 0) throw Error(`${key} 应为非负安全整数`);
  }
  if (!['normal', 'warning', 'blocked', 'unknown'].includes(previousState)) throw Error('预算前态无效');
  if (!Number.isSafeInteger(now) || now < 0) throw Error('测量时间应为非负安全整数');
  const committedBytes = bytes + (reservedBytes ?? 0) + requestBytes;
  if (!Number.isSafeInteger(committedBytes)) throw Error('预算合计超过安全整数范围');
  const reasons = [], measuredAt = Date.parse(volume?.measuredAt), age = now - measuredAt;
  const volumeKnown = Number.isSafeInteger(volume?.availableBytes) && volume.availableBytes >= 0 && Number.isFinite(age) && age >= 0 && age <= policy.maxMeasurementAgeMs;
  if (!volumeKnown) reasons.push('volume-unavailable-or-stale');
  if (scanStatus !== 'complete') reasons.push('inventory-incomplete');
  if (reservedBytes === null) reasons.push('reservation-ledger-not-connected');
  const observedRemainingBytes = volumeKnown ? volume.availableBytes - (reservedBytes ?? 0) - requestBytes : null;
  const reserve = policy.volume.reserveMiB * MiB, warning = policy.volume.warningMiB * MiB, resume = policy.volume.resumeMiB * MiB;
  let state = !volumeKnown || scanStatus !== 'complete' ? 'unknown' : 'normal';
  if (state !== 'unknown') {
    if (observedRemainingBytes < reserve) { state = 'blocked'; reasons.push('volume-reserve'); }
    else if (previousState === 'blocked' && observedRemainingBytes < resume) { state = 'blocked'; reasons.push('recovery-threshold'); }
    else if (observedRemainingBytes < warning) { state = 'warning'; reasons.push('volume-warning'); }
    const limit = policy.limits.instanceMiB;
    if (limit !== null && committedBytes > limit * MiB) { state = 'blocked'; reasons.push('instance-budget'); }
  }
  const availableToReserveBytes = reservedBytes === null || state === 'unknown' ? null
    : state === 'blocked' ? 0 : Math.max(0, Math.min(observedRemainingBytes - reserve,
      policy.limits.instanceMiB === null ? Number.MAX_SAFE_INTEGER : policy.limits.instanceMiB * MiB - committedBytes));
  return { state, mode: 'assessment-only', policy, measurementAgeMs: Number.isFinite(age) ? age : null,
    observedRemainingBytes, reservedBytes, requestBytes,
    availableToReserveBytes,
    reasons, admission: reservedBytes === null ? 'awaiting-reservation-ledger' : state === 'unknown' || state === 'blocked' ? 'refuse' : 'eligible',
    scopeUsage: 'account-workspace-task-ledger-required' };
}
