import { lstat, rename, unlink, rmdir } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { safeStorageDirectory } from './storage-ledger.mjs';
import { inspectStorageResource } from './storage-resources.mjs';
import { storageEntryFingerprint } from './storage-inventory.mjs';
import { resolveStorageRetention } from './storage-retention.mjs';
import { beginStorageMaintenance } from './storage-maintenance-coordination.mjs';
import { pruneStorageHistory } from './storage-history.mjs';

const fail = (code, message) => Object.assign(Error(message), { code });
const identity = info => `${info.dev}:${info.ino}`;
const priority = ['staging', 'download', 'temporary', 'failure', 'preview', 'observation', 'capability', 'log'];
const exists = path => lstat(path, { bigint: true }).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
const inside = (base, path) => { const rel = relative(base, path); return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..\\') && !rel.startsWith('../'); };

/** Only the persisted, registered manifest is removed. Each directory must be empty at rmdir. */
async function collectResource(resources, initial, context) {
  const { ledger, db } = resources, root = ledger.root(initial.root);
  let row = initial;
  const source = resources.path(row), trash = resolve(root.path, row.trash || '');
  if (!/^\.storage-trash\/[a-f0-9]{64}-[a-f0-9-]{36}$/.test(row.trash || '') || !inside(root.path, trash)) throw fail('STORAGE_UNSAFE_RESOURCE', '回收位置与资源登记不符');
  await ledger.volume(root);
  await safeStorageDirectory(dirname(trash), { create: true });
  if (context.stopped()) return false;
  if (row.gc_stage !== 'quarantined') {
    const moved = await exists(trash);
    if (!moved) {
      const info = await inspectStorageResource(source, { collectMetadata: true, signal: context.signal, timeoutMs: context.scanMs() });
      if (info.identity !== row.identity || info.fingerprint !== row.fingerprint) throw fail('STORAGE_RESOURCE_CHANGED', '资源在回收前发生变化');
      resources.saveDeletionManifest(row.id, row.claim, info.metadataEntries);
      if (context.stopped()) return false;
      // Revalidate root and path components immediately before the atomic namespace move.
      await ledger.volume(root); await safeStorageDirectory(dirname(source));
      resources.claimed(row.id, row.claim);
      if (await exists(trash)) throw fail('STORAGE_RESOURCE_CHANGED', '回收目标已被占用');
      const current = await lstat(source, { bigint: true });
      const entry = info.metadataEntries.find(item => item.path === '');
      if (identity(current) !== row.identity || storageEntryFingerprint(current, '') !== entry.fingerprint) throw fail('STORAGE_RESOURCE_CHANGED', '资源在移动前发生变化');
      await rename(source, trash);
    } else if (row.gc_stage !== 'prepared') throw fail('STORAGE_RESOURCE_CHANGED', '发现未登记的隔离文件');
    const info = await inspectStorageResource(trash, { signal: context.signal, timeoutMs: context.scanMs() });
    const current = await lstat(trash, { bigint: true });
    resources.quarantine(row.id, row.claim, info, storageEntryFingerprint(current, ''));
    row = resources.resource(row.id);
    await context.onProgress?.({ phase: 'quarantined', resourceId: row.id });
  }
  while (!context.stopped()) {
    const entry = db.prepare('SELECT * FROM resource_gc_entries WHERE resource=? ORDER BY depth DESC,path LIMIT 1').get(row.id);
    if (!entry) { resources.deleted(row.id, row.claim); return true; }
    const path = resolve(trash, entry.path);
    if (!inside(trash, path)) throw fail('STORAGE_UNSAFE_RESOURCE', '回收清单路径超出隔离资源');
    await ledger.volume(root);
    resources.claimed(row.id, row.claim);
    const top = await exists(trash);
    if (!top) {
      // A crash after the final unlink/rmdir can leave the final database entry pending.
      if (entry.path !== '') throw fail('STORAGE_RESOURCE_CHANGED', '隔离目录在清单完成前消失');
      resources.entryDeleted(row.id, row.claim, entry.path); context.entries++; context.missingEntries++; continue;
    }
    if (top.isSymbolicLink() || identity(top) !== row.identity) throw fail('STORAGE_RESOURCE_CHANGED', '隔离资源身份已变化');
    await safeStorageDirectory(dirname(path));
    const current = await exists(path);
    if (current) {
      if (current.isSymbolicLink() || identity(current) !== entry.identity ||
          (entry.kind === 'file' ? !current.isFile() || storageEntryFingerprint(current, entry.path) !== entry.fingerprint : !current.isDirectory())) throw fail('STORAGE_RESOURCE_CHANGED', '清单中的文件已变化');
      // Directory metadata changes as its children are removed. Its identity and empty state are checked instead.
      if (entry.kind === 'file') { await unlink(path); context.deletedFiles++; context.unlinkedBytes += entry.bytes; }
      else { await rmdir(path); context.deletedDirectories++; }
    } else context.missingEntries++;
    resources.entryDeleted(row.id, row.claim, entry.path); context.entries++;
    await context.onProgress?.({ phase: 'entry-deleted', resourceId: row.id, path: entry.path });
  }
  return false;
}

/** Bounded online maintenance; callers share the same ledger used by write admission and resource leases. */
export async function collectStorageResources(resources, rootId, options = {}) {
  if (options.dryRun) return collectBatch(resources, rootId, options);
  const release = beginStorageMaintenance(resources.ledger, rootId, 'online');
  const skipped = reason => ({ version: 1, rootId, status: 'skipped', reason, deletedResources: 0, unlinkedBytes: 0 });
  if (!release) return skipped('maintenance-busy');
  const { db } = resources, now = Date.now();
  const automatic = options.automatic === true, reason = options.reason || 'manual';
  const policy = options.policy || resolveStorageRetention();
  try {
    if (automatic) {
      if (!policy.enabled) return skipped('disabled');
      if (!['startup', 'periodic', 'task-ended', 'resource-released', 'resource-uninstalled', 'pressure'].includes(reason)) throw Error('自动回收触发来源无效');
      const previous = db.prepare('SELECT * FROM storage_maintenance_schedule WHERE root=?').get(rootId);
      const minimumMs = reason === 'pressure' ? 10000 : 60000;
      if (previous && (now < previous.last_started + minimumMs || reason === 'periodic' && now < previous.next_at || previous.failures && now < previous.next_at)) return skipped('not-due');
      db.prepare(`INSERT INTO storage_maintenance_schedule(root,last_started,next_at,reason) VALUES(?,?,?,?)
        ON CONFLICT(root) DO UPDATE SET last_started=excluded.last_started,reason=excluded.reason`).run(rootId, now, now + 60000, reason);
    }
    const report = await collectBatch(resources, rootId, options);
    if (automatic) {
      // A bounded batch continues on the next tick; retained resources return to the configured interval.
      const pending = db.prepare("SELECT MIN(retry_at) AS due FROM resources WHERE root=? AND state IN ('claiming','quarantined','retry')").get(rootId).due;
      const next = pending !== null ? Math.max(now + 60000, pending) : report.entries || report.stopReason ? now + 60000 : now + policy.legacyCleanup.intervalHours * 3600000;
      db.prepare('UPDATE storage_maintenance_schedule SET last_completed=?,next_at=?,failures=0,last_error=NULL WHERE root=?').run(Date.now(), next, rootId);
    }
    return report;
  } catch (error) {
    if (automatic) db.prepare(`UPDATE storage_maintenance_schedule SET failures=MIN(failures+1,10),next_at=?,last_error=? WHERE root=?`).run(now + 60000 * Math.min(60, 2 ** (db.prepare('SELECT failures FROM storage_maintenance_schedule WHERE root=?').get(rootId)?.failures || 0)), String(error.code || 'STORAGE_MAINTENANCE_ERROR').slice(0, 100), rootId);
    throw error;
  } finally { release(); }
}

async function collectBatch(resources, rootId, options) {
  const { ledger, db } = resources, root = ledger.root(rootId);
  const policy = options.policy || resolveStorageRetention(), now = options.now ?? Date.now();
  const maxResources = options.maxResources ?? 32, maxEntries = options.maxEntries ?? 256, maxDurationMs = options.maxDurationMs ?? 5000;
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(maxResources) || maxResources < 1 || maxResources > 100 ||
      !Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 10000 || !Number.isSafeInteger(maxDurationMs) || maxDurationMs < 1 || maxDurationMs > 60000) throw fail('STORAGE_GC_OPTIONS', '回收批次参数无效');
  const started = performance.now(), before = await ledger.volume(root);
  const candidates = resources.candidates(rootId, policy, now);
  const eligible = candidates.filter(item => item.eligible).sort((a, b) => priority.indexOf(a.category) - priority.indexOf(b.category) || b.bytes - a.bytes);
  const pending = db.prepare("SELECT id FROM resources WHERE root=? AND state IN ('retry','claiming','quarantined') ORDER BY retry_at LIMIT ?").all(rootId, maxResources);
  const report = { version: 1, id: randomUUID(), rootId, dryRun: options.dryRun === true, startedAt: new Date().toISOString(), trigger: options.reason || 'manual',
    candidateCount: eligible.length, candidateBytes: eligible.reduce((sum, item) => sum + item.bytes, 0),
    pendingCount: db.prepare("SELECT COUNT(*) AS count FROM resources WHERE root=? AND state IN ('retry','claiming','quarantined')").get(rootId).count,
    skips: {}, items: [], deletedResources: 0, deletedFiles: 0, deletedDirectories: 0, unlinkedBytes: 0, missingEntries: 0, entries: 0, stopReason: null,
    volumeBefore: before, volumeAfter: null, availableDeltaBytes: null,
    measurement: { unlinkedBytes: 'successful-unlink-logical-bytes', availableDeltaBytes: 'statfs-volume-concurrent-writers-possible', physicalReclaimedBytes: null } };
  for (const item of candidates) if (!item.eligible) report.skips[item.reason] = (report.skips[item.reason] || 0) + 1;
  if (report.dryRun) { report.items = eligible.slice(0, maxResources); report.completedAt = new Date().toISOString(); report.durationMs = Math.round(performance.now() - started); return report; }
  const context = {
    signal: options.signal, onProgress: options.onProgress, entries: 0, deletedFiles: 0, deletedDirectories: 0, unlinkedBytes: 0, missingEntries: 0,
    stopped() {
      report.stopReason ||= options.signal?.aborted ? 'cancelled' : this.entries >= maxEntries ? 'entry-limit' : performance.now() - started >= maxDurationMs ? 'time-limit' : null;
      return Boolean(report.stopReason);
    },
    scanMs: () => Math.max(1, Math.floor(maxDurationMs - (performance.now() - started))),
  };
  report.history=pruneStorageHistory(ledger,{rootId});
  if (policy.enabled) {
    resources.reconcileExpired(now);
    const selected = [...pending.map(item => ({ ...item, pending: true })), ...eligible].slice(0, maxResources);
    for (const candidate of selected) {
      if (context.stopped()) break;
      const row = candidate.pending ? resources.resume(candidate.id, now) : resources.claim(candidate.id, candidate.generation, policy, now);
      if (!row) { report.items.push({ id: candidate.id, status: 'skipped', reason: 'concurrent-owner-or-policy' }); continue; }
      const priorItem={unlinkedBytes:context.unlinkedBytes,deletedFiles:context.deletedFiles};
      try {
        const complete = await collectResource(resources, row, context);
        if (complete) { report.deletedResources++; report.items.push({ id: row.id, status: 'deleted' }); }
        else { resources.yieldClaim(row.id, row.claim); report.items.push({ id: row.id, status: 'pending' }); }
      } catch (error) {
        if (options.signal?.aborted || context.stopped()) {
          resources.yieldClaim(row.id, row.claim); report.items.push({ id: row.id, status: 'pending', reason: 'interrupted' });
        } else {
          resources.retry(row.id, row.claim, error, now);
          report.items.push({ id: row.id, status: resources.resource(row.id).state, reason: error.code || 'GC_ERROR' });
        }
      }
      Object.assign(report.items[report.items.length-1],{ownerId:JSON.parse(row.scope).ownerId||null,category:row.category,unlinkedBytes:context.unlinkedBytes-priorItem.unlinkedBytes,deletedFiles:context.deletedFiles-priorItem.deletedFiles});
    }
  }
  for (const name of ['entries', 'deletedFiles', 'deletedDirectories', 'unlinkedBytes', 'missingEntries']) report[name] = context[name];
  report.volumeAfter = await ledger.volume(root).catch(error => ({ error: error.code || 'STATFS_ERROR' }));
  if (Number.isSafeInteger(report.volumeAfter.availableBytes)) report.availableDeltaBytes = report.volumeAfter.availableBytes - before.availableBytes;
  report.completedAt = new Date().toISOString(); report.durationMs = Math.round(performance.now() - started);
  ledger.transaction(() => {
    if (context.entries) db.prepare('UPDATE roots SET revision=revision+1 WHERE id=?').run(rootId);
    db.prepare('INSERT INTO storage_gc_runs(id,root,completed_at,report) VALUES(?,?,?,?)').run(report.id, rootId, Date.now(), JSON.stringify(report));
    db.prepare('DELETE FROM storage_gc_runs WHERE id NOT IN (SELECT id FROM storage_gc_runs ORDER BY completed_at DESC,id DESC LIMIT 50)').run();
    ledger.recordMetrics(rootId, { gcRuns: 1, gcDeletedResources: report.deletedResources, gcUnlinkedBytes: report.unlinkedBytes,
      gcFailures: report.items.filter(item => ['retry','failed','changed'].includes(item.status)).length,
      gcSkippedCandidates: Object.values(report.skips).reduce((sum, value) => sum + value, 0) + report.items.filter(item => item.status === 'skipped').length });
  });
  return report;
}
