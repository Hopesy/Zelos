import { openSync, closeSync, lstatSync, fstatSync, readSync, writeSync, ftruncateSync, fsyncSync, realpathSync, statfsSync } from 'node:fs';
import { dirname, resolve, parse, relative, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import lockfile from 'proper-lockfile';
import { StorageWriteError, storageWriteError } from './storage-errors.mjs';
import { storageBudgetDefaults } from './storage-budget.mjs';

export const emergencyReserveBytes = 1024 * 1024;
const headerBytes = 4096, magic = Buffer.from('ZELOS-CONTROL-RESERVE-1\n');
const unsafe = () => Object.assign(Error('控制空间文件身份或目录已变化'), { code: 'STORAGE_UNSAFE_PATH' });
const same = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
function directory(path) {
  let current = parse(path).root;
  for (const part of relative(current, path).split(/[\\/]/).filter(Boolean)) {
    current = join(current, part); const info = lstatSync(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw unsafe();
  }
  if (!same(realpathSync(path), path)) throw unsafe();
}
function info(path) {
  try { const value = lstatSync(path); if (!value.isFile() || value.isSymbolicLink() || value.nlink !== 1) throw unsafe(); return value; }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

/** Small, host-owned, same-volume control reserve. Cross-process operations use
 * the existing lock library; pressure handling is best effort and never hides
 * the initiating failure. Query/cleanup paths do not require a ready reserve. */
export class StorageEmergencyReserve {
  constructor(file, { resumeBytes = storageBudgetDefaults.volume.resumeMiB * 1024 ** 2, cooldownMs = 60000 } = {}) {
    this.file = resolve(file); this.resumeBytes = resumeBytes; this.cooldownMs = cooldownMs;
  }
  status() {
    directory(dirname(this.file)); const value = info(this.file);
    if (!value) return { state: 'missing', reservedBytes: 0, targetBytes: emergencyReserveBytes };
    return this.withFile(fd => {
      const bytes = fstatSync(fd).size;
      return { state: bytes === emergencyReserveBytes ? 'ready' : 'pressure', reservedBytes: Math.max(0, bytes - headerBytes),
        targetBytes: emergencyReserveBytes, changedAt: new Date(value.mtimeMs).toISOString() };
    }, false, true);
  }
  withFile(run, create = false, readOnly = false) {
    directory(dirname(this.file)); const before = info(this.file);
    if (!before && !create) throw unsafe();
    const fd = openSync(this.file, before ? readOnly ? 'r' : 'r+' : 'wx', 0o600);
    try {
      const opened = fstatSync(fd), current = info(this.file);
      if (!current || current.dev !== opened.dev || current.ino !== opened.ino || opened.nlink !== 1 ||
        before && (before.dev !== opened.dev || before.ino !== opened.ino)) throw unsafe();
      if (!before) { const header = Buffer.alloc(headerBytes); magic.copy(header); this.write(fd, header, 0); fsyncSync(fd); }
      else {
        const header = Buffer.alloc(magic.length);
        if (readSync(fd, header, 0, header.length, 0) !== header.length || !header.equals(magic) || opened.size > emergencyReserveBytes) throw unsafe();
      }
      return run(fd, !before);
    } finally { closeSync(fd); }
  }
  write(fd, bytes, offset) {
    let written = 0;
    while (written < bytes.length) {
      const count = writeSync(fd, bytes, written, bytes.length - written, offset + written);
      if (!count) throw Object.assign(Error('控制空间写入未完成'), { code: 'EIO' });
      written += count;
    }
  }
  locked(run) {
    directory(dirname(this.file));
    const path = this.file + '.lock';
    try { const lock = lstatSync(path); if (!lock.isDirectory() || lock.isSymbolicLink()) throw unsafe(); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    let release;
    try { release = lockfile.lockSync(this.file, { realpath: false, stale: 30000, retries: 0 }); }
    catch (error) { if (error.code === 'ELOCKED') return false; throw error; }
    try { return run(); } finally { release(); }
  }
  prepare() {
    if (this.status().state === 'ready') return this.status();
    this.locked(() => this.withFile((fd, fresh) => {
      const value = fstatSync(fd);
      if (value.size === emergencyReserveBytes) return;
      // Fresh files can be filled immediately; released/partial reserves use
      // their persisted mtime to retain the cooldown across process restarts.
      if (!fresh && this.cooldownMs > 0 && Date.now() - value.mtimeMs < this.cooldownMs) return;
      const volume = statfsSync(dirname(this.file), { bigint: true });
      if (volume.bavail * volume.bsize < BigInt(this.resumeBytes + emergencyReserveBytes)) return;
      try {
        const block = randomBytes(64 * 1024);
        for (let offset = headerBytes; offset < emergencyReserveBytes; offset += block.length)
          this.write(fd, block.subarray(0, Math.min(block.length, emergencyReserveBytes - offset)), offset);
        fsyncSync(fd);
      } catch (error) { try { ftruncateSync(fd, headerBytes); fsyncSync(fd); } catch {} throw error; }
    }, true));
    return this.status();
  }
  initialize() {
    return this.prepare();
  }
  maintain() {
    if (Date.now() < (this.nextMaintenance || 0)) return;
    this.nextMaintenance = Date.now() + 60000;
    try { this.prepare(); } catch { /* Reads and control transactions remain available. */ }
  }
  assertReady() {
    let status;
    try { status = this.prepare(); } catch (error) { throw this.handle(error); }
    if (status.state !== 'ready') throw new StorageWriteError('STORAGE_CONTROL_PRESSURE', '控制空间正在恢复，请释放磁盘空间后重试',
      { reason: 'control-reserve-pressure', recovery: 'release-space-and-wait-for-control-reserve', ...status });
  }
  handle(error) {
    const normalized = storageWriteError(error);
    if (!(normalized instanceof StorageWriteError) || !['STORAGE_DISK_FULL', 'STORAGE_QUOTA_EXCEEDED', 'STORAGE_FILE_LIMIT'].includes(normalized.code)) return normalized;
    let released = false;
    try {
      released = this.locked(() => this.withFile(fd => { ftruncateSync(fd, headerBytes); fsyncSync(fd); return true; }));
    } catch { /* Keep the original failure even if the reserve is unavailable. */ }
    return new StorageWriteError(normalized.code, normalized.message, { ...normalized.details, controlReserveReleased: released }, normalized.cause || normalized);
  }
}
