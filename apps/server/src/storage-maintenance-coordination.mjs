import { randomUUID } from 'node:crypto';
import { threadId } from 'node:worker_threads';

/** A root has one maintenance writer. Live and unverified owners retain their claim. */
export function storageMaintenanceOwner(ledger, rootId) {
  const row = ledger.db.prepare('SELECT * FROM storage_maintenance_locks WHERE root=?').get(rootId);
  if (!row) return null;
  const actor = JSON.parse(row.actor);
  if (actor.host === ledger.actor.host) {
    try { process.kill(actor.pid, 0); }
    catch (error) {
      if (error.code === 'ESRCH') {
        ledger.db.prepare('DELETE FROM storage_maintenance_locks WHERE root=? AND token=?').run(rootId, row.token);
        return null;
      }
    }
  }
  return row;
}

export function beginStorageMaintenance(ledger, rootId, kind) {
  if (!['online', 'legacy'].includes(kind)) throw Error('维护类型无效');
  return ledger.transaction(() => {
    ledger.root(rootId);
    if (storageMaintenanceOwner(ledger, rootId)) return null;
    const token = randomUUID(), actor = JSON.stringify({ ...ledger.actor, thread: threadId });
    ledger.db.prepare('INSERT INTO storage_maintenance_locks(root,token,actor,kind,started_at) VALUES(?,?,?,?,?)').run(rootId, token, actor, kind, Date.now());
    return () => ledger.transaction(() => {
      ledger.db.prepare('DELETE FROM storage_maintenance_locks WHERE root=? AND token=? AND actor=?').run(rootId, token, actor);
    });
  });
}

/** Called inside the registration transaction so legacy enumeration cannot miss a newly managed area. */
export function assertStorageAreaRegistration(ledger, rootId) {
  ledger.root(rootId);
  if (storageMaintenanceOwner(ledger, rootId)?.kind === 'legacy')
    throw Object.assign(Error('存储退出维护正在检查区域，请稍后重试资源准备'), { code: 'STORAGE_MAINTENANCE_BUSY', retryable: true });
}
