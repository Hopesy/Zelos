import { z } from "zod";
import { harnessSettingsSchema, type HarnessSettings } from './harness-settings.js';

export const agentPolicySchema = z.object({
  autoCompact: z.boolean().default(true),
  retries: z.number().int().min(0).max(5).default(2),
  projectRecoveries: z.number().int().min(0).max(5).default(2),
  steeringMode: z.enum(['one-at-a-time', 'all']).default('one-at-a-time'),
  followUpMode: z.enum(['one-at-a-time', 'all']).default('one-at-a-time'),
});
export type AgentPolicy = z.infer<typeof agentPolicySchema>;
export function agentPolicy(value: unknown): AgentPolicy {
  const parsed = agentPolicySchema.safeParse(value || {});
  return parsed.success ? parsed.data : agentPolicySchema.parse({});
}

export const defaultContextWindow = 1_000_000;
// Start with Pi's defaults; reserve more for large-output reasoning models.
// The same preparation settings are used by automatic and manual compaction.
export const contextSettings = (window = defaultContextWindow, maxOutputTokens = 16384) => ({
  enabled: true,
  // Reasoning shares the output ceiling. Leave room for a complete summary,
  // without reserving a giant completion that crowds out an existing history.
  reserveTokens: Math.min(Math.max(16384, Math.min(maxOutputTokens, 65536)), Math.floor(window / 4)),
  keepRecentTokens: Math.min(20000, Math.floor(window / 3)),
});
/** Conversation preferences are authoritative, including when old model or
 * workspace settings still contain overrides. Advanced settings only tune
 * transport/backoff and retention; they cannot turn a user preference on. */
export function conversationRuntimeSettings(policy: AgentPolicy, harness: HarnessSettings = {}, window = defaultContextWindow, maxOutputTokens?: number) {
  return {
    compaction: {
      ...contextSettings(window, maxOutputTokens),
      ...harness.compaction,
      enabled: policy.autoCompact,
    },
    retry: {
      baseDelayMs: 1000, maxAgentDelayMs: 8000, ...harness.retry,
      enabled: policy.retries > 0, maxRetries: policy.retries,
      provider: { timeoutMs: 120000, maxRetryDelayMs: 10000, ...harness.retry?.provider,
        // The visible retry count owns retrying; nested provider retries would
        // silently multiply it (and would still retry with the switch off).
        maxRetries: 0 },
    },
  };
}
export const thinkingLevelSchema = z.enum(["low", "medium", "high", "xhigh", "max"]);
export const defaultThinkingLevel = "max";
const price = z.number().finite().min(0).max(100000);
export const modelPriceSchema = z.object({ input: price, output: price, cacheRead: price, cacheWrite: price });
// Sampling values are provider-native payload fields. Never allow model,
// messages, tools or transport/authentication fields to be replaced here.
export const samplingParamsSchema = z.object({
  temperature: z.number().finite().min(0).max(2).optional(),
  top_p: z.number().finite().min(0).max(1).optional(), topP: z.number().finite().min(0).max(1).optional(),
  top_k: z.number().int().min(0).max(100000).optional(), topK: z.number().int().min(0).max(100000).optional(),
  min_p: z.number().finite().min(0).max(1).optional(),
  presence_penalty: z.number().finite().min(-2).max(2).optional(), presencePenalty: z.number().finite().min(-2).max(2).optional(),
  frequency_penalty: z.number().finite().min(-2).max(2).optional(), frequencyPenalty: z.number().finite().min(-2).max(2).optional(),
  repetition_penalty: z.number().finite().min(0).max(10).optional(), seed: z.number().int().safe().optional(),
}).strict();
export const modelOptionsSchema = z.object({
  contextWindow: z.number().int().min(8192).max(2000000).default(defaultContextWindow),
  contextWindowMode: z.enum(['auto', 'custom']).optional(),
  outputLimit: z.enum(['auto', 'custom']).default('auto'),
  maxOutputTokens: z.number().int().min(256).max(65536).default(4096),
  reasoning: z.boolean().default(true).transform(() => true),
  vision: z.boolean().default(true),
  thinkingLevel: thinkingLevelSchema.default(defaultThinkingLevel),
  modelPrices: z.record(z.string().min(1).max(200), modelPriceSchema.nullable()).default({}),
  cacheWarming: z.enum(['off', 'streaming', 'idle']).default('off'),
  samplingParams: samplingParamsSchema.default({}),
  samplingParamsByThinkingLevel: z.partialRecord(thinkingLevelSchema, samplingParamsSchema).default({}),
  harness:harnessSettingsSchema.default({}),
}).refine(value => value.maxOutputTokens < value.contextWindow, { message: '输出上限必须小于上下文窗口', path: ['maxOutputTokens'] });
export type ModelOptions = z.infer<typeof modelOptionsSchema>;
export const defaultModelOptions = modelOptionsSchema.parse({});
export function resolveModelOptions(value?: Partial<ModelOptions>): ModelOptions {
  const options = { ...defaultModelOptions, ...value };
  // Preserve explicit custom capacities. Legacy defaults without a mode use
  // catalog-based automatic sizing, including the former 128k fallback.
  const contextWindowMode = value?.contextWindowMode ||
    (value?.contextWindow && ![128_000, 1_000_000].includes(value.contextWindow) ? 'custom' : 'auto');
  // Retired Off/Minimal settings follow the new default instead of displaying
  // Max in the picker while sending a different level to the provider.
  const level = thinkingLevelSchema.safeParse(options.thinkingLevel);
  return { ...options, contextWindowMode, reasoning: true, thinkingLevel: level.success ? level.data : defaultThinkingLevel };
}
