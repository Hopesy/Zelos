<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from "vue";
import { api, post } from "@/lib/api";
import { useZelos, type StoredFile } from "@/stores/zelos";
import {
  latestArtifacts,
  type ArtifactSession,
  type ChangeEntry,
} from "@/lib/artifact-state";
import { artifactIcon, fileAction } from "@/lib/artifact-actions";
import { fileSize } from "@/lib/files";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import ArtifactTreeItem from "./ArtifactTreeItem.vue";
import ProjectDeliveryPanel from '../ProjectDeliveryPanel.vue';
const props = defineProps<{
  taskId: string;
  state: ArtifactSession;
  readOnly?: boolean;
  inline?: boolean;
  projectDelivery?: boolean;
  running?: boolean;
  revision?: string;
}>();
const emit = defineEmits<{
  file: [file: StoredFile];
  diff: [entry: ChangeEntry];
  attach: [file: StoredFile];
  share: [file: StoredFile];
  pin: [];
  project: [];
}>();
const zelos = useZelos(),
  expanded = ref(false),
  deliveryExpanded = ref(false),
  filter = ref(""),
  busy = ref(false),
  error = ref(""),
  tree = ref<
    { path: string; name: string; directory: boolean; size?: number }[]
  >([]),
  treeTruncated = ref(false),
  folders = computed(() => new Set(props.state.expandedPaths));
watch(() => props.taskId, () => { deliveryExpanded.value = false; });
const files = computed(() =>
  latestArtifacts(props.state.files).filter((f) =>
    [f.relative_path, f.name, f.task_title].filter(Boolean).join(' ')
      .toLowerCase()
      .includes(filter.value.toLowerCase()),
  ),
);
const shown = computed(() =>
  expanded.value || filter.value ? files.value : files.value.slice(0, 5),
);
const showProject = computed(() => props.state.projectAvailable && (!filter.value || '网站预览'.includes(filter.value)));
const visibleTree = computed(() =>
  tree.value.filter((entry) => {
    if (filter.value)
      return entry.path.toLowerCase().includes(filter.value.toLowerCase());
    const parts = entry.path.split("/");
    parts.pop();
    return parts.every((_, i) =>
      folders.value.has(parts.slice(0, i + 1).join("/")),
    );
  }),
);
const changes = computed(() =>
  props.state.changes.filter((entry) =>
    entry.change.path.toLowerCase().includes(filter.value.toLowerCase()),
  ),
);
const added = computed(() =>
  props.state.changes.reduce(
    (n, e) => n + e.change.lines.filter((l) => l.kind === "add").length,
    0,
  ),
);
const removed = computed(() =>
  props.state.changes.reduce(
    (n, e) => n + e.change.lines.filter((l) => l.kind === "remove").length,
    0,
  ),
);
let generation = 0,
  timer: ReturnType<typeof setTimeout> | undefined;
async function loadTree() {
  const current = ++generation;
  busy.value = true;
  error.value = "";
  try {
    const result = await api(`/tasks/${props.taskId}/workspace-files`);
    if (current === generation) {
      tree.value = result.entries;
      treeTruncated.value = result.truncated;
    }
  } catch (e) {
    if (current === generation) error.value = (e as Error).message;
  } finally {
    if (current === generation) busy.value = false;
  }
}
watch(
  [
    () => props.taskId,
    () => props.state.mode,
    () => props.state.changes.length,
    () => props.state.files.length,
  ],
  () => {
    clearTimeout(timer);
    if (props.state.mode === "files") {
      busy.value = true;
      timer = setTimeout(loadTree, 150);
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  generation++;
  clearTimeout(timer);
});
function toggle(path: string) {
  props.state.expandedPaths = folders.value.has(path)
    ? props.state.expandedPaths.filter((p) => p !== path)
    : [...props.state.expandedPaths, path];
}
async function openPath(
  path: string,
  kind: "open" | "reveal" | "save" | "attach" = "open",
) {
  const current = props.taskId;
  try {
    const known = [...props.state.files]
      .reverse()
      .find((f) => f.relative_path === path && (!f.task_id || f.task_id === props.taskId));
    const file =
      props.readOnly && known
        ? known
        : await post<StoredFile>(`/tasks/${current}/workspace-files`, { path });
    if (current !== props.taskId) return;
    if (kind === "open") emit("file", file);
    else if (kind === "attach") emit("attach", file);
    else await action(file, kind);
  } catch (e) {
    zelos.fail(e);
  }
}
async function action(file: StoredFile, kind: "open" | "reveal" | "save") {
  try {
    await fileAction(file, kind);
  } catch (e) {
    zelos.fail(e);
  }
}
</script>
<template>
  <div class="artifact-overview">
    <header>
      <DropdownMenu
        ><DropdownMenuTrigger as-child
          ><button class="artifact-mode" aria-label="成果导航类型">
            {{
              { overview: "概览", files: "工作空间文件", changes: "变更" }[
                state.mode
              ]
            }}<Icon
              name="ChevronDown"
              :size="14"
            /></button></DropdownMenuTrigger
        ><DropdownMenuContent align="start"
          ><DropdownMenuItem @select="state.mode = 'overview'"
            ><Icon name="LayoutGrid" :size="14" />概览</DropdownMenuItem
          ><DropdownMenuItem @select="state.mode = 'files'"
            ><Icon name="Folder" :size="14" />工作空间文件</DropdownMenuItem
          ><DropdownMenuItem @select="state.mode = 'changes'"
            ><Icon name="GitBranch" :size="14" />变更</DropdownMenuItem
          ></DropdownMenuContent
        ></DropdownMenu
      ><button
        v-if="state.mode === 'files'"
        class="icon-button"
        aria-label="刷新工作空间文件"
        @click="loadTree"
      >
        <Icon name="RefreshCw" :size="14" /></button
      ><button
        v-if="!inline"
        class="icon-button"
        :title="state.pinned ? '取消固定' : '固定导航'"
        :aria-label="state.pinned ? '取消固定导航' : '固定导航'"
        @click="emit('pin')"
      >
        <Icon :name="state.pinned ? 'PanelLeftClose' : 'Pin'" :size="15" />
      </button>
    </header>
    <div class="artifact-overview-search">
      <Icon name="Search" :size="14" /><input
        v-model="filter"
        placeholder="查找文件…"
        aria-label="查找成果文件"
      />
    </div>
    <div class="artifact-overview-body">
      <template v-if="state.mode === 'overview'"
        ><details v-if="projectDelivery && !readOnly" class="artifact-project-delivery" :open="deliveryExpanded" @toggle="deliveryExpanded = ($event.target as HTMLDetailsElement).open">
          <summary><Icon name="ClipboardCheck" :size="16" /><span>原图与交付</span><Icon name="ChevronDown" :size="14" class="delivery-chevron" /></summary>
          <ProjectDeliveryPanel v-if="deliveryExpanded" :task-id="taskId" :running="!!running" :enabled="deliveryExpanded" :revision="revision" />
        </details><h4>
          产物 <span>{{ files.length + Number(showProject) }}</span>
        </h4>
        <div v-if="showProject" class="artifact-overview-row" :class="{ selected: state.active === 'project:workspace' }">
          <button class="artifact-overview-file" @click="emit('project')"><Icon name="PanelsTopLeft" :size="17" /><span>网站预览<small>查看当前版本</small></span></button>
        </div>
        <div
          v-for="file in shown"
          :key="file.id"
          class="artifact-overview-row"
          :class="{ selected: state.active === 'file:' + file.id }"
        >
          <button
            class="artifact-overview-file"
            :title="[file.task_title, file.relative_path || file.name].filter(Boolean).join(' · ')"
            @click="emit('file', file)"
          >
            <Icon :name="artifactIcon(file.name)" :size="17" /><span
              >{{ file.name }}<small v-if="file.task_id && file.task_id !== taskId">来自 {{ file.task_title || file.relative_path || '子任务' }}</small><small>{{ fileSize(file.size) }}</small></span
            ></button
          ><DropdownMenu
            ><DropdownMenuTrigger as-child
              ><button class="icon-button" :aria-label="file.name + ' 的操作'">
                <Icon
                  name="Ellipsis"
                  :size="14"
                /></button></DropdownMenuTrigger
            ><DropdownMenuContent
              ><DropdownMenuItem @select="emit('file', file)"
                >打开</DropdownMenuItem
              ><DropdownMenuItem
                v-if="zelosDesktopAvailable"
                @select="action(file, 'reveal')"
                >打开文件位置</DropdownMenuItem
              ><DropdownMenuItem @select="action(file, 'save')"
                >另存为</DropdownMenuItem
              ><DropdownMenuItem
                :disabled="readOnly"
                @select="emit('attach', file)"
                >添加到对话框</DropdownMenuItem
              ><DropdownMenuItem @select="emit('share', file)"
                >分享</DropdownMenuItem
              ></DropdownMenuContent
            ></DropdownMenu
          >
        </div>
        <button
          v-if="files.length > 5 && !filter"
          class="artifact-expand"
          @click="expanded = !expanded"
        >
          {{ expanded ? "收起" : `展开更多 (${files.length - 5})`
          }}<Icon name="ChevronDown" :size="14" />
        </button>
        <p v-if="!files.length && !showProject" class="artifact-nav-empty">
          {{ filter ? "没有匹配的文件" : "生成的成果会显示在这里" }}
        </p></template
      >
      <template v-else-if="state.mode === 'files'"
        ><p v-if="error" role="alert" class="form-error">{{ error }}</p>
        <p v-if="busy && !tree.length" class="artifact-nav-empty">
          正在读取工作空间…
        </p>
        <ArtifactTreeItem
          v-for="entry in visibleTree"
          :key="entry.path"
          :entry="entry"
          :depth="filter ? 0 : entry.path.split('/').length - 1"
          :expanded="folders.has(entry.path)"
          :disabled="
            !entry.directory &&
            readOnly &&
            !state.files.some((f) => f.relative_path === entry.path && (!f.task_id || f.task_id === taskId))
          "
          @open="entry.directory ? toggle(entry.path) : openPath(entry.path)"
          @action="openPath(entry.path, $event)"
        />
        <p v-if="!busy && !tree.length && !error" class="artifact-nav-empty">
          工作空间暂无文件
        </p>
        <p v-if="treeTruncated" class="artifact-notice">
          文件较多，当前显示前 1000 项。
        </p></template
      >
      <template v-else
        ><h4>
          文件变更 <span class="diff-added">+{{ added }}</span
          ><span class="diff-removed">−{{ removed }}</span>
        </h4>
        <button
          v-for="entry in changes"
          :key="entry.id"
          class="artifact-change-row"
          :title="entry.change.path"
          @click="emit('diff', entry)"
        >
          <Icon name="FileText" :size="15" /><span>{{ entry.change.path }}</span
          ><small class="diff-added"
            >+{{
              entry.change.lines.filter((l) => l.kind === "add").length
            }}</small
          ><small class="diff-removed"
            >−{{
              entry.change.lines.filter((l) => l.kind === "remove").length
            }}</small
          >
        </button>
        <p v-if="!changes.length" class="artifact-nav-empty">暂无文件变更</p>
        <p
          v-if="changes.some((e) => e.change.truncated || e.change.binary)"
          class="artifact-notice"
        >
          统计仅包含已记录的文本差异。
        </p></template
      >
    </div>
  </div>
</template>
<style scoped>
.artifact-project-delivery { margin-bottom: 16px; border: 1px solid var(--wb-line); border-radius: 8px; }
.artifact-project-delivery > summary { display: flex; align-items: center; gap: 8px; padding: 10px 12px; cursor: pointer; color: var(--wb-secondary); font-size: 12px; list-style: none; }
.artifact-project-delivery > summary::-webkit-details-marker { display: none; }
.artifact-project-delivery > summary span { flex: 1; }
.artifact-project-delivery > summary:hover { color: var(--wb-text); background: var(--wb-hover); border-radius: 8px; }
.artifact-project-delivery[open] > summary .delivery-chevron { transform: rotate(180deg); }
.artifact-project-delivery > :deep(.project-delivery) { padding: 12px; margin: 0; border-bottom: 0; border-top: 1px solid var(--wb-line); }
</style>
<script lang="ts">
const zelosDesktopAvailable = Boolean(window.zelosDesktop);
</script>
