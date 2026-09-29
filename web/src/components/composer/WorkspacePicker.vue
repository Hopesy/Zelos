<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useZelos } from "@/stores/zelos";
import { api, post } from "@/lib/api";
import { useRouter } from "vue-router";
import { canUseWorkspace, workspaceState } from "@/lib/workspaces";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { Workspace } from "@/stores/zelos";
const props = defineProps<{
  modelValue: string;
  open: boolean;
  disabled?: boolean;
  locked?: boolean;
}>();
const emit = defineEmits<{
  "update:modelValue": [value: string];
  "update:open": [value: boolean];
}>();
const router = useRouter(), zelos = useZelos(),
  query = ref(""),
  dialog = ref(false),
  name = ref(""),
  busy = ref(false),
  error = ref("");
const folderInput = ref<HTMLInputElement | null>(null),
  folderFiles = ref<File[]>([]);
const desktop = window.zelosDesktop?.execution;
async function localFolder() {
  emit("update:open", false);
  if (!zelos.requireLogin() || !desktop || busy.value) return;
  busy.value = true;
  const owner = zelos.user?.id;
  try {
    const workspace = await desktop.chooseWorkspace();
    if (owner !== zelos.user?.id) return;
    if (workspace) { zelos.workspaces.unshift(workspace); select(workspace.id); zelos.notify("已授权本机工作空间，文件在本机执行"); }
  } catch (error) { zelos.notify((error as Error).message); }
  finally { busy.value = false; }
}
async function revokeLocal() {
  if (!selected.value || !desktop) return;
  try { await desktop.revokeWorkspace(selected.value.id); select(""); zelos.workspaces = await api<Workspace[]>("/workspaces"); zelos.notify("已撤销本机目录授权"); }
  catch (error) { zelos.notify((error as Error).message); }
}
const selected = computed(() =>
  zelos.workspaces.find((space) => space.id === props.modelValue),
);
const filtered = computed(() =>
  zelos.workspaces.filter((space) =>
    canUseWorkspace(space) && space.name
      .toLocaleLowerCase()
      .includes(query.value.trim().toLocaleLowerCase()),
  ),
);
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
    folderFiles.value = [];
    name.value = "";
    error.value = "";
    emit("update:open", false);
  },
);
function select(value: string) {
  emit("update:modelValue", value);
  emit("update:open", false);
}
function create() {
  emit("update:open", false);
  if (!zelos.requireLogin()) return;
  name.value = "";
  error.value = "";
  folderFiles.value = [];
  dialog.value = true;
}
function chooseFolder() {
  emit("update:open", false);
  if (zelos.requireLogin()) folderInput.value?.click();
}
function readFolder(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  input.value = "";
  if (!files.length) return;
  folderFiles.value = files;
  name.value = files[0]!.webkitRelativePath.split("/")[0] || "导入的文件夹";
  error.value =
    files.length > 100 ||
    files.some((file) => file.size > 20 * 1024 * 1024) ||
    files.reduce((sum, file) => sum + file.size, 0) > 50 * 1024 * 1024
      ? "最多导入 100 个文件，单个文件不超过 20 MB，合计不超过 50 MB。请选择更小的文件夹。"
      : "";
  dialog.value = true;
}
async function save() {
  if (busy.value || !name.value.trim()) return;
  const owner = zelos.user?.id;
  busy.value = true;
  error.value = "";
  try {
    let workspace: Workspace;
    if (folderFiles.value.length) {
      const body = new FormData();
      body.append("name", name.value.trim());
      body.append(
        "paths",
        JSON.stringify(
          folderFiles.value.map((file) =>
            file.webkitRelativePath.split("/").slice(1).join("/"),
          ),
        ),
      );
      folderFiles.value.forEach((file, index) =>
        body.append("file_" + index, file),
      );
      workspace = await api<Workspace>("/workspaces/import", {
        method: "POST",
        body,
      });
    } else
      workspace = await post<Workspace>("/workspaces", {
        name: name.value.trim(),
      });
    if (owner !== zelos.user?.id) return;
    zelos.workspaces.unshift(workspace);
    select(workspace.id);
    dialog.value = false;
    zelos.notify(
      folderFiles.value.length
        ? "文件夹已导入，后续任务可复用这些文件"
        : "工作空间已创建并选中",
    );
    folderFiles.value = [];
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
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
        :title="selected?.name"
      >
        <Icon name="Folder" :size="16" /><span>{{
          selected ? selected.name + (!canUseWorkspace(selected) ? ' · ' + workspaceState(selected) : '') : (locked ? "任务工作空间" : "选择工作空间")
        }}</span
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
              : "当前对话使用独立任务空间。"
          }}新建任务时可以选择其他工作空间。
        </p>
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
            :aria-pressed="modelValue === space.id"
            @click="select(space.id)"
          >
            <Icon :name="space.execution_target === 'desktop' ? 'Monitor' : 'Folder'" :size="16" /><span :title="space.name">{{
              space.name
            }}</span
            ><small class="workspace-location" :class="{ offline: space.execution_target === 'desktop' && !space.online }">{{ space.execution_target === 'desktop' ? (space.online ? '本机 · 在线' : '本机 · 离线') : '云端' }}</small><Icon
              v-if="modelValue === space.id"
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
        <button v-if="desktop" type="button" class="composer-menu-item" :disabled="busy" @click="localFolder">
          <Icon name="Monitor" :size="16" />选择本机工作目录
        </button>
        <button v-if="desktop && selected?.execution_target === 'desktop'" type="button" class="composer-menu-item" @click="revokeLocal"><Icon name="ShieldCheck" :size="16" />撤销本机目录授权</button>
        <button type="button" class="composer-menu-item" @click="create">
          <Icon name="Plus" :size="16" />新建云端工作空间
        </button>
        <button type="button" class="composer-menu-item" @click="chooseFolder">
          <Icon name="FolderUp" :size="16" />上传文件夹到云端
        </button>
        <template v-if="modelValue"
          ><div class="composer-menu-divider" />
          <button type="button" class="composer-menu-item" @click="select('')">
            <Icon name="X" :size="16" />不使用工作空间
          </button></template
        >
      </template>
      <div class="composer-menu-divider" />
      <button type="button" class="composer-menu-item" @click="emit('update:open', false); router.push('/workspaces')"><Icon name="Folder" :size="16" />管理工作空间<span v-if="selected && !canUseWorkspace(selected)" class="workspace-location">{{ workspaceState(selected) }}</span></button>
    </PopoverContent>
  </Popover>
  <input
    ref="folderInput"
    type="file"
    webkitdirectory
    multiple
    hidden
    @change="readFolder"
  />
  <Modal
    :open="dialog"
    :title="folderFiles.length ? '导入本地文件夹' : '新建工作空间'"
    :description="
      folderFiles.length
        ? '上传文件夹的副本到云端工作空间，保留目录结构。本地文件不会被修改。'
        : '把同一项工作的文件保存在一起，在不同任务中继续使用。'
    "
    @update:open="!busy && (dialog = $event)"
  >
    <form class="workspace-create-form" @submit.prevent="save">
      <label class="field-label"
        >工作空间名称<Input
          v-model="name"
          autofocus
          maxlength="80"
          :disabled="busy"
          placeholder="例如：产品网站"
      /></label>
      <div v-if="folderFiles.length" class="workspace-import-summary">
        <span
          >{{ folderFiles.length }} 个文件 ·
          {{
            (
              folderFiles.reduce((sum, file) => sum + file.size, 0) /
              1024 /
              1024
            ).toFixed(1)
          }}
          MB</span
        >
        <ul>
          <li
            v-for="file in folderFiles.slice(0, 6)"
            :key="file.webkitRelativePath"
          >
            {{ file.webkitRelativePath }}
          </li>
        </ul>
        <small v-if="folderFiles.length > 6"
          >以及其他 {{ folderFiles.length - 6 }} 个文件</small
        >
      </div>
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
          :disabled="
            busy ||
            !name.trim() ||
            folderFiles.length > 100 ||
            folderFiles.some((file) => file.size > 20 * 1024 * 1024) ||
            folderFiles.reduce((sum, file) => sum + file.size, 0) >
              50 * 1024 * 1024
          "
          >{{
            busy
              ? "正在保存…"
              : folderFiles.length
                ? "导入并使用"
                : "创建并使用"
          }}</Button
        >
      </div>
    </form>
  </Modal>
</template>
<style scoped>
.workspace-location { margin-left: auto; white-space: nowrap; font-size: 10px; color: var(--muted-foreground); }
.workspace-location.offline { color: #b17b38; }
</style>
