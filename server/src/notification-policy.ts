export type NoticeKind = "result" | "permission" | "question" | "failure";
export type NoticeQuestion = {
  id: string;
  kind?: string;
  title: string;
  expiresAt?: number;
};

/** User-facing events, distinct from the execution state/event log. */
export function notificationPolicy(input: {
  title: string;
  status: string;
  taskKind?: string;
  child?: boolean;
  taskJob?: boolean;
  unchanged?: boolean;
  recovering?: boolean;
  question?: NoticeQuestion;
  schedule?: boolean;
}) {
  if (input.question)
    return {
      kind: (input.question.kind === "permission"
        ? "permission"
        : "question") as NoticeKind,
      title: input.title,
      summary: input.question.title.replace(/\s+/g, " ").slice(0, 240),
      questionId: input.question.id,
    };
  if (
    input.unchanged ||
    input.recovering ||
    ["queued", "running", "waiting", "cancelled"].includes(input.status)
  )
    return null;
  // The enclosing task decides whether a tool/subtask failure needs human help.
  if (input.child || input.taskJob) return null;
  if (input.status === "completed") {
    if (input.taskKind === "assistant_main") return null;
    return {
      kind: "result" as const,
      title: input.title,
      summary: "结果已保存，可随时查看。",
      questionId: null,
    };
  }
  if (["failed", "blocked", "interrupted"].includes(input.status))
    return {
      kind: "failure" as const,
      title: input.title,
      summary: input.schedule
        ? "定时执行已暂停，请检查任务设置。"
        : "执行暂时无法继续，进度已保留。请查看原因后处理。",
      questionId: null,
    };
  return null;
}
