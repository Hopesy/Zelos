const storageFailureCodes = new Set(['STORAGE_BUDGET_EXCEEDED', 'STORAGE_DISK_FULL', 'STORAGE_QUOTA_EXCEEDED', 'STORAGE_FILE_LIMIT', 'STORAGE_CONTROL_PRESSURE', 'STORAGE_WRITE_LIMIT']);
const reasonNames = new Set(['volume-reserve', 'recovery-threshold', 'volume-warning', 'volume-unavailable-or-stale', 'inventory-incomplete', 'reservation-ledger-not-connected', 'reservation-growth-exceeded', 'instance-budget', 'ENOSPC', 'EDQUOT', 'EFBIG', 'SQLITE_FULL', 'POSTGRES_DISK_FULL']);
const reason = value => typeof value === 'string' && (reasonNames.has(value) || storageFailureCodes.has(value) || /^(instance|account|workspace|task)-(bytes|files)-(budget|measurement)$/.test(value));

/** Fixed-shape device receipt metadata. The wire may contain arbitrary objects;
 * copy only known reasons and finite scalar conditions, never paths or messages. */
export function storageFailure(error, { effectsPossible = false } = {}) {
  const uncertain = effectsPossible || error?.code === 'EXECUTION_UNCERTAIN';
  const code = error?.code === 'EXECUTION_UNCERTAIN' ? error?.storage?.code : error?.code;
  if (!storageFailureCodes.has(code)) return undefined;
  const detail = error?.details || error?.storage || {};
  const rawReasons = Array.isArray(detail.reasons) ? detail.reasons : [detail.reason || code];
  const rawConditions = detail.pressure?.recovery?.conditions || detail.conditions;
  const conditions = [];
  for (const raw of (Array.isArray(rawConditions) ? rawConditions.slice(0, 16) : [])) {
    if (!raw || !reason(raw.reason) || !['volume', 'instance', 'account', 'workspace', 'task'].includes(raw.scope) ||
        !['refresh-volume', 'refresh-usage', 'release-space', 'release-or-adjust-budget', 'contact-operator'].includes(raw.action)) continue;
    const item = { reason: raw.reason, scope: raw.scope, action: raw.action };
    if (['bytes', 'files'].includes(raw.unit)) item.unit = raw.unit;
    if(raw.scope==='instance')item.action='contact-operator';
    else for (const key of ['required', 'available', 'shortfall', 'limit', 'projected']) if (Number.isSafeInteger(raw[key]) && raw[key] >= 0) item[key] = raw[key];
    conditions.push(item);
  }
  return { version: 1, code, reasons: [...new Set(rawReasons.filter(reason))].slice(0, 16), conditions,
    automaticRetry: false, retry: uncertain ? 'verify-effects-before-retry' : 'recheck-capacity' };
}

/** Safe transport details; native errors and paths remain only in the local cause. */
export class StorageWriteError extends Error {
  constructor(code, message, details = {}, cause) {
    super(message, { cause }); this.code = code; this.details = details; this.retryable = true;
  }
}

export function storageWriteError(error) {
  if (error instanceof StorageWriteError) return error;
  const reason = error?.code === 'ERR_SQLITE_ERROR' && Number.isInteger(error.errcode) && (error.errcode & 255) === 13
    ? 'SQLITE_FULL' : error?.code === '53100' ? 'POSTGRES_DISK_FULL' : error?.code;
  const code = { ENOSPC: 'STORAGE_DISK_FULL', SQLITE_FULL: 'STORAGE_DISK_FULL', POSTGRES_DISK_FULL: 'STORAGE_DISK_FULL', EDQUOT: 'STORAGE_QUOTA_EXCEEDED', EFBIG: 'STORAGE_FILE_LIMIT' }[reason];
  return code ? new StorageWriteError(code, '存储写入额度已耗尽，请释放空间或调整存储预算后重试',
    { reason, recovery: 'release-space-or-adjust-budget' }, error) : error;
}

/** Only typed storage failures cross the local broker as public storage errors. */
export function storageErrorFromWire(error) {
  return error?.storageWrite === true && storageFailureCodes.has(error.code)
    ? new StorageWriteError(error.code, error.message, error.details) : Object.assign(Error(error.message), error);
}
