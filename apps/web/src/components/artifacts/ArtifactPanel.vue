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
import { addArtifact, openProject,openWorkspaceView } from '@/lib/artifact-state';
import {builtinViews,allowPresentation, type WorkspaceView} from '@/lib/workspace-views';
import SubtaskTranscript from './SubtaskTranscript.vue';
import FileCheckpoints from '../FileCheckpoints.vue';
import AssistantComputer from '../AssistantComputer.vue';
import NativeBrowser from './NativeBrowser.vue';
import {useZelos} from '@/stores/zelos';
import type {Task} from '@/stores/zelos';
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
const props = defineProps<{ taskId: string; readOnly?: boolean; revision?: string; hasSubtasks?: boolean; running?: boolean; subtaskRevision?: string; assistant?:boolean }>();
const emit = defineEmits<{
  share: [file: StoredFile];
  attach: [file: StoredFile];
  draft:[text:string];
  collapsed: [];
  subtaskProgress: [value: { total: number; completed: number; active: number; waiting: number; batchId: string }];
}>();
const store = useArtifacts(),
  state = computed(() => store.session(props.taskId)),
  popover = ref(false),
  dragging = ref(false),
  pane = ref<HTMLElement | null>(null);
const progress = ref({ total: 0, completed: 0, active: 0, waiting: 0, batchId: '' });
const launcher=ref(false),checkpointTask=ref<Task>(),checkpointOpen=ref(false),workspaceError=ref('');
const extraTabs=computed(()=>state.value.tabs.filter(tab=>tab.kind==='view'&&tab.view));
const nativeBrowser=window.zelosDesktop?.browser,zelos=useZelos();
const nativeAvailable=ref(false);let removeBrowserListener:(()=>void)|undefined;
async function restoreBrowsers(){
  const taskId=props.taskId;if(!nativeBrowser||props.readOnly)return;
  try{
    const pages=await nativeBrowser.list({taskId});if(taskId!==props.taskId)return;nativeAvailable.value=true;
    const saved={active:state.value.active,open:state.value.open,manualRun:state.value.manualRun,section:state.value.section};
    state.value.tabs=state.value.tabs.filter(tab=>tab.view?.renderer!=='native-browser'||pages.some(page=>page.pageId===tab.view?.resource?.pageId));
    for(const page of pages)openWorkspaceView(state.value,{id:'browser-page',owner:'host',generation:'1',renderer:'native-browser',title:page.title||'任务浏览器',resource:{pageId:page.pageId}},false);
    Object.assign(state.value,saved);if(!state.value.tabs.some(tab=>tab.key===state.value.active))state.value.active=state.value.tabs[0]?.key||'';
  }catch{if(taskId===props.taskId)nativeAvailable.value=false;}
}
async function newBrowser(){try{const taskId=props.taskId;const page=await nativeBrowser?.open({taskId});if(page&&taskId===props.taskId)view({id:'browser-page',owner:'host',generation:'1',renderer:'native-browser',title:page.title||'任务浏览器',resource:{pageId:page.pageId}});}catch(e){workspaceError.value=(e as Error).message;}}
async function closeTab(key:string){
  const tab=state.value.tabs.find(item=>item.key===key),taskId=props.taskId;
  if(tab?.view?.renderer==='native-browser'&&nativeBrowser){try{const page=(await nativeBrowser.list({taskId})).find(page=>page.pageId===tab.view?.resource?.pageId);if(page)await nativeBrowser.close({taskId,pageId:page.pageId,version:page.version});}catch(e){workspaceError.value=(e as Error).message;return;}}
  store.close(taskId,key);
}
onMounted(()=>{void restoreBrowsers();removeBrowserListener=nativeBrowser?.onChanged(value=>{
  if(value.ownerId!==zelos.user?.id||value.page.taskId!==props.taskId)return;
  store.event(props.taskId,{type:'workspace_browser',data:{version:1,taskId:props.taskId,page:value.page,reveal:value.reveal,closed:value.closed}});
});});
watch(()=>props.taskId,()=>{nativeAvailable.value=false;void restoreBrowsers();});
watch(launcher,value=>{if(value)void restoreBrowsers();});
onBeforeUnmount(()=>removeBrowserListener?.());
function view(definition:WorkspaceView){openWorkspaceView(state.value,definition);launcher.value=false;}
function inspect(child:{id:string;title:string}){view({id:'subtask',owner:'host',generation:'1',renderer:'subtask',title:child.title.slice(0,120),resource:{taskId:child.id}});}
function launch(id:string){launcher.value=false;if(id==='native-browser'){void newBrowser();return;}if(id==='browser'&&props.assistant)view({id:'browser',owner:'host',generation:'1',renderer:'browser',title:'助手浏览器'});else if(id==='project')project();else if(id==='subtasks')subtasks();else overview(id==='changes'?'changes':'files');}
async function checkpoints(){const id=props.taskId;try{const task=await api<Task>(`/tasks/${id}`);if(id!==props.taskId)return;checkpointTask.value=task;checkpointOpen.value=true;workspaceError.value='';}catch(e){if(id===props.taskId)workspaceError.value=(e as Error).message;}}
watch(()=>props.taskId,()=>{launcher.value=false;checkpointOpen.value=false;checkpointTask.value=undefined;workspaceError.value='';visited.value.clear();});
function updateProgress(value: typeof progress.value) {
  const newBatch = value.batchId && value.batchId !== progress.value.batchId;
  progress.value = value; emit('subtaskProgress', value);
  if (newBatch && value.active && props.running && allowPresentation(state.value,'subtasks') && window.innerWidth > 900) {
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
        @close="closeTab"
        @reorder="(key,target)=>store.reorder(taskId,key,target)"
      /><button class="icon-button" aria-label="打开工作区视图" title="打开工作区视图" :aria-expanded="launcher" @click="launcher=!launcher"><Icon name="Plus" :size="16" /></button><button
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
    <div v-if="launcher" class="workspace-launcher" aria-label="工作区视图">
      <button v-for="entry in builtinViews.filter(entry=>(entry.id!=='subtasks'||hasSubtasks)&&(entry.id!=='browser'||assistant&&!readOnly)&&(entry.id!=='native-browser'||nativeAvailable&&!readOnly))" :key="entry.id" @click="launch(entry.id)"><Icon :name="entry.icon" :size="16" />{{entry.title}}</button>
      <button v-for="entry in state.views" :key="`${entry.owner}/${entry.id}`" :disabled="['file','html','diff','subtask'].includes(entry.renderer)&&!entry.resource" @click="view(entry)"><Icon name="Puzzle" :size="16" />{{entry.title}}</button>
    </div>
    <p v-if="workspaceError||state.viewError" class="artifact-notice" role="alert">{{workspaceError||state.viewError}}</p>
    <FileCheckpoints v-if="checkpointTask" :task="checkpointTask" v-model:open="checkpointOpen" />
    <nav v-if="hasSubtasks" class="panel-sections" aria-label="侧边栏内容">
      <button type="button" :aria-pressed="state.section === 'subtasks'" @click="selectSection('subtasks')"><Icon name="GitBranch" :size="14" />子任务<span v-if="progress.total">{{ progress.completed }}/{{ progress.total }}</span><i v-if="progress.waiting" title="有子任务等待答复" /></button>
      <button type="button" :aria-pressed="state.section === 'artifacts'" @click="selectSection('artifacts')"><Icon name="Files" :size="14" />成果</button>
    </nav>
    <AgentSubtasks v-if="hasSubtasks" v-show="state.section === 'subtasks'" :task-id="taskId" :running="!!running" :enabled="hasSubtasks" :read-only="readOnly" :revision="subtaskRevision" @progress="updateProgress" @inspect="inspect" />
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
        <div v-for="tab in extraTabs" :key="tab.key" class="artifact-tab-view" :inert="active?.key!==tab.key" :aria-hidden="active?.key!==tab.key">
          <SubtaskTranscript v-if="tab.view?.renderer==='subtask'" :parent-id="taskId" :task-id="tab.view.resource!.taskId!" :active="state.open&&state.section==='artifacts'&&active?.key===tab.key" :read-only="readOnly" />
          <AssistantComputer v-else-if="tab.view?.renderer==='browser'&&assistant&&!readOnly" embedded :active="state.open&&state.section==='artifacts'&&active?.key===tab.key" />
          <NativeBrowser v-else-if="tab.view?.renderer==='native-browser'&&!readOnly" :task-id="taskId" :page-id="tab.view.resource!.pageId!" :active="state.open&&state.section==='artifacts'&&active?.key===tab.key&&!dragging&&!launcher&&!popover" />
          <ProjectPreview v-else-if="tab.view?.renderer==='project'||tab.view?.renderer==='html'" :task-id="state.files.find(file=>file.id===tab.view?.resource?.fileId)?.task_id||taskId" :file-id="tab.view.resource?.fileId" :follow-latest="false" :revision="revision" :active="state.open&&state.section==='artifacts'&&active?.key===tab.key" :interactive="tab.view.renderer==='html'&&!readOnly" @draft="emit('draft',$event)" />
        </div>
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
            <button v-if="!readOnly" class="tool-text" @click="checkpoints">检查点与恢复</button>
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
.panel-sections { display:flex; flex:none; gap:6px; padding:0 16px 10px; border-bottom:1px solid var(--wb-line); }.panel-sections button { display:flex; align-items:center; gap:6px; padding:6px 10px; border-radius:7px; color:var(--wb-secondary); font-size:12px; transition:background-color 120ms ease,color 120ms ease; }.panel-sections button[aria-pressed="true"] { color:var(--wb-text); font-weight:500; background:var(--wb-selected); }.panel-sections button:hover { background:var(--wb-hover); }.panel-sections span { font-size:10px; font-variant-numeric:tabular-nums; color:var(--wb-tertiary); }.panel-sections i { width:5px; height:5px; border-radius:50%; background:var(--z-caution); }.artifact-panel > .agent-subtasks { flex:1; min-height:0; }
.artifact-panel-title { flex: 1; padding-left: 4px; font-size: 13px; font-weight: 550; }
.artifact-viewer-stage > :deep(.artifact-overview) { min-height: 0; }
.artifact-viewer-stage { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; overflow: hidden; }
.artifact-tab-view { position: absolute; inset: 0; display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
.artifact-tab-view[aria-hidden="true"] { visibility: hidden; pointer-events: none; }
.artifact-tab-view > :deep(.artifact-preview) { flex: 1; min-height: 0; }
.workspace-launcher{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;padding:12px;background:var(--wb-sidebar);border-bottom:1px solid var(--wb-line)}.workspace-launcher button{display:flex;align-items:center;gap:8px;text-align:left;padding:9px 11px;border:1px solid var(--wb-line);border-radius:8px;font-size:12px;color:var(--wb-text);background:var(--wb-surface);transition:background-color 120ms ease,border-color 120ms ease}.workspace-launcher button:hover:not(:disabled){background:var(--wb-hover);border-color:var(--z-border-strong)}.workspace-launcher button:disabled{opacity:.5;cursor:not-allowed}
</style>
