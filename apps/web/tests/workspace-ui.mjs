import {createApp,h,ref} from 'vue';import {createPinia} from 'pinia';import {createRouter,createWebHistory} from 'vue-router';
import Panel from '../src/components/artifacts/ArtifactPanel.vue';import Icon from '../src/components/Icon.vue';
import BrandMark from '../src/components/BrandMark.vue';
import {Button} from '../src/components/ui/button';import {Input} from '../src/components/ui/input';
import {useArtifacts} from '../src/stores/artifacts.ts';import {useZelos} from '../src/stores/zelos.ts';
import '../src/style.css';import '../src/theme.css';
import '../src/artifacts.css';import '../src/features.css';
const nativeFetch=globalThis.fetch;const view={id:'review',owner:'fixture',generation:'g',title:'图纸复核',renderer:'html',resource:{fileId:'html'}};
const browser={mode:'agent',version:1,running:true},audit=ref([]);
const child={id:'child',parent_task_id:'parent',title:'A 柜识别',status:'completed',agent_state:{},messages:[{id:'u',role:'user',content:'识别 A 柜端子排'},{id:'a',role:'assistant',content:'已完成核验，共 12 个端子。'}],events:[],files:[]};
globalThis.fetch=async(input,options)=>{
 const url=String(input);let value;
 if(url==='/api/assistant/browser')value=browser;
 else if(url==='/api/assistant/browser/takeover'){browser.mode='human';browser.version++;audit.value.push('take');value={lease:'fixture-lease',version:browser.version};}
 else if(url==='/api/assistant/browser/release'){browser.mode='agent';browser.version++;audit.value.push('release');value={};}
 else if(url==='/api/assistant/browser/action')value={url:'https://example.com',downloads:[]};
 else if(url==='/api/tasks/parent/subtasks')value=[{...child,batch_id:'batch',created:'2026-10-31T12:00:00Z'}];
 else if(url==='/api/tasks/child')value=child;
 else if(url.includes('/workspace/ticket'))value={url:'/tests/workspace-page.html',expires:Date.now()+600000,revision:'v1'};
 else if(url==='/api/tasks/parent')value={id:'parent',title:'验收任务',status:'completed',agent_state:{}};
 else if(url==='/api/tasks/parent/checkpoints')value={checkpoints:[],operation:null};
 else if(url.includes('/api/'))value={};
 else return nativeFetch(input,options);
 return new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
};
const pinia=createPinia(),router=createRouter({history:createWebHistory(),routes:[{path:'/:pathMatch(.*)*',component:{render:()=>null}}]});
const app=createApp({setup(){const store=useArtifacts(),zelos=useZelos(),draft=ref('');zelos.user={id:'fixture',name:'验收账号'};store.reset('fixture');const state=store.session('parent');state.runId='run';state.open=true;
 state.files=[{id:'html',name:'review.html',kind:'artifact',task_id:'parent',size:200,created:'2026-10-31'}];
 state.changes=[{id:'change',change:{path:'report.txt',kind:'modified',lines:[{kind:'remove',text:'before',oldLine:1},{kind:'add',text:'after',newLine:1}]}}];
 store.event('parent',{type:'workspace_catalog',data:{version:1,taskId:'parent',runId:'run',generation:'g',views:[view]}});
 function show(){store.event('parent',{type:'workspace_present',data:{version:1,requestId:crypto.randomUUID(),taskId:'parent',runId:'run',generation:'g',view,timing:'immediate'}});}
 return()=>h('div',{style:'display:flex;height:100dvh;background:var(--wb-surface);color:var(--wb-text)'},[
 h('section',{style:'flex:1;padding:28px;min-width:200px'},[h('h1','插件工作区验收'),h('p','当前页面使用隔离数据夹具，验证实际 Vue 组件。'),h('button',{id:'show-plugin',onClick:show},'插件请求展示'),h('button',{id:'show-diff',onClick:()=>store.diff('parent',state.changes[0])},'查看文件变更'),h('label',{for:'draft'},'输入草稿'),h('textarea',{id:'draft',value:draft.value,style:'display:block;width:100%;min-height:100px'})]),
 h('output',{id:'browser-audit'},audit.value.join(',')),h(Panel,{taskId:'parent',hasSubtasks:true,assistant:true,running:false,onDraft:text=>draft.value=text})]);}});
app.use(pinia).use(router).component('Icon',Icon).component('BrandMark',BrandMark).component('Button',Button).component('Input',Input);app.mount('#app');
