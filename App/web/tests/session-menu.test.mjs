import {dom,real} from './helpers/vue-dom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
for(const name of ['SidebarTasks','WorkspaceDirectory','TaskActions','ConversationShareDialog','Dialog','DialogContent','DialogOverlay','DialogTitle','DialogDescription','DropdownMenu','DropdownMenuTrigger','DropdownMenuContent','DropdownMenuItem','DropdownMenuSeparator','DropdownMenuRadioGroup','DropdownMenuRadioItem'])real.add(name+'.vue');
for(const name of ['ResizeObserver','PointerEvent','CustomEvent','NodeFilter','HTMLSelectElement'])Object.defineProperty(globalThis,name,{configurable:true,value:dom[name]});
globalThis.getComputedStyle=dom.getComputedStyle.bind(dom);
const {createApp,h,nextTick}=await import('vue'),{createPinia}=await import('pinia'),{createRouter,createMemoryHistory}=await import('vue-router');
const {useZelos}=await import('../src/stores/zelos.ts'),{default:SidebarTasks}=await import('../src/components/SidebarTasks.vue');
const settle=async()=>{await nextTick();await new Promise(resolve=>setTimeout(resolve,40));await nextTick();};
const find=label=>[...document.querySelectorAll('[role="menuitem"]')].find(item=>item.textContent.trim()===label);

test('sidebar dims only confirmed missing local project names and refreshes when their folders return', async()=>{
  const pinia=createPinia(),router=createRouter({history:createMemoryHistory(),routes:[{path:'/:path(.*)',component:{render:()=>null}}]});
  const zelos=useZelos(pinia);zelos.authenticated=true;zelos.user={id:'owner'};
  zelos.workspaces=[
    {id:'missing',name:'Removed folder',execution_target:'desktop',device_id:'here'},
    {id:'offline',name:'Offline device',execution_target:'desktop',device_id:'here',online:false},
    {id:'elsewhere',name:'Other computer',execution_target:'desktop',device_id:'elsewhere'},
    {id:'cloud',name:'Cloud project',execution_target:'cloud'},
  ];
  zelos.tasks=[{id:'history',workspace_id:'missing',title:'Saved conversation',status:'completed',created:'2026-10-01'}];
  const errors=[],app=createApp({render:()=>h(SidebarTasks)});
  app.config.errorHandler=e=>errors.push(e);app.use(pinia).use(router);
  app.component('Icon',{render:()=>h('span')});app.component('Button',{setup(_,{slots}){return()=>h('button',slots.default?.());}});
  const host=document.createElement('div');document.body.append(host);await router.push('/');app.mount(host);await settle();
  try {
    assert.equal(host.querySelectorAll('.directory-name-missing').length,0);
    zelos.executionStatus={online:false,deviceId:'here',ownerId:'owner',workspaces:[
      {id:'missing',name:'Removed folder',path:'C:\\deleted',directoryState:'missing'},
      {id:'offline',name:'Offline device',path:'C:\\offline',directoryState:'unknown'},
      {id:'elsewhere',name:'Other computer',path:'C:\\elsewhere',directoryState:'missing'},
      {id:'cloud',name:'Cloud project',path:'C:\\cloud',directoryState:'missing'},
    ]};await settle();
    const faded=host.querySelectorAll('.directory-name-missing');assert.equal(faded.length,1);assert.equal(faded[0].textContent,'Removed folder');
    const heading=faded[0].closest('button');assert.match(heading.title,/本地目录不存在/);assert.ok(heading.title.includes('C:\\deleted'));
    heading.click();await settle();assert.equal(heading.getAttribute('aria-expanded'),'true');assert.ok(host.querySelector('[href="/task/history"]'));
    zelos.executionStatus.workspaces[0].directoryState='available';await settle();
    assert.equal(host.querySelectorAll('.directory-name-missing').length,0);assert.doesNotMatch(heading.title,/本地目录不存在/);
    zelos.executionStatus=null;await settle();assert.ok(!heading.title.includes('C:\\deleted'));
    assert.deepEqual(errors,[]);
  } finally { app.unmount();host.remove();await settle(); }
});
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
    await menu();assert.deepEqual([...document.querySelectorAll('[role="menuitem"]')].map(item=>item.textContent.trim()),['置顶','重命名','分享','归档','永久删除']);
    find('置顶').click();await settle();assert.ok(zelos.tasks[0].pinned_at);assert.equal(router.currentRoute.value.path,'/');
    await menu();assert.ok(find('取消置顶'));find('重命名').click();await settle();
    const input=document.querySelector('.task-rename-label input');assert.ok(input);input.value='Renamed';input.dispatchEvent(new Event('input',{bubbles:true}));
    input.closest('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await settle();assert.equal(zelos.tasks[0].title,'Renamed');assert.equal(host.querySelector('.task-name').textContent,'Renamed');
    await menu();find('分享').click();await settle();assert.match(document.body.textContent,/分享会话/);assert.match(document.body.textContent,/下载副本/);
    assert.equal(requests.filter(([,method])=>method==='POST').length,0,'opening share never publishes');
    document.querySelector('.conversation-share-dialog').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await settle();
    await router.push('/task/session');await menu();find('永久删除').click();await settle();
    assert.equal(requests.filter(([,method])=>method==='DELETE').length,0,'delete requires confirmation');
    document.querySelector('.task-management-dialog form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await settle();
    assert.equal(zelos.tasks.length,0);assert.equal(router.currentRoute.value.path,'/');assert.deepEqual(errors,[]);
  }finally{app.unmount();host.remove();await settle();assert.deepEqual(errors,[]);}
});

test('sidebar displays activity dates and reorders a resumed chat without losing selection',async()=>{
  const pinia=createPinia(),router=createRouter({history:createMemoryHistory(),routes:[{path:'/:path(.*)',component:{render:()=>null}}]});
  const zelos=useZelos(pinia);
  zelos.tasks=[
    {id:'recent',title:'New chat',status:'completed',created:'2026-10-15T08:00:00Z'},
    {id:'resumed',title:'Older chat',status:'completed',created:'2026-09-01T08:00:00Z'},
    {id:'pinned',title:'Pinned chat',status:'completed',created:'2026-08-01T08:00:00Z',pinned_at:'2026-10-01T08:00:00Z'},
  ];
  const errors=[],app=createApp({render:()=>h(SidebarTasks)});
  app.config.errorHandler=e=>errors.push(e);app.use(pinia).use(router);
  app.component('Icon',{props:['name'],setup(props){return()=>h('svg',{'data-icon':props.name});}});
  app.component('Button',{setup(_,{slots}){return()=>h('button',slots.default?.());}});
  const host=document.createElement('div');document.body.append(host);
  await router.push('/task/resumed');app.mount(host);await settle();
  const titles=()=>[...host.querySelectorAll('.task-name')].map(item=>item.textContent);
  try{
    host.querySelector('.directory-toggle').click();await settle();
    assert.deepEqual(titles(),['Pinned chat','New chat','Older chat']);
    const link=host.querySelector('[href="/task/resumed"]');
    const row=link.closest('.directory-task-row'),time=row.querySelector('time');
    assert.equal(link.querySelector('time'),null,'time shares the row, outside the navigation link');
    assert.equal(time.dateTime,'2026-09-01T08:00:00.000Z');
    const menu=row.querySelector('.task-actions-trigger');
    assert.equal(menu.querySelector('[data-icon]').getAttribute('data-icon'),'Ellipsis');
    menu.click();await settle();
    assert.ok(find('重命名'));
    assert.equal(router.currentRoute.value.path,'/task/resumed','opening the time-slot menu does not navigate');
    document.querySelector('[role="menu"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await settle();
    const updated='2026-10-16T08:30:00.000Z';
    zelos.upsertTask({...zelos.tasks[1],updated});await settle();
    assert.deepEqual(titles(),['Pinned chat','Older chat','New chat']);
    assert.equal(host.querySelector('[href="/task/resumed"]'),link);
    assert.equal(time.dateTime,updated);
    assert.match(time.title,/最近更新/);
    assert.ok(time.textContent.trim());
    assert.equal(router.currentRoute.value.path,'/task/resumed');
    assert.deepEqual(errors,[]);
  }finally{app.unmount();host.remove();await settle();}
});
