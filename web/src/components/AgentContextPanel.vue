<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { api, post } from '@/lib/api';
import { useZelos } from '@/stores/zelos';
import MarkdownText from './MarkdownText.vue';
import ContextUsageRing from './ContextUsageRing.vue';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

type Context = { tokens: number | null; estimatedTokens?: number; contextWindow: number; percent: number | null; estimated?: boolean };
type Operation = { id: string; status: string; error?: string; model?: string; startedAt?: string; finishedAt?: string; result?: Summary };
type Summary = { entryId?: string; timestamp?: string; summary?: string; summaryTruncated?: boolean; tokensBefore?: number; estimatedTokensAfter?: number; reason?: string; success?: boolean; aborted?: boolean; error?: string; usage?: {input:number;output:number;cacheRead:number;cacheWrite:number} };
type View = { busy: boolean; canCompact: boolean; reason: string; version: string | null; context: Context | null; operation: Operation | null; history: Summary[]; model: {name:string;provider:string;contextWindow:number} };
const props = defineProps<{taskId:string; operation?:Operation; context?:Context; refreshKey?:string | number; readOnly?:boolean}>();
const emit = defineEmits<{busy:[value:boolean]; changed:[]}>();
const zelos = useZelos(), open = ref(false), value = ref<View>(), loading = ref(false), sending = ref(false), cancelling = ref(false), error = ref(''), instructions = ref('');
let generation=0, scope=0, timer:ReturnType<typeof setTimeout>|undefined, fingerprint='', requestId='';
const active = (operation?:Operation|null) => ['running','prepared','cancelling'].includes(operation?.status || '');
const busy = computed(() => !!value.value?.busy || active(props.operation));
const context = computed(() => value.value?.context || props.context);
const used = computed(() => context.value?.tokens ?? context.value?.estimatedTokens ?? null);
const capacity = computed(() => context.value?.contextWindow || value.value?.model.contextWindow || null);
const estimated = computed(() => context.value?.estimated || (context.value?.tokens == null && used.value != null));
const percent = computed(() => used.value != null && capacity.value ? Math.round(used.value / capacity.value * 100) : context.value?.percent == null ? null : Math.round(context.value.percent));
const remaining = computed(() => used.value != null && capacity.value ? Math.max(0, capacity.value - used.value) : null);
const compactNumber = (count?: number | null) => count == null ? '—' : count >= 1_000_000 ? `${Number((count / 1_000_000).toFixed(2))}M` : count >= 1000 ? `${Number((count / 1000).toFixed(1))}k` : String(count);
const operationProblem = computed(() => value.value?.operation?.error || '');
const stateLabel = computed(() => ({running:'正在生成摘要',prepared:'正在保存摘要',cancelling:'正在取消',completed:'压缩完成',cancelled:'已取消压缩',failed:'压缩失败',interrupted:'压缩已中断'})[value.value?.operation?.status || ''] || '');
const format = (count?:number|null) => count == null ? '待更新' : count.toLocaleString('zh-CN');
function poll() { clearTimeout(timer); if (busy.value) timer=setTimeout(() => { void load(); },1500); }
async function load() {
  const current=++generation, previousBusy=busy.value; loading.value=true;
  try {
    const data=await api<View>(`/tasks/${props.taskId}/context`);
    if (current!==generation) return;
    value.value=data;
    if(!data.busy && data.operation?.id===requestId){fingerprint='';requestId='';}
    if (previousBusy && !data.busy) { cancelling.value=false; emit('changed'); }
  } catch(e) { if(current===generation) error.value=(e as Error).message; }
  finally { if(current===generation) { loading.value=false; poll(); } }
}
watch(busy,flag=>emit('busy',flag),{immediate:true});
watch(() => [props.taskId,zelos.user?.id],()=>{ generation++;scope++;clearTimeout(timer);value.value=undefined;open.value=false;instructions.value='';error.value='';sending.value=false;cancelling.value=false;fingerprint='';requestId=''; });
watch(() => [props.refreshKey,props.taskId,props.operation?.status],()=>{ if(open.value || busy.value) void load(); },{immediate:true});
onBeforeUnmount(()=>{generation++;scope++;clearTimeout(timer);});
watch(open, flag => { if (flag) { error.value='';void load(); } });
watch(() => props.context, next => { if (next && value.value) value.value.context = next; });
async function compact() {
  if(!value.value?.canCompact || !value.value.version || sending.value || props.readOnly) return;
  const current=scope,id=props.taskId,version=value.value.version,text=instructions.value.trim();
  const key=JSON.stringify([id,version,text]);if(key!==fingerprint){fingerprint=key;requestId=crypto.randomUUID();}
  sending.value=true;error.value='';
  try {
    const result=await post<{operation:Operation}>(`/tasks/${id}/context/compact`,{idempotencyKey:requestId,version,instructions:text});
    if(current!==scope)return;
    value.value={...value.value!,operation:result.operation,busy:active(result.operation),canCompact:false};
    emit('changed');await load();
  } catch(e) { if(current===scope){error.value=(e as Error).message;await load();} }
  finally { if(current===scope)sending.value=false; }
}
async function cancel() {
  const operation=value.value?.operation;if(!operation || cancelling.value || props.readOnly)return;
  const current=scope,id=props.taskId;cancelling.value=true;error.value='';
  try { await post(`/tasks/${id}/context/cancel`,{id:operation.id});if(current===scope)await load(); }
  catch(e){if(current===scope){error.value=(e as Error).message;cancelling.value=false;await load();}}
}
</script>
<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <button type="button" class="context-trigger" :title="busy ? '正在整理对话' : '查看对话用量'" aria-label="查看对话用量">
        <ContextUsageRing :percent="percent" :busy="busy" />
        <span>{{ busy ? '整理中' : percent == null ? '用量' : `${percent}%` }}</span>
      </button>
    </PopoverTrigger>
    <PopoverContent side="top" align="end" :side-offset="12" class="context-popover gap-0 ring-0">
      <div class="context-heading">
        <h3>对话用量</h3><span v-if="estimated" class="estimate-tag">估算</span>
        <button type="button" aria-label="刷新用量" title="刷新用量" :disabled="loading" @click="error='';load()"><Icon name="RefreshCw" :size="13" :class="{spin:loading}" /></button>
      </div>
      <div class="context-overview">
        <div class="context-chart" role="img" :aria-label="percent == null ? '用量尚未更新' : `上下文已使用 ${percent}%`">
          <ContextUsageRing :percent="percent" :size="76" />
          <strong>{{ percent == null ? '—' : percent }}<small v-if="percent != null">%</small></strong>
        </div>
        <div class="context-numbers">
          <span>当前上下文</span>
          <p :title="`${format(used)} / ${format(capacity)} tokens`"><b>{{ compactNumber(used) }}</b><span> / {{ compactNumber(capacity) }} tokens</span></p>
          <small>{{ remaining == null ? '首次回复后更新' : `剩余 ${compactNumber(remaining)} tokens` }}</small>
        </div>
      </div>
      <p class="context-caption">统计模型当前携带的内容，整理后聊天记录仍会保留。</p>
      <div v-if="busy || operationProblem" class="context-state" role="status">
        <div><Icon :name="busy ? 'LoaderCircle' : 'Info'" :size="14" :class="{spin:busy}" /><b>{{ stateLabel }}</b>
          <button v-if="busy && !readOnly" type="button" :disabled="cancelling || value?.operation?.status === 'prepared'" @click="cancel">{{ cancelling ? '取消中…' : '取消' }}</button>
        </div>
        <p v-if="operationProblem">{{ operationProblem }}</p>
      </div>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <details v-if="!readOnly" class="context-options">
        <summary>整理选项<Icon name="ChevronDown" :size="12" /></summary>
        <label>需要重点保留的内容<span>可选</span>
          <textarea v-model="instructions" rows="2" maxlength="2000" :disabled="busy || sending" placeholder="例如：接口约定、已确认结论、未完成事项" />
        </label>
        <p>整理会调用当前模型，并计入用量。</p>
      </details>
      <details v-if="value?.history.length" class="context-history">
        <summary>摘要记录<span>{{ value.history.length }}</span><Icon name="ChevronDown" :size="12" /></summary>
        <details v-for="(item,index) in value.history" :key="item.entryId || item.timestamp || index" class="history-item">
          <summary><Icon name="FileText" :size="13" /><span>{{ item.timestamp ? new Date(item.timestamp).toLocaleString('zh-CN', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}) : '整理记录' }}</span><Icon name="ChevronDown" :size="12" /></summary>
          <div class="context-summary">
            <p v-if="item.error || item.aborted">{{ item.error || '本次整理已取消' }}</p>
            <MarkdownText v-if="item.summary" :text="item.summary" />
            <p v-if="item.summaryTruncated">此处显示部分摘要，完整记录已保存。</p>
            <p v-if="item.tokensBefore != null">整理前 {{ format(item.tokensBefore) }} tokens</p>
          </div>
        </details>
      </details>
      <div v-if="!readOnly" class="context-actions">
        <p>{{ value?.reason || (loading ? '正在更新用量…' : zelos.settings.agent.autoCompact ? '接近容量时自动整理' : '可手动整理较早的内容') }}</p>
        <Button size="sm" :disabled="!value?.canCompact || loading || sending || busy" @click="compact">{{ sending ? '提交中…' : '整理对话' }}</Button>
      </div>
    </PopoverContent>
  </Popover>
</template>
<style scoped>
.context-trigger { display:inline-flex; align-items:center; gap:5px; padding:5px 7px; border-radius:8px; font-size:11px; color:var(--wb-tertiary); font-variant-numeric:tabular-nums; white-space:nowrap; transition:background .15s,color .15s; }
.context-trigger:hover,.context-trigger[data-state="open"] { background:var(--wb-panel); color:var(--wb-text); }
.context-popover { width:360px; max-width:calc(100vw - 32px); max-height:min(560px,75vh); overflow:auto; padding:18px; border:1px solid var(--wb-line); border-radius:16px; background:var(--wb-surface); color:var(--wb-text); box-shadow:0 12px 48px #00000014,0 2px 8px #00000006; }
.context-heading { display:flex; align-items:center; gap:8px; }.context-heading h3 { font-size:13px; font-weight:600; }
.context-heading>button { display:grid; place-items:center; margin-left:auto; width:25px; height:25px; border-radius:7px; color:var(--wb-tertiary); }.context-heading>button:hover { background:var(--wb-panel); }
.estimate-tag { padding:2px 5px; border-radius:4px; background:var(--wb-panel); color:var(--wb-tertiary); font-size:10px; }
.context-overview { display:flex; gap:18px; align-items:center; padding:22px 2px 18px; }
.context-chart { position:relative; display:grid; place-items:center; flex:none; }.context-chart>strong { position:absolute; font-size:19px; font-weight:500; letter-spacing:-.04em; font-variant-numeric:tabular-nums; }.context-chart small { font-size:10px; margin-left:1px; color:var(--wb-tertiary); }
.context-numbers { min-width:0; }.context-numbers>span { font-size:11px; color:var(--wb-secondary); }.context-numbers p { margin:5px 0 3px; white-space:nowrap; }.context-numbers b { font-size:23px; letter-spacing:-.03em; font-weight:500; font-variant-numeric:tabular-nums; }.context-numbers p span { font-size:11px; color:var(--wb-tertiary); }.context-numbers>small { font-size:11px; color:var(--wb-tertiary); }
.context-caption { color:var(--wb-tertiary); font-size:11px; line-height:1.7; margin:0 0 16px; }
.context-state { padding:10px; background:var(--wb-panel); border-radius:9px; margin:12px 0; font-size:11px; }.context-state>div { display:flex; align-items:center; gap:6px; }.context-state b { font-weight:500; }.context-state button { margin-left:auto; }.context-state p,.form-error { font-size:11px; line-height:1.7; margin-top:7px; overflow-wrap:anywhere; }
.context-options,.context-history { border-top:1px solid var(--wb-line); }
summary { list-style:none; display:flex; align-items:center; gap:7px; padding:11px 0; cursor:pointer; font-size:11px; color:var(--wb-secondary); }summary::-webkit-details-marker { display:none; }summary>svg:last-child { margin-left:auto; transition:transform .15s; }details[open]>summary>svg:last-child { transform:rotate(180deg); }
.context-options label { display:block; font-size:11px; margin:2px 0 8px; }.context-options label span { margin-left:6px; color:var(--wb-tertiary); }.context-options textarea { display:block; width:100%; margin-top:8px; padding:8px 10px; border:1px solid var(--wb-line); border-radius:8px; background:var(--wb-panel); color:var(--wb-text); line-height:1.7; resize:vertical; }.context-options p { font-size:10px; color:var(--wb-tertiary); margin-bottom:12px; }
.context-history>summary>span { color:var(--wb-tertiary); font-size:10px; }.history-item { padding:0 10px; border-radius:8px; background:var(--wb-panel); margin-bottom:6px; }.context-summary { max-height:240px; overflow:auto; padding:0 0 10px; }.context-summary :deep(.markdown-body) { font-size:12px; }.context-summary>p { font-size:10px; color:var(--wb-tertiary); line-height:1.8; }
.context-actions { display:flex; align-items:center; gap:12px; margin-top:6px; padding-top:14px; border-top:1px solid var(--wb-line); }.context-actions>p { flex:1; font-size:10px; line-height:1.7; color:var(--wb-tertiary); }.context-actions>button { border-radius:8px; font-size:11px; flex-shrink:0; }
button:disabled,textarea:disabled { opacity:.5; }button:focus-visible,textarea:focus-visible,summary:focus-visible { outline:2px solid var(--wb-brand); outline-offset:2px; }
.spin { animation:context-spin 1.4s linear infinite; }@keyframes context-spin { to { transform:rotate(360deg); } }@media(prefers-reduced-motion:reduce) { .spin { animation:none; } }
</style>
