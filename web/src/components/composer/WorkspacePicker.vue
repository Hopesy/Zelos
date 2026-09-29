<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useZelos } from "@/stores/zelos";
import { api, post } from "@/lib/api";
import { canUseWorkspace, workspaceState } from "@/lib/workspaces";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { Workspace } from "@/stores/zelos";
import Modal from "../Modal.vue";
const props = defineProps<{
  modelValue: string;
  open: boolean;
  disabled?: boolean;
  locked?: boolean;
  workspace?: Workspace | null;
}>();
const emit = defineEmits<{
  "update:modelValue": [value: string];
  "update:open": [value: boolean];
}>();
const zelos = useZelos(),
  query = ref(""),
  dialog = ref(false),
  name = ref(""),
  busy = ref(false),
  error = ref("");
const desktop = window.zelosDesktop?.execution;
const localPaths = ref<Record<string, string>>({});
const cloudUnavailable = ref("");
let capabilityVersion = 0;
async function localFolder() {
  emit("update:open", false);
  if (props.disabled || props.locked || busy.value || !desktop || !zelos.requireLogin()) return;
  busy.value = true;
  const owner = zelos.user?.id;
  try {
    const workspace = await desktop.chooseWorkspace();
    if (owner !== zelos.user?.id) return;
    if (workspace) { zelos.setWorkspaces([...zelos.workspaces.filter(space => space.id !== workspace.id), workspace]); select(workspace.id); zelos.notify("已打开本地文件夹"); }
  } catch (error) { if (owner === zelos.user?.id) zelos.notify((error as Error).message); }
  finally { if (owner === zelos.user?.id) busy.value = false; }
}
const selected = computed(() =>
  zelos.workspaces.find((space) => space.id === props.modelValue) || props.workspace,
);
const label = computed(() => selected.value?.name || (props.modelValue ? '工作空间不可用' : props.locked ? '历史任务空间' : '选择工作空间'));
watch(() => [props.open, selected.value?.execution_target, zelos.user?.id], async () => {
  const version = ++capabilityVersion;
  cloudUnavailable.value = "";
  if (!props.open || !zelos.authenticated || selected.value?.execution_target === "desktop") return;
  try {
    const status = await api<{sandbox: {available: boolean}}>("/capabilities");
    if (version === capabilityVersion && !status.sandbox.available) cloudUnavailable.value = "文件读写仍可用，代码执行、预览和文档转换暂不可用。";
  } catch { /* Connection errors are handled by the task and account surfaces. */ }
});
const unavailable = computed(() => selected.value && !canUseWorkspace(selected.value) ? workspaceState(selected.value) : selected.value?.execution_target === 'desktop' && selected.value.online === false ? '离线' : '');
const spaceTitle = (space?: Workspace) => space ? [space.name, space.execution_target === 'desktop' ? '本机目录' : '云端工作空间', localPaths.value[space.id]].filter(Boolean).join('\n') : label.value;
const filtered = computed(() =>
  zelos.workspaces.filter((space) =>
    canUseWorkspace(space) && space.name
      .toLocaleLowerCase()
      .includes(query.value.trim().toLocaleLowerCase()),
  ).sort((a,b) => Number(!!b.is_default) - Number(!!a.is_default)),
);
watch(() => [props.open, props.modelValue, zelos.user?.id], async () => {
  localPaths.value = {};
  if (!desktop || !zelos.user) return;
  const owner = zelos.user.id;
  try { const status = await desktop.status(); if (zelos.user?.id === owner) localPaths.value = Object.fromEntries((status.workspaces || []).map(space => [space.id, space.path])); } catch { /* Paths are optional display metadata. */ }
}, {immediate:true});
watch(
  () => props.open,
  (open) => {
    if (!open) query.value = "";
    else if (zelos.authenticated) { const owner = zelos.user?.id; void api<Workspace[]>("/workspaces").then(spaces => { if (owner === zelos.user?.id) zelos.setWorkspaces(spaces); }).catch(() => {}); }
  },
);
watch(
  () => zelos.user?.id,
  () => {
    dialog.value = false;
    name.value = "";
    error.value = "";
    busy.value = false;
    localPaths.value = {};
    emit("update:open", false);
  },
);
function select(value: string) {
  emit("update:modelValue", value);
  emit("update:open", false);
}
function create() {
  emit("update:open", false);
  if (props.disabled || props.locked || busy.value || !zelos.requireLogin()) return;
  name.value = "";
  error.value = "";
  dialog.value = true;
}
async function save() {
  if (props.disabled || props.locked || busy.value || !name.value.trim() || !zelos.requireLogin()) return;
  const owner = zelos.user?.id;
  busy.value = true;
  error.value = "";
  try {
    const workspace = await post<Workspace>("/workspaces", { name: name.value.trim() });
    if (owner !== zelos.user?.id) return;
    zelos.setWorkspaces([...zelos.workspaces, workspace]);
    select(workspace.id);
    dialog.value = false;
    zelos.notify("云端工作空间已创建并选中");
  } catch (e) {
    if (owner === zelos.user?.id) error.value = (e as Error).message;
  } finally {
    if (owner === zelos.user?.id) busy.value = false;
  }
}
</script>
<template>
  <Popover :open="open" @update:open="emit('update:open', $event)">
    <PopoverTrigger as-child>
      <button
        type="button"
        class="composer-footer-control"
        aria-label="选择工作空间"
        :disabled="disabled"
        :title="spaceTitle(selected)"
      >
        <Icon :name="selected?.execution_target === 'desktop' ? 'Monitor' : 'Cloud'" :size="16" /><span class="workspace-current-name">{{ label }}</span><small v-if="unavailable" class="workspace-current-state">{{ unavailable }}</small
        ><Icon name="ChevronDown" :size="11" class="composer-chevron" />
      </button>
    </PopoverTrigger>
    <PopoverContent
      side="top"
      align="start"
      :side-offset="6"
      :collision-padding="12"
      class="composer-popover workspace-popover"
    >
      <template v-if="locked">
        <p class="composer-menu-description">
          {{
            selected
              ? "当前对话使用「" + selected.name + "」。"
              : "此历史对话保留原有目录。"
          }}新建任务时可以选择其他工作空间。
        </p>
        <p v-if="selected && localPaths[selected.id]" class="workspace-path">{{ localPaths[selected.id] }}</p>
      </template>
      <template v-else>
        <div class="workspace-search">
          <Icon name="Search" :size="14" /><input
            v-model="query"
            aria-label="搜索工作空间"
            placeholder="搜索工作空间"
            maxlength="80"
          /><button
            v-if="query"
            type="button"
            aria-label="清空搜索"
            @click="query = ''"
          >
            <Icon name="X" :size="12" />
          </button>
        </div>
        <div class="workspace-options" role="group" aria-label="可用工作空间">
          <button
            v-for="space in filtered"
            :key="space.id"
            type="button"
            class="composer-menu-item"
            :aria-pressed="selected?.id === space.id"
            @click="select(space.id)"
          >
            <Icon :name="space.execution_target === 'desktop' ? 'Monitor' : 'Cloud'" :size="16" /><span class="workspace-option-name" :title="spaceTitle(space)">{{
              space.name
            }}</span
            ><small v-if="space.is_default" class="workspace-default-badge">默认</small><small class="workspace-location" :class="{ offline: space.execution_target === 'desktop' && !space.online }">{{ space.execution_target === 'desktop' ? (space.online ? '本机' : '本机 · 离线') : '云端' }}</small><Icon
              v-if="selected?.id === space.id"
              name="Check"
              :size="14"
              class="workspace-check"
            />
          </button>
          <p v-if="!filtered.length" class="workspace-empty">
            {{
              zelos.authenticated
                ? "未找到匹配的工作空间"
                : "登录后使用你的工作空间"
            }}
          </p>
        </div>
        <div class="composer-menu-divider" />
        <button type="button" class="composer-menu-item" :disabled="busy" @click="create">
          <Icon name="Plus" :size="16" />新建工作空间
        </button>
        <button v-if="desktop" type="button" class="composer-menu-item" :disabled="busy" @click="localFolder">
          <Icon name="Folder" :size="16" />打开本地文件夹
        </button>
      </template>
      <div v-if="cloudUnavailable" class="workspace-runtime-note" role="status">
        <Icon name="Info" :size="14" /><div><b>云端执行环境未就绪</b><p>{{ cloudUnavailable }}</p><p v-if="desktop">可在新建任务时打开本地文件夹，使用本机工具。</p></div>
      </div>
    </PopoverContent>
  </Popover>
  <Modal
    :open="dialog"
    title="新建工作空间"
    description="创建云端工作空间，在不同任务间复用文件。"
    @update:open="!busy && (dialog = $event)"
  >
    <form class="workspace-create-form" @submit.prevent="save">
      <label class="field-label"
        >工作空间名称<Input
          v-model="name"
          autofocus
          required
          maxlength="80"
          :disabled="busy"
          placeholder="例如：产品网站"
      /></label>
      <p v-if="error" role="alert" class="workspace-form-error">{{ error }}</p>
      <div class="modal-actions">
        <Button
          type="button"
          variant="outline"
          :disabled="busy"
          @click="dialog = false"
          >取消</Button
        ><Button
          type="submit"
          :disabled="busy || !name.trim()"
          >{{ busy ? "正在创建…" : "创建并使用" }}</Button
        >
      </div>
    </form>
  </Modal>
</template>
<style scoped>
.workspace-current-name { max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.workspace-current-state { font-size: 10px; color: var(--destructive); white-space: nowrap; }
.workspace-option-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.workspace-default-badge { flex-shrink: 0; font-size: 10px; padding: 1px 5px; border-radius: 4px; background: var(--z-hover-soft); color: var(--wb-tertiary); }
.workspace-path { margin: 0 10px 10px; font-size: 11px; color: var(--wb-tertiary); overflow-wrap: anywhere; }
.workspace-location { margin-left: auto; white-space: nowrap; font-size: 10px; color: var(--muted-foreground); }
.workspace-location.offline { color: #b17b38; }
.workspace-runtime-note { display: flex; align-items: flex-start; gap: 7px; margin: 6px; padding: 10px; border-radius: 7px; background: var(--wb-panel); color: var(--wb-secondary); }
.workspace-runtime-note > :first-child { flex-shrink: 0; margin-top: 2px; }
.workspace-runtime-note b { font-size: 11px; font-weight: 500; }
.workspace-runtime-note p { font-size: 11px; line-height: 1.7; margin-top: 3px; color: var(--wb-tertiary); }
@media (max-width: 600px) { .workspace-current-name { max-width: 105px; } }
</style>
