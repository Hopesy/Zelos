import type { AgentSession } from '@earendil-works/pi-coding-agent';

type ModelContext = Parameters<NonNullable<AgentSession['agent']['streamFunction']>>[1];

/** Pi omits interrupted assistant turns at the provider boundary, but first
 * closes their preceding tool batch. A subsequently reconciled result would
 * then follow a synthetic result with the same ID. Remove those same skipped
 * turns before batch accounting; retain every actual call/result and leave the
 * append-only native history unchanged. */
export function modelRequestContext(context: ModelContext): ModelContext {
  const messages = context.messages.filter(message => message.role !== 'assistant' ||
    (message.stopReason !== 'aborted' && message.stopReason !== 'error'));
  return messages.length === context.messages.length ? context : { ...context, messages };
}
