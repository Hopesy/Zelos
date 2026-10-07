import type { SessionEntry, SessionManager } from '@earendil-works/pi-coding-agent';
type UsageEntry = Extract<SessionEntry, {type:'usage'}>;
import type { ModelPricing } from './model-pricing.js';
import type { UsageService } from './usage.js';

type Context = { owner: string; task: string; model: string; provider: string; pricing?: ModelPricing };
const marker = 'zelos:usage-pricing';
function context(entry: SessionEntry, owner: string, task: string) {
  if (entry.type !== 'custom' || entry.customType !== marker) return undefined;
  const value = entry.data as Context | undefined;
  return value?.owner === owner && value?.task === task ? value : undefined;
}
/** A pricing snapshot precedes native usage. Replaying our own entries after a
 * crash is idempotent; imported sessions cannot bill their historic usage. */
export class NativeUsageLedger {
  constructor(private usage: UsageService, private owner: string, private task: string) {}
  begin(manager: SessionManager, value: Omit<Context, 'owner'|'task'>) {
    const next = { owner: this.owner, task: this.task, ...value };
    const previous = manager.getEntries().map(entry => context(entry, this.owner, this.task)).filter(Boolean).at(-1);
    if (JSON.stringify(previous) !== JSON.stringify(next)) manager.appendCustomEntry(marker, next);
  }
  async record(entry: UsageEntry, manager: SessionManager) {
    let price: Context | undefined;
    for (const item of manager.getEntries()) {
      if (item.id === entry.id) break;
      const current = context(item, this.owner, this.task); if (current) price = current;
    }
    if (!price) return;
    const modelCall = ['plugin-model','model_classify','model_generate_images'].includes(entry.kind);
    let modelPricing: ModelPricing | undefined;
    if (modelCall) { try { modelPricing = JSON.parse(entry.note || '{}').pricing; } catch { /* unknown price */ } }
    await this.usage.record(this.owner, this.task, entry.usage, { id:`native:${this.task}:${entry.id}`, model:entry.model,
      provider:entry.provider === 'zelos' ? price.provider : entry.provider,
      pricing:modelCall ? modelPricing : entry.provider === 'zelos' && entry.model === price.model ? price.pricing : undefined,
      purpose:modelCall ? entry.kind : entry.kind === 'cache_warm' ? 'cache_warm' : 'extension',
    });
  }
  async recover(manager: SessionManager) {
    for (const entry of manager.getEntries()) if (entry.type === 'usage') await this.record(entry, manager);
  }
}
