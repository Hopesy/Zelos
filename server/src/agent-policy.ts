import { z } from "zod";

export const agentPolicySchema = z.object({
  autoCompact: z.boolean().default(true),
  retries: z.number().int().min(0).max(5).default(2),
  maxTurns: z.number().int().min(2).max(100).default(30),
  maxTools: z.number().int().min(1).max(200).default(60),
  maxTokens: z.number().int().min(1000).max(2000000).default(200000),
});
export type AgentPolicy = z.infer<typeof agentPolicySchema>;
export function agentPolicy(value: unknown): AgentPolicy {
  const parsed = agentPolicySchema.safeParse(value || {});
  return parsed.success ? parsed.data : agentPolicySchema.parse({});
}

export const defaultContextWindow = 1_000_000;
export const modelOptionsSchema = z.object({
  contextWindow: z.number().int().min(8192).max(2000000).default(defaultContextWindow),
  outputLimit: z.enum(['auto', 'custom']).default('auto'),
  maxOutputTokens: z.number().int().min(256).max(65536).default(4096),
  reasoning: z.boolean().default(false),
  vision: z.boolean().default(false),
  thinkingLevel: z.enum(["off", "minimal", "low", "medium", "high"]).default("off"),
}).refine(value => value.maxOutputTokens < value.contextWindow, { message: '输出上限必须小于上下文窗口', path: ['maxOutputTokens'] });
export type ModelOptions = z.infer<typeof modelOptionsSchema>;
export const defaultModelOptions = modelOptionsSchema.parse({});
