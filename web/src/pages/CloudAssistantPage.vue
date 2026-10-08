<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useZelos } from '@/stores/zelos';
import { formatDate, statusLabel } from '@/lib/api';
import { taskExecutionTarget } from '@/lib/workspaces';
import Composer from '@/components/Composer.vue';
import TaskActions from '@/components/TaskActions.vue';

const zelos = useZelos(), query = ref(''), filter = ref('all'), limit = ref(20), loading = ref(false), error = ref('');
const activeStates = ['queued', 'running', 'waiting'];
const tasks = computed(() => zelos.tasks.filter(task => !task.archived_at && taskExecutionTarget(task, zelos.workspaces) === 'cloud'));
const activeCount = computed(() => tasks.value.filter(task => activeStates.includes(task.status)).length);
const matches = computed(() => tasks.value.filter(task => (!query.value.trim() || task.title.toLowerCase().includes(query.value.trim().toLowerCase())) && (filter.value === 'all' || (filter.value === 'active') === activeStates.includes(task.status))));
function resetFilter(value: string) { filter.value = value; limit.value = 20; }
async function refresh() {
  if (!zelos.authenticated || loading.value) return;
  const epoch = zelos.accountEpoch;
  loading.value = true; error.value = '';
  try { await Promise.all([zelos.refreshTasks(), zelos.refreshWorkspaces()]); }
  catch (e) { if (epoch === zelos.accountEpoch) error.value = (e as Error).message; }
  finally { if (epoch === zelos.accountEpoch) loading.value = false; }
}
watch(() => [zelos.accountEpoch, zelos.authenticated], () => {
  query.value = ''; filter.value = 'all'; limit.value = 20; loading.value = false; error.value = '';
  void refresh();
}, { immediate: true });
</script>

<template>
  <main class="cloud-assistant-page">
    <header class="cloud-heading"><div><span class="cloud-title"><Icon name="Cloud" :size="25" /><h1>云端助手</h1></span><p>在云端完成任务，进度、对话和成果都在这里。</p></div><Button variant="outline" @click="zelos.requestNewCloudTask()"><Icon name="Plus" :size="15" />新建任务</Button></header>
    <section aria-label="创建云端任务" class="cloud-composer"><Composer :key="zelos.cloudDraftKey" cloud-only placeholder="描述你的任务，交给云端助手执行…" /></section>
    <section class="cloud-history" aria-labelledby="cloud-history-title">
      <div class="cloud-history-heading"><h2 id="cloud-history-title">云端任务<span v-if="activeCount">{{ activeCount }} 项进行中</span></h2><button type="button" aria-label="刷新云端任务" title="刷新" :disabled="loading" @click="refresh"><Icon name="RefreshCw" :size="15" :class="{ 'animate-spin': loading }" /></button></div>
      <div class="cloud-filters"><div role="group" aria-label="任务状态"><button v-for="[value, label] in [['all', '全部'], ['active', '进行中'], ['ended', '已结束']]" :key="value" type="button" :aria-pressed="filter === value" :class="{ active: filter === value }" @click="resetFilter(value)">{{ label }}</button></div><SearchBox v-model="query" placeholder="搜索云端任务" @update:model-value="limit = 20" /></div>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <div v-for="task in matches.slice(0, limit)" :key="task.id" class="cloud-task-row">
        <RouterLink :to="'/task/' + task.id" class="cloud-task-link"><Icon :name="task.status === 'running' ? 'LoaderCircle' : task.status === 'waiting' ? 'MessageCircleQuestion' : 'MessageSquare'" :class="{ 'animate-spin': task.status === 'running' }" :size="17" /><span><strong>{{ task.title }}</strong><small>{{ task.workspace?.name || zelos.workspaces.find(space => space.id === task.workspace_id)?.name || '云端空间' }} · {{ formatDate(task.created) }}</small></span><span class="cloud-task-status" :data-status="task.status">{{ statusLabel(task.status) }}</span></RouterLink><TaskActions :task="task" />
      </div>
      <p v-if="!matches.length" class="cloud-empty">{{ loading ? '正在读取任务…' : query || filter !== 'all' ? '暂无符合条件的云端任务' : '在上方发送任务，开始使用云端助手。' }}</p>
      <button v-if="matches.length > limit" type="button" class="cloud-more" @click="limit += 20">显示更多<Icon name="ChevronDown" :size="13" /></button>
    </section>
  </main>
</template>

<style scoped>
.cloud-assistant-page { height: 100%; overflow-y: auto; padding: 34px clamp(20px, 5vw, 72px) 48px; }.cloud-heading, .cloud-title, .cloud-history-heading, .cloud-filters, .cloud-task-row, .cloud-task-link { display: flex; align-items: center; }.cloud-heading { max-width: 960px; margin: 0 auto 30px; justify-content: space-between; gap: 16px; }.cloud-title { gap: 10px; }.cloud-title svg { color: var(--wb-secondary); }h1 { margin: 0; font-size: 25px; font-weight: 600; letter-spacing: -.6px; }.cloud-heading p { margin-top: 9px; font-size: 12px; color: var(--wb-tertiary); line-height: 1.7; }.cloud-heading > button { flex-shrink: 0; }
.cloud-composer, .cloud-history { max-width: 960px; margin: 0 auto; }.cloud-composer :deep(.composer) { width: 100%; }.cloud-history { margin-top: 36px; }.cloud-history-heading { justify-content: space-between; gap: 12px; }h2 { font-size: 14px; font-weight: 550; display: flex; gap: 10px; align-items: center; }h2 span { font-size: 11px; font-weight: 400; color: var(--wb-tertiary); }.cloud-history-heading button { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 6px; color: var(--wb-secondary); }.cloud-history-heading button:hover { background: var(--wb-hover); }
.cloud-filters { justify-content: space-between; gap: 16px; margin: 14px 0 8px; }.cloud-filters > div { display: flex; gap: 4px; }.cloud-filters button { padding: 7px 11px; font-size: 12px; border-radius: 6px; color: var(--wb-secondary); }.cloud-filters button.active { background: var(--wb-selected); color: var(--wb-text); }.cloud-filters :deep(.search-box) { max-width: 240px; flex: 1; min-width: 140px; }
.cloud-task-row { gap: 8px; border-bottom: 1px solid var(--wb-line); }.cloud-task-link { min-width: 0; flex: 1; gap: 12px; padding: 17px 4px; }.cloud-task-link > svg { color: var(--wb-tertiary); flex-shrink: 0; }.cloud-task-link > span:first-of-type { min-width: 0; flex: 1; }.cloud-task-link strong { display: block; font-size: 13px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }.cloud-task-link small { display: block; color: var(--wb-tertiary); font-size: 10px; margin-top: 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }.cloud-task-row:hover { background: var(--wb-hover); }.cloud-task-status { font-size: 11px; color: var(--wb-tertiary); flex-shrink: 0; }.cloud-task-status[data-status="running"], .cloud-task-status[data-status="completed"] { color: var(--z-success); }.cloud-task-status[data-status="failed"], .cloud-task-status[data-status="waiting"] { color: var(--z-danger); }.cloud-empty { padding: 38px 0; text-align: center; font-size: 12px; color: var(--wb-tertiary); }.cloud-more { display: flex; align-items: center; justify-content: center; gap: 6px; width: 100%; padding: 15px; font-size: 12px; color: var(--wb-secondary); }button:focus-visible, a:focus-visible { outline: 2px solid var(--wb-primary); outline-offset: 2px; }
@media (max-width: 600px) { .cloud-assistant-page { padding: 24px 16px; }.cloud-heading { align-items: flex-start; gap: 8px; }h1 { font-size: 22px; }.cloud-filters { flex-wrap: wrap; gap: 10px; }.cloud-filters :deep(.search-box) { max-width: none; flex-basis: 100%; }.cloud-history { margin-top: 28px; } }
</style>
