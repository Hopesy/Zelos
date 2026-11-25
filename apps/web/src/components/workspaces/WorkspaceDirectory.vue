<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ContextMenuRoot, ContextMenuTrigger, ContextMenuPortal, ContextMenuContent, ContextMenuItem, ContextMenuSeparator } from 'reka-ui';
import { useZelos, type Workspace } from '@/stores/zelos';
import { canUseWorkspace, workspaceDirectoryMissing } from '@/lib/workspaces';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
const props = defineProps<{ workspace: Workspace; count: number; expanded: boolean; path?: string }>();
defineEmits<{ toggle: []; create: [] }>();
const zelos = useZelos();
const missing = computed(() => workspaceDirectoryMissing(props.workspace, zelos.executionStatus));
const directoryTitle = computed(() => [props.workspace.name, props.path, missing.value ? '本地目录不存在，可能已移动或删除' : ''].filter(Boolean).join('\n'));
const menuOpen = ref(false), action = ref<'rename' | 'archive' | 'trash' | null>(null), name = ref(''), busy = ref(false), error = ref('');
const input = ref<HTMLInputElement>(), heading = ref<HTMLButtonElement>();
const openFolderAvailable = computed(() => props.workspace.execution_target === 'desktop' && !!window.zelosDesktop?.execution?.openWorkspace);
const items = computed(() => [
  { action: 'pin', label: props.workspace.pinned_at ? '取消置顶' : '置顶', icon: 'Pin', disabled: false },
  { action: 'rename', label: '编辑', icon: 'Pencil', disabled: false },
  { action: 'open', label: '打开文件夹', icon: 'Folder', disabled: !openFolderAvailable.value },
  { action: props.workspace.archived_at ? 'restore' : 'archive', label: props.workspace.archived_at ? '取消归档' : '归档', icon: props.workspace.archived_at ? 'ArchiveRestore' : 'Archive', disabled: !!props.workspace.is_default },
  { action: 'trash', label: '移除项目', icon: 'Trash2', disabled: !!props.workspace.is_default },
]);
const title = computed(() => action.value === 'rename' ? '编辑项目' : action.value === 'archive' ? '归档项目' : '移除项目');
const description = computed(() => action.value === 'rename' ? '修改工作目录的显示名称。' : `${action.value === 'archive' ? '归档后可在“已归档项目”中恢复。' : '项目将从当前工作空间列表中隐藏。下次重新选择同一个本地项目目录时可以恢复。'}文件和聊天记录会保留，关联的定时任务会暂停。`);
watch(() => zelos.accountEpoch, () => { menuOpen.value=false;action.value=null;busy.value=false;error.value=''; });
function focusInput(event: Event) { if (action.value === 'rename') { event.preventDefault();input.value?.focus();input.value?.select(); } }
function returnFocus(event: Event) { event.preventDefault();heading.value?.focus({preventScroll:true}); }
async function select(kind: string) {
  if (busy.value) return;
  menuOpen.value=false;error.value='';
  if (kind === 'rename' || kind === 'archive' || kind === 'trash') { name.value=props.workspace.name;action.value=kind;return; }
  const epoch=zelos.accountEpoch;
  busy.value=true;
  try {
    if (kind === 'open') await window.zelosDesktop!.execution!.openWorkspace!(props.workspace.id);
    else await zelos.changeWorkspace(props.workspace.id, kind as 'pin' | 'restore', !props.workspace.pinned_at);
    if (epoch === zelos.accountEpoch && kind === 'restore') zelos.notify('项目已恢复，定时任务可按需重新启用');
  } catch(e) { if (epoch === zelos.accountEpoch) zelos.fail(e); }
  finally { if (epoch === zelos.accountEpoch) busy.value=false; }
}
async function confirm() {
  if (!action.value || busy.value || (action.value === 'rename' && !name.value.trim())) return;
  const epoch=zelos.accountEpoch, kind=action.value;
  busy.value=true;error.value='';
  try {
    await zelos.changeWorkspace(props.workspace.id,kind,name.value.trim());
    if (epoch !== zelos.accountEpoch) return;
    action.value=null;
    zelos.notify(kind === 'rename' ? '项目名称已更新' : kind === 'archive' ? '项目已归档' : '项目已移除，数据仍会保留');
  } catch(e) { if (epoch === zelos.accountEpoch) error.value=(e as Error).message; }
  finally { if (epoch === zelos.accountEpoch) busy.value=false; }
}
</script>
<template>
  <ContextMenuRoot>
    <ContextMenuTrigger as-child :disabled="busy">
      <div class="directory-heading">
        <button ref="heading" class="directory-toggle" :aria-expanded="expanded" :aria-controls="'directory-' + workspace.id" :title="directoryTitle" @click="$emit('toggle')">
          <Icon name="ChevronRight" :size="11" class="directory-chevron" :class="{expanded}" />
          <Icon :name="workspace.execution_target === 'desktop' ? 'Folder' : 'Cloud'" :size="14" />
          <span :class="{ 'directory-name-missing': missing }">{{ workspace.name }}</span><Icon v-if="workspace.pinned_at" name="Pin" :size="11" class="directory-pin" /><small>{{ count }}</small>
        </button>
        <button v-if="canUseWorkspace(workspace)" class="directory-action" :aria-label="'在' + workspace.name + '中新建聊天'" title="新聊天" @click="$emit('create')"><Icon name="Plus" :size="13" /></button>
        <DropdownMenu v-model:open="menuOpen">
          <DropdownMenuTrigger as-child><button class="directory-action" :disabled="busy" :aria-label="'项目管理：' + workspace.name" title="项目管理"><Icon name="Ellipsis" :size="15" /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" @close-auto-focus="event => { if (action) event.preventDefault(); }">
            <template v-for="item in items" :key="item.action"><DropdownMenuSeparator v-if="item.action === 'trash'" /><DropdownMenuItem :disabled="item.disabled" :variant="item.action === 'trash' ? 'destructive' : 'default'" @select="select(item.action)"><Icon :name="item.icon" :size="14" />{{ item.label }}</DropdownMenuItem></template>
            <p v-if="workspace.execution_target !== 'desktop'" class="menu-hint">云端目录可在成果面板查看文件</p>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </ContextMenuTrigger>
    <ContextMenuPortal><ContextMenuContent data-slot="dropdown-menu-content" :collision-padding="8" @close-auto-focus="event => { if (action) event.preventDefault(); }">
      <template v-for="item in items" :key="item.action"><ContextMenuSeparator v-if="item.action === 'trash'" data-slot="dropdown-menu-separator" /><ContextMenuItem data-slot="dropdown-menu-item" :data-variant="item.action === 'trash' ? 'destructive' : 'default'" :disabled="item.disabled" @select="select(item.action)"><Icon :name="item.icon" :size="14" />{{ item.label }}</ContextMenuItem></template>
      <p v-if="workspace.execution_target !== 'desktop'" class="menu-hint">云端目录可在成果面板查看文件</p>
    </ContextMenuContent></ContextMenuPortal>
  </ContextMenuRoot>
  <Dialog :open="!!action" @update:open="open => { if (!open && !busy) action=null; }">
    <DialogContent v-if="action" :show-close-button="!busy" @open-auto-focus="focusInput" @close-auto-focus="returnFocus">
      <DialogTitle>{{ title }}</DialogTitle><DialogDescription>{{ description }}</DialogDescription>
      <form @submit.prevent="confirm">
        <label v-if="action === 'rename'" class="directory-name">项目名称<input ref="input" v-model="name" maxlength="80" :disabled="busy" autocomplete="off" /></label>
        <p v-else class="directory-name-preview">{{ workspace.name }}</p><p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <div class="directory-buttons"><Button type="button" variant="outline" :disabled="busy" @click="action=null">取消</Button><Button type="submit" :variant="action === 'trash' ? 'destructive' : 'default'" :disabled="busy || (action === 'rename' && (!name.trim() || name.trim() === workspace.name))">{{ busy ? '处理中…' : action === 'rename' ? '保存' : action === 'archive' ? '归档' : '移除项目' }}</Button></div>
      </form>
    </DialogContent>
  </Dialog>
</template>
<style scoped>
.directory-name-missing { color:var(--wb-tertiary); opacity:.6; }
.directory-heading { display:flex; align-items:center; gap:2px; padding:0 5px; border-radius:6px; }.directory-heading:hover,.directory-heading:focus-within { background:var(--wb-hover); }
.directory-toggle { display:flex; align-items:center; gap:6px; min-width:0; flex:1; height:31px; text-align:left; font-size:15px; color:var(--wb-secondary); padding:0 4px; }.directory-toggle :deep(svg),.directory-toggle small { flex-shrink:0; }.directory-toggle > span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }.directory-toggle small,.directory-pin { font-size:10px; color:var(--wb-tertiary); }
.directory-chevron { transition:transform 140ms ease; }.directory-chevron.expanded { transform:rotate(90deg); }.directory-action { display:grid; place-items:center; width:22px; height:24px; flex:none; border-radius:5px; color:var(--wb-secondary); opacity:0; }.directory-heading:hover .directory-action,.directory-heading:focus-within .directory-action,.directory-action[data-state="open"] { opacity:1; }.directory-action:hover { background:var(--wb-selected); }.directory-toggle:focus-visible,.directory-action:focus-visible { outline:2px solid var(--z-focus-line); outline-offset:1px; }
.menu-hint { max-width:190px; padding:5px 10px; font-size:10px; color:var(--wb-tertiary); }.directory-name { display:grid; gap:8px; font-size:12px; color:var(--wb-secondary); }.directory-name input { width:100%; padding:9px 11px; border:1px solid var(--z-border-strong); border-radius:8px; background:var(--wb-surface); color:var(--wb-text); font-size:13px; outline:none; transition:border-color 120ms ease,box-shadow 120ms ease; }.directory-name input:focus-visible { border-color:var(--z-focus-line); box-shadow:0 0 0 3px var(--z-focus-ring); }.directory-name-preview { padding:10px 12px; border:1px solid var(--wb-line); border-radius:8px; background:var(--wb-panel); font-size:13px; overflow-wrap:anywhere; }.directory-buttons { display:flex; justify-content:flex-end; gap:8px; margin-top:20px; }.form-error { margin-top:10px; }
@media (hover:none) { .directory-action { opacity:1; } } @media (prefers-reduced-motion:reduce) { .directory-chevron { transition:none; } }
</style>
