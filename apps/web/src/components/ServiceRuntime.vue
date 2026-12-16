<script setup lang="ts">
import { onUnmounted, shallowRef } from 'vue';
import { useIntervalFn } from '@vueuse/core';
import { api } from '@/lib/api';

type Runtime = {
  queued:number; running:number; waiting:number; globalLimit:number; maxChildren:number; maxDepth:number;
  model:{ inFlight:number; retries:number; requests:number; averageMs:number|null; cacheRead:number; since:string };
};
const state = shallowRef<Runtime>();
const controller = new AbortController();
let loading = false;
async function update(){
  if (loading || document.hidden) return;
  loading = true;
  try { state.value = await api<Runtime>('/service/runtime',{ signal:controller.signal }); }
  catch { state.value = undefined; }
  finally { loading = false; }
}
useIntervalFn(update,5000,{immediateCallback:true});
onUnmounted(()=>controller.abort());
</script>

<template>
  <div v-if="state" class="runtime" aria-label="当前账号的服务任务">
    <div>执行中 <b>{{ state.running }}</b> · 排队 {{ state.queued }} · 等待 {{ state.waiting }}</div>
    <div>模型请求中 {{ state.model.inFlight }} · 共享工作槽 {{ state.globalLimit }}</div>
    <details>
      <summary>服务启动以来的统计</summary>
      <div>模型请求 {{ state.model.requests }} 次 · 重试 {{ state.model.retries }} 次</div>
      <div>平均耗时 {{ state.model.averageMs === null ? '—' : (state.model.averageMs/1000).toFixed(1)+' 秒' }}</div>
      <div>缓存读取 {{ state.model.cacheRead.toLocaleString() }} Token</div>
      <div v-if="state.maxChildren && state.maxDepth">每个任务最多 {{ state.maxChildren }} 个直属子任务 · 最多 {{ state.maxDepth }} 层</div>
      <div v-else>子任务创建已关闭</div>
    </details>
  </div>
</template>

<style scoped>
.runtime { margin:4px 10px 8px 30px; color:var(--wb-secondary); font-size:12px; line-height:1.75; font-variant-numeric:tabular-nums; }
.runtime b { color:var(--wb-text); }
summary { cursor:pointer; color:var(--wb-tertiary); }
</style>
