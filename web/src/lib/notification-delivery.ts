export type Notice = { id: string; title: string; status: string; task_id?: string; job_id?: string; schedule_id?: string; read_at?: string; created: string };
export const noticePath = (notice: Notice) => notice.task_id ? `/task/${notice.task_id}` : notice.schedule_id ? `/schedules?highlight=${notice.schedule_id}` : '/tools';
export function createNoticeTracker() {
  let started = false;
  const seen = new Set<string>();
  return {
    update(items: Notice[]) {
      const fresh = started ? items.filter(item => !seen.has(item.id) && !item.read_at) : [];
      for (const item of items) seen.add(item.id);
      started = true;
      // Polls are newest-first; retain a bounded recent window.
      if (seen.size > 1000) { seen.clear(); for (const item of items) seen.add(item.id); }
      return fresh.reverse();
    },
    reset() { seen.clear(); started = false; },
  };
}
