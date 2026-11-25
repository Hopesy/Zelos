<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '@/lib/api';
import { useZelos, type Task } from '@/stores/zelos';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
const props = defineProps<{ workspaceId?: string | null }>();
const zelos = useZelos(), router = useRouter(), open = ref(false), file = ref<File>(), title = ref(''), workspace = ref(''), error = ref(''), busy = ref(false);
let submission: { fingerprint: string; key: string } | undefined;
let mounted = true;
onScopeDispose(() => { mounted = false; });
const choices = computed(() => zelos.workspaces.filter(space => !space.archived_at && !space.deleted_at).map(space => ({ value: space.id, label: `${space.name} · ${space.execution_target === 'desktop' ? '本地' : '云端'}` })));
function show() {
  if (busy.value) return;
  if (!zelos.requireLogin()) return;
  file.value = undefined; title.value = ''; error.value = ''; submission = undefined;
  workspace.value = props.workspaceId || zelos.composerWorkspaceId || zelos.workspaces.find(space => space.is_default)?.id || '';
  if (!choices.value.some(choice => choice.value === workspace.value)) workspace.value = choices.value[0]?.value || '';
  open.value = true;
}
function select(event: Event) { file.value = (event.target as HTMLInputElement).files?.[0]; error.value = ''; submission = undefined; }
watch(() => zelos.accountEpoch, () => { open.value = false; file.value = undefined; error.value = ''; submission = undefined; busy.value = false; });
async function submit() {
  if (!file.value || busy.value) return;
  const epoch = zelos.accountEpoch, fingerprint = JSON.stringify([file.value.name, file.value.size, file.value.lastModified, workspace.value, title.value.trim()]);
  if (submission?.fingerprint !== fingerprint) submission = { fingerprint, key: crypto.randomUUID() };
  const query = new URLSearchParams({ idempotencyKey: submission.key, ...(workspace.value ? { workspaceId: workspace.value } : {}), ...(title.value.trim() ? { title: title.value.trim() } : {}) });
  const body = new FormData(); body.append('file', file.value); busy.value = true; error.value = '';
  try {
    const response = await api<{ task: Task }>(`/conversations/import?${query}`, { method: 'POST', body });
    if (!mounted || epoch !== zelos.accountEpoch) return;
    zelos.upsertTask(response.task); open.value = false; await router.push('/task/' + response.task.id); zelos.notify('会话已导入，可以继续对话');
  } catch (e) { if (mounted && epoch === zelos.accountEpoch) error.value = (e as Error).message; }
  finally { if (mounted && epoch === zelos.accountEpoch) busy.value = false; }
}
defineExpose({ show });
</script>
<template>
  <Dialog :open="open" @update:open="value => { if (!busy) open = value; }">
    <DialogContent class="conversation-import-dialog" :show-close-button="!busy">
      <DialogHeader><DialogTitle>导入会话</DialogTitle><DialogDescription>导入已保存的会话文件，恢复历史记录并继续对话。</DialogDescription></DialogHeader>
      <form class="conversation-import-form" @submit.prevent="submit">
        <label class="archive-file"><Icon name="Upload" :size="22" /><span>{{ file?.name || '选择会话文件' }}</span><small>{{ file ? `${(file.size / 1024).toFixed(1)} KiB` : '支持 Zelos 导出的 .jsonl 会话文件' }}</small><input type="file" accept=".jsonl,application/x-ndjson" aria-label="选择会话文件" :disabled="busy" @change="select" /></label>
        <label>会话名称<input v-model="title" placeholder="保留原会话名称" maxlength="200" :disabled="busy" /></label>
        <label>继续使用的工作空间<AppSelect v-model="workspace" :options="choices" placeholder="默认工作空间" :disabled="busy" aria-label="导入工作空间" /></label>
        <p class="archive-note">导入后由你发送下一条消息继续。历史中的文件路径不会自动恢复，普通文件需另外添加；内嵌图片会随会话保留。</p>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <div class="archive-actions"><Button variant="outline" type="button" :disabled="busy" @click="open=false">取消</Button><Button type="submit" :disabled="busy || !file"><Icon v-if="busy" name="LoaderCircle" :size="14" />{{ busy ? '正在导入…' : '导入会话' }}</Button></div>
      </form>
    </DialogContent>
  </Dialog>
</template>
<style scoped>
:global(.conversation-import-dialog) { max-width: min(440px, calc(100% - 24px)) !important; }
.conversation-import-form { display: grid; gap: 14px; }
.conversation-import-form>label { display: grid; gap: 7px; font-size: 12px; color: var(--wb-secondary); }
.conversation-import-form input:not([type=file]) { width: 100%; padding: 8px 11px; border: 1px solid var(--z-border-strong); border-radius: 8px; background: var(--wb-surface); color: var(--wb-text); outline: none; transition: border-color 120ms ease, box-shadow 120ms ease; } .conversation-import-form input:not([type=file]):focus-visible { border-color: var(--z-focus-line); box-shadow: 0 0 0 3px var(--z-focus-ring); }
.archive-file { position: relative; place-items: center; padding: 22px 14px; border: 1px dashed var(--z-border-strong); border-radius: 10px; background: var(--wb-panel); overflow-wrap: anywhere; text-align: center; transition: border-color 120ms ease, background-color 120ms ease; } .archive-file:hover { background: var(--wb-hover); }
.archive-file input { position: absolute; inset: 0; opacity: 0; width: 100%; cursor: pointer; }
.archive-file:focus-within { border-color: var(--z-focus-line); box-shadow: 0 0 0 3px var(--z-focus-ring); outline: none; }
.archive-file small,.archive-note { color: var(--wb-tertiary); font-size: 11px; line-height: 1.7; }
.archive-actions { display: flex; justify-content: flex-end; gap: 8px; }
</style>
