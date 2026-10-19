<script setup lang="ts">
import {
  computed,
  ref,
  onBeforeUnmount,
  onMounted,
  watch,
  nextTick,
} from "vue";
import { useArtifacts } from "@/stores/artifacts";
import type { StoredFile } from "@/stores/zelos";
import { api } from '@/lib/api';
import { addArtifact, openProject } from '@/lib/artifact-state';
import ArtifactTabs from "./ArtifactTabs.vue";
import ArtifactToolbar from "./ArtifactToolbar.vue";
import ArtifactOverview from "./ArtifactOverview.vue";
import ArtifactPreview from "./ArtifactPreview.vue";
import ProjectPreview from './ProjectPreview.vue';
import ArtifactDiff from "./ArtifactDiff.vue";
import AgentSubtasks from '../AgentSubtasks.vue';
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
const props = defineProps<{ taskId: string; readOnly?: boolean; revision?: string; hasSubtasks?: boolean; running?: boolean; subtaskRevision?: string }>();
const emit = defineEmits<{
  share: [file: StoredFile];
  attach: [file: StoredFile];
  collapsed: [];
  subtaskProgress: [value: { total: number; completed: number; active: number; waiting: number; batchId: string }];
}>();
const store = useArtifacts(),
  state = computed(() => store.session(props.taskId)),
  popover = ref(false),
  dragging = ref(false),
  pane = ref<HTMLElement | null>(null);
const progress = ref({ total: 0, completed: 0, active: 0, waiting: 0, batchId: '' });
function updateProgress(value: typeof progress.value) {
  const newBatch = value.batchId && value.batchId !== progress.value.batchId;
  progress.value = value; emit('subtaskProgress', value);
  if (newBatch && value.active && props.running && state.value.manualRun !== state.value.runId && window.innerWidth > 900) {
    state.value.section = 'subtasks'; state.value.open = true;
  }
}
function selectSection(section: 'artifacts' | 'subtasks') {
  state.value.section = section; state.value.manualRun = state.value.runId; popover.value = false;
}
function subtasks() { selectSection('subtasks'); state.value.open = true; }
watch(() => props.hasSubtasks, value => { if (!value) state.value.section = 'artifacts'; }, { immediate: true });
const active = computed(() =>
  state.value.tabs.find((t) => t.key === state.value.active),
);
watch(() => [state.value.open, state.value.active], () => {
  if (!state.value.open || !active.value) popover.value = false;
});
const file = computed(() =>
  state.value.files.find((f) => f.id === active.value?.fileId),
);
const change = computed(() =>
  state.value.changes.find((e) => e.id === active.value?.changeId),
);
const visited = ref(new Set<string>());
const fileTabs = computed(() => state.value.tabs.filter(tab => tab.kind === 'file').flatMap(tab => {
  const file = state.value.files.find(file => file.id === tab.fileId);
  return file ? [{ tab, file, viewerKey: (tab.followLatest === false ? 'history:' + file.id : 'live:' + (file.artifact_key || file.id)) }] : [];
}));
watch(() => [state.value.active, fileTabs.value], () => {
  const selected = fileTabs.value.find(value => value.tab.key === state.value.active);
  if (selected) visited.value.add(selected.viewerKey);
}, { immediate: true });
const refreshError = ref('');
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let refreshController: AbortController | undefined;
function refreshPreview() {
  clearTimeout(refreshTimer);
  refreshController?.abort();
  refreshError.value = '';
  const path = file.value?.relative_path, taskId = props.taskId, session = state.value;
  if (!session.open || props.readOnly || !path || active.value?.followLatest === false) return;
  // Child deliveries are registered snapshots in a different workspace root.
  // Re-reading their relative path through the parent can target the wrong file.
  if (file.value?.task_id && file.value.task_id !== taskId) return;
  const controller = refreshController = new AbortController();
  refreshTimer = setTimeout(async () => {
    try {
      const latest = await api<StoredFile>(`/tasks/${taskId}/workspace-files`, {
        method: 'POST', body: JSON.stringify({ path }), signal: controller.signal,
      });
      if (!controller.signal.aborted && taskId === props.taskId) addArtifact(session, latest);
    } catch (error) {
      if (!controller.signal.aborted) refreshError.value = '自动更新未完成：' + (error as Error).message;
    }
  }, 400);
}
watch([() => props.taskId, () => props.revision, () => state.value.open, () => file.value?.relative_path, () => file.value?.task_id, () => active.value?.followLatest, () => props.readOnly], refreshPreview, { immediate: true });
const versions = computed(() =>
  file.value?.artifact_key
    ? state.value.files
        .filter((f) => f.artifact_key === file.value?.artifact_key)
        .sort((a, b) => (b.version || 1) - (a.version || 1))
    : file.value
      ? [file.value]
      : [],
);
function open(file: StoredFile) {
  store.open(props.taskId, file);
  popover.value = false;
}
function choose(key: string) {
  state.value.active = key;
  state.value.manualRun = state.value.runId;
}
function pin() {
  state.value.pinned = !state.value.pinned;
  popover.value = false;
}
function overview(mode: "overview" | "files" | "changes") {
  state.value.section = 'artifacts';
  state.value.open = true;
  state.value.mode = mode;
  state.value.manualRun = state.value.runId;
  popover.value = !!active.value && !state.value.pinned;
}
function collapse() {
  popover.value = false;
  store.collapse(props.taskId);
  emit('collapsed');
}
async function toggle() {
  if (state.value.open) collapse();
  else {
    popover.value = false;
    store.toggle(props.taskId);
    await nextTick();
    pane.value?.focus({ preventScroll: true });
  }
}
function project() {
  openProject(state.value);
  popover.value = false;
}
defineExpose({ overview, project, toggle, subtasks });
function resize(event: PointerEvent) {
  if (event.button !== 0) return;
  event.preventDefault();
  dragging.value = true;
  const x = event.clientX,
    width = state.value.width;
  const move = (e: PointerEvent) => {
    state.value.width = Math.round(
      Math.max(340, Math.min(window.innerWidth - 420, width + x - e.clientX)),
    );
  };
  const stop = () => {
    dragging.value = false;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
    cleanupDrag = undefined;
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", stop, { once: true });
  window.addEventListener("pointercancel", stop, { once: true });
  cleanupDrag = stop;
}
let cleanupDrag: (() => void) | undefined;
function keys(event: KeyboardEvent) {
  if (event.defaultPrevented || pane.value?.parentElement?.closest('[inert]')) return;
  if (
    (event.ctrlKey || event.metaKey) &&
    event.shiftKey &&
    event.key.toLowerCase() === "b"
  ) {
    event.preventDefault();
    void toggle();
  }
  if (event.key === "Escape" && state.value.fullscreen) {
    state.value.fullscreen = false;
    pane.value?.focus();
  }
}
watch(
  () => state.value.active,
  async () => {
    await nextTick();
    pane.value
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  },
);
onMounted(() => document.addEventListener("keydown", keys));
onBeforeUnmount(() => {
  clearTimeout(refreshTimer);
  refreshController?.abort();
  cleanupDrag?.();
  document.removeEventListener("keydown", keys);
  state.value.fullscreen = false;
});
</script>
<template>
  <aside
    ref="pane"
    :id="`artifact-panel-${taskId}`"
    class="artifact-panel"
    :class="{
      'is-open': state.open,
      'is-fullscreen': state.fullscreen,
      'is-dragging': dragging,
    }"
    :style="{ '--artifact-width': state.width + 'px' }"
    :aria-hidden="!state.open"
    :inert="!state.open"
    :aria-label="hasSubtasks ? '任务与成果面板' : '成果面板'"
    tabindex="-1"
  >
    <div
      class="artifact-resize"
      role="separator"
      aria-label="调整成果栏宽度"
      aria-orientation="vertical"
      :aria-valuenow="state.width"
      :aria-valuemin="340"
      :aria-valuemax="1000"
      tabindex="0"
      @pointerdown="resize"
      @keydown.left.prevent="state.width = Math.min(1000, state.width + 20)"
      @keydown.right.prevent="state.width = Math.max(340, state.width - 20)"
    />
    <header class="artifact-panel-header">
      <Popover v-if="active && state.section === 'artifacts'" v-model:open="popover"
        ><PopoverTrigger as-child
          ><button
            class="icon-button"
            title="成果导航"
            aria-label="成果导航"
            @click="state.pinned && (state.pinned = false)"
          >
            <Icon name="List" :size="18" /></button></PopoverTrigger
        ><PopoverContent
          side="bottom"
          align="start"
          class="artifact-overview-popover"
          :side-offset="12"
          ><ArtifactOverview
            :task-id="taskId"
            :state="state"
            :read-only="readOnly"
            :project-delivery="hasSubtasks"
            :running="running"
            :revision="subtaskRevision"
            @project="project"
            @file="open"
            @diff="
              store.diff(taskId, $event);
              popover = false;
            "
            @pin="pin"
            @attach="
              emit('attach', $event);
              popover = false;
            "
            @share="emit('share', $event)" /></PopoverContent></Popover
      ><span v-if="!active || state.section === 'subtasks'" class="artifact-panel-title">{{ state.section === 'subtasks' ? '子任务进度' : '成果' }}</span><ArtifactTabs
        v-if="state.tabs.length && state.section === 'artifacts'"
        :tabs="state.tabs"
        :active="state.active"
        @select="choose"
        @close="store.close(taskId, $event)"
      /><button
        class="icon-button"
        :title="state.fullscreen ? '退出全屏' : '全屏预览'"
        :aria-label="state.fullscreen ? '退出全屏预览' : '全屏预览'"
        @click="state.fullscreen = !state.fullscreen"
      >
        <Icon
          :name="state.fullscreen ? 'Minimize2' : 'Maximize2'"
          :size="15"
        /></button
      ><button
        class="icon-button"
        title="收起侧边栏 · Ctrl+Shift+B"
        aria-label="收起侧边栏"
        :aria-controls="`artifact-panel-${taskId}`"
        :aria-expanded="state.open"
        @click="collapse"
      >
        <Icon name="PanelRightClose" :size="17" />
      </button>
    </header>
    <nav v-if="hasSubtasks" class="panel-sections" aria-label="侧边栏内容">
      <button type="button" :aria-pressed="state.section === 'subtasks'" @click="selectSection('subtasks')"><Icon name="GitBranch" :size="14" />子任务<span v-if="progress.total">{{ progress.completed }}/{{ progress.total }}</span><i v-if="progress.waiting" title="有子任务等待答复" /></button>
      <button type="button" :aria-pressed="state.section === 'artifacts'" @click="selectSection('artifacts')"><Icon name="Files" :size="14" />成果</button>
    </nav>
    <AgentSubtasks v-if="hasSubtasks" v-show="state.section === 'subtasks'" :task-id="taskId" :running="!!running" :enabled="hasSubtasks" :read-only="readOnly" :revision="subtaskRevision" @progress="updateProgress" />
    <div v-show="state.section === 'artifacts'" class="artifact-panel-body">
      <div v-if="state.pinned && active" class="artifact-pinned">
        <ArtifactOverview
          :task-id="taskId"
          :state="state"
          :read-only="readOnly"
          :project-delivery="hasSubtasks"
          :running="running"
          :revision="subtaskRevision"
          @project="project"
          @file="open"
          @diff="store.diff(taskId, $event)"
          @pin="pin"
          @attach="emit('attach', $event)"
          @share="emit('share', $event)"
        />
      </div>
      <div class="artifact-viewer">
        <p v-if="refreshError" class="artifact-notice" role="status">{{ refreshError }} <button class="tool-text" @click="refreshPreview">重试</button></p>
        <template v-if="file"
          ><ArtifactToolbar
            :file="file"
            :source-title="file.task_id && file.task_id !== taskId ? file.task_title || '子任务成果' : undefined"
            :versions="versions"
            :read-only="readOnly"
            @share="emit('share', file)"
            @attach="emit('attach', file)"
            @version="open" /></template>
        <div class="artifact-viewer-stage">
        <div v-for="item in fileTabs" :key="item.viewerKey" class="artifact-tab-view" :inert="state.active !== item.tab.key" :aria-hidden="state.active !== item.tab.key">
          <ArtifactPreview v-if="visited.has(item.viewerKey)" :file="item.file" :task-id="item.file.task_id || taskId" :revision="revision" :follow-latest="item.file.task_id && item.file.task_id !== taskId ? false : item.tab.followLatest" :active="state.open && state.section === 'artifacts' && state.active === item.tab.key" />
        </div>
        <div v-if="state.tabs.some(tab => tab.kind === 'project')" class="artifact-tab-view" :inert="active?.kind !== 'project'" :aria-hidden="active?.kind !== 'project'"><ProjectPreview :task-id="taskId" :revision="revision" :active="state.open && state.section === 'artifacts' && active?.kind === 'project'" /></div>
        <template v-if="change"
          ><div class="artifact-toolbar">
            <div class="artifact-toolbar-name">
              <b>{{ change.change.path }}</b
              ><small
                >文件变更 ·
                {{
                  change.change.kind === "created"
                    ? "新增"
                    : change.change.kind === "deleted"
                      ? "删除"
                      : "修改"
                }}</small
              >
            </div>
          </div>
          <ArtifactDiff :change="change.change"
        /></template>
        <ArtifactOverview
          v-if="!active"
          inline
          :task-id="taskId"
          :state="state"
          :read-only="readOnly"
          :project-delivery="hasSubtasks"
          :running="running"
          :revision="subtaskRevision"
          @project="project"
          @file="open"
          @diff="store.diff(taskId, $event)"
          @attach="emit('attach', $event)"
          @share="emit('share', $event)"
        />
        </div>
      </div>
    </div>
  </aside>
</template>
<style scoped>
.panel-sections { display:flex; flex:none; gap:6px; padding:0 16px 10px; border-bottom:1px solid var(--wb-line); }.panel-sections button { display:flex; align-items:center; gap:6px; padding:6px 10px; border-radius:7px; color:var(--wb-secondary); font-size:12px; }.panel-sections button[aria-pressed="true"] { color:var(--wb-text); background:var(--wb-selected); }.panel-sections button:hover { background:var(--wb-hover); }.panel-sections span { font-size:10px; color:var(--wb-tertiary); }.panel-sections i { width:5px; height:5px; border-radius:50%; background:var(--wb-brand); }.artifact-panel > .agent-subtasks { flex:1; min-height:0; }
.artifact-panel-title { flex: 1; padding-left: 4px; font-size: 13px; font-weight: 550; }
.artifact-viewer-stage > :deep(.artifact-overview) { min-height: 0; }
.artifact-viewer-stage { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; overflow: hidden; }
.artifact-tab-view { position: absolute; inset: 0; display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
.artifact-tab-view[aria-hidden="true"] { visibility: hidden; pointer-events: none; }
.artifact-tab-view > :deep(.artifact-preview) { flex: 1; min-height: 0; }
</style>
