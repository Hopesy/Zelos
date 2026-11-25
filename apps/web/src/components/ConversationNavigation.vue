<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { api, post } from '@/lib/api';
import AgentRecoveryNotice from './AgentRecoveryNotice.vue';
import type { RecoveryState } from '@/lib/agent-recovery';
type Operation = { id: string; kind?: string; status: string; error?: string; summarize?: boolean; navigationSummary?: { summary: string }; recovery?: RecoveryState };
const props = defineProps<{ taskId: string; node?: { id: string; role?: string; type: string; current: boolean } | null; version?: string | null; disabled?: boolean; operation?: Operation }>();
const emit = defineEmits<{ changed: []; completed: [] }>();
const operation = ref<Operation>(), summarize = ref(false), instructions = ref(''), sending = ref(false), cancelling = ref(false), error = ref('');
const active = (value?: Operation) => !!value && ['running', 'prepared', 'cancelling'].includes(value.status);
const busy = computed(() => active(operation.value));
const treeOperation = computed(() => operation.value?.kind === 'tree' ? operation.value : undefined);
const status = computed(() => ({ running: treeOperation.value?.summarize ? '正在整理离开分支的摘要…' : '正在切换会话节点…', prepared: '正在保存分支…', cancelling: '正在取消切换…', failed: '切换失败', interrupted: '切换已中断', cancelled: '已取消切换', completed: '已切换节点' })[treeOperation.value?.status || ''] || '');
let epoch = 0, request: AbortController | undefined, timer: ReturnType<typeof setTimeout> | undefined, submission: { fingerprint: string; id: string } | undefined;
const completed = new Set<string>();
function accept(value?: Operation) {
  const wasBusy = busy.value;
  operation.value = value;
  if (value?.kind === 'tree' && value.status === 'completed' && (wasBusy || submission?.id === value.id) && !completed.has(value.id)) {
    completed.add(value.id); emit('completed');
  }
  if (value && !active(value) && submission?.id === value.id) submission = undefined;
}
function schedule() { clearTimeout(timer); if (busy.value) timer = setTimeout(() => { void load(); }, 900); }
async function load() {
  request?.abort(); const controller = new AbortController(); request = controller; const current = epoch;
  try {
    const data = await api<{ operation?: Operation }>(`/tasks/${props.taskId}/context`, { signal: controller.signal });
    if (controller.signal.aborted || current !== epoch) return; accept(data.operation); error.value = '';
  } catch (e) { if (!controller.signal.aborted && current === epoch) error.value = (e as Error).message; }
  finally { if (current === epoch && !controller.signal.aborted) schedule(); }
}
watch(() => props.operation, value => { accept(value); schedule(); }, { immediate: true });
watch(() => props.taskId, () => { epoch++; request?.abort(); clearTimeout(timer); operation.value = undefined; submission = undefined; error.value = ''; });
watch(() => props.node?.id, () => { instructions.value = ''; summarize.value = false; error.value = ''; submission = undefined; });
onBeforeUnmount(() => { epoch++; request?.abort(); clearTimeout(timer); });
async function navigate() {
  if (!props.node || !props.version || props.disabled || busy.value || sending.value || props.node.current) return;
  const current = epoch, taskId = props.taskId;
  const body = { targetId: props.node.id, version: props.version, summarize: summarize.value, instructions: instructions.value.trim() };
  const fingerprint = JSON.stringify(body); if (submission?.fingerprint !== fingerprint) submission = { fingerprint, id: crypto.randomUUID() };
  sending.value = true; error.value = '';
  try {
    const response = await post<{ operation: Operation }>(`/tasks/${taskId}/context/navigate`, { ...body, idempotencyKey: submission.id });
    if (current !== epoch) return; accept(response.operation); emit('changed'); await load();
  } catch (e) { if (current === epoch) { const message = (e as Error).message; await load(); if (current === epoch) error.value = message; } }
  finally { if (current === epoch) sending.value = false; }
}
async function cancel() {
  if (!treeOperation.value || !busy.value || cancelling.value) return; const current = epoch;
  cancelling.value = true; error.value = '';
  try { await post(`/tasks/${props.taskId}/context/cancel`, { id: treeOperation.value.id }); if (current === epoch) await load(); }
  catch (e) { if (current === epoch) error.value = (e as Error).message; }
  finally { if (current === epoch) cancelling.value = false; }
}
</script>
<template>
  <section v-if="node || (treeOperation && (busy || treeOperation.error))" class="branch-navigation" aria-label="切换会话节点">
    <div v-if="node && !busy" class="navigation-controls">
      <div class="navigation-actions"><label><input v-model="summarize" type="checkbox" :disabled="disabled || sending" />保留离开分支的摘要</label><Button size="sm" :disabled="disabled || sending || node.current || !version" @click="navigate"><Icon name="GitBranch" :size="14" />{{ sending ? '提交中…' : node.current ? '已在此节点' : '切换到此节点' }}</Button></div>
      <textarea v-if="summarize" v-model="instructions" aria-label="分支摘要补充要求" rows="2" maxlength="2000" placeholder="摘要中需要保留什么？（可选）" :disabled="disabled || sending" />
      <p>{{ node.role === 'user' ? '从这条消息之前继续，消息内容会返回输入框。' : '在当前会话内切换，原分支会保留。' }}文件和外部操作不会回滚。</p>
    </div>
    <div v-if="treeOperation && (busy || treeOperation.error)" class="navigation-state" role="status"><Icon :name="busy ? 'LoaderCircle' : 'CircleAlert'" :size="14" /><span>{{ status }}</span><button v-if="busy && treeOperation.status !== 'prepared'" :disabled="cancelling" @click="cancel">{{ cancelling ? '取消中…' : '取消切换' }}</button></div>
    <AgentRecoveryNotice v-if="busy && treeOperation?.recovery" :recovery="treeOperation.recovery" :running="busy" />
    <p v-if="error || treeOperation?.error" class="form-error" role="alert">{{ error || treeOperation?.error }}</p>
  </section>
</template>
<style scoped>
.branch-navigation { display: grid; gap: 8px; flex-shrink: 0; padding-top: 10px; border-top: 1px solid var(--wb-line); }
.navigation-controls { display: grid; gap: 8px; }
.navigation-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; justify-content: space-between; }
.navigation-actions label { display: flex; align-items: center; gap: 6px; color: var(--wb-secondary); font-size: 11px; }
.navigation-actions input { accent-color: var(--wb-primary); }
.navigation-controls textarea { width: 100%; border: 1px solid var(--z-border-strong); border-radius: 7px; padding: 8px 10px; background: var(--wb-surface); font-size: 12px; resize: vertical; max-height: 110px; outline: none; transition: border-color 120ms ease, box-shadow 120ms ease; } .navigation-controls textarea:focus-visible { border-color: var(--z-focus-line); box-shadow: 0 0 0 3px var(--z-focus-ring); }
.navigation-controls p { color: var(--wb-tertiary); font-size: 11px; line-height: 1.6; margin: 0; }
.navigation-state { display: flex; align-items: center; gap: 7px; font-size: 12px; }
.navigation-state button { margin-left: auto; padding: 2px 8px; border: 1px solid var(--z-border-strong); border-radius: 6px; background: var(--wb-surface); color: var(--wb-secondary); font-size: 11.5px; transition: background-color 120ms ease, color 120ms ease; } .navigation-state button:hover:not(:disabled) { background: var(--wb-hover); color: var(--wb-text); }
</style>
