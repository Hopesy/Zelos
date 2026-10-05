<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useZelos, type Workspace } from '@/stores/zelos';
import { needsLocalFolder } from '@/lib/workspaces';
import DesktopConnectionSettings from '@/components/DesktopConnectionSettings.vue';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
const zelos = useZelos(), desktop = window.zelosDesktop?.execution;
const busy = ref(false), error = ref(''), removing = ref<Workspace | null>(null);
watch(() => zelos.accountEpoch, () => { busy.value = false; error.value = ''; removing.value = null; });
const local = computed(() => zelos.executionStatus);
const spaces = computed(() => zelos.workspaces.filter(space => space.execution_target === 'desktop' && !space.deleted_at && !space.archived_at));
const paths = computed(() => new Map(local.value?.workspaces?.map(space => [space.id, space.path]) || []));
const localLabel = computed(() => local.value?.online ? '本地环境已就绪' : ['connecting', 'reconnecting'].includes(local.value?.phase || '') ? '正在准备本地环境…' : '本地环境暂不可用');
async function perform(operation: () => Promise<unknown>) {
  if (busy.value || !zelos.requireLogin()) return;
  const epoch = zelos.accountEpoch; busy.value = true; error.value = '';
  try {
    await operation();
    if (epoch !== zelos.accountEpoch) return;
    removing.value = null;
    await Promise.all([zelos.syncDesktopStatus(), zelos.refreshWorkspaces()]);
  } catch (e) { if (epoch === zelos.accountEpoch) error.value = (e as Error).message; }
  finally { if (epoch === zelos.accountEpoch) busy.value = false; }
}
function choose(space?: Workspace) { void perform(() => zelos.chooseLocalWorkspace(space?.id)); }
function removeFolder() { const id = removing.value?.id; if (id && desktop) void perform(() => desktop.revokeWorkspace(id)); }
</script>
<template>
  <div class="connections-page"><main class="connections-wrap">
    <header><h1>空间与连接</h1><p>云端空间保存云端文件，本地空间使用当前电脑上的文件夹。</p></header>
    <section class="environment-card"><Icon name="Cloud" :size="24" /><div><h2>云端空间</h2><p>同一账号下共用云端文件与任务记录。</p></div><RouterLink to="/workspaces">管理工作空间<Icon name="ChevronRight" :size="14" /></RouterLink></section>
    <section class="local-section">
      <div class="section-heading"><div><h2>本地空间</h2><p>桌面版自动准备执行环境，选择文件夹后即可使用。</p></div><Button v-if="desktop && zelos.authenticated" variant="outline" :disabled="busy" @click="choose()"><Icon name="FolderPlus" :size="15" />打开本地文件夹</Button></div>
      <div v-if="!zelos.authenticated" class="space-empty"><p>登录后使用你的工作空间。</p><Button @click="zelos.requireLogin()">登录 Zelos</Button></div>
      <template v-else>
        <div v-if="desktop" class="local-status" role="status"><span class="status-dot" :class="{ online: local?.online }" /><div><b>{{ localLabel }}</b><p>{{ local?.error || (local?.activeCalls ? `正在执行 ${local.activeCalls} 项本地操作` : '已选择的文件夹保存在本地，启动后自动恢复授权。') }}</p></div><Button v-if="!local?.online && !['connecting','reconnecting'].includes(local?.phase || '')" variant="outline" :disabled="busy" @click="perform(() => zelos.connectDesktop(true))">重试</Button></div>
        <p v-else class="browser-note">请在 Zelos 桌面版中选择本地文件夹。云端空间可直接使用。</p>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <div v-if="!spaces.length" class="space-empty"><Icon name="Folder" :size="28" /><p>还没有本地空间，打开一个文件夹开始。</p></div>
        <div v-else class="local-spaces"><article v-for="space in spaces" :key="space.id"><Icon name="Folder" :size="22" /><div><h3>{{ space.name }}</h3><p>{{ paths.get(space.id) || '尚未在当前电脑选择文件夹' }}</p></div><div v-if="desktop" class="folder-actions"><button :disabled="busy" @click="choose(space)">{{ needsLocalFolder(space,local) ? '选择文件夹' : '更换文件夹' }}</button><button v-if="paths.has(space.id)" :disabled="busy" @click="removing = space">移除授权</button></div></article></div>
      </template>
    </section>
    <details class="service-settings"><summary>服务地址设置</summary><DesktopConnectionSettings /></details>
  </main></div>
  <Dialog :open="!!removing" @update:open="value => { if (!value && !busy) removing = null; }"><DialogContent><DialogHeader><DialogTitle>移除文件夹授权</DialogTitle><DialogDescription>停止访问「{{ removing?.name }}」的本地文件夹。磁盘文件和历史记录保留，之后可以重新选择文件夹。</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" :disabled="busy" @click="removing = null">取消</Button><Button :disabled="busy" @click="removeFolder">{{ busy ? '处理中…' : '移除授权' }}</Button></DialogFooter></DialogContent></Dialog>
</template>
<style scoped>
.connections-page { height: 100%; overflow: auto; }
.connections-wrap { max-width: 1000px; margin: auto; padding: 40px 36px 64px; }
header { margin-bottom: 28px; }
h1 { font-size: 26px; font-weight: 550; }
header p,.section-heading p,.environment-card p { margin-top: 8px; font-size: 12px; line-height: 1.8; color: var(--wb-tertiary); }
h2 { font-size: 15px; font-weight: 550; }
.environment-card { display: flex; align-items: center; gap: 16px; border: 1px solid var(--wb-line); border-radius: 12px; padding: 20px; margin: 26px 0 32px; }
.environment-card > div { flex: 1; }
.environment-card a { display: flex; align-items: center; gap: 5px; font-size: 12px; color: var(--wb-secondary); }
.section-heading { display: flex; align-items: center; justify-content: space-between; gap: 14px; margin-bottom: 18px; }
.local-status { display: flex; align-items: center; gap: 12px; padding: 16px; border: 1px solid var(--wb-line); border-radius: 12px; margin-bottom: 16px; background: var(--z-hover-soft); }
.local-status > div { flex: 1; min-width: 0; }
.local-status b { font-size: 12px; font-weight: 500; }
.local-status p,.browser-note { font-size: 11px; color: var(--wb-tertiary); margin-top: 5px; line-height: 1.8; overflow-wrap: anywhere; }
.status-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--wb-tertiary); }
.status-dot.online { background: var(--z-success); }
.local-spaces { border: 1px solid var(--wb-line); border-radius: 12px; overflow: hidden; }
.local-spaces article { display: flex; align-items: center; gap: 14px; padding: 18px; }
.local-spaces article + article { border-top: 1px solid var(--wb-line); }
.local-spaces article > div:first-of-type { flex: 1; min-width: 0; }
h3 { font-size: 13px; font-weight: 500; }
.local-spaces p { font-size: 11px; color: var(--wb-tertiary); margin-top: 7px; overflow-wrap: anywhere; }
.folder-actions { display: flex; gap: 14px; font-size: 11px; color: var(--wb-secondary); }
.service-settings { margin-top: 32px; }
.service-settings summary { padding: 10px 0; font-size: 12px; color: var(--wb-secondary); cursor: pointer; }
.service-settings[open] summary { margin-bottom: 10px; }
.space-empty { display: flex; align-items: center; flex-direction: column; gap: 14px; padding: 36px 16px; border: 1px dashed var(--wb-line); border-radius: 12px; color: var(--wb-tertiary); font-size: 12px; }
button:disabled { opacity: .5; cursor: not-allowed; }
button:focus-visible,a:focus-visible { outline: 2px solid var(--wb-primary); outline-offset: 3px; }
@media(max-width:700px) { .connections-wrap { padding: 24px 18px; } .section-heading,.environment-card { flex-wrap: wrap; } .local-spaces article { display: grid; grid-template-columns: 22px minmax(0,1fr); } .folder-actions { grid-column: 2; } }
</style>
