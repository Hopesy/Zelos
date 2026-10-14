<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import { api, post } from '@/lib/api';
import AgentQuestion from './AgentQuestion.vue';
import { activeSubtask, subtaskGroups, subtaskProgress, subtaskLabel, type Subtask } from '@/lib/subtask-progress';
const props = defineProps<{ taskId: string; running: boolean; enabled?: boolean; readOnly?: boolean; revision?: string }>();
const emit = defineEmits<{ progress: [value: { total: number; completed: number; active: number; waiting: number; batchId: string }] }>();
const items = ref<Subtask[]>([]), error = ref(''), loading = ref(false), stopping = ref(new Set<string>());
let timer: ReturnType<typeof setTimeout> | undefined, controller: AbortController | undefined, request = 0;
const groups = computed(() => subtaskGroups(items.value));
const visibleGroups = computed(() => {
  const latestScope = items.value.at(-1)?.coordination_id;
  return groups.value.filter((group, index) => group.active || index === groups.value.length - 1 || latestScope && group.items.some(child => child.coordination_id === latestScope && !child.superseded_by));
});
const history = computed(() => groups.value.filter(group => !visibleGroups.value.includes(group)));
const progress = computed(() => subtaskProgress(visibleGroups.value.flatMap(group => group.items)));
watch([progress, groups], () => emit('progress', { ...progress.value, active: items.value.filter(activeSubtask).length, batchId: groups.value.at(-1)?.id || '' }), { immediate: true });
async function refresh() {
  clearTimeout(timer); controller?.abort();
  const version = ++request, taskId = props.taskId;
  if (!props.enabled || props.readOnly) { loading.value = false; return; }
  controller = new AbortController(); loading.value = true;
  try {
    const result = await api<Subtask[]>(`/tasks/${taskId}/subtasks`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) });
    if (version !== request) return;
    items.value = result; error.value = '';
  } catch (failure) { if (version === request) error.value = (failure as Error).message; }
  finally {
    if (version === request) {
      loading.value = false;
      if (props.running || items.value.some(activeSubtask) || error.value) timer = setTimeout(refresh, error.value ? 5000 : 1500);
    }
  }
}
async function cancel(child: Subtask) {
  if (stopping.value.has(child.id) || props.readOnly) return;
  const taskId = props.taskId;
  stopping.value.add(child.id);
  try { await post(`/tasks/${child.id}/cancel`); if (taskId === props.taskId) await refresh(); }
  catch (failure) { if (taskId === props.taskId) error.value = (failure as Error).message; }
  finally { stopping.value.delete(child.id); }
}
watch(() => props.taskId, () => { items.value = []; error.value = ''; stopping.value.clear(); });
watch(() => [props.taskId, props.running, props.enabled, props.revision, props.readOnly], () => void refresh(), { immediate: true });
onBeforeUnmount(() => { request++; controller?.abort(); clearTimeout(timer); });
</script>
<template>
  <section class="agent-subtasks" aria-label="子任务进度">
    <header class="subtasks-summary">
      <div><strong>子任务</strong><span v-if="progress.total">{{ progress.completed }} / {{ progress.total }} 已完成</span></div>
      <progress v-if="progress.total" :value="progress.completed" :max="progress.total" aria-label="已完成的子任务" />
      <p v-if="progress.total" class="subtasks-counts">
        <span v-if="progress.running">{{ progress.running }} 执行中</span><span v-if="progress.queued">{{ progress.queued }} 等待执行</span><span v-if="progress.coordinating">{{ progress.coordinating }} 等待主任务答复</span><span v-if="progress.waiting">{{ progress.waiting }} 等待你的答复</span><span v-if="progress.failed">{{ progress.failed }} 需要处理</span><span v-if="progress.stopped">{{ progress.stopped }} 已停止</span>
      </p>
    </header>
    <p v-if="!items.length && !error" class="subtasks-empty">{{ loading || running ? '正在准备子任务…' : '暂无子任务' }}</p>
    <details v-for="group in history" :key="group.id" class="subtasks-history">
      <summary>之前的任务 · {{ group.items.length }} 项</summary>
      <div v-for="child in group.items" :key="child.id" class="subtask-history-row"><RouterLink :to="`/task/${child.id}`">{{ child.title }}</RouterLink><span>{{ subtaskLabel(child) }}</span></div>
    </details>
    <div v-for="group in visibleGroups" :key="group.id" class="subtask-batch">
      <article v-for="child in group.items" :key="child.id" :data-child-id="child.id" :class="{ 'needs-answer': activeSubtask(child) && child.question }">
        <div class="subtask-heading">
          <Icon :name="child.status === 'completed' ? 'CircleCheck' : child.status === 'running' ? 'LoaderCircle' : child.status === 'queued' ? 'Clock3' : child.status === 'cancelled' ? 'Pause' : 'CircleAlert'" :class="{ spinning: child.status === 'running' && !child.question }" :size="16" />
          <RouterLink :to="`/task/${child.id}`" :title="child.title">{{ child.title }}</RouterLink>
          <button v-if="!readOnly && activeSubtask(child)" type="button" :disabled="stopping.has(child.id)" :aria-label="`停止子任务：${child.title}`" @click="cancel(child)"><Icon :name="stopping.has(child.id) ? 'LoaderCircle' : 'Square'" :size="12" /></button>
        </div>
        <div class="subtask-status"><span>{{ subtaskLabel(child) }}</span><span v-if="child.tools">{{ child.tools }} 次工具调用</span><span v-if="child.permission_mode === 'plan'">只读</span></div>
        <p v-if="activeSubtask(child) && child.steps?.some(step => step.status === 'running')" class="subtask-step">{{ child.steps.find(step => step.status === 'running')?.title }}</p>
        <AgentQuestion v-if="child.question && activeSubtask(child)" :task-id="child.id" :question="child.question" :read-only="readOnly" @answered="refresh" />
        <p v-else-if="child.error && ['failed', 'blocked', 'interrupted'].includes(child.status)" class="subtask-error">{{ child.error }}</p>
        <details v-if="child.output" class="subtask-output"><summary>{{ activeSubtask(child) ? '当前输出' : '查看结果' }}</summary><p>{{ child.output }}</p><RouterLink :to="`/task/${child.id}`">打开完整记录</RouterLink></details>
      </article>
    </div>
    <p v-if="error" class="subtask-error" role="status">进度暂未更新，已有内容已保留。<button type="button" :disabled="loading" @click="refresh">重试</button></p>
  </section>
</template>
<style scoped>
.agent-subtasks { min-width:0; padding:18px; font-size:12px; overflow:auto; scrollbar-gutter:stable; }
.subtasks-summary > div { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.subtasks-summary strong { font-size:13px; font-weight:550; }.subtasks-summary span,.subtasks-empty { color:var(--wb-tertiary); }
progress { appearance:none; display:block; width:100%; height:4px; margin:12px 0 8px; border:0; border-radius:4px; overflow:hidden; }progress::-webkit-progress-bar { background:var(--wb-hover); }progress::-webkit-progress-value { background:var(--wb-brand); border-radius:4px; }
.subtasks-counts { display:flex; flex-wrap:wrap; gap:5px 12px; font-size:11px; min-height:16px; margin:0; }
.subtask-batch article { padding:15px 0; border-bottom:1px solid var(--wb-line); }.subtask-batch article:last-child { border-bottom:0; }
.subtask-heading { display:flex; align-items:flex-start; gap:8px; min-width:0; }.subtask-heading > svg { flex:none; margin-top:2px; color:var(--wb-secondary); }.subtask-heading > a { flex:1; min-width:0; color:var(--wb-text); font-weight:550; line-height:1.7; overflow-wrap:anywhere; text-decoration:none; }.subtask-heading > a:hover { text-decoration:underline; }.subtask-heading button { display:grid; place-items:center; flex:none; width:24px; height:24px; border-radius:5px; color:var(--wb-tertiary); }.subtask-heading button:hover { background:var(--wb-hover); color:var(--wb-text); }
.subtask-status { display:flex; flex-wrap:wrap; gap:5px 12px; margin:4px 0 0 24px; color:var(--wb-tertiary); font-size:11px; }.needs-answer .subtask-status { color:var(--wb-brand); }.subtask-step { margin:7px 0 0 24px; color:var(--wb-secondary); }
.subtask-output { margin:7px 0 0 24px; }summary { cursor:pointer; color:var(--wb-secondary); font-size:11px; }details p { white-space:pre-wrap; overflow-wrap:anywhere; line-height:1.7; max-height:200px; overflow:auto; }details a { color:var(--wb-secondary); }.subtask-error { color:var(--wb-danger,#bd5353); overflow-wrap:anywhere; line-height:1.7; }.subtask-error button { margin-left:8px; text-decoration:underline; }
.subtasks-history { margin:12px 0; }.subtask-history-row { display:flex; gap:8px; margin:10px 0; color:var(--wb-tertiary); font-size:11px; }.subtask-history-row a { flex:1; min-width:0; overflow-wrap:anywhere; }.subtask-history-row span { flex:none; }.agent-subtasks :deep(.agent-question) { margin:10px 0 0; }.spinning { animation:subtask-spin 1.4s linear infinite; }@keyframes subtask-spin { to { transform:rotate(360deg); } }@media (prefers-reduced-motion:reduce) { .spinning { animation:none; } }
</style>
