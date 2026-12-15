<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useIntervalFn } from '@vueuse/core';
import { useRoute, useRouter } from 'vue-router';
import { useZelos } from '@/stores/zelos';
import { taskDirectories, type TaskDirectory as Group } from '@/lib/task-directories';
import { taskHistoryDate } from '@/lib/task-history';
import { canUseWorkspace } from '@/lib/workspaces';
import { statusLabel } from '@/lib/api';
import { isCoordinatingParent } from '@/lib/composer-action';
import WorkspaceDirectory from './workspaces/WorkspaceDirectory.vue';
import ServiceRuntime from './ServiceRuntime.vue';
import TaskActions from './TaskActions.vue';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuItem } from '@/components/ui/dropdown-menu';

const zelos = useZelos(), route = useRoute(), router = useRouter();
const expanded = ref(new Set<string>());
const paths = computed(() => Object.fromEntries((zelos.executionStatus?.workspaces || []).map(space => [space.id, space.path])));
const view = ref<'active'|'archived'|'archived-tasks'>('active');
const taskMenus = new Map<string, InstanceType<typeof TaskActions>>();
function bindMenu(id:string, instance:unknown) {
  if (instance) taskMenus.set(id,instance as InstanceType<typeof TaskActions>); else taskMenus.delete(id);
}
const now = ref(new Date());
useIntervalFn(() => { now.value = new Date(); }, 60_000);
const groups = computed(() => taskDirectories(zelos.tasks,zelos.workspaces,view.value).map(group => ({
  ...group,
  entries: group.tasks.map(task => ({ task, date: taskHistoryDate(task, now.value) })),
})));
const archivedCount = computed(() => taskDirectories(zelos.tasks,zelos.workspaces,'archived').length);
const activeCount = computed(() => taskDirectories(zelos.tasks,zelos.workspaces,'active').length);
const archivedTaskCount = computed(() => zelos.tasks.filter(task => !!task.archived_at).length);
watch(() => zelos.user?.id, () => { expanded.value.clear(); view.value='active'; });
function toggle(id: string) {
  if (expanded.value.has(id)) expanded.value.delete(id);
  else expanded.value.add(id);
}
function title(group: Group) {
  if (group.id === 'service') return '通过 A2A 服务接口发起的任务';
  return group.id === 'legacy' ? '早期任务各自保存文件，尚未归入工作空间' : [group.name, group.workspace?.execution_target === 'desktop' ? '本地文件夹' : '云端工作空间', paths.value[group.id]].filter(Boolean).join('\n');
}
function create(group: Group) {
  if (zelos.startNewChat(group.id)) router.push(group.workspace?.execution_target === 'desktop' ? '/' : '/cloud');
}
function newTask() {
  if (zelos.requestNewTask()) router.push('/');
}
const canCreate = (group: Group) => !!group.workspace && zelos.workspaces.some(space => space.id === group.id) && canUseWorkspace(group.workspace);
</script>

<template>
  <div class="task-label">
    <span>{{ view==='archived' ? '已归档项目' : view==='archived-tasks' ? '已归档会话' : '任务' }} ({{ groups.length }})</span>
    <div class="task-list-actions">
      <button type="button" class="task-filter" aria-label="新建任务" title="新建任务" @click="newTask"><Icon name="Plus" :size="14" /></button>
      <DropdownMenu>
      <DropdownMenuTrigger as-child><button type="button" class="task-filter" aria-label="筛选项目" :title="view==='archived' ? '已归档项目' : view==='archived-tasks' ? '已归档会话' : '当前项目'"><Icon :name="view==='archived' || view==='archived-tasks' ? 'Archive' : 'ListFilter'" :size="14" /></button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup v-model="view"><DropdownMenuRadioItem value="active"><Icon name="Folder" :size="14" />当前项目 <small>{{ activeCount }}</small></DropdownMenuRadioItem><DropdownMenuRadioItem value="archived"><Icon name="Archive" :size="14" />已归档项目 <small>{{ archivedCount }}</small></DropdownMenuRadioItem><DropdownMenuRadioItem value="archived-tasks"><Icon name="ArchiveRestore" :size="14" />已归档会话 <small>{{ archivedTaskCount }}</small></DropdownMenuRadioItem></DropdownMenuRadioGroup>
        <DropdownMenuItem @select="router.push('/workspaces')"><Icon name="Folder" :size="14" />管理工作空间</DropdownMenuItem>
        <DropdownMenuSeparator /><DropdownMenuItem @select="zelos.openSearch('任务')"><Icon name="Search" :size="14" />搜索任务</DropdownMenuItem>
      </DropdownMenuContent>
      </DropdownMenu>
    </div>
  </div>
  <p v-if="!groups.length" class="task-list-empty">{{ view==='archived' ? '暂无已归档项目' : view==='archived-tasks' ? '暂无已归档会话' : '暂无当前项目' }}</p>
  <section v-for="group in groups" :key="group.id" class="task-directory">
    <WorkspaceDirectory v-if="group.workspace" :workspace="group.workspace" :count="group.tasks.length" :expanded="expanded.has(group.id)" :path="paths[group.id]" @toggle="toggle(group.id)" @create="create(group)" />
    <div v-else class="directory-heading">
      <button class="directory-toggle" :aria-expanded="expanded.has(group.id)" :aria-controls="'directory-' + group.id" :title="title(group)" @click="toggle(group.id)">
        <Icon name="ChevronRight" :size="11" class="directory-chevron" :class="{ expanded: expanded.has(group.id) }" />
        <Icon :name="group.id === 'service' ? 'Network' : group.id === 'legacy' ? 'History' : 'Folder'" :size="14" />
        <span>{{ group.name }}</span><small>{{ group.tasks.length }}</small>
      </button>
      <button v-if="canCreate(group)" class="directory-new" :aria-label="'在' + group.name + '中新建聊天'" title="新聊天" @click="create(group)"><Icon name="Plus" :size="13" /></button>
    </div>
    <div v-show="expanded.has(group.id)" :id="'directory-' + group.id" class="directory-tasks">
      <ServiceRuntime v-if="group.id === 'service' && expanded.has(group.id) && view === 'active'" :key="zelos.user?.id" />
      <div v-for="{ task, date } in group.entries" :key="task.id" class="directory-task-row" :class="{active:route.params.id===task.id}" @contextmenu.prevent="taskMenus.get(task.id)?.openMenu()">
        <RouterLink :to="'/task/' + task.id" class="side-task directory-task" :title="task.title">
          <span class="task-name">{{ task.title }}</span>
          <Icon v-if="task.pinned_at" name="Pin" :size="11" class="task-pin" aria-label="已置顶" />
          <span v-if="task.status === 'running' || task.status === 'queued' || isCoordinatingParent(task)" class="task-running" :class="{ queued: task.status === 'queued' }" :aria-label="isCoordinatingParent(task) ? '子任务执行中' : statusLabel(task.status)" :title="isCoordinatingParent(task) ? '子任务执行中' : statusLabel(task.status)" />
        </RouterLink>
        <span class="task-meta">
          <time v-if="date" class="task-date" :datetime="date.datetime" :title="date.title">{{ date.label }}</time>
          <TaskActions :ref="instance=>bindMenu(task.id,instance)" :task="task" class="sidebar-session-actions" />
        </span>
      </div>
    </div>
    <p v-if="expanded.has(group.id) && !group.tasks.length" class="directory-empty">暂无聊天记录</p>
  </section>
</template>

<style scoped>
.task-list-actions { display:flex; align-items:center; gap:2px; }
.task-directory { margin-bottom: 10px; }
.directory-heading { display: flex; align-items: center; gap: 2px; padding: 0 5px; }
.directory-toggle { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1; height: 31px; color: var(--wb-secondary); text-align: left; font-size: 15px; border-radius: 6px; padding: 0 4px; }
.directory-toggle:hover { color: var(--wb-text); background: var(--wb-hover); }
.directory-toggle :deep(svg) { flex-shrink: 0; }
.directory-toggle > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.directory-toggle > small { flex-shrink: 0; margin-left: 2px; color: var(--wb-tertiary); font-size: 10px; font-variant-numeric: tabular-nums; }
.directory-chevron { color: var(--wb-tertiary); transition: transform 140ms ease; }
.directory-chevron.expanded { transform: rotate(90deg); }
.directory-new { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 5px; color: var(--wb-secondary); opacity: 0; }
.directory-heading:hover .directory-new, .directory-heading:focus-within .directory-new { opacity: 1; }
.directory-new:hover { background: var(--wb-selected); color: var(--wb-text); }
.directory-task-row { display:flex; align-items:center; margin:1px 5px; border-radius:6px; padding-right:7px; }
.directory-task-row:hover,.directory-task-row:focus-within,.directory-task-row.active { background:var(--wb-selected); }
.directory-task { flex:1; padding:6px 4px 6px 31px; gap:6px; color:var(--wb-secondary); font-size:14px; min-width:0; background:transparent; }
.directory-task-row.active .directory-task { color:var(--wb-text); }
.directory-empty { padding:7px 12px 7px 40px; font-size:11px; color:var(--wb-tertiary); }
.task-filter { display:grid; place-items:center; width:24px; height:24px; border-radius:5px; }.task-filter:hover,.task-filter[data-state="open"] { background:var(--wb-hover); color:var(--wb-text); }.task-list-empty { padding:5px 12px 12px; color:var(--wb-tertiary); font-size:11px; }.task-filter:focus-visible { outline:2px solid var(--z-focus-line); outline-offset:1px; }
.directory-task .task-name { flex:1; min-width:0; line-height:20px; text-overflow:clip; }
.task-meta { position:relative; display:flex; align-items:center; justify-content:flex-end; flex:none; min-width:25px; min-height:25px; margin-left:4px; }
.task-date { color:var(--wb-tertiary); font-size:11px; line-height:16px; font-variant-numeric:tabular-nums; white-space:nowrap; }
.task-pin { flex-shrink: 0; color: var(--wb-tertiary); }
.sidebar-session-actions { position:absolute; inset:0; justify-content:flex-end; opacity:0; pointer-events:none; }
.directory-task-row:hover .sidebar-session-actions,.directory-task-row:focus-within .sidebar-session-actions,.sidebar-session-actions:has([data-state="open"]) { opacity:1; pointer-events:auto; }
.directory-task-row:is(:hover,:focus-within) .task-meta:has(.sidebar-session-actions) .task-date,.task-meta:has([data-state="open"]) .task-date { visibility:hidden; }
.task-running { width: 5px; height: 5px; border-radius: 50%; flex-shrink: 0; background: var(--z-success); animation: task-breathe 1.8s ease-in-out infinite; }
.task-running.queued { background: var(--wb-tertiary); animation: none; }
@keyframes task-breathe { 50% { opacity: .35; } }
@media (hover: none) { .directory-new,.sidebar-session-actions { opacity:1; pointer-events:auto; } .task-meta:has(.sidebar-session-actions) { padding-right:29px; } .directory-task-row:is(:hover,:focus-within) .task-meta .task-date,.task-meta:has([data-state="open"]) .task-date { visibility:visible; } }
@media (prefers-reduced-motion: reduce) { .directory-chevron { transition: none; } .task-running { animation: none; } }
</style>
