export const storageMetricNames = Object.freeze([
  'admissionChecks', 'budgetRefusals', 'measurements', 'measurementMs',
  'recoveredReservations', 'overrunSamples', 'gcRuns', 'gcFailures',
  'gcDeletedResources', 'gcSkippedCandidates', 'gcUnlinkedBytes',
  'measurementMaxMs', 'measuredBytesPeak', 'reservedBytesPeak',
]);
const names = new Set(storageMetricNames);
const amount = value => Number.isSafeInteger(value) && value >= 0;

/** One fixed-key row per registered root. No task IDs, paths, content or labels.
 * Called in the same coordinator transaction as the event being measured. */
export function recordStorageMetrics(ledger, rootId, increments = {}, peaks = {}) {
  if (!ledger.db.isTransaction) throw Error('Storage metrics require a coordinator transaction');
  for (const values of [increments, peaks]) for (const [key, value] of Object.entries(values)) {
    if (!names.has(key) || !amount(value)) throw Error('Invalid bounded storage metric');
  }
  const previous = ledger.db.prepare('SELECT * FROM storage_metrics WHERE root=?').get(rootId);
  const counters = previous ? JSON.parse(previous.counters) : {};
  for (const [key, value] of Object.entries(increments)) counters[key] = Math.min(Number.MAX_SAFE_INTEGER, (counters[key] || 0) + value);
  for (const [key, value] of Object.entries(peaks)) counters[key] = Math.max(counters[key] || 0, value);
  const now = Date.now();
  ledger.db.prepare(`INSERT INTO storage_metrics(root,started_at,updated_at,counters) VALUES(?,?,?,?)
    ON CONFLICT(root) DO UPDATE SET updated_at=excluded.updated_at,counters=excluded.counters`).run(rootId, previous?.started_at || now, now, JSON.stringify(counters));
}

export function storageMetrics(ledger, rootId) {
  const row = ledger.db.prepare('SELECT * FROM storage_metrics WHERE root=?').get(rootId);
  const recorded = row ? JSON.parse(row.counters) : {};
  return { source: 'coordinator-transaction-counters', status: row ? 'recorded' : 'unrecorded',
    startedAt: row ? new Date(row.started_at).toISOString() : null, updatedAt: row ? new Date(row.updated_at).toISOString() : null,
    counters: Object.fromEntries(storageMetricNames.map(name => [name, recorded[name] || 0])),
    bounds: { rowsPerRoot: 1, keysPerRow: storageMetricNames.length, maximumCounter: Number.MAX_SAFE_INTEGER },
    scope: 'registered-root-lifetime', units: { measurementMs: 'host-monotonic-ms', measurementMaxMs: 'host-monotonic-ms',
      measuredBytesPeak: 'maximum-sampled-scope-logical-bytes', reservedBytesPeak: 'sampled-volume-reservations', gcUnlinkedBytes: 'successful-unlink-logical-bytes' } };
}
