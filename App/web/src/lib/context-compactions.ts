import type { RecoveryState } from './agent-recovery.ts';

export type ContextCompaction = {
  id: string; runId?: string; entryId?: string; status: RecoveryState['status'] | 'interrupted';
  reason?: string; startedAt: number; finishedAt?: number; updatedAt?: number;
  tokensBefore?: number; estimatedTokensAfter?: number; summary?: string; summaryTruncated?: boolean;
  error?: string; attempt?: number; maxAttempts?: number; retryAt?: number;
};
type Event = { id?: string; type: string; data: any; created?: string };
const active = (status: string) => status === 'running' || status === 'waiting';
const time = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value
  : typeof value === 'string' ? Date.parse(value) || undefined : undefined;
type Cache = { length: number; last?: Event; records: Map<string, ContextCompaction>; latest: Map<string, string>; seen: Set<string>; results: Set<string> };
const caches = new WeakMap<Event[], Cache>();

/** Recovery events are durable start/progress records; agent_compaction carries
 * the committed summary. Fold both into one chronological item per operation.
 * Older servers did not include the recovery ID in their completion event. */
export function contextCompactions(events: Event[]): ContextCompaction[] {
  let cache = caches.get(events);
  if (!cache || cache.length > events.length || cache.length && events[cache.length - 1] !== cache.last) {
    cache = { length: 0, records: new Map(), latest: new Map(), seen: new Set(), results: new Set() };
  }
  const { records, latest, seen, results } = cache;
  for (let index = cache.length; index < events.length; index++) {
    const event = events[index]!;
    if (!['agent_recovery', 'agent_compaction', 'execution', 'state'].includes(event.type)) continue;
    const data = event.data || {}, run = data.runId || '';
    const at = time(event.created);
    const eventKey = event.id ? `${event.type}:${event.id}` : JSON.stringify([event.type, event.created, data]);
    if (seen.has(eventKey)) continue;
    seen.add(eventKey);
    if (event.type === 'state' || event.type === 'execution') {
      // A crash may leave a start event without an end. A terminal task state or
      // a new run closes that animation, retaining the incomplete attempt.
      const stopped = event.type === 'state' && ['completed', 'blocked', 'failed', 'cancelled', 'interrupted'].includes(data.status);
      if (stopped || event.type === 'execution' && run) for (const record of records.values()) {
        if (active(record.status) && (stopped || record.runId && record.runId !== run)) {
          records.set(record.id, { ...record, status: 'interrupted', finishedAt: at });
        }
      }
      continue;
    }
    if (event.type === 'agent_recovery' && (data.kind !== 'compaction' || !data.id)) continue;
    if (event.type === 'agent_recovery') {
      const id = `${run}:${data.id}`, previous = records.get(id);
      const updatedAt = time(data.updatedAt) ?? at;
      if (previous?.updatedAt != null && updatedAt != null && previous.updatedAt > updatedAt) continue;
      const record: ContextCompaction = { ...previous, id, runId: run || undefined,
        startedAt: time(data.startedAt) ?? previous?.startedAt ?? at ?? 0, updatedAt,
        status: data.status, reason: data.reason ?? previous?.reason,
        error: data.error, attempt: data.attempt, maxAttempts: data.maxAttempts, retryAt: data.retryAt };
      if (!active(record.status)) record.finishedAt = updatedAt;
      records.set(id, record); latest.set(run, id);
    } else {
      const candidate = latest.get(run), previous = candidate && records.get(candidate);
      const id = data.id ? `${run}:${data.id}` : previous && !results.has(previous.id) && data.reason !== 'extension'
        ? previous.id : `${run}:result:${data.entryId || event.id || eventKey}`;
      const before = records.get(id);
      const status = data.success ? 'completed' : data.aborted ? 'cancelled' : 'failed';
      records.set(id, { ...before, id, runId: run || undefined, entryId: data.entryId,
        startedAt: before?.startedAt ?? time(data.startedAt) ?? at ?? 0,
        finishedAt: time(data.finishedAt) ?? at ?? before?.finishedAt, status,
        reason: data.reason ?? before?.reason, tokensBefore: data.tokensBefore, estimatedTokensAfter: data.estimatedTokensAfter,
        summary: data.summary, summaryTruncated: data.summaryTruncated, error: data.error, retryAt: undefined });
      results.add(id);
    }
  }
  cache.length = events.length; cache.last = events.at(-1); caches.set(events, cache);
  return [...records.values()];
}
