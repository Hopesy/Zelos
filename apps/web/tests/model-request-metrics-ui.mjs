import {createApp,h} from 'vue';
import Metrics from '../src/components/ModelRequestMetrics.vue';
import '../src/style.css';
import '../src/theme.css';
const base={purpose:'conversation',model:'Pi 1.4 验收模型',startedAt:'2026-10-31T08:30:00Z',outcome:'stop',input:{categories:{system:1800,toolSchema:920,skillCatalog:230,skillContent:4100,history:18000,images:5400},imageCount:4,toolCount:24,estimatedTokens:30450},timing:{durationMs:14020,firstEventMs:410,firstContentMs:920,firstTextMs:2400},usage:{input:6400,output:1800,cacheRead:24000,cacheWrite:0,cacheHitRatio:24000/30400}};
createApp({render:()=>h('section',{style:'margin:30px auto;padding:16px;width:272px;max-width:calc(100vw - 24px);border:1px solid var(--wb-line);border-radius:12px;background:var(--wb-surface)'},[
 h('h1',{style:'font-size:14px;font-weight:600'},'上下文 · 请求观测验收'),h(Metrics,{requests:[{...base,requestId:'latest'},{...base,requestId:'summary',purpose:'compaction',model:'摘要模型',outcome:'aborted',timing:{durationMs:1500}}],compaction:{enabled:true,reserveTokens:16000,keepRecentTokens:20000}})])}).mount('#app');
