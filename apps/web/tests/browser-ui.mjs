import {createApp,h} from 'vue';import {createPinia} from 'pinia';import {createRouter,createWebHistory} from 'vue-router';
import Panel from '../src/components/artifacts/ArtifactPanel.vue';import Icon from '../src/components/Icon.vue';import BrandMark from '../src/components/BrandMark.vue';
import {Button} from '../src/components/ui/button';import {Input} from '../src/components/ui/input';
import {useArtifacts} from '../src/stores/artifacts.ts';import {useZelos} from '../src/stores/zelos.ts';
import '../src/style.css';import '../src/theme.css';import '../src/artifacts.css';import '../src/features.css';
const params=new URLSearchParams(location.search),taskId=params.get('task'),owner=params.get('owner');
const nativeFetch=globalThis.fetch;globalThis.fetch=async(input,options)=>String(input).startsWith('/api/')?new Response(JSON.stringify(String(input).includes('/subtasks')?[]:{id:taskId,title:'Browser validation',events:[],files:[]} ),{headers:{'content-type':'application/json'}}):nativeFetch(input,options);
const app=createApp({setup(){const store=useArtifacts(),zelos=useZelos();zelos.user={id:owner,name:'Browser validation'};store.reset(owner);
 const state=store.session(taskId);state.width=800;state.open=true;
 window.browserFixture={tabs:()=>state.tabs.map(tab=>({key:tab.key,title:tab.title,pageId:tab.view?.resource?.pageId})),active:()=>state.active};
 return()=>h('div',{style:'display:flex;height:100dvh;background:var(--wb-surface);color:var(--wb-text)'},[
 h('main',{style:'flex:1;padding:30px;min-width:300px'},[h('h1','Zelos 任务浏览器'),h('p','真实 Electron 页面 · 本机后端 · Pi 工具链'),h('button',{id:'collapse-browser',onClick:()=>store.collapse(taskId)},'折叠侧栏'),h('button',{id:'restore-browser',onClick:()=>{state.open=true;}},'展开侧栏')]),h(Panel,{taskId,readOnly:false})]);}});
app.use(createPinia()).use(createRouter({history:createWebHistory(),routes:[{path:'/:pathMatch(.*)*',component:{render:()=>null}}]})).component('Icon',Icon).component('BrandMark',BrandMark).component('Button',Button).component('Input',Input);app.mount('#app');
