import { dom, real } from './helpers/vue-dom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

real.add('ConversationPage.vue');
for(const name of [...real])if(!['ConversationPage.vue','ConversationMessage.vue','Composer.vue','TemplateDraftInput.vue','Textarea.vue'].includes(name))real.delete(name);
for (const name of ['ResizeObserver','IntersectionObserver'])
  Object.defineProperty(globalThis,name,{configurable:true,value:dom[name]});
globalThis.getComputedStyle=dom.getComputedStyle.bind(dom);
globalThis.EventSource=class { addEventListener(){} close(){} };

const {createApp,h,nextTick}=await import('vue');
const {createPinia}=await import('pinia');
const {createRouter,createMemoryHistory}=await import('vue-router');
const {useZelos}=await import('../src/stores/zelos.ts');
const {default:ConversationPage}=await import('../src/pages/ConversationPage.vue');
const {default:Textarea}=await import('../src/components/ui/textarea/Textarea.vue');
const settle=async()=>{await nextTick();await new Promise(resolve=>setTimeout(resolve,30));await nextTick();};

for (const status of ['interrupted','cancelled']) test(`${status} chats continue through the composer with no interruption card`,{timeout:10000},async()=>{
  const pinia=createPinia(),router=createRouter({history:createMemoryHistory(),routes:[{path:'/task/:id',component:{render:()=>null}},{path:'/:path(.*)',component:{render:()=>null}}]});
  const zelos=useZelos(pinia);zelos.authenticated=true;zelos.ready=true;zelos.user={id:'owner'};
  zelos.modelConfig.configured=true;zelos.modelConfig.model='test';zelos.modelConfig.modelIds=['test'];
  let detail={id:'chat',title:'Existing chat',prompt:'Original request',status,error:'服务重启导致任务中断，可从已有会话继续',model:'test',created:'2026-10-15T08:00:00Z',agent_state:{},files:[],events:[],messages:[{id:'original',role:'user',content:'Original request'}]};
  let reject=true;const requests=[];
  globalThis.fetch=async(url,options={})=>{
    const path=String(url);
    if(path==='/api/tasks/chat')return Response.json(detail);
    if(options.method==='POST'&&path==='/api/tasks/chat/messages'){
      requests.push([path,JSON.parse(options.body)]);
      if(reject){reject=false;return Response.json({message:'暂时无法发送'},{status:503});}
      detail={...detail,status:'running',error:null,messages:[...detail.messages,{id:'continue',role:'user',content:'继续'}]};
      return Response.json(detail);
    }
    if(path.endsWith('/extension-editor'))return Response.json({edits:[]});
    if(path.endsWith('/mcp'))return Response.json([]);
    return Response.json({});
  };
  const errors=[],app=createApp({render:()=>h(ConversationPage)});
  app.config.errorHandler=error=>errors.push(error);
  app.use(pinia).use(router);app.component('Textarea',Textarea);
  for(const name of ['Icon','BrandMark','Button','Input','Modal'])
    app.component(name,{inheritAttrs:false,setup(_,{slots}){return()=>h('span',slots.default?.());}});
  const host=document.createElement('div');document.body.append(host);
  await router.push('/task/chat');app.mount(host);await settle();
  try{
    assert.equal(host.querySelector('.task-stop-notice'),null);
    assert.ok(!host.querySelector('.inline-error'),host.querySelector('.inline-error')?.textContent);
    assert.doesNotMatch(host.textContent,/任务已中断|服务重启导致任务中断/);
    const input=host.querySelector('.composer-textarea');assert.ok(input);
    input.value='继续';input.dispatchEvent(new Event('input',{bubbles:true}));await settle();
    host.querySelector('.send-button').click();await settle();
    assert.equal(input.value,'继续','failed delivery preserves the continuation draft');
    assert.equal(detail.status,status);
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await settle();
    assert.equal(requests.length,2);
    assert.ok(requests.every(([path,body])=>path==='/api/tasks/chat/messages'&&body.prompt==='继续'));
    assert.equal(detail.status,'running');
    assert.equal(input.value,'');
    assert.ok(host.querySelector('.composer-textarea')===input);
    assert.equal(detail.messages[0].content,'Original request');
    assert.equal(host.querySelector('.send-button').getAttribute('aria-label'),'暂停执行');
    assert.equal(router.currentRoute.value.path,'/task/chat');
    assert.deepEqual(errors,[]);
  }finally{app.unmount();host.remove();await settle();assert.deepEqual(errors,[]);}
});
