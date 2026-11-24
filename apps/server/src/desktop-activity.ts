import type { Database } from './database.js';

export async function desktopActivity(db: Database, scope?: { owner: string; deviceId?: string }) {
  const filters = scope ? ' AND owner_id=$1' + (scope.deviceId ? ' AND workspace_id IN (SELECT id FROM workspace_catalog WHERE owner_id=$1 AND device_id=$2)' : '') : '';
  const params = scope ? scope.deviceId ? [scope.owner, scope.deviceId] : [scope.owner] : [];
  const [tasks, schedules] = await Promise.all([
    db.one(`SELECT COUNT(*) AS count FROM tasks WHERE status IN ('running','queued','waiting')${filters}`, params),
    db.one(`SELECT COUNT(*) AS count FROM schedules WHERE enabled=true${filters}`, params),
  ]);
  return { active: Number(tasks.count), scheduled: Number(schedules.count) };
}
