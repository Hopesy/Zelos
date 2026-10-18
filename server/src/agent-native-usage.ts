import type { SessionEntry, SessionManager } from '@earendil-works/pi-coding-agent';
type UsageEntry = Extract<SessionEntry, {type:'usage'}>;
import type { ModelPricing } from './model-pricing.js';
import type { UsageService } from './usage.js';

type Context = { owner: string; task: string; model: string; provider: string; pricing?: ModelPricing; version?: number };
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
    const next = { owner: this.owner, task: this.task, ...value, version:2 };
    const latest=manager.getEntries().filter(entry=>entry.type==='custom'&&entry.customType===marker).at(-1);
    const previous=latest?context(latest,this.owner,this.task):undefined;
    if (JSON.stringify(previous) !== JSON.stringify(next)) manager.appendCustomEntry(marker, next);
  }
  private pricing(entry:SessionEntry,manager:SessionManager){
    let price: Context | undefined;
    for (const item of manager.getEntries()) {
      if (item.id === entry.id) break;
      if(item.type==='custom'&&item.customType===marker)price=context(item,this.owner,this.task);
    }
    return price;
  }
  async record(entry: UsageEntry, manager: SessionManager, price:Context|null=this.pricing(entry,manager)||null) {
    if (!price) return;
    const modelCall = ['plugin-model','model_classify','model_generate_images','compaction','branch','session_title','workspace-hook'].includes(entry.kind);
    let modelPricing: ModelPricing | undefined;
    if (modelCall) { try { modelPricing = JSON.parse(entry.note || '{}').pricing; } catch { /* unknown price */ } }
    await this.usage.record(this.owner, this.task, entry.usage, { id:`native:${this.task}:${entry.id}`, model:entry.model,
      provider:entry.provider === 'zelos' ? price.provider : entry.provider,
      pricing:modelCall ? modelPricing : entry.provider === 'zelos' && entry.model === price.model ? price.pricing : undefined,
      purpose:modelCall ? entry.kind : entry.kind === 'cache_warm' ? 'cache_warm' : 'extension',created:entry.timestamp,
    });
  }
  async recordResponse(entry:Extract<SessionEntry,{type:'message'}>,manager:SessionManager,price:Context|null=this.pricing(entry,manager)||null){
    // Version 1 response events were billed separately. Only replay responses
    // after the v2 marker; upgrading must not bill historical replies again.
    if(price?.version!==2||entry.message.role!=='assistant')return;
    const message=entry.message;
    const snapshot=(message as any).zelosBilling;
    const pricing=snapshot?.taskId===this.task?snapshot.pricing:message.model===price.model?price.pricing:undefined;
    await this.usage.record(this.owner,this.task,message.usage,{id:`native:${this.task}:${entry.id}`,model:message.model,
      provider:message.provider==='zelos'?price.provider:message.provider,
      pricing,purpose:'response',created:entry.timestamp});
  }
  async recover(manager: SessionManager) {
    const recorded=await this.usage.recordedIds(this.owner,this.task);
    let price:Context|undefined;
    for (const entry of manager.getEntries()) {
      // Reset even for another task's marker: imported/forked history does not
      // acquire the current task's billing identity by following an old marker.
      if(entry.type==='custom'&&entry.customType===marker)price=context(entry,this.owner,this.task);
      if(recorded.has(`native:${this.task}:${entry.id}`))continue;
      if (entry.type === 'usage') await this.record(entry,manager,price||null);
      else if(entry.type==='message'&&entry.message.role==='assistant')await this.recordResponse(entry,manager,price||null);
    }
  }
}
