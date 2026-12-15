// A slow subscriber needs only the newest snapshot. Keep changes arriving during a read.
const listeners = new Map<string, Set<() => void>>();

export function taskChanged(id: string) {
  for (const notify of listeners.get(id) || []) notify();
}

export function followTask(id: string, signal: AbortSignal) {
  const group = listeners.get(id) ?? new Set<() => void>();
  let dirty = false, wake: (() => void) | undefined;
  const notify = () => { dirty = true; wake?.(); };
  group.add(notify);
  listeners.set(id, group);
  signal.addEventListener('abort', notify, {once:true});
  return {
    async next() {
      // Reconcile changes from another process, including credential revocation.
      if (!dirty && !signal.aborted) await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 5000);
        wake = () => { clearTimeout(timer); resolve(); };
      });
      wake = undefined;
      dirty = false;
    },
    close() {
      signal.removeEventListener('abort', notify);
      group.delete(notify);
      if (!group.size) listeners.delete(id);
    },
  };
}
