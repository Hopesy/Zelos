import type { Task } from '../stores/zelos';

type HistoryTask = Pick<Task, 'id' | 'created' | 'updated' | 'pinned_at'>;

function timestamp(value?: string | null): number | null {
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? time : null;
}

function activityTime(task: HistoryTask): number | null {
  return timestamp(task.updated) ?? timestamp(task.created);
}

export function compareTaskHistory(a: HistoryTask, b: HistoryTask): number {
  return Number(!!b.pinned_at) - Number(!!a.pinned_at)
    || (timestamp(b.pinned_at) ?? 0) - (timestamp(a.pinned_at) ?? 0)
    || (activityTime(b) ?? 0) - (activityTime(a) ?? 0)
    || (timestamp(b.created) ?? 0) - (timestamp(a.created) ?? 0)
    || b.id.localeCompare(a.id);
}

export function taskHistoryDate(task: HistoryTask, now = new Date()) {
  const value = activityTime(task);
  if (value === null) return null;
  const date = new Date(value);
  const sameDay = (other: Date) => date.getFullYear() === other.getFullYear()
    && date.getMonth() === other.getMonth() && date.getDate() === other.getDate();
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const clock = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  const calendar = `${date.getMonth() + 1}月${date.getDate()}日`;
  const day = sameDay(now) ? '今天' : sameDay(yesterday) ? '昨天'
    : date.getFullYear() === now.getFullYear() ? calendar : `${date.getFullYear()}年${calendar}`;
  return {
    datetime: date.toISOString(),
    label: `${day} ${clock}`,
    title: `最近更新：${date.getFullYear()}年${calendar} ${clock}`,
  };
}
