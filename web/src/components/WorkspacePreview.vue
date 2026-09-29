<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from "vue";
import { api, post } from "@/lib/api";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
const props = defineProps<{
  taskId: string;
  readOnly?: boolean;
  revision: number;
}>();
const previewUrl = ref("");
const open = ref(false),
  status = ref<any>(null),
  error = ref(""),
  busy = ref(false);
let generation = 0;
let opening = 0;
async function refresh() {
  const current = ++generation;
  try {
    const result = await api(`/tasks/${props.taskId}/workspace`);
    if (current === generation) { status.value = result; error.value = (result as any).error || ""; }
  } catch (e) {
    if (current === generation) error.value = (e as Error).message;
  }
}
watch(
  () => [props.taskId, props.revision],
  () => void refresh(),
  { immediate: true },
);
async function openPreview() {
  const attempt = ++opening, taskId = props.taskId;
  previewUrl.value = "";
  error.value = "";
  await refresh();
  if (attempt !== opening || taskId !== props.taskId || !status.value?.previewPort) return;
  try {
    const ticket = await post<{ url: string }>(
      `/tasks/${taskId}/workspace/ticket`,
    );
    if (open.value && attempt === opening && taskId === props.taskId) previewUrl.value = ticket.url;
  } catch (e) {
    if (attempt === opening) error.value = (e as Error).message;
  }
}
watch(open, (value) => {
  if (value) void openPreview();
  else { opening++; previewUrl.value = ""; }
});
watch(() => props.taskId, () => { opening++; previewUrl.value = ""; open.value = false; });
const poll = setInterval(() => { if (!busy.value) void refresh(); }, 15000);
onBeforeUnmount(() => { generation++; opening++; clearInterval(poll); });
async function stop() {
  busy.value = true;
  try {
    await post(`/tasks/${props.taskId}/workspace/stop`);
    open.value = false;
    await refresh();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section class="workspace-preview-card">
    <Icon name="PanelsTopLeft" :size="23" />
    <div>
      <b>项目预览</b
      ><small>{{
        status?.previewPort
          ? (status.local ? "本机静态页面 · " + status.workspace : "预览服务已启动")
          : (status?.error ? "本机预览暂不可用" : "预览服务已停止，可让 Agent 重新启动")
      }}</small>
    </div>
    <Button
      variant="outline"
      :disabled="!status?.previewPort"
      @click="open = true"
      >打开预览</Button
    >
  </section>
  <p v-if="error" class="form-error">{{ error }}</p>
  <Dialog v-model:open="open"
    ><DialogContent class="workspace-preview-dialog"
      ><DialogHeader
        ><DialogTitle>项目预览</DialogTitle
        ><DialogDescription
          >{{ status?.local ? "展示本机静态构建，外部网络和动态接口不可用。" : "预览在独立沙箱页面展示。" }}空闲 30
          分钟后停止服务，项目文件仍会保留。</DialogDescription
        ></DialogHeader
      >
      <div class="preview-actions">
        <Button variant="outline" @click="openPreview">刷新预览</Button
        ><Button
          v-if="!readOnly"
          variant="outline"
          :disabled="busy"
          @click="stop"
          >{{ status?.local ? "停止预览" : "停止工作空间" }}</Button
        >
      </div>
      <iframe
        v-if="open && previewUrl"
        :src="previewUrl"
        sandbox="allow-scripts"
        referrerpolicy="no-referrer"
        title="Agent 项目预览"
      />
      <p v-else class="muted">
        {{
          status?.previewPort
            ? "正在打开预览…"
            : "预览进程已停止。项目文件仍已保存，可让 Agent 重新启动预览。"
        }}
      </p>
      <p v-if="error" class="form-error">{{ error }}</p></DialogContent
    ></Dialog
  >
</template>
<style scoped>
.workspace-preview-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px;
  border: 1px solid var(--wb-line);
  border-radius: 12px;
  margin: 18px 0;
}
.workspace-preview-card > div {
  flex: 1;
}
.workspace-preview-card b {
  font-size: 13px;
  font-weight: 550;
}
.workspace-preview-card small {
  display: block;
  margin-top: 4px;
  font-size: 11px;
  color: var(--wb-tertiary);
}
:global(.workspace-preview-dialog) {
  width: min(1200px, 95vw) !important;
  max-width: 1200px !important;
}
.workspace-preview-dialog iframe {
  width: 100%;
  height: 65vh;
  background: white;
  border: 1px solid var(--wb-line);
  border-radius: 8px;
}
.preview-actions {
  display: flex;
  gap: 10px;
  justify-content: flex-end;
}
</style>
