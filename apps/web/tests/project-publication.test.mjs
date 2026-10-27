import {real} from './helpers/vue-dom.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
real.add('ProjectDeliveryPanel.vue');
const {createApp,h,nextTick}=await import('vue');
const {createRouter,createMemoryHistory}=await import('vue-router');
const {default:Panel}=await import('../src/components/ProjectDeliveryPanel.vue');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
test('terminal project tracks asynchronous publication and retries the fixed directory independently',{timeout:10000},async()=>{
 let status='publishing',exports=0,updated=0;const requested=[];
 globalThis.fetch=async(url,options={})=>{requested.push(url);
  if(url.endsWith('/project-output')){exports++;status='ready';return Response.json({ok:true});}
  if(url.endsWith('/project-delivery'))return Response.json({taskId:'parent',status:status==='ready'?'completed':'blocked',sources:{},entries:[],summary:{version:4,deliveryStatus:'complete',reviewStatus:'pending'},output:{status,manifestPath:'deliverables/parent/manifest.json',...(status==='failed'?{error:'磁盘空间不足'}:{})}});
  throw Error('Unexpected request '+url);
 };
 const router=createRouter({history:createMemoryHistory(),routes:[{path:'/',component:{render:()=>null}}]});
 const host=document.createElement('div');document.body.append(host);const app=createApp({render:()=>h(Panel,{taskId:'parent',running:false,enabled:true,summaryOnly:true,onUpdated:()=>updated++})});app.use(router);app.mount(host);
 try{
  await pause(80);await nextTick();assert.match(host.textContent,/正在发布标准交付/);assert.equal(host.querySelector('button').disabled,true);
  status='failed';await pause(3200);await nextTick();assert.match(host.textContent,/磁盘空间不足/);
  host.querySelector('button').click();await pause(80);await nextTick();assert.equal(exports,1);assert.match(host.textContent,/标准交付已发布/);assert.equal(host.querySelector('button'),null);
  assert.equal(host.querySelector('a').getAttribute('href'),'/api/tasks/parent/project-output/archive.zip');
  assert.equal(updated,1);assert.equal(host.querySelector('[aria-label="人工复核状态"]').textContent,'待人工复核');
  assert.ok(!requested.some(url=>url.includes('project-runs')||url.includes('agent-messages')));
 }finally{app.unmount();host.remove();}
});

test('a delayed export continues polling after its HTTP response is lost',{timeout:10000},async()=>{
 let status='not_exported';
 globalThis.fetch=async url=>{
  if(url.endsWith('/project-output')){status='publishing';throw Error('response timed out');}
  if(url.endsWith('/project-delivery'))return Response.json({taskId:'parent',status:'completed',sources:{},entries:[],summary:{version:2,deliveryStatus:'complete'},output:{status}});
  throw Error('Unexpected request '+url);
 };
 const router=createRouter({history:createMemoryHistory(),routes:[{path:'/',component:{render:()=>null}}]});
 const host=document.createElement('div');document.body.append(host);const app=createApp({render:()=>h(Panel,{taskId:'parent',running:false,enabled:true,summaryOnly:true})});app.use(router);app.mount(host);
 try{
  await pause(80);host.querySelector('button').click();await pause(80);await nextTick();
  assert.match(host.textContent,/正在发布标准交付/);assert.doesNotMatch(host.textContent,/无法连接/);
  status='ready';await pause(3200);await nextTick();assert.match(host.textContent,/标准交付已发布/);
 }finally{app.unmount();host.remove();}
});
