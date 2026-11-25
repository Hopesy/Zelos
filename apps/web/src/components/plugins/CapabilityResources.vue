<script setup lang="ts">
import {ref,computed,onMounted,onUnmounted} from 'vue';
import Icon from '../Icon.vue';
const api=window.zelosDesktop?.capabilities;
const items=ref<Awaited<ReturnType<NonNullable<typeof api>['status']>>['items']>([]),active=ref(false),error=ref('');
const progress=ref<{phase:string;bytes?:number;total?:number}>();let dispose:(()=>void)|undefined;
const label=computed(()=>progress.value?.phase==='extracting'?'正在展开并校验运行环境…':progress.value?.phase==='downloading'?`正在下载 ${Math.round((progress.value.bytes||0)/1048576)} / ${Math.round((progress.value.total||0)/1048576)} MiB`:'正在导入并校验运行环境…');
async function refresh(){if(!api)return;const value=await api.status();items.value=value.items;active.value=value.active;progress.value=value.progress;}
async function importResource(){if(!api)return;active.value=true;error.value='';try{await api.import();}catch(value){error.value=(value as Error).message;}finally{active.value=false;await refresh().catch(value=>error.value=value.message);}}
function changed(value:typeof progress.value){
  progress.value=value;
  if(value)active.value=true;
  else void refresh().catch(value=>error.value=value.message);
}
onMounted(()=>{dispose=api?.onChanged(changed);void refresh().catch(value=>error.value=value.message);});
onUnmounted(()=>dispose?.());
</script>
<template>
  <section v-if="api" class="capability-resources">
    <div class="capability-heading"><h3>本机运行环境</h3><button :disabled="active" @click="importResource"><Icon name="FolderOpen" :size="14"/>导入资源包</button></div>
    <p>OCR、CAD 和业务技能首次执行时准备所需环境，同一版本可跨任务复用。离线使用时，选择资源包中的 .capability.json 清单。</p>
    <div v-if="active" role="status" class="capability-progress"><span>{{label}}</span><button @click="api.cancel()">取消</button></div>
    <p v-if="error" role="alert" class="capability-error">{{error}}</p>
    <ul v-if="items.length"><li v-for="item in items" :key="item.sha256"><strong>{{item.name}}</strong><span>{{item.platform}} / {{item.arch}} · {{(item.bytes/1048576).toFixed(1)}} MiB · {{item.ready?'已准备':'待重新导入'}}</span></li></ul>
    <p v-else-if="!active">尚未准备独立运行环境。</p>
  </section>
</template>
<style scoped>
.capability-resources{margin-top:24px;padding:18px;border:1px solid var(--wb-line);border-radius:12px;background:var(--wb-surface);font-size:12px;color:var(--wb-secondary)}.capability-heading,.capability-progress{display:flex;align-items:center;justify-content:space-between;gap:12px}.capability-heading h3{margin:0;font-size:13.5px;font-weight:600;color:var(--wb-text)}button{display:flex;align-items:center;gap:6px;padding:5px 10px;border:1px solid var(--z-border-strong);border-radius:7px;background:var(--wb-canvas);color:var(--wb-secondary);cursor:pointer;transition:background-color 120ms ease,color 120ms ease}button:hover:not(:disabled){background:var(--wb-hover);color:var(--wb-text)}button:disabled{opacity:.5;cursor:not-allowed}p{line-height:1.7;margin:10px 0}ul{padding:0;margin:10px 0 0;list-style:none;display:grid;gap:8px}li{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:8px 10px;border:1px solid var(--wb-line);border-radius:8px;background:var(--wb-panel);font-variant-numeric:tabular-nums}li strong{color:var(--wb-text);font-weight:500}li span{color:var(--wb-tertiary)}.capability-error{color:var(--z-danger)}
</style>
