<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useZelos, type Task, type Workspace } from '@/stores/zelos';
import { canUseWorkspace } from '@/lib/workspaces';
import { statusLabel } from '@/lib/api';

const zelos = useZelos(), route = useRoute(), router = useRouter();
const collapsed = ref(new Set<string>()), paths = ref<Record<string, string>>({});
type Group = { id: string; name: string; workspace?: Workspace; tasks: Task[] };
const groups = computed(() => {
  const spaces = new Map(zelos.workspaces.map(space => [space.id, space]));
  const grouped = new Map<string, Group>();
  for (const task of zelos.tasks) {
    const id = task.workspace_id || 'legacy';
    if (!grouped.has(id)) {
      const workspace = spaces.get(id) || task.workspace || undefined;
      grouped.set(id, { id, workspace, name: workspace?.name || (id === 'legacy' ? '历史任务' : '工作空间不可用'), tasks: [] });
    }
    grouped.get(id)!.tasks.push(task);
  }
  return [...grouped.values()];
});
const activeGroup = computed(() => groups.value.find(group => group.tasks.some(task => task.id === route.params.id))?.id);
watch([() => route.params.id, activeGroup], () => {
  if (activeGroup.value) collapsed.value.delete(activeGroup.value);
}, { immediate: true });
watch(() => zelos.user?.id, () => { collapsed.value.clear(); paths.value = {}; });
watch(() => [zelos.user?.id, zelos.workspaces.filter(space => space.execution_target === 'desktop').map(space => space.id).join(',')], async () => {
  paths.value = {};
  const owner = zelos.user?.id;
  if (!owner || !window.zelosDesktop?.execution || !zelos.workspaces.some(space => space.execution_target === 'desktop')) return;
  try {
    const status = await window.zelosDesktop.execution.status();
    if (owner === zelos.user?.id) paths.value = Object.fromEntries((status.workspaces || []).map(space => [space.id, space.path]));
  } catch { /* A directory label does not require an online executor. */ }
}, { immediate: true });
function toggle(id: string) {
  if (collapsed.value.has(id)) collapsed.value.delete(id);
  else collapsed.value.add(id);
}
function title(group: Group) {
  return group.id === 'legacy' ? '早期任务各自保存文件，尚未归入工作空间' : [group.name, group.workspace?.execution_target === 'desktop' ? '本地文件夹' : '云端工作空间', paths.value[group.id]].filter(Boolean).join('\n');
}
function create(group: Group) {
  if (zelos.startNewChat(group.id)) router.push('/');
}
const canCreate = (group: Group) => !!group.workspace && zelos.workspaces.some(space => space.id === group.id) && canUseWorkspace(group.workspace);
</script>

<template>
  <section v-for="group in groups" :key="group.id" class="task-directory">
    <div class="directory-heading">
      <button class="directory-toggle" :aria-expanded="!collapsed.has(group.id)" :aria-controls="'directory-' + group.id" :title="title(group)" @click="toggle(group.id)">
        <Icon name="ChevronRight" :size="11" class="directory-chevron" :class="{ expanded: !collapsed.has(group.id) }" />
        <Icon :name="group.id === 'legacy' ? 'History' : group.workspace?.execution_target === 'desktop' ? 'Folder' : 'Cloud'" :size="14" />
        <span>{{ group.name }}</span><small>{{ group.tasks.length }}</small>
      </button>
      <button v-if="canCreate(group)" class="directory-new" :aria-label="'在' + group.name + '中新建聊天'" title="新聊天" @click="create(group)"><Icon name="Plus" :size="13" /></button>
    </div>
    <div v-show="!collapsed.has(group.id)" :id="'directory-' + group.id" class="directory-tasks">
      <RouterLink v-for="task in group.tasks" :key="task.id" :to="'/task/' + task.id" class="side-task directory-task" :class="{ active: route.params.id === task.id }" :title="task.title">
        <span class="task-name">{{ task.title }}</span>
        <span v-if="task.status === 'running' || task.status === 'queued'" class="task-running" :class="{ queued: task.status === 'queued' }" :aria-label="statusLabel(task.status)" :title="statusLabel(task.status)" />
      </RouterLink>
    </div>
  </section>
</template>

<style scoped>
.task-directory { margin-bottom: 10px; }
.directory-heading { display: flex; align-items: center; gap: 2px; padding: 0 5px; }
.directory-toggle { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1; height: 31px; color: var(--wb-secondary); text-align: left; font-size: 12px; border-radius: 6px; padding: 0 4px; }
.directory-toggle:hover { color: var(--wb-text); background: var(--wb-hover); }
.directory-toggle :deep(svg) { flex-shrink: 0; }
.directory-toggle > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.directory-toggle > small { flex-shrink: 0; margin-left: 2px; color: var(--wb-tertiary); font-size: 10px; font-variant-numeric: tabular-nums; }
.directory-chevron { color: var(--wb-tertiary); transition: transform 140ms ease; }
.directory-chevron.expanded { transform: rotate(90deg); }
.directory-new { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 5px; color: var(--wb-secondary); opacity: 0; }
.directory-heading:hover .directory-new, .directory-heading:focus-within .directory-new { opacity: 1; }
.directory-new:hover { background: var(--wb-selected); color: var(--wb-text); }
.directory-task { margin: 1px 5px; padding: 6px 9px 6px 31px; gap: 8px; color: var(--wb-secondary); font-size: 12px; min-width: 0; }
.directory-task.active { background: var(--wb-selected); color: var(--wb-text); }
.task-name { flex: 1; min-width: 0; }
.task-running { width: 5px; height: 5px; border-radius: 50%; flex-shrink: 0; background: var(--z-success); animation: task-breathe 1.8s ease-in-out infinite; }
.task-running.queued { background: var(--wb-tertiary); animation: none; }
@keyframes task-breathe { 50% { opacity: .35; } }
@media (hover: none) { .directory-new { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .directory-chevron { transition: none; } .task-running { animation: none; } }
</style>
