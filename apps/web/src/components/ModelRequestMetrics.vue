<script setup lang="ts">
import {computed,ref} from 'vue';
export type ModelRequestMetric={requestId:string;purpose:string;model:string;startedAt:string;outcome:string;
 input:{categories:Record<string,number>;imageCount:number;toolCount:number;estimatedTokens:number};
 timing:{durationMs:number;firstEventMs?:number;firstContentMs?:number;firstTextMs?:number};
 usage?:{input:number;output:number;cacheRead:number;cacheWrite:number;cacheHitRatio?:number};cost?:{total:number}};
const props=defineProps<{requests:ModelRequestMetric[];compaction?:{enabled:boolean;reserveTokens:number;keepRecentTokens:number}}>();
const selected=ref(''),current=computed(()=>props.requests.find(item=>item.requestId===selected.value)||props.requests[0]);
const labels:Record<string,string>={system:'系统提示',toolSchema:'工具定义',skillCatalog:'技能目录',skillContent:'已加载技能',history:'对话与工具历史',images:'图片'};
const purpose:Record<string,string>={conversation:'对话',compaction:'压缩摘要',branch:'分支摘要'};
const number=(value:number)=>value.toLocaleString('zh-CN');
const duration=(value?:number)=>value===undefined?'未返回':`${(value/1000).toFixed(2)} 秒`;
</script>
<template>
 <details v-if="current" class="request-metrics">
  <summary>请求开销与响应<span>{{requests.length}} 条近期记录</span></summary>
  <label>选择请求<select v-model="selected" aria-label="选择请求开销记录"><option value="">最新请求</option><option v-for="item in requests" :key="item.requestId" :value="item.requestId">{{new Date(item.startedAt).toLocaleTimeString()}} · {{purpose[item.purpose]||item.purpose}}</option></select></label>
  <p>{{current.model}} · {{purpose[current.purpose]||current.purpose}}<span v-if="['error','aborted'].includes(current.outcome)"> · {{current.outcome==='aborted'?'已取消':'请求失败'}}</span></p>
  <dl><template v-for="(amount,key) in current.input.categories" :key="key"><dt>{{labels[key]||key}}</dt><dd>约 {{number(amount)}} tokens</dd></template></dl>
  <p>分项使用 Pi 字符与图片规则估算；含 {{current.input.toolCount}} 项工具定义、{{current.input.imageCount}} 张图片。</p>
  <dl v-if="current.usage"><dt>供应商输入</dt><dd>{{number(current.usage.input+current.usage.cacheRead+current.usage.cacheWrite)}}</dd><dt>缓存命中</dt><dd>{{current.usage.cacheHitRatio===undefined?'待提供':(current.usage.cacheHitRatio*100).toFixed(1)+'%'}}</dd><dt>供应商输出</dt><dd>{{number(current.usage.output)}}</dd></dl>
  <dl><dt>首事件</dt><dd>{{duration(current.timing.firstEventMs)}}</dd><dt>首内容</dt><dd>{{duration(current.timing.firstContentMs)}}</dd><dt>首段正文</dt><dd>{{duration(current.timing.firstTextMs)}}</dd><dt>请求耗时</dt><dd>{{duration(current.timing.durationMs)}}</dd></dl>
  <p>延迟由宿主计时；首内容包含思考与工具调用。</p>
  <p v-if="compaction">自动压缩{{compaction.enabled?'已启用':'已关闭'}}，预留 {{number(compaction.reserveTokens)}} tokens，保留最近约 {{number(compaction.keepRecentTokens)}} tokens。</p>
 </details>
</template>
<style scoped>
.request-metrics{border-top:1px solid var(--wb-line);margin-top:10px;padding-top:8px;font-size:11px;color:var(--wb-secondary)}summary{display:flex;justify-content:space-between;gap:6px;cursor:pointer;min-height:24px;align-items:center;font-weight:500}summary span,p{font-size:10px;color:var(--wb-tertiary)}p{line-height:1.7;margin:6px 0;overflow-wrap:anywhere}label{display:flex;align-items:center;gap:8px;margin:7px 0}select{min-width:0;flex:1;max-width:100%;height:26px;border:1px solid var(--z-border-strong);border-radius:6px;background:var(--wb-input);color:var(--wb-text);padding:0 6px;font-size:11px;outline:none}select:focus-visible{border-color:var(--z-focus-line);box-shadow:0 0 0 2px var(--z-focus-ring)}dl{display:grid;grid-template-columns:1fr auto;gap:4px 8px;margin:8px 0;padding:7px 9px;border-radius:7px;background:var(--wb-panel);border:1px solid var(--wb-line)}dd{margin:0;font-variant-numeric:tabular-nums;color:var(--wb-text)}
</style>
