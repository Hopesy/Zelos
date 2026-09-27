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
import ArtifactTabs from "./ArtifactTabs.vue";
import ArtifactToolbar from "./ArtifactToolbar.vue";
import ArtifactOverview from "./ArtifactOverview.vue";
import ArtifactPreview from "./ArtifactPreview.vue";
import ArtifactDiff from "./ArtifactDiff.vue";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
const props = defineProps<{ taskId: string; readOnly?: boolean }>();
const emit = defineEmits<{
  share: [file: StoredFile];
  attach: [file: StoredFile];
}>();
const store = useArtifacts(),
  state = computed(() => store.session(props.taskId)),
  popover = ref(false),
  dragging = ref(false),
  pane = ref<HTMLElement | null>(null);
const active = computed(() =>
  state.value.tabs.find((t) => t.key === state.value.active),
);
const file = computed(() =>
  state.value.files.find((f) => f.id === active.value?.fileId),
);
const change = computed(() =>
  state.value.changes.find((e) => e.id === active.value?.changeId),
);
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
  state.value.open = true;
  state.value.mode = mode;
  state.value.manualRun = state.value.runId;
  if (!state.value.pinned) popover.value = true;
}
defineExpose({ overview });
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
  if (
    (event.ctrlKey || event.metaKey) &&
    event.shiftKey &&
    event.key.toLowerCase() === "b"
  ) {
    event.preventDefault();
    if (state.value.open) store.collapse(props.taskId);
    else overview("overview");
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
  cleanupDrag?.();
  document.removeEventListener("keydown", keys);
  state.value.fullscreen = false;
});
</script>
<template>
  <aside
    ref="pane"
    class="artifact-panel"
    :class="{
      'is-open': state.open,
      'is-fullscreen': state.fullscreen,
      'is-dragging': dragging,
    }"
    :style="{ '--artifact-width': state.width + 'px' }"
    :aria-hidden="!state.open"
    :inert="!state.open"
    aria-label="成果面板"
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
      <Popover v-model:open="popover"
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
      ><ArtifactTabs
        :tabs="state.tabs"
        :active="state.active"
        @select="choose"
        @close="store.close(taskId, $event)"
      /><button
        class="icon-button"
        title="打开成果"
        aria-label="打开其他成果"
        @click="overview('overview')"
      >
        <Icon name="Plus" :size="16" /></button
      ><button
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
        title="收起成果栏 Ctrl+Shift+B"
        aria-label="收起成果栏"
        @click="store.collapse(taskId)"
      >
        <Icon name="PanelRightClose" :size="17" />
      </button>
    </header>
    <div class="artifact-panel-body">
      <div v-if="state.pinned" class="artifact-pinned">
        <ArtifactOverview
          :task-id="taskId"
          :state="state"
          :read-only="readOnly"
          @file="open"
          @diff="store.diff(taskId, $event)"
          @pin="pin"
          @attach="emit('attach', $event)"
          @share="emit('share', $event)"
        />
      </div>
      <div class="artifact-viewer">
        <template v-if="file"
          ><ArtifactToolbar
            :file="file"
            :versions="versions"
            :read-only="readOnly"
            @share="emit('share', file)"
            @attach="emit('attach', file)"
            @version="open" /><ArtifactPreview :key="file.id" :file="file"
        /></template>
        <template v-else-if="change"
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
        <div v-else class="artifact-empty">
          <span class="artifact-empty-symbol"
            ><Icon name="Files" :size="30" /></span
          ><b>成果，触手可及</b>
          <p>生成的文件会在这里展示<br />预览内容，查看变更，分享成果</p>
          <Button variant="outline" @click="overview('overview')"
            >浏览成果</Button
          >
        </div>
      </div>
    </div>
  </aside>
</template>
