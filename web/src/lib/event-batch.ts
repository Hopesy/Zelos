/** Apply a burst of SSE records together so Vue renders once per batch. Every
 * record and its order are preserved, including message patch base versions. */
export function eventBatch<T>(consume: (events: T[]) => void, delay = 32) {
  let pending: T[] = [], timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  return {
    push(event: T) {
      if (closed) return;
      pending.push(event);
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        const events = pending;
        pending = [];
        consume(events);
      }, delay);
    },
    close() {
      closed = true;
      clearTimeout(timer);
      timer = undefined;
      pending = [];
    },
  };
}
