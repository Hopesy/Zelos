import {dom,real} from './helpers/vue-dom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
for(const name of ['SidebarTasks','TaskActions','ConversationShareDialog','Dialog','DialogContent','DialogOverlay','DialogTitle','DialogDescription','DropdownMenu','DropdownMenuTrigger','DropdownMenuContent','DropdownMenuItem','DropdownMenuSeparator','DropdownMenuRadioGroup','DropdownMenuRadioItem'])real.add(name+'.vue');
for(const name of ['ResizeObserver','PointerEvent','CustomEvent','NodeFilter','HTMLSelectElement'])Object.defineProperty(globalThis,name,{configurable:true,value:dom[name]});
globalThis.getComputedStyle=dom.getComputedStyle.bind(dom);
const {createApp,h,nextTick}=await import('vue'),{createPinia}=await import('pinia'),{createRouter,createMemoryHistory}=await import('vue-router');
const {useZelos}=await import('../src/stores/zelos.ts'),{default:SidebarTasks}=await import('../src/components/SidebarTasks.vue');
const settle=async()=>{await nextTick();await new Promise(resolve=>setTimeout(resolve,40));await nextTick();};
const find=label=>[...document.querySelectorAll('[role="menuitem"]')].find(item=>item.textContent.trim()===label);
test('session row has an independent context menu; pin, rename, share and delete do not navigate accidentally',async()=>{
  const pinia=createPinia(),router=createRouter({history:createMemoryHistory(),routes:[{path:'/task/:id',component:{render:()=>null}},{path:'/:path(.*)',component:{render:()=>null}}]});
  const zelos=useZelos(pinia);zelos.authenticated=true;zelos.user={id:'owner'};
  const task={id:'session',title:'Original',status:'completed',created:'2026-10-01',pinned_at:null};zelos.tasks=[task];
  const requests=[];
  globalThis.fetch=async(url,options={})=>{
    requests.push([String(url),options.method||'GET',options.body]);
    if(String(url).endsWith('/shares'))return Response.json({available:false,reason:'未配置公开地址',shares:[]});
    if(options.method==='PATCH'){const input=JSON.parse(options.body);return Response.json({...zelos.tasks[0],...(input.title?{title:input.title}:{}),...(input.pinned!==undefined?{pinned_at:input.pinned?'2026-10-12':null}:{})});}
    return Response.json({ok:true});
  };
  const errors=[],app=createApp({render:()=>h(SidebarTasks)});
  app.config.errorHandler=e=>errors.push(e);app.use(pinia).use(router);
  app.component('Icon',{render:()=>h('span')});app.component('Button',{setup(_,{slots}){return()=>h('button',slots.default?.());}});
  app.component('AppSelect',{render:()=>h('select')});
  const host=document.createElement('div');document.body.append(host);await router.push('/');app.mount(host);await settle();
  const menu=async()=>{host.querySelector('.directory-task-row').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));await settle();};
  try{
    host.querySelector('.directory-toggle').click();await settle();
    await menu();assert.deepEqual([...document.querySelectorAll('[role="menuitem"]')].map(item=>item.textContent.trim()),['置顶','重命名','分享','删除']);
    find('置顶').click();await settle();assert.ok(zelos.tasks[0].pinned_at);assert.equal(router.currentRoute.value.path,'/');
    await menu();assert.ok(find('取消置顶'));find('重命名').click();await settle();
    const input=document.querySelector('.task-rename-label input');assert.ok(input);input.value='Renamed';input.dispatchEvent(new Event('input',{bubbles:true}));
    input.closest('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await settle();assert.equal(zelos.tasks[0].title,'Renamed');assert.equal(host.querySelector('.task-name').textContent,'Renamed');
    await menu();find('分享').click();await settle();assert.match(document.body.textContent,/分享会话/);assert.match(document.body.textContent,/下载副本/);
    assert.equal(requests.filter(([,method])=>method==='POST').length,0,'opening share never publishes');
    document.querySelector('.conversation-share-dialog').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await settle();
    await router.push('/task/session');await menu();find('删除').click();await settle();
    assert.equal(requests.filter(([,method])=>method==='DELETE').length,0,'delete requires confirmation');
    document.querySelector('.task-management-dialog form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await settle();
    assert.equal(zelos.tasks.length,0);assert.equal(router.currentRoute.value.path,'/');assert.deepEqual(errors,[]);
  }finally{app.unmount();host.remove();await settle();assert.deepEqual(errors,[]);}
});
