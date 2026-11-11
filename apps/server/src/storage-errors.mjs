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
  return error?.storageWrite === true && ['STORAGE_DISK_FULL', 'STORAGE_QUOTA_EXCEEDED', 'STORAGE_FILE_LIMIT'].includes(error.code)
    ? new StorageWriteError(error.code, error.message, error.details) : Object.assign(Error(error.message), error);
}
