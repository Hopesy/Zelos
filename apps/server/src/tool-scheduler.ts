// Only host-owned read implementations are eligible. MCP annotations are
// untrusted hints and never grant permission or parallel execution by themselves.
const reads = new Set(['read', 'ls', 'find', 'grep', 'read_file', 'search_file', 'list_files', 'view_image',
  'web_search', 'fetch_content', 'get_search_content', 'get_media_job', 'get_task_state', 'get_project_delivery', 'wait_for_agents', 'list_agent_messages', 'mcp_list', 'mcp_describe', 'tool_search', 'read_harness_docs','list_background_tasks','get_background_task','list_assistant_work']);
export const isReadOnlyTool = (name: string) => reads.has(name);

export class ToolQueueFullError extends Error {
  readonly code = 'EXECUTOR_BUSY';
  constructor() { super('本机执行队列已满，请等待已有调用完成后重试'); }
}

type WaitingTool = {
  readOnly: boolean;
  start: () => void;
  signal?: AbortSignal;
  abort: () => void;
};

/** FIFO read/write admission. Cancellation removes queued work immediately;
 * an admitted operation keeps its slot until its cleanup actually settles. */
export class ToolScheduler {
  private queue: WaitingTool[] = [];
  private active = 0;
  private writing = false;
  private readonly concurrency: number;
  private readonly maxQueued: number;
  constructor(options: { concurrency?: number; maxQueued?: number } = {}) {
    this.concurrency = options.concurrency ?? Infinity;
    this.maxQueued = options.maxQueued ?? Infinity;
    for (const [value, minimum] of [[this.concurrency, 1], [this.maxQueued, 0]])
      if (value !== Infinity && (!Number.isSafeInteger(value) || value < minimum)) throw Error('Invalid tool scheduler capacity');
  }
  get running() { return this.active; }
  get waiting() { return this.queue.length; }
  run<T>(readOnly: boolean, operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    const available = !this.queue.length && !this.writing && this.active < this.concurrency && (readOnly || !this.active);
    if (!available && this.queue.length >= this.maxQueued) return Promise.reject(new ToolQueueFullError());
    return new Promise<T>((resolve, reject) => {
      const item: WaitingTool = {
        readOnly, signal,
        abort: () => {
          const index = this.queue.indexOf(item);
          if (index < 0) return;
          this.queue.splice(index, 1);
          signal?.removeEventListener('abort', item.abort);
          reject(signal?.reason);
          this.drain();
        },
        start: () => {
          const finish = () => { this.active--; if (!readOnly) this.writing = false; this.drain(); };
          void Promise.resolve().then(() => { signal?.throwIfAborted(); return operation(); }).then(
            value => { finish(); resolve(value); },
            error => { finish(); reject(error); },
          );
        },
      };
      this.queue.push(item);
      signal?.addEventListener('abort', item.abort, { once: true });
      this.drain();
    });
  }
  private drain() {
    while (this.queue.length && !this.writing && this.active < this.concurrency) {
      const item = this.queue[0];
      if (!item.readOnly && this.active) return;
      this.queue.shift();
      item.signal?.removeEventListener('abort', item.abort);
      this.active++;
      this.writing = !item.readOnly;
      item.start();
    }
  }
}
