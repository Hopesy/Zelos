<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from 'vue';
import { useZelos, type Workspace } from '@/stores/zelos';
import { api, patch, post, remove, formatDate } from '@/lib/api';
import type { ExecutionStatus } from '@/desktop';
import DesktopConnectionSettings from '@/components/DesktopConnectionSettings.vue';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
type Device = { id: string; name: string; platform: string; online: boolean; revoked: string | null; last_seen: string | null; workspaces: { id: string; name: string; active_tasks: number }[] };
type Action = { kind: 'rename' | 'revoke' | 'workspace' | 'disconnect' | 'reconnect'; device?: Device; workspace?: Device['workspaces'][number] };
const zelos = useZelos(), desktop = window.zelosDesktop?.execution;
const devices = ref<Device[]>([]), local = ref<ExecutionStatus>(), loading = ref(false), busy = ref(false), error = ref(''), action = ref<Action | null>(null), name = ref(''), showRevoked = ref(false);
let epoch = 0, fetching = false, disposed = false;
const visible = computed(() => devices.value.filter(device => showRevoked.value || !device.revoked));
const activeCount = computed(() => devices.value.filter(device => !device.revoked).length);
const onlineCount = computed(() => devices.value.filter(device => device.online).length);
const connectionLabel = computed(() => ({ online:'本机已连接', connecting:'正在连接', reconnecting:'正在重连', unconfigured:'本机尚未连接', disconnected:'本机已断开', revoked:'本机授权需更新', error:'本机连接异常' }[local.value?.phase || 'disconnected'] || '本机未连接'));
const title = computed(() => ({ rename:'修改设备名称', revoke:'撤销设备授权', workspace:'撤销目录授权', disconnect:'暂时断开本机', reconnect:'重新连接本机' }[action.value?.kind || 'rename']));
const description = computed(() => action.value?.kind === 'rename' ? '名称只用于识别设备，重连后会保留。' : action.value?.kind === 'workspace' ? `撤销「${action.value.workspace?.name}」后，将停止本机正在执行的工具和预览。该目录历史记录及文件保留，重新使用需要在桌面端再次选择目录。` : action.value?.kind === 'revoke' ? `撤销「${action.value.device?.name}」后，该设备的目录将不可访问，进行中的工具可能被中断。已写入文件保留，定时任务需要重新绑定。` : '本机工具和预览会中断，已写入文件保留。请先结束正在执行的任务；断开后可在这里重新连接。');
async function refresh(showLoading = false) {
  if (!zelos.authenticated || fetching || disposed) return;
  const current = epoch; fetching = true; if (showLoading) loading.value = true;
  try {
    const [rows, state] = await Promise.all([api<Device[]>('/devices'), desktop?.status()]);
    if (current === epoch) { devices.value = rows; local.value = state; error.value = ''; }
  } catch (e) { if (current === epoch) error.value = (e as Error).message; }
  finally { fetching = false; if (current === epoch) loading.value = false; else if (zelos.authenticated) void refresh(true); }
}
watch(() => zelos.user?.id, () => { epoch++; devices.value = []; local.value = undefined; action.value = null; error.value = ''; loading.value = false; void refresh(true); }, { immediate: true });
const timer = setInterval(() => { if (!busy.value) void refresh(); }, 10000);
onBeforeUnmount(() => { disposed = true; epoch++; clearInterval(timer); });
function ask(value: Action) { if (busy.value) return; action.value = value; name.value = value.device?.name || ''; error.value = ''; }
async function perform(operation: () => Promise<unknown>) {
  if (busy.value || !zelos.requireLogin()) return;
  const current = epoch; busy.value = true; error.value = '';
  try { await operation(); if (current !== epoch) return; action.value = null; const spaces = await api<Workspace[]>('/workspaces'); if (current !== epoch) return; zelos.setWorkspaces(spaces); await refresh(); }
  catch (e) { if (current === epoch) error.value = (e as Error).message; }
  finally { busy.value = false; }
}
async function confirm() {
  const value = action.value; if (!value) return;
  await perform(async () => {
    if (value.kind === 'rename') await patch(`/devices/${value.device!.id}`, { name: name.value });
    if (value.kind === 'workspace') await post(`/devices/${value.device!.id}/workspaces/${value.workspace!.id}/revoke`);
    if (value.kind === 'revoke') await remove(`/devices/${value.device!.id}`);
    if (value.kind === 'disconnect') await desktop?.disconnect();
    if (value.kind === 'reconnect') { if (!desktop?.reconnect) throw Error('请更新桌面版后使用重连功能'); await desktop.reconnect(); }
  });
}
async function addDirectory() { await perform(async () => { const workspace = await desktop?.chooseWorkspace(); if (workspace) zelos.notify('本机目录已授权'); }); }
</script>
<template>
  <div class="devices-page"><div class="devices-wrap">
    <header class="devices-header"><div><div class="eyebrow">WORKSPACE / DEVICES</div><h1>设备与连接</h1><p>在云端安排任务，在自己的电脑上完成工作。</p></div><Button variant="outline" :disabled="loading || busy || !zelos.authenticated" @click="refresh(true)"><Icon name="RefreshCw" :size="14" />刷新状态</Button></header>
    <DesktopConnectionSettings />
    <section class="device-section">
      <div class="section-title"><div><h2>我的执行设备 <span>{{ onlineCount }} 在线 / {{ activeCount }} 台</span></h2><p>只显示当前账号绑定的设备与目录，不会扫描或上传整台电脑。</p></div><Button v-if="desktop && zelos.authenticated" :disabled="busy" @click="addDirectory"><Icon name="FolderPlus" :size="15" />授权本机目录</Button></div>
      <div v-if="!zelos.authenticated" class="empty-devices"><Icon name="Monitor" :size="30" /><h3>登录后管理你的设备</h3><p>设备凭据与目录授权按账号隔离。</p><Button @click="zelos.requireLogin()">登录 Zelos</Button></div>
      <template v-else>
        <div v-if="desktop" class="local-status"><span class="status-dot" :class="{online:local?.online}" /><div><b>{{ connectionLabel }}</b><p v-if="local?.error">{{ local.error }}</p><p v-else>{{ local?.activeCalls ? `当前有 ${local.activeCalls} 个本机调用` : '保持桌面应用打开，本机工具才可执行。' }}</p></div><Button variant="outline" :disabled="busy || local?.phase === 'connecting'" @click="ask({kind:'reconnect'})">{{ local?.online ? '重新连接' : '连接本机' }}</Button><Button v-if="local?.online" variant="ghost" :disabled="busy" @click="ask({kind:'disconnect'})">断开</Button></div>
        <p v-if="!desktop" class="browser-note"><Icon name="Info" :size="15" />新增或重新连接设备，请在目标电脑上打开 Zelos 桌面版。浏览器可管理已有授权。</p>
        <p v-if="error && !action" class="form-error" role="alert">{{ error }}</p>
        <div v-if="loading && !devices.length" class="empty-devices" role="status">正在获取设备…</div>
        <div v-else-if="!visible.length" class="empty-devices"><Icon name="Monitor" :size="30" /><h3>还没有可用的执行设备</h3><p>在桌面端选择“授权本机目录”，或连接本机后添加目录。</p></div>
        <div class="device-list"><article v-for="device in visible" :key="device.id" class="device-card" :class="{revoked:device.revoked}">
          <header><span class="device-icon"><Icon name="Monitor" :size="23" /></span><div class="device-name"><h3>{{ device.name }}<small v-if="device.id === local?.deviceId">当前电脑</small></h3><p>{{ {win32:'Windows',darwin:'macOS',linux:'Linux'}[device.platform] || device.platform }} · {{ device.revoked ? '授权已撤销' : device.online ? '设备在线' : '最后在线 ' + formatDate(device.last_seen) }}</p></div><span class="device-state" :class="{online:device.online}"><i class="status-dot" :class="{online:device.online}" />{{ device.revoked ? '已撤销' : device.online ? '在线' : '离线' }}</span></header>
          <div v-if="device.workspaces.length" class="device-workspaces"><div v-for="workspace in device.workspaces" :key="workspace.id" class="device-workspace"><Icon name="Folder" :size="16" /><span>{{ workspace.name }}<small v-if="workspace.active_tasks">{{ workspace.active_tasks }} 个任务执行中或排队中</small></span><button v-if="!device.revoked" :disabled="busy" :aria-label="'撤销目录 ' + workspace.name" @click="ask({kind:'workspace',device,workspace})">撤销授权</button></div></div>
          <p v-else class="no-directories">{{ device.revoked ? '历史任务及已写入文件仍保留。' : '尚未授权目录，请在这台设备上选择本机工作目录。' }}</p>
          <footer v-if="!device.revoked"><button :disabled="busy" @click="ask({kind:'rename',device})"><Icon name="Pencil" :size="13" />修改名称</button><button :disabled="busy" @click="ask({kind:'revoke',device})">撤销设备</button></footer>
        </article></div>
        <label v-if="devices.some(device => device.revoked)" class="show-revoked"><input v-model="showRevoked" type="checkbox" />显示已撤销设备</label>
      </template>
    </section>
  </div></div>
  <Dialog :open="!!action" @update:open="value => { if (!value && !busy) action = null; }"><DialogContent class="device-confirm"><DialogHeader><DialogTitle>{{ title }}</DialogTitle><DialogDescription>{{ description }}</DialogDescription></DialogHeader><label v-if="action?.kind === 'rename'" class="rename-field">设备名称<input v-model="name" maxlength="80" :disabled="busy" @keyup.enter="confirm" /></label><p v-if="error" class="form-error" role="alert">{{ error }}</p><DialogFooter><Button variant="outline" :disabled="busy" @click="action = null">取消</Button><Button :disabled="busy || (action?.kind === 'rename' && !name.trim())" @click="confirm">{{ busy ? '处理中…' : action?.kind === 'rename' ? '保存名称' : '确认' }}</Button></DialogFooter></DialogContent></Dialog>
</template>
<style scoped>
.devices-page{height:100%;min-height:0;overflow:auto}.devices-wrap{max-width:1040px;margin:auto;padding:40px 40px 64px}.devices-header{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:28px}.eyebrow{font-size:10px;letter-spacing:1.8px;color:var(--wb-tertiary);margin-bottom:10px}h1{font-size:26px;font-weight:550;letter-spacing:-.5px}.devices-header p,.section-title p{font-size:12px;color:var(--wb-tertiary);margin-top:8px;line-height:1.7}.device-section{margin-top:32px}.section-title{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:20px}h2{font-size:15px;font-weight:550}h2 span{font-size:11px;color:var(--wb-tertiary);font-weight:400;margin-left:10px}.local-status{display:flex;align-items:center;gap:12px;padding:16px;border:1px solid var(--wb-line);border-radius:12px;margin-bottom:16px;background:var(--z-hover-soft)}.local-status>div{flex:1;min-width:0}.local-status b{font-size:12px;font-weight:500}.local-status p{font-size:11px;color:var(--wb-tertiary);margin-top:4px;overflow-wrap:anywhere}.status-dot{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--wb-tertiary);flex:none}.status-dot.online{background:#64815b;box-shadow:0 0 0 3px #64815b14}.browser-note{display:flex;gap:8px;font-size:12px;line-height:1.7;color:var(--wb-tertiary);margin-bottom:16px}.device-list{display:grid;gap:14px}.device-card{border:1px solid var(--wb-line);border-radius:14px;background:var(--wb-bg);overflow:hidden}.device-card header{display:flex;align-items:center;gap:14px;padding:20px}.device-icon{width:42px;height:42px;display:grid;place-items:center;border:1px solid var(--wb-line);border-radius:11px;color:var(--wb-secondary)}.device-name{min-width:0;flex:1}.device-name h3{font-size:14px;font-weight:500;overflow-wrap:anywhere}.device-name small{font-size:10px;font-weight:400;color:var(--wb-tertiary);margin-left:9px}.device-name p{font-size:11px;margin-top:6px;color:var(--wb-tertiary)}.device-state{display:flex;gap:7px;align-items:center;font-size:11px;color:var(--wb-tertiary)}.device-state.online{color:#64815b}.device-workspaces{border-top:1px solid var(--wb-line);padding:0 20px}.device-workspace{display:flex;align-items:center;gap:10px;padding:14px 0;color:var(--wb-secondary);font-size:12px}.device-workspace+.device-workspace{border-top:1px solid var(--wb-line)}.device-workspace>span{flex:1;min-width:0;overflow-wrap:anywhere}.device-workspace small{display:block;font-size:10px;margin-top:4px;color:var(--wb-tertiary)}.device-workspace button,.device-card footer button{font-size:11px;color:var(--wb-tertiary);display:inline-flex;align-items:center;gap:5px}.device-card button:hover{color:var(--wb-text)}.device-card footer{border-top:1px solid var(--wb-line);display:flex;justify-content:flex-end;gap:18px;padding:12px 20px}.no-directories{padding:0 20px 18px;font-size:12px;color:var(--wb-tertiary)}.empty-devices{display:flex;flex-direction:column;align-items:center;text-align:center;gap:12px;padding:42px 18px;color:var(--wb-tertiary);border:1px dashed var(--wb-line);border-radius:14px}.empty-devices h3{font-size:14px;color:var(--wb-secondary);font-weight:500}.empty-devices p{font-size:12px}.revoked{opacity:.68}.show-revoked{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--wb-tertiary);margin-top:18px}.rename-field{display:grid;gap:8px;font-size:12px}.rename-field input{padding:10px 12px;border:1px solid var(--wb-line);border-radius:8px;background:var(--wb-bg);color:var(--wb-text)}button:disabled{opacity:.5;cursor:not-allowed}button:focus-visible,input:focus-visible{outline:2px solid var(--wb-primary);outline-offset:3px}.form-error{margin:12px 0}@media(max-width:720px){.devices-wrap{padding:24px 18px}.devices-header,.section-title{align-items:flex-start;flex-wrap:wrap}.device-name small{display:block;margin:5px 0 0}.local-status{flex-wrap:wrap}.local-status>div{min-width:70%}}
</style>
