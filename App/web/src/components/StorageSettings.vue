<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
const bridge = window.zelosDesktop?.storage;
const state = ref<{appBytes:number;approximate:boolean;diskTotal:number|null;diskAvailable:number|null;configurationDirectory:string;workspaceDirectory:string}>();
const loading = ref(false), choosing = ref(false), error = ref('');
const bytes = (value: number | null | undefined) => value == null ? '—' : value >= 1073741824 ? `${(value / 1073741824).toFixed(1)} GB` : `${(value / 1048576).toFixed(1)} MB`;
const appPercent = computed(() => state.value?.diskTotal ? Math.min(100, state.value.appBytes / state.value.diskTotal * 100) : 0);
const usedPercent = computed(() => state.value?.diskTotal && state.value.diskAvailable != null ? Math.max(0, (state.value.diskTotal - state.value.diskAvailable - state.value.appBytes) / state.value.diskTotal * 100) : 0);
async function load() {
  if (!bridge || loading.value) return; loading.value = true; error.value = '';
  try { state.value = await bridge.status(); } catch (e) { error.value = (e as Error).message; }
  finally { loading.value = false; }
}
async function open() { try { await bridge?.open(); } catch (e) { error.value = (e as Error).message; } }
async function choose() {
  if (!bridge || choosing.value) return; choosing.value = true; error.value = '';
  try { const result = await bridge.chooseDirectory(); if (!result.cancelled) await load(); }
  catch (e) { error.value = (e as Error).message; }
  finally { choosing.value = false; }
}
onMounted(load);
</script>
<template>
  <template v-if="bridge">
    <h3>存储</h3>
    <div class="settings-card storage-card">
      <div class="storage-heading"><div><b>应用存储</b><p>会话、运行缓存与临时文件</p></div></div>
      <div v-if="state?.diskTotal" class="storage-meter" role="img" :aria-label="'应用使用 ' + bytes(state.appBytes) + '，磁盘可用 ' + bytes(state.diskAvailable)"><span class="storage-app" :style="{width:Math.max(.5,appPercent)+'%'}" /><span class="storage-used" :style="{width:usedPercent+'%'}" /></div>
      <div class="storage-details"><span>{{ loading ? '正在计算…' : (state?.approximate ? '约 ' : '') + bytes(state?.appBytes) }}<small>应用占用</small></span><span>{{ bytes(state?.diskAvailable) }}<small>磁盘可用 / 共 {{ bytes(state?.diskTotal) }}</small></span><button aria-label="刷新存储占用" :disabled="loading" @click="load"><Icon name="RefreshCw" :size="14" /></button></div>
      <div class="storage-location"><b>默认工作空间位置</b><p>新建本地工作空间保存在此处，更改不影响已有文件。</p><div><span :title="state?.workspaceDirectory">{{ state?.workspaceDirectory || '正在读取…' }}</span><Button variant="outline" :disabled="choosing || loading" @click="choose">{{ choosing ? '选择中…' : '更改' }}</Button></div></div>
      <div class="storage-location"><b>默认配置目录</b><p>保存应用配置、会话和运行数据。</p><div><span :title="state?.configurationDirectory">{{ state?.configurationDirectory || (loading ? '正在读取…' : '重启桌面应用后显示') }}</span><Button variant="outline" aria-label="打开配置目录" @click="open"><Icon name="Folder" :size="15" />打开文件夹</Button></div></div>
    </div><p v-if="error" class="form-error" role="alert">{{ error }}</p>
  </template>
</template>
<style scoped>
.storage-card{padding:18px!important}.storage-heading{display:flex;justify-content:space-between;align-items:center;gap:12px}.storage-card b{font-size:13px;font-weight:500}.storage-card p{font-size:12px;line-height:1.7;color:var(--wb-tertiary);margin-top:5px}.storage-heading button{font-size:12px;color:var(--wb-secondary);gap:5px}.storage-meter{display:flex;overflow:hidden;height:5px;background:var(--wb-line);border-radius:5px;margin:20px 0 12px}.storage-app{background:var(--wb-brand);min-width:3px}.storage-used{background:var(--wb-tertiary)}.storage-details{display:flex;align-items:center;gap:18px;font-size:13px;margin-bottom:20px}.storage-details>span{display:grid;gap:3px}.storage-details small{font-size:11px;color:var(--wb-tertiary)}.storage-details>button{margin-left:auto;color:var(--wb-tertiary);padding:6px}.storage-location{padding-top:18px;border-top:1px solid var(--wb-line)}.storage-location>div{display:flex;gap:10px;margin-top:12px}.storage-location>div>span{flex:1;min-width:0;display:flex;align-items:center;padding:8px 10px;border-radius:8px;background:var(--wb-panel);overflow-wrap:anywhere;font-size:12px;color:var(--wb-secondary)}.storage-location button{flex-shrink:0}
.storage-location + .storage-location{margin-top:18px}
</style>
