export type Notice = {
  id: string;
  title: string;
  status: string;
  kind?: "result" | "permission" | "question" | "failure";
  summary?: string;
  question_id?: string | null;
  task_kind?: string;
  task_id?: string;
  job_id?: string;
  schedule_id?: string;
  read_at?: string | null;
  resolved_at?: string | null;
  alerted_at?: string | null;
  created: string;
};
export const needsAction = (n: Notice) =>
  !!n.kind && n.kind !== "result" && !n.resolved_at;
export const noticeLabel = (n: Notice) =>
  n.kind === "permission"
    ? n.resolved_at
      ? "授权已处理"
      : "等待授权"
    : n.kind === "question"
      ? n.resolved_at
        ? "问题已处理"
        : "等待答复"
      : n.kind === "failure"
        ? n.resolved_at
          ? "已处理"
          : "需要检查"
        : n.status === "completed"
          ? "已完成"
          : n.status === "cancelled"
            ? "已停止"
            : ["failed", "blocked", "interrupted"].includes(n.status)
              ? "执行未完成"
              : "执行记录";
export const noticeIcon = (n: Notice) =>
  n.kind === "permission"
    ? "ShieldCheck"
    : n.kind === "question"
      ? "MessageCircleQuestion"
      : n.kind === "failure" ||
          ["failed", "blocked", "interrupted"].includes(n.status)
        ? "CircleAlert"
        : n.status === "completed"
          ? "CircleCheck"
          : "Info";
export function noticePath(n: Notice) {
  const query = new URLSearchParams();
  if (n.question_id && !n.resolved_at) query.set("question", n.question_id);
  if (n.task_id)
    return (
      (n.task_kind === "assistant_main" ? "/cloud" : `/task/${n.task_id}`) +
      (query.size ? `?${query}` : "")
    );
  return n.schedule_id
    ? `/schedules?highlight=${n.schedule_id}`
    : n.job_id
      ? `/tools?job=${n.job_id}`
      : "/cloud";
}
export const noticePriority = (n: Notice) =>
  n.kind === "permission" ? 0 : n.kind === "question" ? 1 : 2;
export function visibleNotice(
  n: Notice,
  visible: { taskId: string; questionId?: string }[],
) {
  return visible.some(
    (v) =>
      v.taskId === n.task_id &&
      (n.question_id ? v.questionId === n.question_id : !v.questionId),
  );
}
/** First sync is a baseline, including old unanswered requests. Only newly
 * arriving actionable items can interrupt. The center always retains pending items. */
export function createNoticeQueue() {
  let started = false;
  const known = new Set<string>(),
    queue = new Map<string, Notice>();
  return {
    update(pending: Notice[]) {
      const live = new Set(pending.map((n) => n.id));
      for (const id of queue.keys()) if (!live.has(id)) queue.delete(id);
      for (const n of pending) {
        if (!needsAction(n) || n.read_at || n.alerted_at) queue.delete(n.id);
        else if (queue.has(n.id) || (started && !known.has(n.id)))
          queue.set(n.id, n);
      }
      known.clear();
      for (const id of live) known.add(id);
      started = true;
    },
    candidates() {
      return [...queue.values()].sort(
        (a, b) =>
          noticePriority(a) - noticePriority(b) ||
          a.created.localeCompare(b.created),
      );
    },
    consume(ids: string[]) {
      for (const id of ids) queue.delete(id);
    },
    reset() {
      started = false;
      known.clear();
      queue.clear();
    },
  };
}
