<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { api, post } from '@/lib/api';
import { useZelos } from '@/stores/zelos';
import ContextUsageRing from './ContextUsageRing.vue';
import ModelRequestMetrics,{type ModelRequestMetric} from './ModelRequestMetrics.vue';
import AgentRecoveryNotice from './AgentRecoveryNotice.vue';
import type { RecoveryState } from '@/lib/agent-recovery';
import { compactTokens, usageRows, type ContextUsage } from '@/lib/context-usage';
import { TooltipProvider, TooltipRoot, TooltipTrigger, TooltipPortal, TooltipContent } from 'reka-ui';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

type Context = ContextUsage;
type Operation = { id: string; kind?: 'tree'; summarize?: boolean; status: string; error?: string; model?: string; startedAt?: string; finishedAt?: string; result?: Summary; recovery?: RecoveryState };
type Summary = { entryId?: string; timestamp?: string; summary?: string; summaryTruncated?: boolean; tokensBefore?: number; estimatedTokensAfter?: number; reason?: string; success?: boolean; aborted?: boolean; error?: string; usage?: {input:number;output:number;cacheRead:number;cacheWrite:number} };
type View = { requests?:ModelRequestMetric[];compactionSettings?:{enabled:boolean;reserveTokens:number;keepRecentTokens:number}; busy: boolean; executing?: boolean; canCompact: boolean; reason: string; version: string | null; context: Context | null; operation: Operation | null; history: Summary[]; model: {name:string;provider:string;contextWindow:number};runtime?:{compaction?:{enabled:boolean;reserveTokens:number;keepRecentTokens:number};state:string;resident:boolean;cache?:{mode:string;state:string;reasonText?:string;nextWarmAt?:number;extensionOverride?:boolean;statisticsError?:string;waste?:{missedTokens:number;missedCost:number;missCount:number};decision?:{warmCost:number;missCost:number;continuationProbability:number;expectedSavings:number;economicsAvailable:boolean}}} };
const props = defineProps<{taskId:string; operation?:Operation; context?:Context; refreshKey?:string | number; readOnly?:boolean}>();
const emit = defineEmits<{busy:[value:boolean]; changed:[]}>();
const zelos = useZelos(), open = ref(false), value = ref<View>(), loading = ref(false), sending = ref(false), cancelling = ref(false), error = ref('');
let generation=0, scope=0, timer:ReturnType<typeof setTimeout>|undefined, fingerprint='', requestId='';
const active = (operation?:Operation|null) => ['running','prepared','cancelling'].includes(operation?.status || '');
const busy = computed(() => !!value.value?.busy || active(props.operation));
const context = computed(() => value.value?.context || props.context);
const used = computed(() => context.value?.tokens ?? null);
const capacity = computed(() => context.value?.contextWindow || value.value?.model.contextWindow || null);
const estimated = computed(() => context.value?.estimated || (context.value?.tokens == null && used.value != null));
const percent = computed(() => used.value != null && capacity.value ? Math.round(used.value / capacity.value * 1000) / 10 : null);
const remaining = computed(() => used.value != null && capacity.value ? Math.max(0, capacity.value - used.value) : null);
const compactNumber = compactTokens;
const rows = computed(() => usageRows(context.value));
const canCompact = computed(() => !!value.value?.canCompact && !loading.value && !sending.value && !busy.value && !props.readOnly);
const currentOperation = computed(() => value.value?.operation || props.operation);
const navigating = computed(() => currentOperation.value?.kind === 'tree');
const usageLabel = computed(() => busy.value ? navigating.value ? '正在切换会话节点' : '正在整理对话上下文' : percent.value == null ? '查看上下文用量' : `${estimated.value ? '约 ' : ''}${percent.value.toFixed(1)}% · ${compactNumber(used.value)} / ${compactNumber(capacity.value)} 上下文已使用`);
const emptyLabel = computed(() => loading.value ? '正在加载用量信息…' : value.value?.executing ? '正在生成回复，用量将在本轮结束后更新' : '本会话暂无用量，发送一条消息后可查看');
const operationProblem = computed(() => value.value?.operation?.error || '');
const cache=computed(()=>value.value?.runtime?.cache);
const money=(value:number)=>Number.isFinite(value)?'$'+value.toFixed(5):'未知';
const stateLabel = computed(() => (navigating.value
  ? {running:currentOperation.value?.summarize ? '正在生成分支摘要' : '正在切换会话节点',prepared:'正在保存分支',cancelling:'正在取消切换',completed:'节点已切换',cancelled:'已取消切换',failed:'切换失败',interrupted:'切换已中断'}
  : {running:'正在生成摘要',prepared:'正在保存摘要',cancelling:'正在取消',completed:'压缩完成',cancelled:'已取消压缩',failed:'压缩失败',interrupted:'压缩已中断'})[currentOperation.value?.status || ''] || '');
const format = (count?:number|null) => count == null ? '待更新' : count.toLocaleString('zh-CN');
function poll() { clearTimeout(timer); if (busy.value || open.value) timer=setTimeout(() => { void load(); },busy.value ? 1500 : 5000); }
async function load() {
  const current=++generation, previousBusy=busy.value; loading.value=true;
  try {
    const data=await api<View>(`/tasks/${props.taskId}/context`);
    if (current!==generation) return;
    value.value=data; error.value='';
    if(!data.busy && data.operation?.id===requestId){fingerprint='';requestId='';}
    if (previousBusy && !data.busy) { cancelling.value=false; emit('changed'); }
  } catch(e) { if(current===generation) error.value=(e as Error).message; }
  finally { if(current===generation) { loading.value=false; poll(); } }
}
watch(busy,flag=>emit('busy',flag),{immediate:true});
watch([() => props.taskId, () => zelos.user?.id],()=>{ generation++;scope++;clearTimeout(timer);value.value=undefined;open.value=false;error.value='';sending.value=false;cancelling.value=false;fingerprint='';requestId=''; });
watch(() => [props.refreshKey,props.taskId,props.operation?.status,zelos.modelConfig.options.contextWindow,zelos.modelConfig.options.contextWindowMode],()=>{ void load(); },{immediate:true});
onBeforeUnmount(()=>{generation++;scope++;clearTimeout(timer);});
watch(open, flag => { if (flag) { error.value='';void load(); } else poll(); });
// Idle history may carry an old capacity snapshot; keep the freshly resolved
// server value. Live execution events remain authoritative while streaming.
watch(() => props.context, next => { if (next && value.value?.executing) value.value.context = next; });
async function compact(instructions = '') {
  if(!value.value?.canCompact || !value.value.version || sending.value || props.readOnly) return;
  const current=scope,id=props.taskId,version=value.value.version;
  const key=JSON.stringify([id,version,instructions]);if(key!==fingerprint){fingerprint=key;requestId=crypto.randomUUID();}
  sending.value=true;error.value='';
  try {
    const result=await post<{operation:Operation}>(`/tasks/${id}/context/compact`,{idempotencyKey:requestId,version,instructions});
    if(current!==scope)return;
    value.value={...value.value!,operation:result.operation,busy:active(result.operation),canCompact:false};
    emit('changed');await load();
  } catch(e) { if(current===scope){await load();if(current===scope)error.value=(e as Error).message;} }
  finally { if(current===scope)sending.value=false; }
}
async function cancel() {
  const operation=value.value?.operation;if(!operation || cancelling.value || props.readOnly)return;
  const current=scope,id=props.taskId;cancelling.value=true;error.value='';
  try { await post(`/tasks/${id}/context/cancel`,{id:operation.id});if(current===scope)await load(); }
  catch(e){if(current===scope){cancelling.value=false;await load();if(current===scope)error.value=(e as Error).message;}}
}
defineExpose({ compact: async (instructions = '') => {
  // Loading before opening avoids racing the popover's own open watcher.
  await load();
  if (!value.value?.canCompact || busy.value || props.readOnly) throw Error(error.value || value.value?.reason || '当前会话还不能压缩，请等待回答结束或积累更多上下文');
  open.value = true;
  await compact(instructions); if (error.value) throw Error(error.value);
} });
</script>
<template>
  <Popover v-model:open="open">
    <PopoverAnchor as-child><span class="context-anchor"><TooltipProvider :delay-duration="250">
      <TooltipRoot :disabled="open">
        <TooltipTrigger as-child><PopoverTrigger as-child>
          <button type="button" class="context-trigger" :aria-label="usageLabel">
            <ContextUsageRing :percent="percent" :busy="busy" :size="16" />
          </button>
        </PopoverTrigger></TooltipTrigger>
        <TooltipPortal><TooltipContent side="top" :side-offset="8" class="context-tooltip">{{ usageLabel }}</TooltipContent></TooltipPortal>
      </TooltipRoot>
    </TooltipProvider></span></PopoverAnchor>
    <PopoverContent side="top" align="end" :side-offset="8" class="context-popover gap-0 ring-0" aria-label="上下文用量">
      <div class="context-heading">
        <h3>上下文用量</h3>
        <div class="context-heading-actions">
          <button type="button" aria-label="刷新用量" :disabled="loading" @click="load()"><Icon name="RefreshCw" :size="13" :class="{spin:loading}" /></button>
          <button type="button" aria-label="关闭上下文用量" @click="open=false"><Icon name="X" :size="15" /></button>
        </div>
      </div>
        <template v-if="percent != null">
          <div class="context-overview">
            <strong>{{ percent.toFixed(1) }}<small>%</small></strong>
            <span :title="`${format(used)} / ${format(capacity)} tokens`">已使用 {{ compactNumber(used) }} / {{ compactNumber(capacity) }}</span>
          </div>
          <div class="context-bar" role="img" :aria-label="usageLabel">
            <div class="context-bar-fill" :style="{width:`${Math.min(100,Math.max(0,percent))}%`}">
              <span v-for="row in rows" :key="row.key" :style="{width:`${row.width}%`,background:row.color}" :title="`${row.name}：约 ${format(row.tokens)} tokens`" />
              <span v-if="!rows.length" class="context-bar-unknown" />
            </div>
          </div>
          <div v-if="rows.length" class="context-categories">
            <div v-for="row in rows" :key="row.key" class="context-category" tabindex="0" :title="`${row.description} · 约 ${format(row.tokens)} tokens`" :aria-label="`${row.name}，约 ${format(row.tokens)} tokens，占总容量 ${row.percent}%`">
              <i :style="{background:row.color}" /><span>{{ row.name }}</span><span class="category-value">{{ row.percent }}%</span>
            </div>
          </div>
          <p v-else class="context-caption context-missing">{{ loading ? '正在加载分类明细…' : value?.executing ? '正在执行，分类明细将在本轮结束后更新' : '此会话暂缺分类明细，继续对话后更新' }}</p>
          <div class="context-remaining"><span>可用空间</span><span>{{ compactNumber(remaining) }} tokens</span></div>
        </template>
        <div v-else-if="!error" class="context-empty" role="status"><Icon :name="loading ? 'LoaderCircle' : 'ChartNoAxesCombined'" :size="22" :class="{spin:loading}" /><p>{{ emptyLabel }}</p></div>
      <div v-if="busy || operationProblem" class="context-state" role="status">
        <div><Icon :name="busy ? 'LoaderCircle' : 'Info'" :size="14" :class="{spin:busy}" /><b>{{ stateLabel }}</b>
          <button v-if="busy && !readOnly" type="button" :disabled="cancelling || value?.operation?.status === 'prepared'" @click="cancel">{{ cancelling ? '取消中…' : '取消' }}</button>
        </div>
        <AgentRecoveryNotice v-if="busy && value?.operation?.recovery?.attempt" :recovery="value.operation.recovery" :running="busy" />
        <p v-if="operationProblem">{{ operationProblem }}</p>
      </div>
      <div v-if="error" class="context-error" role="alert"><Icon name="CircleAlert" :size="14" /><p>暂时无法获取用量信息。{{ error }}</p><button type="button" :disabled="loading" @click="load()">重试</button></div>
      <div v-if="!readOnly" class="context-footer">
        <div class="context-auto-row">
          <span>自动压缩</span>
          <Switch v-model="zelos.settings.agent.autoCompact" size="sm" aria-label="自动压缩" :disabled="!zelos.authenticated" />
        </div>
        <button type="button" class="context-compact-button" :disabled="!canCompact" :title="value?.reason || '立即压缩上下文，原始聊天记录仍会保留'" @click="compact()">
          <Icon :name="sending || busy ? 'LoaderCircle' : 'Minimize2'" :size="13" :class="{spin:sending || busy}" />
          <span>{{ sending ? '提交中…' : busy ? navigating ? '切换中…' : '压缩中…' : '立即压缩' }}</span>
        </button>
        <p v-if="value?.reason && !busy" class="context-caption">{{ value.reason }}</p>
      </div>
      <details v-if="cache" class="cache-diagnostics"><summary><Icon name="Database" :size="12"/>缓存预热<span>{{cache.state==='refreshing'?'正在刷新':cache.state==='scheduled'?'已安排':cache.mode==='off'?'已关闭':'等待中'}}</span></summary>
       <p v-if="cache.reasonText">{{cache.reasonText}}</p><p v-if="cache.nextWarmAt">下次刷新：{{new Date(cache.nextWarmAt).toLocaleTimeString()}}</p>
       <template v-if="cache.decision"><p v-if="!cache.decision.economicsAvailable">价格或提示长度未知，暂不评估收益。</p><dl v-else><dt>刷新成本</dt><dd>{{money(cache.decision.warmCost)}}</dd><dt>失效后的额外成本</dt><dd>{{money(cache.decision.missCost)}}</dd><dt>预计继续概率</dt><dd>{{(cache.decision.continuationProbability*100).toFixed(1)}}%</dd><dt>预计节省</dt><dd>{{money(cache.decision.expectedSavings)}}</dd></dl></template>
       <p v-if="cache.extensionOverride">当前决策由插件调整。</p><p>预热会单独计入用量；预热窗口结束不影响任务继续执行。</p>
       <p v-if="cache.waste?.missCount">本会话 {{cache.waste.missCount}} 次显著未命中，{{compactNumber(cache.waste.missedTokens)}} 个提示 token 被重新计费<template v-if="cache.waste.missedCost>0">，额外费用约 {{money(cache.waste.missedCost)}}</template>。</p>
       <p v-if="cache.statisticsError">{{cache.statisticsError}}</p>
      </details>
      <ModelRequestMetrics :requests="value?.requests||[]" :compaction="value?.compactionSettings||value?.runtime?.compaction" />
    </PopoverContent>
  </Popover>
</template>
<style scoped>
.cache-diagnostics{font-size:11px;color:var(--wb-secondary);margin-top:10px;border-top:1px solid var(--wb-line);padding-top:6px}.cache-diagnostics summary{display:flex;gap:6px;align-items:center;cursor:pointer;min-height:24px}.cache-diagnostics summary span{margin-left:auto;color:var(--wb-tertiary)}.cache-diagnostics p{font-size:10px;line-height:1.7;margin:5px 0;color:var(--wb-tertiary)}.cache-diagnostics dl{display:grid;grid-template-columns:1fr auto;gap:4px;margin:7px 0;font-size:10px}.cache-diagnostics dd{font-variant-numeric:tabular-nums}
.context-trigger { display:inline-flex; align-items:center; justify-content:center; width:32px; height:32px; flex:none; border-radius:50%; color:var(--wb-secondary); transition:background .15s,color .15s; }
.context-anchor { display:inline-flex; flex:none; }
.context-trigger:hover,.context-trigger[data-state="open"] { background:var(--wb-panel); color:var(--wb-text); }
:global(.context-popover[data-slot="popover-content"]) { width:280px; max-width:calc(100vw - 24px); max-height:min(560px,var(--reka-popover-content-available-height,75vh)); overflow:auto; padding:13px 14px; gap:0; border:1px solid var(--z-border-strong); border-radius:13px; background:var(--wb-surface); color:var(--wb-text); box-shadow:var(--wb-shadow),var(--z-surface-highlight); }
:global(.context-tooltip) { z-index:120; max-width:280px; padding:7px 10px; border:1px solid var(--wb-line); border-radius:8px; background:var(--wb-surface); color:var(--wb-text); box-shadow:0 4px 16px #0002; font-size:12px; }
.context-heading { display:flex; align-items:center; gap:6px; }.context-heading h3 { font-size:13px; font-weight:600; }.context-heading-actions { display:flex; margin-left:auto; gap:2px; }
.context-heading button { display:grid; place-items:center; width:24px; height:24px; border-radius:6px; color:var(--wb-tertiary); }.context-heading button:hover { background:var(--wb-panel); color:var(--wb-text); }
.context-overview { display:flex; gap:10px; align-items:baseline; padding:6px 0; font-variant-numeric:tabular-nums; }
.context-overview strong { font-size:21px; font-weight:650; letter-spacing:-.03em; line-height:26px; }.context-overview small { font-size:15px; margin-left:1px; }.context-overview>span { font-size:11px; color:var(--wb-secondary); white-space:nowrap; }
.context-bar { height:6px; border-radius:999px; overflow:hidden; background:var(--wb-panel); box-shadow:inset 0 0 0 1px var(--wb-line); margin-bottom:8px; }.context-bar-fill { height:100%; display:flex; transition:width .3s ease; }.context-bar-fill>span { height:100%; flex-shrink:0; box-shadow:inset -1px 0 var(--wb-surface); }.context-bar-unknown { width:100%; background:var(--wb-secondary); }
.context-category { display:flex; align-items:center; gap:8px; min-height:23px; padding:0 4px; margin:0 -4px; font-size:12px; border-radius:6px; transition:background-color 120ms ease; }.context-category:hover { background:var(--wb-hover); }.context-category i { width:7px; height:7px; border-radius:2px; flex:none; }.category-value { margin-left:auto; color:var(--wb-secondary); font-size:11px; font-variant-numeric:tabular-nums; }
.context-caption { color:var(--wb-tertiary); font-size:10px; line-height:1.7; margin:9px 0 0; }.context-missing { margin:12px 0; }
.context-remaining { display:flex; justify-content:space-between; margin-top:6px; font-size:11px; color:var(--wb-tertiary); font-variant-numeric:tabular-nums; }
.context-empty { display:flex; flex-direction:column; align-items:center; gap:10px; padding:24px 8px; text-align:center; color:var(--wb-tertiary); font-size:12px; line-height:1.8; }
.context-state { padding:10px; background:var(--wb-panel); border-radius:9px; margin:12px 0 0; font-size:11px; }.context-state>div { display:flex; align-items:center; gap:6px; }.context-state b { font-weight:500; }.context-state button { margin-left:auto; }.context-state p { font-size:11px; line-height:1.7; margin-top:7px; overflow-wrap:anywhere; }
.context-error { display:flex; align-items:flex-start; gap:6px; font-size:11px; line-height:1.7; margin-top:12px; color:var(--destructive); }.context-error svg { flex:none; margin-top:3px; }.context-error p { flex:1; overflow-wrap:anywhere; }.context-error button { flex:none; text-decoration:underline; }
.context-footer { display:grid; grid-template-columns:1fr auto; align-items:center; column-gap:10px; margin-top:9px; padding-top:9px; border-top:1px solid var(--wb-line); }.context-footer>.context-caption { grid-column:1 / -1; margin-top:6px; }
.context-auto-row { display:flex; align-items:center; gap:8px; min-width:0; font-size:11px; white-space:nowrap; color:var(--wb-secondary); }
.context-compact-button { display:flex; align-items:center; justify-content:center; gap:5px; height:28px; padding:0 8px; border:1px solid var(--wb-line); border-radius:8px; background:var(--wb-panel); font-size:11px; font-weight:500; }
.context-compact-button:hover:not(:disabled) { background:var(--wb-hover); }
button:disabled { opacity:.5; cursor:not-allowed; }button:focus-visible,.context-category:focus-visible { outline:2px solid var(--z-focus-line); outline-offset:2px; }
.spin { animation:context-spin 1.4s linear infinite; }@keyframes context-spin { to { transform:rotate(360deg); } }@media(prefers-reduced-motion:reduce) { .spin { animation:none; }.context-bar-fill { transition:none; } }
</style>
