// Match Pi's explicit timeout range. An omitted timeout creates no timer.
export const maxExecutionTimeoutMs = 2_147_483_647;
export function executionTimeoutMs(seconds: unknown): number | undefined {
  if (seconds === undefined) return undefined;
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0 || seconds * 1000 > maxExecutionTimeoutMs)
    throw Error('命令超时必须是有效的正秒数，且不能超过系统计时器范围');
  return seconds * 1000;
}

export function validExecutionDeadline(deadline: unknown): deadline is number | null {
  return deadline === null || typeof deadline === 'number' && Number.isSafeInteger(deadline) && deadline > 0;
}

// Absolute deadlines can span several timer intervals. Node would otherwise
// turn an overflowing delay into a 1 ms timeout.
export function executionDeadlineTimer(deadline: number | null, expire: () => void): () => void {
  let timer: NodeJS.Timeout | undefined, stopped = false;
  const schedule = () => {
    if (stopped || deadline === null) return;
    const remaining = deadline - Date.now();
    timer = setTimeout(() => { if (Date.now() >= deadline) expire(); else schedule(); }, Math.max(1, Math.min(remaining, maxExecutionTimeoutMs)));
  };
  schedule();
  return () => { stopped = true; clearTimeout(timer); };
}
