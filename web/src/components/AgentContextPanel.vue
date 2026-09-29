<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { api, post } from '@/lib/api';
import { useZelos } from '@/stores/zelos';
import MarkdownText from './MarkdownText.vue';

type Context = { tokens: number | null; estimatedTokens?: number; contextWindow: number; percent: number | null; estimated?: boolean };
type Operation = { id: string; status: string; error?: string; model?: string; startedAt?: string; finishedAt?: string; result?: Summary };
type Summary = { entryId?: string; timestamp?: string; summary?: string; summaryTruncated?: boolean; tokensBefore?: number; estimatedTokensAfter?: number; reason?: string; success?: boolean; aborted?: boolean; error?: string; usage?: {input:number;output:number;cacheRead:number;cacheWrite:number} };
type View = { busy: boolean; canCompact: boolean; reason: string; version: string | null; context: Context | null; operation: Operation | null; history: Summary[]; model: {name:string;provider:string;contextWindow:number} };
const props = defineProps<{taskId:string; operation?:Operation; context?:Context; refreshKey?:string; readOnly?:boolean}>();
const emit = defineEmits<{busy:[value:boolean]; changed:[]}>();
const zelos = useZelos(), open = ref(false), value = ref<View>(), loading = ref(false), sending = ref(false), cancelling = ref(false), error = ref(''), instructions = ref('');
let generation=0, scope=0, timer:ReturnType<typeof setTimeout>|undefined, fingerprint='', requestId='';
const active = (operation?:Operation|null) => ['running','prepared','cancelling'].includes(operation?.status || '');
const busy = computed(() => value.value?.busy ?? active(props.operation));
const context = computed(() => value.value?.context || props.context);
const percent = computed(() => context.value?.percent == null ? null : Math.round(context.value.percent));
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
function show() { open.value=true;error.value='';void load(); }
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
  <button type="button" :class="['context-trigger',{'is-busy':busy}]" aria-label="对话上下文" @click="show"><Icon :name="busy ? 'LoaderCircle' : 'Gauge'" :size="15" /><span>{{ busy ? '整理中' : percent == null ? '上下文' : `${percent}%` }}</span></button>
  <Modal v-model:open="open" title="对话上下文" description="查看当前用量和已保存摘要，按需整理较早的对话。">
    <div class="context-panel">
      <div class="context-usage"><div><span>当前上下文{{ context?.estimated ? '（估算）' : '' }}</span><b>{{ format(context?.tokens ?? context?.estimatedTokens) }} <small>/ {{ format(context?.contextWindow) }} tokens</small></b></div><span class="context-percent">{{ percent == null ? '—' : `${percent}%` }}</span></div>
      <div class="context-meter" role="meter" aria-label="上下文使用比例" :aria-valuenow="Math.min(100,Math.max(0,percent ?? 0))" aria-valuemin="0" aria-valuemax="100"><span :style="{width:`${Math.min(100,Math.max(0,percent ?? 0))}%`}" /></div>
      <p class="context-note">压缩后显示估算值，下一次模型回复时更新实际用量。整理不会删除聊天记录，也不会改变任务计划和执行结果。</p>
      <p v-if="value?.model.name" class="context-model">使用模型：{{ value.model.name }} <span>· {{ value.model.provider }}</span></p>
      <div v-if="value?.operation" class="context-state" role="status"><div><Icon :name="busy ? 'LoaderCircle' : value.operation.status === 'completed' ? 'CheckCheck' : 'Info'" :size="15" :class="{'spin':busy}"/><b>{{ stateLabel }}</b><button v-if="busy && !readOnly" type="button" :disabled="cancelling || value.operation.status === 'prepared'" @click="cancel">{{ cancelling ? '正在取消…' : value.operation.status === 'prepared' ? '正在保存' : '取消压缩' }}</button></div><p v-if="value.operation.error">{{ value.operation.error }}</p></div>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <template v-if="!readOnly"><label class="context-instructions">摘要重点 <span>可选</span><textarea v-model="instructions" rows="2" maxlength="2000" :disabled="busy || sending" placeholder="例如：保留接口约定、已验证结果和未完成事项" /></label><p class="context-note">压缩会调用当前模型并计入任务与 token 用量。仅在任务停止或完成后执行；取消或失败时保留原上下文。</p></template>
      <div class="context-actions"><p>{{ value?.reason || (loading ? '正在读取上下文…' : '可整理较早的对话，保留近期内容') }}</p><Button variant="outline" size="sm" :disabled="loading" @click="error='';load()">刷新</Button><Button v-if="!readOnly" size="sm" :disabled="!value?.canCompact || loading || sending || busy" @click="compact">{{ sending ? '正在提交…' : '压缩上下文' }}</Button></div>
      <div class="context-history"><h3>已保存的摘要</h3><p v-if="!value?.history.length" class="context-note">尚无压缩摘要。</p><details v-for="(item,index) in value?.history" :key="item.entryId || item.timestamp || index"><summary><Icon name="FileText" :size="14" /><span>{{ item.timestamp ? new Date(item.timestamp).toLocaleString('zh-CN') : '压缩记录' }}</span><small>{{ item.tokensBefore == null ? '' : `原上下文 ${format(item.tokensBefore)} tokens` }}</small><Icon name="ChevronDown" :size="13" /></summary><div class="context-summary"><p v-if="item.error || item.aborted" class="context-note">{{ item.error || '本次自动压缩已取消' }}</p><MarkdownText v-if="item.summary" :text="item.summary" /><p v-if="item.summaryTruncated" class="context-note">摘要展示达到上限，完整记录仍保存在原生会话中。</p><p v-if="item.usage" class="context-note">摘要消耗：输入 {{ format(item.usage.input) }} · 输出 {{ format(item.usage.output) }} · 缓存 {{ format(item.usage.cacheRead+item.usage.cacheWrite) }}</p></div></details></div>
    </div>
  </Modal>
</template>
<style scoped>
.context-trigger{display:flex;align-items:center;gap:6px;padding:6px 8px;border-radius:7px;color:var(--wb-secondary);font-size:11px}.context-trigger:hover{background:var(--wb-panel)}.context-trigger.is-busy svg,.spin{animation:context-spin 1.6s linear infinite}.context-panel{display:grid;gap:14px;max-height:72vh;overflow:auto;padding:2px}.context-usage{display:flex;justify-content:space-between;align-items:center}.context-usage>div{display:grid;gap:9px}.context-usage span,.context-model{font-size:12px;color:var(--wb-secondary)}.context-usage b{font-size:21px;font-weight:500}.context-usage small{font-size:12px;font-weight:400;color:var(--wb-tertiary)}.context-percent{font-size:20px!important}.context-meter{height:4px;background:var(--wb-line);border-radius:3px;overflow:hidden}.context-meter span{display:block;height:100%;background:var(--wb-secondary);transition:width .3s ease}.context-note{font-size:11px;line-height:1.8;color:var(--wb-tertiary)}.context-model span{color:var(--wb-tertiary)}.context-state{background:var(--wb-panel);border:1px solid var(--wb-line);border-radius:10px;padding:12px;font-size:12px}.context-state>div{display:flex;align-items:center;gap:8px}.context-state b{font-weight:500}.context-state button{margin-left:auto;font-size:11px;text-decoration:underline}.context-state p{line-height:1.8;margin-top:8px;overflow-wrap:anywhere}.context-instructions{font-size:12px;display:block}.context-instructions>span{font-size:11px;color:var(--wb-tertiary);margin-left:8px}.context-instructions textarea{display:block;width:100%;resize:vertical;line-height:1.8;margin-top:8px;background:var(--wb-surface);border:1px solid var(--wb-line);border-radius:9px;padding:10px;font-size:12px;color:var(--wb-text)}.context-actions{display:flex;align-items:center;gap:8px}.context-actions p{flex:1;color:var(--wb-tertiary);font-size:11px;line-height:1.7}.context-history{border-top:1px solid var(--wb-line);padding-top:14px}.context-history h3{font-size:12px;font-weight:500;margin-bottom:10px}.context-history details{border:1px solid var(--wb-line);border-radius:9px;margin-top:8px;overflow:hidden}.context-history summary{display:flex;align-items:center;gap:7px;padding:12px;cursor:pointer;font-size:11px}.context-history summary small{margin-left:auto;color:var(--wb-tertiary);font-size:10px}.context-summary{padding:0 12px 12px;overflow-wrap:anywhere}.context-summary :deep(.markdown-body){font-size:12px}.form-error{font-size:12px;line-height:1.8}button:disabled,textarea:disabled{opacity:.55}button:focus-visible,textarea:focus-visible{outline:2px solid var(--wb-brand);outline-offset:2px}@keyframes context-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.context-trigger.is-busy svg,.spin{animation:none}.context-meter span{transition:none}}
</style>
