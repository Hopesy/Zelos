<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { api, formatDate } from '@/lib/api';
import { useZelos } from '@/stores/zelos';
import { storageBytes, pressureLabel, conditionLabel, storageMeasurementLabel, type StoragePressure } from '@/lib/storage-status';

type Device = { id: string; name: string; online: boolean; revoked?: string | null; workspaces: Array<{ id: string; name: string }> };
type Report = { status: 'ready' | 'offline' | 'unsupported'; measuredAt?: string;
  account?: { status: string; usage: { bytes: number; reservedBytes: number; measuredAt?: string } | null; pressure: StoragePressure[]; volumeCount: number };
  workspaceVolume?: { availableBytes: number; totalBytes: number } };
type Row = Device & { workspace: string; loading: boolean; error: string; report?: Report };
const zelos = useZelos(), rows = ref<Row[]>([]), loading = ref(false), error = ref('');
const reads = new Map<string, AbortController>();
let generation = 0, request: AbortController | undefined;
function cancelReads() { for (const controller of reads.values()) controller.abort(); reads.clear(); }
async function load() {
  const current = ++generation; request?.abort(); cancelReads(); rows.value = []; error.value = '';
  if (!zelos.authenticated) { loading.value = false; return; }
  request = new AbortController(); loading.value = true;
  try {
    const devices = await api<Device[]>('/devices', { signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]) });
    if (current === generation) rows.value = devices.filter(device => !device.revoked).map(device => ({ ...device, workspace: device.workspaces[0]?.id || '', loading: false, error: '' }));
  } catch (e) { if (current === generation) error.value = (e as Error).message; }
  finally { if (current === generation) loading.value = false; }
}
function changeWorkspace(row: Row) { reads.get(row.id)?.abort(); reads.delete(row.id); row.report = undefined; row.loading = false; row.error = ''; }
async function query(row: Row) {
  if (!row.workspace || row.loading) return;
  const current = generation, workspace = row.workspace, controller = new AbortController();
  reads.get(row.id)?.abort(); reads.set(row.id, controller); row.loading = true; row.error = ''; row.report = undefined;
  const owns = () => current === generation && row.workspace === workspace && reads.get(row.id) === controller;
  try {
    const report = await api<Report>(`/devices/${encodeURIComponent(row.id)}/workspaces/${encodeURIComponent(workspace)}/storage`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]) });
    if (owns()) row.report = report;
  } catch (e) { if (owns()) row.error = (e as Error).message; }
  finally { if (owns()) { row.loading = false; reads.delete(row.id); } }
}
watch(() => zelos.user?.id, load, { immediate: true });
onBeforeUnmount(() => { generation++; request?.abort(); cancelReads(); });
</script>

<template>
  <template v-if="rows.length || loading || error">
    <h3>执行设备存储</h3>
    <div class="settings-card device-storage" aria-label="执行设备存储">
      <div class="device-heading"><p>按授权工作空间查询设备实际容量与当前账号预算。</p><button :disabled="loading" aria-label="刷新存储设备列表" @click="load"><Icon name="RefreshCw" :size="14" />刷新设备</button></div>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <p v-if="loading" role="status">正在读取设备…</p>
      <section v-for="row in rows" :key="row.id" class="device-row" :aria-label="row.name+'存储'">
        <div class="device-heading"><b>{{ row.name }}</b><span>{{ row.online ? '在线' : '离线' }}</span></div>
        <div v-if="row.workspaces.length" class="device-query">
          <select v-model="row.workspace" :aria-label="row.name+'存储工作空间'" @change="changeWorkspace(row)"><option v-for="space in row.workspaces" :key="space.id" :value="space.id">{{ space.name }}</option></select>
          <button :disabled="row.loading || !row.online" :aria-label="'查看'+row.name+'存储'" @click="query(row)">{{ row.loading ? '读取中…' : '查看容量' }}</button>
        </div>
        <p v-else>授权本机工作空间后，可查询对应设备容量。</p>
        <p v-if="!row.online || row.report?.status==='offline'" role="status">设备离线，连接后刷新设备列表再查询。</p>
        <p v-if="row.error" class="form-error" role="alert">{{ row.error }}</p>
        <p v-if="row.report?.status==='unsupported'" role="status">此执行器尚未提供容量查询，请更新并重新连接。</p>
        <div v-if="row.report?.status==='ready'" class="device-report" role="status">
          <p>工作空间所在卷可用 {{ storageBytes(row.report.workspaceVolume?.availableBytes) }} / 共 {{ storageBytes(row.report.workspaceVolume?.totalBytes) }}</p>
          <p>设备侧账号已用 {{ storageBytes(row.report.account?.usage?.bytes) }} · 在途预留 {{ storageBytes(row.report.account?.usage?.reservedBytes) }}</p>
          <p>账号用量：{{ storageMeasurementLabel(row.report.account?.status) }}<template v-if="row.report.account?.usage?.measuredAt"> · {{ formatDate(row.report.account.usage.measuredAt) }}</template></p>
          <div v-for="(pressure,index) in row.report.account?.pressure" :key="index"><p>受管卷 {{ index+1 }} · {{ pressureLabel(pressure.state) }}</p><ul v-if="pressure.recovery.conditions.length"><li v-for="condition in pressure.recovery.conditions" :key="condition.reason">{{ conditionLabel(condition) }}</li></ul></div>
          <p v-if="!row.report.account?.pressure.length">设备受管容量暂未形成完整快照；上方卷空间使用即时采样。</p>
          <p v-if="(row.report.account?.volumeCount || 0)>16">显示前16个受管卷。</p>
          <p class="device-source">设备文件系统采样 · {{ formatDate(row.report.measuredAt!) }}；实际写入仍按执行器预算准入。</p>
        </div>
      </section>
    </div>
  </template>
</template>

<style scoped>
.device-storage{padding:18px!important}.device-heading{display:flex;align-items:center;justify-content:space-between;gap:12px}.device-storage p,.device-storage li{font-size:12px;line-height:1.7;color:var(--wb-tertiary);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.device-heading b{font-size:13px;font-weight:550;color:var(--wb-text)}.device-heading>span{padding:2px 7px;border:1px solid var(--wb-line);border-radius:5px;background:var(--wb-panel);font-size:11px;color:var(--wb-secondary)}.device-heading button,.device-query button{display:flex;align-items:center;gap:6px;flex-shrink:0;height:30px;padding:0 10px;border:1px solid var(--z-border-strong);border-radius:7px;background:var(--wb-surface);font-size:12px;color:var(--wb-secondary);transition:background-color 120ms ease,color 120ms ease}.device-heading button:hover:not(:disabled),.device-query button:hover:not(:disabled){background:var(--wb-hover);color:var(--wb-text)}.device-row{margin-top:16px;padding-top:16px;border-top:1px solid var(--wb-line)}.device-query{display:flex;gap:8px;margin:10px 0}.device-query select{flex:1;min-width:0;max-width:100%;height:30px;font-size:12px;padding:0 9px;border:1px solid var(--z-border-strong);border-radius:7px;background:var(--wb-surface);color:var(--wb-text);outline:none}.device-query select:focus-visible{border-color:var(--z-focus-line);box-shadow:0 0 0 2px var(--z-focus-ring)}.device-report{margin-top:8px;padding:10px 12px;border:1px solid var(--wb-line);border-radius:9px;background:var(--wb-panel)}.device-report p{margin-top:4px}.device-report p:first-child{margin-top:0;color:var(--wb-text)}.device-report ul{margin:4px 0;padding-left:18px}.device-source{margin-top:8px!important;padding-top:8px;border-top:1px solid var(--wb-line)}button:disabled{opacity:.5;cursor:default}
</style>
