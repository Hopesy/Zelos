import type { Sql } from './database.js';
import type { publicStoragePressure } from './storage-pressure.mjs';
import { accountStorageMeasurements, storageAccountOwner } from './storage-account-index.mjs';
import { reserveStorageWrite } from './storage-governance.mjs';
import { storageWriteError, StorageWriteError } from './storage-errors.mjs';

export const storageQueueRecheckMs = 10000;

/** Zero-growth preflight for the service store. Every real write and remote device
 * still performs its own admission; this never resumes a failed execution. */
export async function taskStorageAdmission(home: string, owner: string) {
  try {
    const budgetOwner = storageAccountOwner(home, owner);
    const account = await accountStorageMeasurements(home, budgetOwner);
    const reservation = await reserveStorageWrite(home, { bytes: 0, files: 0, scope: { ownerId: budgetOwner },
      measurements: [{ scope: {}, relativePath: '' }, ...account] });
    await reservation.finish({ actualBytes: 0, actualFiles: 0 });
    return null;
  } catch (cause) {
    const error = storageWriteError(cause);
    if (!(error instanceof StorageWriteError)) throw error;
    const details = error.details as { reasons?: string[]; pressure?: ReturnType<typeof publicStoragePressure>; recovery?: string };
    return { code: error.code, reasons: details.reasons || [error.code],
      pressure: details.pressure || null, recovery: details.recovery || 'release-space-or-adjust-budget' };
  }
}

/** Persist one bounded current wait, with events only when its cause changes.
 * Owner lock + queued predicate prevent late checks from reviving cancellations. */
export async function deferTaskForStorage(tx: Sql, task: { id: string; owner_id: string }, refusal: NonNullable<Awaited<ReturnType<typeof taskStorageAdmission>>>, now = Date.now()) {
  const current = (await tx.query("SELECT agent_state FROM tasks WHERE id=$1 AND owner_id=$2 AND status='queued' AND stop_requested_at IS NULL", [task.id, task.owner_id])).rows[0];
  if (!current) return false;
  const previous = current.agent_state?.storageWait;
  const signature = JSON.stringify([refusal.code, refusal.reasons]);
  const wait = { status: 'waiting', source: 'service-storage', code: refusal.code, reasons: refusal.reasons,
    recovery: refusal.pressure?.recovery || { automaticRetry: false, recheckBeforeWrite: true, conditions: [] },
    since: previous?.since || now, checkedAt: now, retryAt: now + storageQueueRecheckMs, signature };
  const message = '等待服务端存储容量恢复；系统将重新核对准入条件。';
  await tx.query("UPDATE tasks SET agent_state=agent_state||$2::jsonb,error=$3,updated=now() WHERE id=$1", [task.id, JSON.stringify({ storageWait: wait }), message]);
  if (previous?.signature !== signature) await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'state',$2)", [task.id, JSON.stringify({ status: 'queued', error: message, storageWait: wait })]);
  return true;
}
