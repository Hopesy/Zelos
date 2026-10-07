import { modelPriceSchema } from './agent-policy.js';
import type { ModelConfig } from './models.js';
import { z } from 'zod';
const costSchema=modelPriceSchema.extend({tiers:z.array(modelPriceSchema.extend({inputTokensAbove:z.number().finite().nonnegative()})).optional()});
export type ModelPricing = { source: 'catalog' | 'custom'; currency: 'USD'; rates: z.infer<typeof costSchema> };
export function resolveModelPricing(config: Pick<ModelConfig, 'model' | 'options'>, native?: { cost: unknown }): ModelPricing | undefined {
  const custom = config.options?.modelPrices;
  if (custom && Object.hasOwn(custom, config.model)) {
    const rates = modelPriceSchema.safeParse(custom[config.model]);
    return rates.success ? { source: 'custom', currency: 'USD', rates: rates.data } : undefined;
  }
  const rates = costSchema.safeParse(native?.cost);
  return rates.success ? { source: 'catalog', currency: 'USD', rates: rates.data } : undefined;
}
export const usageCount = (value: unknown) => Math.max(0, Math.min(100000000, Math.floor(Number(value) || 0)));
export function usageCost(usage: Record<string, unknown>, pricing?: ModelPricing) {
  if (!pricing || pricing.currency !== 'USD' || !['catalog', 'custom'].includes(pricing.source)) return null;
  const parsed = costSchema.safeParse(pricing.rates); if (!parsed.success) return null;
  const input=usageCount(usage.input),output=usageCount(usage.output),read=usageCount(usage.cacheRead),write=usageCount(usage.cacheWrite);
  let rates=parsed.data,threshold=-1;
  for(const tier of rates.tiers||[])if(input+read+write>tier.inputTokensAbove&&tier.inputTokensAbove>threshold){rates=tier;threshold=tier.inputTokensAbove;}
  const longWrite=Math.min(write,usageCount(usage.cacheWrite1h));
  const total=(input*rates.input+output*rates.output+read*rates.cacheRead+(write-longWrite)*rates.cacheWrite+longWrite*rates.input*2)/1_000_000;
  return total.toFixed(9);
}
