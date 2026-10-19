import {dom,real} from './helpers/vue-dom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
real.add('ConversationPage.vue');
globalThis.ResizeObserver=dom.ResizeObserver;
globalThis.IntersectionObserver=dom.IntersectionObserver;
globalThis.EventSource=class { addEventListener(){} close(){} };
const {createApp,h,nextTick}=await import('vue');
const {createPinia}=await import('pinia');
const {createRouter,createMemoryHistory}=await import('vue-router');
const {useZelos}=await import('../src/stores/zelos.ts');
const {default:ConversationPage}=await import('../src/pages/ConversationPage.vue');
const {default:Textarea}=await import('../src/components/ui/textarea/Textarea.vue');
const settle=async()=>{await nextTick();await new Promise(done=>setTimeout(done,0));await nextTick();};

test('the conversation page submits from a waiting or queued coordinator through the steer endpoint',async()=>{
  for(const status of ['waiting','queued']){
    const requests=[],errors=[];
    const task={id:'parent',title:'项目协调',status,coordination_id:'project',permission_mode:'full',prompt:'识别图纸',
      agent_state:{phase:'coordinating',steps:[],policy:{}},messages:[],events:[],files:[]};
    globalThis.fetch=async(url,options={})=>{
      requests.push({url:String(url),method:options.method||'GET',body:options.body});
      if(String(url)==='/api/tasks/parent')return Response.json(task);
      if(String(url).endsWith('/extension-editor'))return Response.json({edits:[]});
      if(String(url).endsWith('/mcp'))return Response.json([]);
      return Response.json({});
    };
    const pinia=createPinia(),zelos=useZelos(pinia);
    zelos.authenticated=true;zelos.user={id:'owner'};zelos.modelConfig.configured=true;zelos.modelConfig.model='test';zelos.modelConfig.modelIds=['test'];
    const router=createRouter({history:createMemoryHistory(),routes:[{path:'/:path(.*)',component:{render:()=>null}}]});
    await router.push('/task/parent');
    const app=createApp({render:()=>h(ConversationPage,{taskId:'parent'})});
    app.config.errorHandler=error=>errors.push(error);
    app.use(pinia).use(router);app.component('Textarea',Textarea);
    for(const name of ['Icon','BrandMark','Button','Input','Modal'])app.component(name,{setup(_,{slots}){return()=>h('span',slots.default?.());}});
    const host=document.createElement('div');document.body.append(host);app.mount(host);
    try{
      await settle();await settle();
      const input=host.querySelector('textarea');assert.ok(input,host.textContent);
      assert.equal(input.placeholder,'子任务执行中，可补充要求…');
      input.value='核对两个子任务成果';input.dispatchEvent(new Event('input',{bubbles:true}));await settle();
      const send=host.querySelector('.send-button');assert.equal(send.disabled,false);
      send.click();await settle();
      const submitted=requests.filter(r=>r.method==='POST'&&r.url==='/api/tasks/parent/steer');
      assert.equal(submitted.length,1,`${status}: the page must not silently reject the enabled send button`);
      assert.equal(JSON.parse(submitted[0].body).prompt,'核对两个子任务成果');
      assert.equal(input.value,'');
      assert.deepEqual(errors,[]);
    }finally{app.unmount();host.remove();}
  }
});
