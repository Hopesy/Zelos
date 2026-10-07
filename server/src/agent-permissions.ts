/** Live permission waits only carry a wake-up signal. The committed database
 * decision remains authoritative, including after a process restart. */
export class AgentPermissions {
  private pending = new Map<string, { questionId: string; signal: AbortSignal; wake: () => void }>();

  has(taskId: string, questionId: string) {
    const pending = this.pending.get(taskId);
    return pending?.questionId === questionId && !pending.signal.aborted;
  }

  answer(taskId: string, questionId: string) {
    if (this.has(taskId, questionId)) this.pending.get(taskId)!.wake();
  }

  async wait(taskId: string, questionId: string, signal: AbortSignal, publish: () => Promise<void>) {
    signal.throwIfAborted();
    if (this.pending.has(taskId)) throw Error("当前会话已有待处理的授权");
    let abort!: () => void;
    const decision = new Promise<void>((resolve, reject) => {
      abort = () => reject(signal.reason || new Error("授权等待已取消"));
      this.pending.set(taskId, { questionId, signal, wake: resolve });
      signal.addEventListener("abort", abort, { once: true });
    });
    try {
      // Register before publishing so even an immediate answer cannot be lost.
      await Promise.all([decision, publish()]);
      signal.throwIfAborted();
    } finally {
      signal.removeEventListener("abort", abort);
      this.pending.delete(taskId);
    }
  }
}
