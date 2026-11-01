import {real} from './helpers/vue-dom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
real.add('ModelRequestMetrics.vue');
const {createApp,h,reactive,nextTick}=await import('vue');
const {default:Component}=await import('../src/components/ModelRequestMetrics.vue');
test('request metrics distinguish absent content, provider usage and estimates and follow a selected request',async()=>{
 const request={requestId:'one',purpose:'conversation',model:'fixture',startedAt:'2026-10-31T00:00:00Z',outcome:'stop',input:{categories:{system:120,toolSchema:300,skillCatalog:80,skillContent:100,history:500,images:1000},imageCount:1,toolCount:2,estimatedTokens:2100},timing:{durationMs:2000,firstEventMs:100,firstContentMs:200,firstTextMs:300},usage:{input:100,output:20,cacheRead:300,cacheWrite:0,cacheHitRatio:0.75}};
 const props=reactive({requests:[request,{...request,requestId:'two',purpose:'compaction',outcome:'aborted',timing:{durationMs:250}}]});
 const host=document.createElement('div'),app=createApp({render:()=>h(Component,props)});document.body.append(host);app.mount(host);
 try{await nextTick();assert.match(host.textContent,/75.0%/);assert.match(host.textContent,/0.30 秒/);assert.match(host.textContent,/Pi 字符与图片规则估算/);
 const select=host.querySelector('select');select.value='two';select.dispatchEvent(new Event('change'));await nextTick();assert.match(host.textContent,/已取消/);assert.match(host.textContent,/未返回/);
 props.requests=[];await nextTick();assert.equal(host.querySelector('details'),null);
 }finally{app.unmount();host.remove();}
});
