import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { applyReplyVerbosity } from './reply-style.js';
const applied = new WeakMap<AgentSession, unknown>();

/** Keep Pi's native output limits and context clamp. Its character estimate can
 * undercount reasoning-heavy transcripts; provider-reported session usage is
 * an additional upper bound, never a cumulative execution quota. Summary calls
 * have their own context and do not use agent.onPayload. */
export function applyModelOutputPolicy(session: AgentSession, replyStyle?: unknown) {
  const installed = applied.has(session);
  applied.set(session, replyStyle);
  if (installed) return;
  const previous = session.agent.onPayload;
  session.agent.onPayload = async (payload, model) => {
    const value = applyReplyVerbosity((await previous?.(payload, model)) ?? payload, model, applied.get(session));
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !['openai-responses','openai-completions','openai-codex-responses','azure-openai-responses'].includes(model.api)) return value;
    const usage = session.getContextUsage();
    if (usage?.tokens == null || model.contextWindow <= 0) return value;
    const available = Math.max(1, model.contextWindow - usage.tokens - 4096);
    const request = { ...value } as Record<string,unknown>;
    for (const key of ['max_output_tokens','max_completion_tokens','max_tokens']) {
      if (typeof request[key] === 'number') request[key] = Math.min(request[key], available);
    }
    return request;
  };
}
