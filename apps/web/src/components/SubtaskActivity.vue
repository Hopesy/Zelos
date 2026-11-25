<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { api } from '@/lib/api';
import { activityItem, mergeActivity, type SubtaskActivityEvent, type SubtaskActivityItem } from '@/lib/subtask-activity';
import { subtaskLabel, type Subtask } from '@/lib/subtask-progress';
import { formatResponseDuration } from '@/lib/response-timing';
import { subtaskExecutionDuration } from '@/lib/subtask-timing';
import ActivityLabel from './ActivityLabel.vue';
const props = defineProps<{ parentId: string; child: Subtask; enabled?: boolean }>();
const expanded = ref(false), loading = ref(false), error = ref(''), items = ref<SubtaskActivityItem[]>([]);
let cursor = '0', controller: AbortController | undefined, revision = 0;
const running = computed(() => props.child.status === 'running' && !props.child.question);
const now = ref(Date.now());
let clock: ReturnType<typeof setInterval> | undefined;
const elapsed = computed(() => subtaskExecutionDuration(props.child.execution_timing, now.value));
watch(() => props.enabled !== false && props.child.execution_timing?.runningSince != null, ticking => {
  clearInterval(clock); now.value = Date.now();
  if (ticking) clock = setInterval(() => { now.value = Date.now(); }, 1000);
}, { immediate: true });
const latest = computed(() => {
  const child = props.child;
  if (child.activity && running.value) return activityItem(child.activity);
  return { key: child.status, text: subtaskLabel(child), liveText: subtaskLabel(child),
    icon: child.status === 'completed' ? 'CircleCheck' : child.status === 'queued' ? 'Clock3' : running.value ? 'LoaderCircle' : 'CirclePause', active: running.value, argsText: undefined };
});
async function refresh() {
  if (!expanded.value || props.enabled === false) return;
  controller?.abort(); controller = new AbortController();
  const signal = controller.signal, version = ++revision;
  loading.value = true; error.value = '';
  try {
    let more = true;
    while (more) {
      const page = await api<{ events: SubtaskActivityEvent[]; cursor: string; hasMore: boolean }>(`/tasks/${props.parentId}/subtasks/${props.child.id}/activity?after=${cursor}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
      if (version !== revision) return;
      items.value = mergeActivity(items.value, page.events);
      more = page.hasMore && page.cursor !== cursor;
      cursor = page.cursor;
    }
  } catch (failure) { if (version === revision && !signal.aborted) error.value = '过程暂未更新'; }
  finally { if (version === revision) loading.value = false; }
}
watch([() => props.parentId, () => props.child.id], () => { controller?.abort(); revision++; cursor = '0'; items.value = []; expanded.value = false; error.value = ''; });
watch([expanded, () => props.child.activity?.id, () => props.child.status, () => props.enabled], () => {
  if (expanded.value && props.enabled !== false) void refresh();
  else { controller?.abort(); revision++; loading.value = false; }
});
onBeforeUnmount(() => { revision++; controller?.abort(); clearInterval(clock); });
</script>
<template>
  <div class="subtask-activity">
    <div class="subtask-current" role="status" :title="latest.liveText">
      <Icon :name="latest.icon" :size="14" />
      <ActivityLabel :text="latest.liveText" :identity="latest.key" :active="running && latest.active" />
      <code v-if="latest.argsText" class="subtask-current-args" :title="latest.argsText">{{ latest.argsText }}</code>
    </div>
    <div class="subtask-process-actions">
      <span v-if="child.source_id" class="subtask-duration" :title="child.source_id">原图 {{ child.source_id.slice(7, 15) }} · {{ child.delivery_status === 'verified' ? '交付已校验 · 待人工复核' : '交付待校验' }}</span>
      <button type="button" class="subtask-process-toggle" :aria-expanded="expanded" :aria-controls="`subtask-process-${child.id}`" @click="expanded = !expanded">
        <Icon :name="expanded ? 'ChevronDown' : 'ChevronRight'" :size="12" />{{ expanded ? '收起过程' : '展开过程' }}
      </button>
      <span v-if="elapsed !== undefined" class="subtask-duration" role="timer" aria-live="off" title="累计实际执行时间，不含排队、等待答复或授权，以及中断后的停留时间">执行 {{ formatResponseDuration(elapsed) }}</span>
    </div>
    <div v-if="expanded" :id="`subtask-process-${child.id}`" class="subtask-process">
      <ol aria-label="子任务执行过程">
        <li v-for="item in items" :key="item.key" :class="{ failed: item.failed }">
          <div class="subtask-process-line"><Icon :name="item.icon" :size="14" /><span>{{ running && item.active ? item.liveText : item.text }}</span></div>
          <code v-if="item.argsText" class="subtask-process-args" :title="item.argsText">{{ item.argsText }}</code>
        </li>
      </ol>
      <p v-if="loading && !items.length">正在加载过程…</p>
      <p v-else-if="!items.length && !error">暂无执行过程</p>
      <p v-if="error" role="status">{{ error }}<button type="button" @click="refresh">重试</button></p>
      <RouterLink :to="`/task/${child.id}`">打开子任务<Icon name="ArrowUpRight" :size="12" /></RouterLink>
    </div>
  </div>
</template>
<style scoped>
.subtask-activity { margin:8px 0 0 24px; min-width:0; }
.subtask-current { display:flex; align-items:center; gap:7px; min-width:0; color:var(--wb-secondary); line-height:1.7; }
.subtask-current > svg,.subtask-process li > svg { flex:none; color:var(--wb-tertiary); }
.subtask-current-args { min-width:0; max-width:48%; padding:1px 6px; border-radius:4px; border:1px solid var(--wb-line); background:var(--wb-panel); overflow-x:auto; color:var(--wb-secondary); font:10.5px/1.45 var(--font-mono); white-space:nowrap; scrollbar-width:thin; }
.subtask-process-actions { display:flex; align-items:center; flex-wrap:wrap; gap:4px 12px; margin:7px 0 0 -15px; }
.subtask-process-toggle { display:flex; align-items:center; gap:3px; color:var(--wb-tertiary); font-size:11px; }
.subtask-duration { color:color-mix(in srgb,var(--wb-tertiary) 78%,transparent); font-size:11px; font-variant-numeric:tabular-nums; white-space:nowrap; }
.subtask-process-toggle > svg { opacity:0; }.subtask-activity:hover .subtask-process-toggle > svg,.subtask-process-toggle:focus-visible > svg { opacity:1; }
.subtask-process-toggle:hover,.subtask-process a:hover { color:var(--wb-text); }
.subtask-process ol { list-style:none; margin:8px 0 8px 4px; padding:2px 0 2px 12px; border-left:1.5px solid var(--z-border-strong); max-height:260px; overflow:auto; scrollbar-width:thin; }
.subtask-process li { display:grid; gap:2px; padding:4px 0; color:var(--wb-tertiary); line-height:1.6; overflow-wrap:anywhere; }
.subtask-process-line { display:flex; align-items:flex-start; gap:7px; min-width:0; }.subtask-process-line > svg { flex:none; margin-top:3px; }
.subtask-process li.failed { color:var(--z-danger); }
.subtask-process-args { display:block; max-width:100%; margin-left:21px; overflow-x:auto; color:color-mix(in srgb,var(--wb-tertiary) 88%,transparent); font:10px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace; white-space:pre; scrollbar-width:thin; }
.subtask-process p { color:var(--wb-tertiary); margin:8px 0; font-size:11px; }.subtask-process p button { margin-left:8px; text-decoration:underline; }
.subtask-process a { display:inline-flex; align-items:center; gap:3px; color:var(--wb-secondary); font-size:11px; text-decoration:none; }
@media (hover:none) { .subtask-process-toggle > svg { opacity:1; } }
</style>
