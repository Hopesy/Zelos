import { z } from "zod";

export const agentPolicySchema = z.object({
  autoCompact: z.boolean().default(true),
  retries: z.number().int().min(0).max(5).default(2),
});
export type AgentPolicy = z.infer<typeof agentPolicySchema>;
export function agentPolicy(value: unknown): AgentPolicy {
  const parsed = agentPolicySchema.safeParse(value || {});
  return parsed.success ? parsed.data : agentPolicySchema.parse({});
}

export const defaultContextWindow = 1_000_000;
export const thinkingLevelSchema = z.enum(["low", "medium", "high", "xhigh", "max"]);
export const modelOptionsSchema = z.object({
  contextWindow: z.number().int().min(8192).max(2000000).default(defaultContextWindow),
  outputLimit: z.enum(['auto', 'custom']).default('auto'),
  maxOutputTokens: z.number().int().min(256).max(65536).default(4096),
  reasoning: z.boolean().default(true).transform(() => true),
  vision: z.boolean().default(true),
  thinkingLevel: thinkingLevelSchema.default("high"),
}).refine(value => value.maxOutputTokens < value.contextWindow, { message: '输出上限必须小于上下文窗口', path: ['maxOutputTokens'] });
export type ModelOptions = z.infer<typeof modelOptionsSchema>;
export const defaultModelOptions = modelOptionsSchema.parse({});
export function resolveModelOptions(value?: Partial<ModelOptions>): ModelOptions {
  const options = { ...defaultModelOptions, ...value };
  // Retired Off/Minimal settings follow the new default instead of displaying
  // High in the picker while sending a different level to the provider.
  const level = thinkingLevelSchema.safeParse(options.thinkingLevel);
  return { ...options, reasoning: true, thinkingLevel: level.success ? level.data : 'high' };
}
