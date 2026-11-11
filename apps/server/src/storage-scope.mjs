/** Canonical accounting keys shared by live reservations and retained usage projections. */
export const storageScopeKeys = scope => ({ instance: JSON.stringify(['instance']),
  ...(scope.ownerId ? { account: JSON.stringify(['account', scope.ownerId]) } : {}),
  ...(scope.workspaceId ? { workspace: JSON.stringify(['workspace', scope.ownerId, scope.workspaceId]) } : {}),
  ...(scope.taskId ? { task: JSON.stringify(['task', scope.ownerId, scope.workspaceId || null, scope.taskId]) } : {}) });

/** Signed change from the observation already included in a scope snapshot. */
export const storageDirectoryObservation = row => row.writer === 'external' && row.external_context &&
  JSON.parse(row.external_context).accounting === 'directory-v1';

// Directory monitors publish complete scope snapshots. Their growth also includes
// host writes and other monitors, so it must never be added as another write.
export const storageUnmeasuredGrowth = (row, snapshot, observation, unit) =>
  storageDirectoryObservation(row) ? 0 : row.status === 'held' ? row['observed_' + unit] - (observation?.[unit] || 0) :
    row.seq > (snapshot?.baseline ?? 0) ? row['actual_' + unit] - (observation?.[unit] || 0) : 0;
