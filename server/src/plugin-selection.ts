import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { AsyncLocalStorage } from 'node:async_hooks';

/** Validate before native mutation; compensate a failed persistence operation.
 * Serialization also prevents concurrent plugin callbacks from rolling back a
 * newer successful selection. */
export function selectionTransaction() {
  let tail: Promise<unknown> = Promise.resolve();
  const scope = new AsyncLocalStorage<{session:AgentSession;active:boolean}>();
  return <T>(session: AgentSession, change: () => Promise<T>, validate?: () => Promise<void>, persist?: () => Promise<void>): Promise<T> => {
    const parent=scope.getStore();
    // Native model_select handlers run inside setModel. Their setters belong
    // to this transaction; waiting for its tail would wait for themselves.
    if(parent?.active&&parent.session===session)return (async()=>{await validate?.();return change();})();
    const operation = tail.catch(() => {}).then(async () => {
      await validate?.();
      const previous = session.model, thinking = session.thinkingLevel;
      const owner={session,active:true};
      return scope.run(owner,async()=>{try { const value = await change(); await persist?.(); return value; }
        catch (error) {
          if (previous && session.model !== previous) await session.setModel(previous);
          if (session.thinkingLevel !== thinking) session.setThinkingLevel(thinking);
          throw error;
        }finally{owner.active=false;}});
    });
    tail = operation;
    return operation;
  };
}
