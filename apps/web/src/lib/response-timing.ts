export type ResponseTiming = {
  startedAt?: number;
  endedAt?: number;
  status: string;
};

type Event = { type: string; created?: string; data: any };
const active = new Set(['queued', 'running', 'waiting']);

function timestamp(value: unknown): number | undefined {
  const time = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(time) && time >= 0 ? time : undefined;
}

/** One answer can span several execution runs, including permission prompts.
 * Use durable event times so reconnecting or viewing history never resets it.
 */
export function responseTimings(events: Event[]) {
  const runs = new Map<string, ResponseTiming>();
  let current: ResponseTiming | undefined;
  let continuing = false;
  for (const event of events) {
    const at = timestamp(event.created);
    if (event.type === 'resume' || event.type === 'question_answer') {
      continuing = true;
    } else if (event.type === 'state') {
      const status = event.data?.status;
      if (!status) continue;
      if (status === 'queued') {
        // A follow-up creates a new answer. Automatic re-queuing, an approval,
        // or an explicit resume belongs to the existing answer.
        if (!current || (!continuing && event.data?.source!=='coordination' && !['queued', 'running'].includes(current.status))) {
          if (current && current.endedAt == null) {
            current.endedAt = at;
            current.status = 'interrupted';
          }
          current = { startedAt: at, status };
        }
        continuing = false;
      }
      current ||= { startedAt: at, status };
      current.status = status;
      if(event.data?.source!=='project_output'||current.endedAt==null)
        current.endedAt = active.has(status) ? undefined : at;
    } else if (event.type === 'execution' && event.data?.runId) {
      current ||= { startedAt: timestamp(event.data.startedAt) ?? at, status: 'running' };
      current.startedAt ??= timestamp(event.data.startedAt) ?? at;
      runs.set(event.data.runId, current);
    }
  }
  return { current, runs };
}

export function responseDuration(timing: ResponseTiming | undefined, now: number): number | undefined {
  if (timing?.startedAt == null) return undefined;
  const end = timing.endedAt ?? (active.has(timing.status) ? now : undefined);
  return end == null ? undefined : Math.max(0, end - timing.startedAt);
}

export function formatResponseDuration(milliseconds: number): string {
  const seconds = Math.floor(Math.max(0, milliseconds) / 1000);
  if (!seconds) return '不到 1 秒';
  if (seconds < 60) return `${seconds} 秒`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
  return `${Math.floor(seconds / 3600)} 小时 ${Math.floor(seconds % 3600 / 60)} 分 ${seconds % 60} 秒`;
}
