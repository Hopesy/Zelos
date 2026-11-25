<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue';
import { downloadConversation } from '@/lib/conversation-archive';
import { cloudWorkspace } from '@/config/brand';
import { useRoute, useRouter } from 'vue-router';
import { useZelos, type Task } from '@/stores/zelos';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import FileCheckpoints from './FileCheckpoints.vue';
import ConversationShareDialog from './ConversationShareDialog.vue';
const emit = defineEmits<{history: []; resources: []; records: []}>();
const props = defineProps<{ task: Task; details?: boolean; contextBusy?: boolean }>();
const displayTitle = computed(() => props.task.kind === 'assistant_main' ? cloudWorkspace.name : props.task.title);
const zelos = useZelos(), route = useRoute(), router = useRouter();
const menuOpen = ref(false), action = ref<'rename' | 'delete' | null>(null), name = ref(''), busy = ref(false), error = ref('');
const running = computed(() => ['queued','running'].includes(props.task.status));
const compacting = computed(() => props.contextBusy || ['running','prepared','cancelling'].includes(props.task.agent_state?.contextOperation?.status || ''));
const deletionBlocked = computed(() => running.value ? '请先停止任务再删除' : compacting.value ? '请等待会话维护完成再删除' : '');
const exportBlocked = computed(() => ['queued','running','waiting'].includes(props.task.status) ? '请等待本轮结束或先停止，再导出会话' : compacting.value ? '请等待会话维护完成再导出' : '');
let exportRequest: AbortController | undefined;
watch(() => [zelos.accountEpoch, props.task.id], () => exportRequest?.abort());
onScopeDispose(() => exportRequest?.abort());
watch(() => [zelos.accountEpoch,props.task.id], () => { menuOpen.value=false;action.value=null;checkpointsOpen.value=false;shareOpen.value=false;error.value='';busy.value=false; });
function show(kind: 'rename' | 'delete') { name.value=props.task.title;error.value='';action.value=kind;menuOpen.value=false; }
function close(open: boolean) { if (!open && !busy.value) action.value=null; }
function focusInput(event: Event) {
  if (action.value !== 'rename') return;
  event.preventDefault();
  input.value?.focus();input.value?.select();
}
const input = ref<HTMLInputElement>();
const checkpointsOpen=ref(false);
const shareOpen=ref(false);
const exportOpen = ref(false);
const exportTrigger = ref<HTMLButtonElement>();
const exportError = ref('');
watch(() => [zelos.accountEpoch, props.task.id], () => { exportOpen.value = false; exportError.value = ''; busy.value = false; });
function showExport() { if (busy.value) return; menuOpen.value = false; exportError.value = ''; exportOpen.value = true; }
function exportFocus(event: Event) { event.preventDefault(); (props.details ? exportTrigger.value : trigger.value)?.focus({ preventScroll: true }); }
const trigger = ref<HTMLButtonElement>();
defineExpose({ openMenu: () => { if (!busy.value && !props.task.readOnly) menuOpen.value=true; } });
function returnFocus(event: Event) { event.preventDefault();trigger.value?.focus({preventScroll:true}); }
async function exportConversation(format: 'html' | 'jsonl') {
  if (busy.value || exportBlocked.value) return;
  const epoch = zelos.accountEpoch, request = new AbortController(); exportRequest = request;
  busy.value = true; menuOpen.value = false; exportError.value = '';
  try { await downloadConversation(props.task.id, format, zelos.settings.theme, request.signal); if (epoch === zelos.accountEpoch && !request.signal.aborted) exportOpen.value = false; }
  catch (error) { if (epoch === zelos.accountEpoch && !request.signal.aborted) exportError.value = (error as Error).message; }
  finally { if (exportRequest === request) { exportRequest = undefined; if (epoch === zelos.accountEpoch) busy.value = false; } }
}
async function archive() {
  if (busy.value) return;
  const epoch=zelos.accountEpoch, archived=!props.task.archived_at;
  busy.value=true;menuOpen.value=false;
  try {
    await zelos.updateTask(props.task.id,{archived});
    if (epoch===zelos.accountEpoch) zelos.notify(archived ? '任务已归档，可在“已归档”中恢复' : '任务已恢复到当前列表');
  } catch(e) { if (epoch===zelos.accountEpoch) zelos.fail(e); }
  finally { if (epoch===zelos.accountEpoch) busy.value=false; }
}
async function pin() {
  if (busy.value) return;
  const epoch=zelos.accountEpoch,id=props.task.id;
  busy.value=true;menuOpen.value=false;
  try { await zelos.updateTask(id,{pinned:!props.task.pinned_at}); }
  catch(e) { if (epoch===zelos.accountEpoch) zelos.fail(e); }
  finally { if (epoch===zelos.accountEpoch && id===props.task.id) busy.value=false; }
}
async function confirm() {
  if (busy.value || !action.value || (action.value==='rename' && !name.value.trim())) return;
  const epoch=zelos.accountEpoch,id=props.task.id,kind=action.value;
  busy.value=true;error.value='';
  try {
    if (kind==='rename') await zelos.updateTask(id,{title:name.value.trim()});
    else await zelos.deleteTask(id);
    if (epoch!==zelos.accountEpoch) return;
    action.value=null;
    zelos.notify(kind==='rename' ? '会话名称已更新' : '会话已删除');
    if (kind==='delete' && route.params.id===id) await router.push('/');
  } catch(e) { if (epoch===zelos.accountEpoch) error.value=(e as Error).message; }
  finally { if (epoch===zelos.accountEpoch) busy.value=false; }
}
</script>
<template>
  <span v-if="!task.readOnly" class="task-actions">
    <button v-if="details" ref="exportTrigger" type="button" class="task-export-trigger" aria-label="导出会话" title="导出会话" :disabled="busy" @click="showExport"><Icon name="Download" :size="16" /><span>导出</span></button>
    <DropdownMenu v-model:open="menuOpen">
      <DropdownMenuTrigger as-child><button ref="trigger" type="button" class="task-actions-trigger" :aria-label="`会话菜单：${displayTitle}`" title="会话菜单" :disabled="busy"><Icon :name="busy ? 'LoaderCircle' : 'Ellipsis'" :size="16" /></button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" class="task-actions-menu" @close-auto-focus="event => { if (action || exportOpen || shareOpen) event.preventDefault(); }">
        <DropdownMenuItem v-if="task.kind !== 'assistant_main'" @select="pin"><Icon :name="task.pinned_at ? 'PinOff' : 'Pin'" :size="14" />{{ task.pinned_at ? '取消置顶' : '置顶' }}</DropdownMenuItem>
        <DropdownMenuItem v-if="task.kind !== 'assistant_main'" @select="show('rename')"><Icon name="Pencil" :size="14" />重命名</DropdownMenuItem>
        <DropdownMenuItem @select="shareOpen=true;menuOpen=false"><Icon name="Share2" :size="14" />分享</DropdownMenuItem>
        <DropdownMenuItem v-if="task.kind !== 'assistant_main'" @select="archive"><Icon :name="task.archived_at ? 'ArchiveRestore' : 'Archive'" :size="14" />{{ task.archived_at ? '取消归档' : '归档' }}</DropdownMenuItem>
        <DropdownMenuSeparator v-if="details" />
        <DropdownMenuItem v-if="details && task.kind !== 'assistant_main'" @select="emit('history')"><Icon name="GitBranch" :size="14" />会话历史</DropdownMenuItem>
        <DropdownMenuItem v-if="details" @select="emit('records')"><Icon name="NotebookPen" :size="14" />执行记录</DropdownMenuItem>
        <DropdownMenuItem v-if="details" @select="emit('resources')"><Icon name="Files" :size="14" />加载详情</DropdownMenuItem>
        <DropdownMenuItem v-if="details && task.kind !== 'assistant_main'" @select="checkpointsOpen=true;menuOpen=false"><Icon name="History" :size="14" />文件检查点</DropdownMenuItem>
        <DropdownMenuItem v-if="details" @select="showExport"><Icon name="Download" :size="14" />导出会话</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem v-if="task.kind !== 'assistant_main'" variant="destructive" :disabled="!!deletionBlocked" @select="show('delete')"><Icon name="Trash2" :size="14" />永久删除</DropdownMenuItem>
        <p v-if="deletionBlocked" class="task-delete-hint">{{ deletionBlocked }}</p>
      </DropdownMenuContent>
    </DropdownMenu>
    <Dialog :open="!!action" @update:open="close">
      <DialogContent v-if="action" class="task-management-dialog" :show-close-button="!busy" @open-auto-focus="focusInput" @close-auto-focus="returnFocus">
        <DialogTitle>{{ action==='rename' ? '重命名会话' : '永久删除会话' }}</DialogTitle>
        <DialogDescription>{{ action==='rename' ? '给会话起一个便于查找的名字。' : '这条会话、全部子智能体任务、消息和执行记录将永久删除，分享链接同时失效。此操作无法撤销，工作空间中的文件会保留。' }}</DialogDescription>
        <form @submit.prevent="confirm">
          <label v-if="action==='rename'" class="task-rename-label">会话名称<input ref="input" v-model="name" maxlength="200" :disabled="busy" autocomplete="off" /></label>
          <p v-else class="task-delete-name">{{ task.title }}</p>
          <p v-if="error" role="alert" class="form-error">{{ error }}</p>
          <div class="task-management-buttons"><Button type="button" variant="outline" :disabled="busy" @click="action=null">取消</Button><Button type="submit" :variant="action==='delete' ? 'destructive' : 'default'" :disabled="busy || (action==='rename' && (!name.trim() || name.trim()===task.title))">{{ busy ? '处理中…' : action==='rename' ? '保存' : '永久删除' }}</Button></div>
        </form>
      </DialogContent>
    </Dialog>
    <Dialog :open="exportOpen" @update:open="value => { if (!busy) exportOpen = value; }">
      <DialogContent class="conversation-export-dialog" :show-close-button="!busy" @close-auto-focus="exportFocus">
        <DialogTitle>导出会话</DialogTitle>
        <DialogDescription>选择文件用途，保存「{{ displayTitle }}」。</DialogDescription>
        <div class="conversation-export-options">
          <button type="button" :disabled="busy || !!exportBlocked" @click="exportConversation('html')"><Icon name="Globe" :size="22" /><span><strong>网页文件 <small>HTML</small></strong><span>浏览器直接打开，包含全部会话分支。</span></span><Icon :name="busy ? 'LoaderCircle' : 'Download'" :size="16" /></button>
          <button type="button" :disabled="busy || !!exportBlocked" @click="exportConversation('jsonl')"><Icon name="MessagesSquare" :size="22" /><span><strong>会话文件 <small>JSONL</small></strong><span>保存当前分支，可重新导入并继续对话。</span></span><Icon :name="busy ? 'LoaderCircle' : 'Download'" :size="16" /></button>
        </div>
        <p v-if="exportBlocked || busy" class="conversation-export-note" role="status">{{ exportBlocked || '正在导出…' }}</p>
        <p v-if="exportError" class="form-error" role="alert">{{ exportError }}</p>
      </DialogContent>
    </Dialog>
    <FileCheckpoints v-if="checkpointsOpen" v-model:open="checkpointsOpen" :task="task"/>
    <ConversationShareDialog v-if="shareOpen" :task="task" @close="shareOpen=false;trigger?.focus({preventScroll:true})" />
  </span>
</template>
<style scoped>
.task-actions { display:inline-flex; flex:none; }.task-actions-trigger { display:grid; place-items:center; width:25px; height:25px; border-radius:6px; color:var(--wb-tertiary); }.task-actions-trigger:hover,.task-actions-trigger[data-state="open"] { background:var(--wb-hover); color:var(--wb-text); }.task-actions-trigger:focus-visible { outline:2px solid var(--z-focus-line); outline-offset:1px; }
.task-export-trigger { display: inline-flex; align-items: center; gap: 5px; padding: 5px 8px; margin-right: 4px; border-radius: 6px; font-size: 12px; color: var(--wb-secondary); }.task-export-trigger:hover { background: var(--wb-hover); color: var(--wb-text); }.task-export-trigger:focus-visible { outline: 2px solid var(--wb-primary); outline-offset: 1px; }
:global(.conversation-export-dialog) { max-width: min(440px, calc(100vw - 24px)) !important; }.conversation-export-options { display: grid; gap: 10px; }.conversation-export-options button { display: flex; align-items: center; gap: 12px; text-align: left; padding: 15px 16px; border: 1px solid var(--wb-line); border-radius: 10px; background: var(--wb-panel); transition: background-color 120ms ease, border-color 120ms ease; }.conversation-export-options button > span { flex: 1; min-width: 0; }.conversation-export-options svg { flex-shrink: 0; color: var(--wb-secondary); }.conversation-export-options strong { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 550; }.conversation-export-options strong small { padding: 1px 6px; border: 1px solid var(--wb-line); border-radius: 4px; background: var(--wb-surface); font-family: var(--font-mono); color: var(--wb-secondary); font-size: 10px; font-weight: 400; }.conversation-export-options span > span, .conversation-export-note { display: block; color: var(--wb-tertiary); font-size: 11px; line-height: 1.7; margin-top: 5px; }.conversation-export-options button:hover:not(:disabled) { background: var(--wb-hover); border-color: var(--z-border-strong); }.conversation-export-options button:focus-visible { outline: 2px solid var(--z-focus-line); outline-offset: 2px; }.conversation-export-options button:disabled { opacity: .5; cursor: not-allowed; }
@media (max-width: 600px) { .task-export-trigger > span { display: none; }.task-export-trigger { padding: 5px; } }
:global(.task-actions-menu[data-slot="dropdown-menu-content"]) { min-width:152px; }.task-delete-hint { max-width:190px; padding:5px 8px; font-size:10px; color:var(--wb-tertiary); line-height:1.6; }
.task-rename-label { display:grid; gap:8px; font-size:12px; color:var(--wb-secondary); }.task-rename-label input { width:100%; padding:8px 11px; border:1px solid var(--z-border-strong); border-radius:8px; background:var(--wb-surface); color:var(--wb-text); font-size:13px; outline:none; transition:border-color 120ms ease,box-shadow 120ms ease; }.task-rename-label input:focus-visible { border-color:var(--z-focus-line); box-shadow:0 0 0 3px var(--z-focus-ring); }.task-delete-name { padding:10px 12px; border:1px solid var(--wb-line); border-radius:8px; background:var(--wb-panel); font-size:13px; overflow-wrap:anywhere; }.task-management-buttons { display:flex; justify-content:flex-end; gap:8px; margin-top:20px; }.form-error { margin-top:10px; }
</style>
