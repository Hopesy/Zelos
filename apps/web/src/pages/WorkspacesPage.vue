<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from 'vue';
import { useRouter } from 'vue-router';
import { useZelos, type Workspace, type Schedule } from '@/stores/zelos';
import { api, post, patch, ApiError } from '@/lib/api';
import { canUseWorkspace } from '@/lib/workspaces';
import WorkspaceCard from '@/components/workspaces/WorkspaceCard.vue';
import WorkspaceRelations from '@/components/workspaces/WorkspaceRelations.vue';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
type Kind = 'create' | 'rename' | 'archive' | 'remove' | 'restore';
const zelos = useZelos(), router = useRouter(), desktop = window.zelosDesktop?.execution;
const tab = ref<'active'|'archived'>('active'), query = ref(''), location = ref('all'), loading = ref(false), busy = ref(false), error = ref(''), notice = ref('');
const action = ref<{kind:Kind;workspace?:Workspace}|null>(null), name = ref(''), related = ref<Workspace|null>(null);
let epoch = 0, fetching = false, refreshPending = false, disposed = false;
const tabs = [{id:'active',label:'使用中'},{id:'archived',label:'已归档'}] as const;
const inTab = (space:Workspace, selected:string) => selected === 'archived' ? !!space.archived_at && !space.deleted_at : !space.archived_at && !space.deleted_at;
const visible = computed(() => zelos.workspaces.filter(space => inTab(space,tab.value) && (location.value === 'all' || (space.execution_target || 'cloud') === location.value) && space.name.toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase())).sort((a,b) => Number(!!b.is_default) - Number(!!a.is_default)));
const total = computed(() => zelos.workspaces.filter(space => !space.deleted_at && !space.is_default).length);
const title = computed(() => ({create:'新建云端工作空间',rename:'修改工作空间名称',archive:'归档工作空间',remove:'移除项目',restore:'恢复使用工作空间'}[action.value?.kind || 'create']));
const description = computed(() => {
  const space = action.value?.workspace, label = space ? `「${space.name}」` : '';
  if (action.value?.kind === 'create') return '在多个任务之间复用文件，文件保存在当前 Zelos 服务中。';
  if (action.value?.kind === 'rename') return '仅修改显示名称；目录路径、任务记录和成果保持不变。';
  if (action.value?.kind === 'restore') return `${label}会从归档或已移除状态恢复。定时任务仍保持暂停，已撤销的本机目录授权不会自动恢复。`;
  return `${label}${action.value?.kind === 'remove' ? '将从当前工作空间列表中隐藏。session、文件、成果、历史记录和目录授权都会保留，下次重新选择同一个本地项目目录时可以恢复。' : '将从可选工作空间中收起，恢复后可继续工作。'} ${space?.enabled_schedules || 0} 个已启用定时任务会暂停。历史对话、成果及目录授权保留；需要撤销本机授权时，请在空间详情中操作。`;
});
async function refresh(show = false) {
  if (!zelos.authenticated || disposed) return;
  if (fetching) { refreshPending = true; return; }
  const current = epoch; fetching = true; if (show) loading.value = true;
  try { const [spaces,schedules] = await Promise.all([api<Workspace[]>('/workspaces'),api<Schedule[]>('/schedules')]); if (current !== epoch) return; zelos.setWorkspaces(spaces); zelos.schedules = schedules; }
  catch(e) { if (current === epoch) error.value = (e as Error).message; }
  finally {
    fetching = false;
    if (current === epoch) loading.value = false;
    // A mutation may finish while an older poll is in flight. Fetch again so its
    // response cannot leave the page showing the state before that mutation.
    const again = refreshPending || current !== epoch; refreshPending = false;
    if (again && !disposed && zelos.authenticated) void refresh(current !== epoch);
  }
}
watch(() => zelos.user?.id, () => { epoch++; action.value = null; related.value = null; error.value = ''; notice.value = ''; busy.value = false; loading.value = false; void refresh(true); }, {immediate:true});
const timer = setInterval(() => { if (!busy.value && !action.value) void refresh(); },10000);
onBeforeUnmount(() => { disposed = true; epoch++; clearInterval(timer); });
function ask(kind:Kind, workspace?:Workspace) { if (!zelos.requireLogin() || busy.value) return; action.value = {kind,workspace}; name.value = workspace?.name || ''; error.value = ''; notice.value = ''; }
function cardAction(kind:Kind|'use'|'related',workspace:Workspace) {
  if (kind === 'related') { related.value = workspace; return; }
  if (kind === 'use') { if (canUseWorkspace(workspace) && zelos.startNewChat(workspace.id)) void router.push(workspace.execution_target === 'desktop' ? '/' : '/cloud'); return; }
  ask(kind,workspace);
}
async function confirm() {
  const value = action.value; if (!value || busy.value || !zelos.requireLogin()) return;
  const current = epoch; busy.value = true; error.value = '';
  try {
    const body = {version:value.workspace?.version};
    if (value.kind === 'create') await post('/workspaces',{name:name.value.trim()});
    else if (value.kind === 'rename') await patch(`/workspaces/${value.workspace!.id}`,{...body,name:name.value.trim()});
    else if (value.kind === 'remove') await api(`/workspaces/${value.workspace!.id}`,{method:'DELETE',body:JSON.stringify(body)});
    else await post(`/workspaces/${value.workspace!.id}/${value.kind}`,body);
    if (current !== epoch) return;
    action.value = null; notice.value = value.kind === 'restore' ? '工作空间已恢复，定时任务请按需手动启用。' : value.kind === 'remove' ? '项目已移除，session、文件和历史记录仍会保留。' : value.kind === 'archive' ? '已归档，关联的定时任务已暂停。' : value.kind === 'rename' ? '名称已更新。' : '工作空间已创建。';
    if (value.kind === 'create' || value.kind === 'restore') tab.value = 'active';
    await refresh();
  } catch(e) { if (current === epoch) { error.value = (e as Error).message; if (e instanceof ApiError && e.status === 409) { action.value = null; await refresh(); } } }
  finally { if (current === epoch) busy.value = false; }
}
async function addLocal() {
  if (!desktop || busy.value || !zelos.requireLogin()) return;
  const current = epoch; busy.value = true; error.value = ''; notice.value = '';
  try { const space = await zelos.chooseLocalWorkspace(); if (current !== epoch) return; if (space) { tab.value = 'active'; notice.value = '已打开本地文件夹。'; await refresh(); } }
  catch(e) { if (current === epoch) error.value = (e as Error).message; }
  finally { if (current === epoch) busy.value = false; }
}
</script>
<template>
  <div class="spaces-page"><main class="spaces-wrap"><header class="spaces-header"><div><div class="eyebrow">WORKSPACE / LIBRARY</div><h1>工作空间</h1><p>把文件和任务留在一起，让每项工作有自己的位置。</p></div><div class="header-actions"><Button variant="ghost" @click="router.push('/projects')">任务分组</Button><Button v-if="desktop" variant="outline" :disabled="busy" @click="addLocal"><Icon name="Folder" :size="15" />打开本地文件夹</Button><Button :disabled="busy" @click="ask('create')"><Icon name="Plus" :size="15" />新建工作空间</Button></div></header>
    <div v-if="!zelos.authenticated" class="spaces-empty"><Icon name="Folder" :size="32" /><h2>登录后整理你的工作空间</h2><p>工作空间和目录授权按账号分别保存。</p><Button @click="zelos.requireLogin()">登录 Zelos</Button></div>
    <template v-else><div class="spaces-toolbar"><div class="space-tabs" role="group" aria-label="工作空间状态"><button v-for="item in tabs" :key="item.id" :aria-pressed="tab === item.id" :class="{selected:tab === item.id}" @click="tab = item.id">{{ item.label }}<span>{{ zelos.workspaces.filter(space => inTab(space,item.id)).length }}</span></button></div><button class="refresh-button" :disabled="loading || busy" @click="error = ''; refresh(true)"><Icon name="RefreshCw" :size="14" />刷新</button></div>
    <div class="space-filters"><label class="space-search"><Icon name="Search" :size="15" /><input v-model="query" aria-label="搜索工作空间" placeholder="搜索工作空间" maxlength="80" /></label><AppSelect
      v-model="location"
      aria-label="执行位置"
      :options="[
        { value: 'all', label: '全部位置' },
        { value: 'desktop', label: '本地空间' },
        { value: 'cloud', label: '云端空间' },
      ]"
    /><span class="space-quota">{{ total }} / 100 个自建空间</span></div>
    <p v-if="error && !action" class="form-error" role="alert">{{ error }}</p><p v-if="notice" class="space-notice" role="status">{{ notice }}</p><p v-if="tab === 'archived'" class="space-explanation">归档空间保留历史与成果，暂不接受新任务。恢复使用后可继续原来的对话。</p>
    <div v-if="loading && !zelos.workspaces.length" class="spaces-empty" role="status">正在读取工作空间…</div><div v-else-if="!visible.length" class="spaces-empty"><Icon name="Folder" :size="32" /><h2>{{ query || location !== 'all' ? '没有匹配的工作空间' : tab === 'archived' ? '还没有归档的工作空间' : '创建第一个工作空间' }}</h2><p>{{ tab === 'active' ? '新建云端空间，或在桌面端选择本机目录。' : '使用中的工作空间可通过卡片上的操作整理。' }}</p></div><div v-else class="space-grid"><WorkspaceCard v-for="space in visible" :key="space.id" :workspace="space" :busy="busy" @action="kind => cardAction(kind,space)" /></div>
    <div class="spaces-footnote"><Icon name="ShieldCheck" :size="14" /><span>文件仍保存在原位置。管理本机目录的访问权限，请前往 空间详情。</span></div></template>
  </main></div>
  <WorkspaceRelations :workspace="related" @close="related = null" />
  <Dialog :open="!!action" @update:open="value => { if (!value && !busy) action = null; }"><DialogContent><DialogHeader><DialogTitle>{{ title }}</DialogTitle><DialogDescription>{{ description }}</DialogDescription></DialogHeader><form @submit.prevent="confirm"><label v-if="action?.kind === 'create' || action?.kind === 'rename'" class="space-name-input">工作空间名称<Input v-model="name" maxlength="80" autofocus :disabled="busy" placeholder="例如：产品网站" /></label><p v-if="error" class="form-error" role="alert">{{ error }}</p><DialogFooter class="space-dialog-footer"><Button type="button" variant="outline" :disabled="busy" @click="action = null">取消</Button><Button type="submit" :disabled="busy || ((action?.kind === 'create' || action?.kind === 'rename') && !name.trim())">{{ busy ? '正在保存…' : action?.kind === 'remove' ? '移除项目' : action?.kind === 'restore' ? '恢复使用' : action?.kind === 'archive' ? '确认归档' : '保存' }}</Button></DialogFooter></form></DialogContent></Dialog>
</template>
<style scoped>
.spaces-page{height:100%;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-gutter:stable}.spaces-wrap{box-sizing:border-box;width:100%;max-width:1120px;margin:auto;padding:32px 32px 48px}.spaces-header{display:flex;align-items:center;justify-content:space-between;gap:20px;margin-bottom:24px}.eyebrow{font-size:10px;font-weight:500;letter-spacing:1.6px;color:var(--wb-tertiary);margin-bottom:6px}h1{font-size:24px;font-weight:600;letter-spacing:-.5px}.spaces-header p{font-size:12.5px;color:var(--wb-secondary);margin-top:6px;line-height:1.7}.header-actions{display:flex;gap:8px}.spaces-toolbar{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--wb-line);gap:12px}.space-tabs{display:flex;gap:22px}.space-tabs button{display:flex;align-items:center;gap:7px;padding:11px 0;font-size:13px;color:var(--wb-tertiary);border-bottom:2px solid transparent;transition:color 120ms ease}.space-tabs button.selected{color:var(--wb-text);font-weight:500;border-color:var(--wb-primary)}.space-tabs span{padding:1px 6px;border-radius:5px;font-size:10.5px;font-variant-numeric:tabular-nums;background:var(--wb-panel);color:var(--wb-secondary)}.refresh-button{display:flex;gap:6px;align-items:center;height:28px;padding:0 8px;border-radius:6px;font-size:12px;color:var(--wb-secondary)}.refresh-button:hover:not(:disabled){background:var(--wb-hover);color:var(--wb-text)}.space-filters{display:flex;align-items:center;gap:10px;margin:18px 0}.space-search{display:flex;align-items:center;gap:8px;height:34px;padding:0 11px;border:1px solid var(--wb-line);border-radius:8px;background:var(--wb-surface);color:var(--wb-tertiary)}.space-search input{background:transparent;outline:none;font-size:12.5px;width:190px;color:var(--wb-text)}select{border:1px solid var(--wb-line);border-radius:8px;padding:8px 11px;background:var(--wb-surface);color:var(--wb-secondary);font-size:12px}.space-quota{margin-left:auto;font-size:11.5px;font-variant-numeric:tabular-nums;color:var(--wb-tertiary)}.space-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,380px),1fr));gap:14px}.spaces-empty{display:flex;flex-direction:column;align-items:center;gap:13px;padding:56px 20px;text-align:center;border:1px solid var(--wb-line);border-radius:14px;background:var(--wb-surface);color:var(--wb-tertiary)}.spaces-empty h2{font-size:15px;font-weight:500;color:var(--wb-secondary)}.spaces-empty p,.space-explanation,.space-notice,.spaces-footnote{font-size:12px;line-height:1.8;color:var(--wb-tertiary)}.space-explanation{margin-bottom:16px}.space-notice{margin:12px 0;color:var(--wb-primary)}.spaces-footnote{display:flex;gap:8px;align-items:center;margin-top:20px;font-size:11.5px}.spaces-footnote a{text-decoration:underline;text-underline-offset:3px}.space-name-input{display:grid;gap:9px;font-size:12px}.space-dialog-footer{margin-top:22px}.form-error{margin:14px 0}button:disabled{opacity:.5;cursor:not-allowed}button:focus-visible,select:focus-visible,.space-search:focus-within{outline:2px solid var(--z-focus-line);outline-offset:2px}@media(max-width:700px){.spaces-wrap{padding:24px 18px}.spaces-header{align-items:flex-start;flex-wrap:wrap}.space-filters{flex-wrap:wrap}.space-search{flex:1}.space-search input{width:100%}.space-quota{width:100%;margin:0}.space-tabs{gap:18px}}
</style>
