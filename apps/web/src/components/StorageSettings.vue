<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { api, formatDate } from '@/lib/api';
import { useZelos } from '@/stores/zelos';
import { storageBytes as bytes, pressureLabel, conditionLabel, storageMeasurementLabel, type PressureCondition, type StoragePressure } from '@/lib/storage-status';
import DeviceStorageSettings from './DeviceStorageSettings.vue';
const zelos=useZelos();
type RecoveryItem={category:string;status:string;reason?:string|null;logicalBytes?:number;files?:number;unlinkedBytes?:number;deletedFiles?:number;completedAt?:string};
type AccountStorage={waitingTasks?:{total:number;items:Array<{id:string;title:string;wait:{retryAt:number;recovery:{conditions:PressureCondition[]}}}>};pressure?:StoragePressure[];recovery?:{eligible:{resources:number;logicalBytes:number};retained:{resources:number;logicalBytes:number};pending:{resources:number;logicalBytes:number};items:RecoveryItem[];totalItems:number;recent:RecoveryItem[]};status:'ready'|'stale'|'unmeasured'|'uninitialized'|'unavailable';budget:{bytes:number|null;files:number|null};usage:{bytes:number;files:number;reservedBytes:number;reservedFiles:number;measuredAt:string}|null;taskReferences:{tasks:number;files:number;links:number}};
const categoryLabel=(key:string)=>({temporary:'临时文件',staging:'准备暂存',failure:'失败记录',preview:'预览缓存',observation:'观察记录',download:'下载缓存',capability:'能力缓存',log:'日志',original:'原件',deliverable:'交付成果',checkpoint:'检查点',session:'会话',object:'持久文件',configuration:'配置',backup:'备份'}[key]||'受管资源');
const reasonLabel=(key?:string|null)=>({'referenced-or-unknown':'任务或能力引用中','active-or-unverified-lease':'正在使用或待核对','task-recovery':'任务待恢复','rollback-version':'保留回退版本','recent-or-unknown-use':'最近使用或待核对',durable:'持久保留',disabled:'自动回收已停用',unclassified:'等待资源分类',changed:'内容变化待核对',referenced:'任务或能力引用中','active-lease':'正在使用',pinned:'已固定','offline-required':'离线保留','durable-category':'持久保留','retention-period':'保留期内','retention-disabled':'自动回收已停用',retry:'等待重试',claiming:'正在准备回收',quarantined:'正在回收',deleted:'已回收',pending:'等待恢复',retained:'保留中',eligible:'可回收'}[key||'']||'按保留策略处理');
const account=ref<AccountStorage>(),accountLoading=ref(false),accountError=ref('');
let request:AbortController|undefined,revision=0;
const measurementLabel=computed(()=>storageMeasurementLabel(account.value?.status));
const accountPercent=computed(()=>account.value?.budget.bytes&&account.value.usage?Math.min(100,(account.value.usage.bytes+account.value.usage.reservedBytes)/account.value.budget.bytes*100):0);
async function loadAccount(){
 const current=++revision;request?.abort();accountError.value='';
 if(!zelos.authenticated){account.value=undefined;accountLoading.value=false;return;}
 request=new AbortController();accountLoading.value=true;
 try{const value=await api<AccountStorage>('/storage/status',{signal:AbortSignal.any([request.signal,AbortSignal.timeout(10000)])});if(current===revision)account.value=value;}
 catch(e){if(current===revision){account.value=undefined;accountError.value=(e as Error).message;}}
 finally{if(current===revision)accountLoading.value=false;}
}
watch(()=>zelos.user?.id,()=>{account.value=undefined;void loadAccount();},{immediate:true});
onBeforeUnmount(()=>{revision++;request?.abort();});
const bridge = window.zelosDesktop?.storage;
const state = ref<{appBytes:number;approximate:boolean;diskTotal:number|null;diskAvailable:number|null;configurationDirectory:string;workspaceDirectory:string}>();
const loading = ref(false), choosing = ref(false), error = ref('');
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
  <template v-if="zelos.authenticated">
    <h3>账号存储</h3>
    <div class="settings-card storage-card account-storage" aria-label="账号存储状态" :aria-busy="accountLoading">
      <div class="storage-heading"><div><b>当前账号</b><p>已保存文件与任务历史的存储用量</p></div><button aria-label="刷新账号存储状态" :disabled="accountLoading" @click="loadAccount"><Icon name="RefreshCw" :size="14" />{{ accountLoading?'刷新中…':'刷新' }}</button></div>
      <p v-if="accountError" class="form-error" role="alert">{{ accountError }}</p>
      <template v-else-if="account">
        <div v-if="account.budget.bytes != null && account.usage" class="storage-meter" role="img" :aria-label="'账号额度已使用 '+accountPercent.toFixed(1)+'%'"><span class="storage-app" :style="{width:accountPercent+'%'}" /></div>
        <div class="account-values"><span>{{ bytes(account.usage?.bytes) }}<small>已用空间</small></span><span>{{ bytes(account.usage?.reservedBytes) }}<small>写入预留</small></span><span>{{ account.budget.bytes==null?'未设上限':bytes(account.budget.bytes) }}<small>账号空间额度</small></span></div>
        <p>{{ account.usage?.files.toLocaleString() ?? '—' }} 个文件 · 预留 {{ account.usage?.reservedFiles.toLocaleString() ?? '—' }} 个 · 文件额度 {{ account.budget.files?.toLocaleString() ?? '未设上限' }}</p>
        <p class="measurement" role="status">{{ measurementLabel }}<template v-if="account.usage"> · {{ formatDate(account.usage.measuredAt) }}</template><template v-if="account.status==='stale'">；下一次写入或维护后更新计量。</template></p>
        <p v-if="account.usage && ((account.budget.bytes!=null && account.usage.bytes+account.usage.reservedBytes>=account.budget.bytes)||(account.budget.files!=null && account.usage.files+account.usage.reservedFiles>=account.budget.files))" class="form-error" role="status">账号额度已用满，请释放空间或调整额度后继续写入。</p>
        <div v-if="account.pressure?.length" class="storage-location storage-pressure" aria-label="服务端容量状态">
          <b>服务端容量状态</b>
          <section v-for="(pressure,index) in account.pressure" :key="pressure.id" :aria-label="'存储卷 '+(index+1)">
            <p role="status" :class="{'pressure-alert':pressure.state!=='normal'}">存储卷 {{ index+1 }} · {{ pressureLabel(pressure.state) }}</p>
            <p>磁盘可用 {{ bytes(pressure.volume.availableBytes) }} · 共享卷在途预留 {{ bytes(pressure.volume.reservedBytes) }}</p>
            <p>安全余量 {{ bytes(pressure.volume.thresholds.reserveBytes) }} · 恢复阈值 {{ bytes(pressure.volume.thresholds.resumeBytes) }}</p>
            <ul v-if="pressure.recovery.conditions.length"><li v-for="condition in pressure.recovery.conditions" :key="condition.reason">{{ conditionLabel(condition) }}</li></ul>
            <p class="measurement">文件系统可用空间采样<template v-if="pressure.volume.measuredAt"> · {{ formatDate(pressure.volume.measuredAt) }}</template>；写入前按实际需求重新准入。</p>
          </section>
        </div>
        <div v-if="account.waitingTasks?.total" class="storage-location storage-pressure" aria-label="容量等待任务">
          <b>{{ account.waitingTasks.total }} 个任务等待存储容量</b>
          <p>排队任务按恢复条件重新核对；执行中的工具继续遵循各自的预算和回执。</p>
          <section v-for="task in account.waitingTasks.items" :key="task.id">
            <RouterLink :to="'/task/'+task.id">{{ task.title }}</RouterLink>
            <ul><li v-for="condition in task.wait.recovery.conditions" :key="condition.reason">{{ conditionLabel(condition) }}</li></ul>
            <p>下一次核对 {{ formatDate(new Date(task.wait.retryAt).toISOString()) }}</p>
          </section>
          <p v-if="account.waitingTasks.total>20">显示前 20 个任务。</p>
        </div>
        <div class="storage-location"><b>任务历史引用</b><p>{{ account.taskReferences.tasks.toLocaleString() }} 个任务保留 {{ account.taskReferences.files.toLocaleString() }} 个文件版本，共 {{ account.taskReferences.links.toLocaleString() }} 处引用。删除相关任务后释放其文件引用。</p></div>
        <div v-if="account.recovery" class="storage-location recovery-details" aria-label="账号回收细目">
          <b>自动回收</b><p>可回收 {{ bytes(account.recovery.eligible.logicalBytes) }}（{{ account.recovery.eligible.resources }} 项） · 保留 {{ account.recovery.retained.resources }} 项 · 待恢复 {{ account.recovery.pending.resources }} 项</p>
          <p>以下为当前账号登记的逻辑大小；回收按保留策略与使用状态执行。</p>
          <ul v-if="account.recovery.items.length"><li v-for="(item,index) in account.recovery.items" :key="index"><span>{{ categoryLabel(item.category) }} · {{ reasonLabel(item.status==='eligible'?'eligible':item.reason||item.status) }}</span><span>{{ bytes(item.logicalBytes) }}</span></li></ul>
          <p v-else>当前暂无受管回收项。</p><p v-if="account.recovery.totalItems>20">显示前 20 项，共 {{ account.recovery.totalItems }} 项。</p>
          <details v-if="account.recovery.recent.length"><summary>最近回收记录</summary><ul><li v-for="(item,index) in account.recovery.recent" :key="index"><span>{{ categoryLabel(item.category) }} · {{ reasonLabel(item.status) }}<small>{{ formatDate(item.completedAt!) }}</small></span><span>{{ item.deletedFiles }} 个文件 · {{ bytes(item.unlinkedBytes) }}</span></li></ul><p>已移除文件的逻辑大小与磁盘可用空间变化分别计量。</p></details>
        </div>
      </template><p v-else-if="accountLoading" role="status">正在读取账号存储…</p>
    </div>
  </template>
  <DeviceStorageSettings v-if="zelos.authenticated" />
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
.storage-card{padding:18px!important}.storage-heading{display:flex;justify-content:space-between;align-items:center;gap:12px}.storage-card b{font-size:13px;font-weight:500}.storage-card p{font-size:12px;line-height:1.7;color:var(--wb-tertiary);margin-top:5px}.storage-heading button{font-size:12px;color:var(--wb-secondary);gap:5px}.storage-meter{display:flex;overflow:hidden;height:5px;background:var(--wb-line);border-radius:5px;margin:20px 0 12px}.storage-app{background:var(--wb-primary);min-width:3px}.storage-used{background:var(--wb-tertiary)}.storage-details{display:flex;align-items:center;gap:18px;font-size:13px;margin-bottom:20px}.storage-details>span{display:grid;gap:3px}.storage-details small{font-size:11px;color:var(--wb-tertiary)}.storage-details>button{margin-left:auto;color:var(--wb-tertiary);padding:6px}.storage-location{padding-top:18px;border-top:1px solid var(--wb-line)}.storage-location>div{display:flex;gap:10px;margin-top:12px}.storage-location>div>span{flex:1;min-width:0;display:flex;align-items:center;padding:8px 10px;border:1px solid var(--wb-line);border-radius:8px;background:var(--wb-panel);font-family:var(--font-mono);overflow-wrap:anywhere;font-size:11.5px;color:var(--wb-secondary)}.storage-location button{flex-shrink:0}
.storage-location + .storage-location{margin-top:18px}
.storage-pressure section+section{margin-top:12px}.storage-pressure ul{margin:6px 0;padding-left:18px;font-size:12px;line-height:1.7;color:var(--wb-secondary)}.storage-card .pressure-alert{color:var(--z-caution);font-weight:500}
.account-values{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:16px 0 12px;padding:12px 14px;border-radius:10px;border:1px solid var(--wb-line);background:var(--wb-panel);font-size:14px;font-weight:550;font-variant-numeric:tabular-nums}.account-values>span{display:grid;gap:3px;min-width:0}.account-values small{font-size:11px;font-weight:400;color:var(--wb-tertiary)}.account-storage .storage-location{margin-top:14px}.account-storage .storage-heading button{display:flex;align-items:center;flex-shrink:0;padding:6px}.measurement{overflow-wrap:anywhere}
.recovery-details ul{list-style:none;margin:8px 0;padding:0}.recovery-details li{display:flex;justify-content:space-between;gap:12px;padding:7px 0;font-size:12px;overflow-wrap:anywhere}.recovery-details li>span:last-child{flex-shrink:0}.recovery-details small{display:block;color:var(--wb-tertiary)}.recovery-details summary{font-size:12px;cursor:pointer;margin-top:10px}
</style>
