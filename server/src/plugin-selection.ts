import type { AgentSession } from '@earendil-works/pi-coding-agent';

/** Validate before native mutation; compensate a failed persistence operation.
 * Serialization also prevents concurrent plugin callbacks from rolling back a
 * newer successful selection. */
export function selectionTransaction() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(session: AgentSession, change: () => Promise<T>, validate?: () => Promise<void>, persist?: () => Promise<void>): Promise<T> => {
    const operation = tail.catch(() => {}).then(async () => {
      await validate?.();
      const previous = session.model, thinking = session.thinkingLevel;
      try { const value = await change(); await persist?.(); return value; }
      catch (error) {
        if (previous && session.model !== previous) await session.setModel(previous);
        if (session.thinkingLevel !== thinking) session.setThinkingLevel(thinking);
        throw error;
      }
    });
    tail = operation;
    return operation;
  };
}
