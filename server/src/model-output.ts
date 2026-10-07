import type { AgentSession } from '@earendil-works/pi-coding-agent';
import type { ModelConfig } from './models.js';
const applied = new WeakSet<AgentSession>();

/** Pi supplies model.maxTokens even if no request-level limit was configured. */
export function applyModelOutputPolicy(session: AgentSession, config: ModelConfig) {
  if (applied.has(session)) return;
  if (config.options?.outputLimit === 'custom' || !['openai-responses', 'openai-completions'].includes(config.provider)) return;
  applied.add(session);
  const previous = session.agent.onPayload;
  session.agent.onPayload = async (payload, model) => {
    const value = (await previous?.(payload, model)) ?? payload;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    // Anthropic requires max_tokens. Only the two supported OpenAI-compatible
    // protocols delegate output capacity to the provider in automatic mode.
    if (!['openai-responses', 'openai-completions'].includes(model.api)) return value;
    const request = { ...value } as Record<string, unknown>;
    delete request.max_output_tokens;
    delete request.max_completion_tokens;
    delete request.max_tokens;
    return request;
  };
}
