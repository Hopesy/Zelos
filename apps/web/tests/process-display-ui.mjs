import {createServer} from 'vite';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const tests=dirname(fileURLToPath(import.meta.url)),root=join(tests,'..');
const html=`<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div><script type="module">
import {createApp,h,reactive,computed,provide,ref} from 'vue';import {createPinia} from 'pinia';import {createRouter,createMemoryHistory} from 'vue-router';
import ConversationMessage from '/src/components/ConversationMessage.vue';import PersonalizationSettings from '/src/components/PersonalizationSettings.vue';
import Icon from '/src/components/Icon.vue';import BrandMark from '/src/components/BrandMark.vue';import {Button} from '/src/components/ui/button';import {Input} from '/src/components/ui/input';import {Textarea} from '/src/components/ui/textarea';
import {useZelos} from '/src/stores/zelos.ts';import {toolApprovalContext} from '/src/lib/tool-approval.ts';
import '/src/style.css';import '/src/theme.css';import '/src/features.css';import '/src/visual-system.css';import '/src/markdown.css';
const startedAt=Date.now(),entry=(id,blocks)=>({message:{id,role:'assistant',content:''},frame:{id,runId:'r',startedAt,role:'assistant',final:true,blocks},persisted:false,time:startedAt});
const call=id=>({index:1,type:'toolCall',id,name:'read'}),thought=text=>({index:0,type:'thinking',text});
const state=reactive({settings:false,running:true,status:'running',parts:[entry('start',[{index:0,type:'text',text:'我会读取图纸并检查端子信息。'}]),entry('a',[thought('思考示例 A'),call('a')]),entry('b',[thought('思考示例 B'),call('b')]),entry('c',[thought('思考示例 C'),call('c')])],tools:['a','b','c'].map(id=>({id:'r:'+id,runId:'r',name:'read',label:'读取文件',args:{path:id+'.pdf'},done:{output:{text:'工具结果 '+id}}}))});
const app=createApp({setup(){const zelos=useZelos();zelos.authenticated=true;
provide(toolApprovalContext,{taskId:ref('fixture'),readOnly:ref(false),answered:()=>{state.tools.at(-1).awaitingApproval=false;delete state.tools.at(-1).approval;state.status='running';}});
const tools=computed(()=>new Map(state.tools.map(t=>[t.id,t])));
window.audit={state,zelos,waiting(kind='permission'){state.status='waiting';state.parts.push(entry('pending',[{index:0,type:'toolCall',id:'pending',name:'bash'}]));state.tools.push({id:'r:pending',runId:'r',name:'bash',label:'运行命令',awaitingApproval:true,approval:{id:'q',kind,title:'需要选择输出方式',options:kind==='permission'?['允许本次操作','总是允许','拒绝本次操作']:[],input:kind==='permission'?'select':'text'}});},finish(){state.running=false;state.status='completed';state.parts.push(entry('answer',[{index:0,type:'text',text:'已生成成果文件，识别结果可供核对。'}]));}};
return()=>h('main',{style:'width:760px;max-width:100%;padding:24px;margin:0 auto'},[h('button',{id:'settings-toggle',onClick:()=>state.settings=!state.settings},'个性化设置'),state.settings?h(PersonalizationSettings):h(ConversationMessage,{message:{id:'reply',role:'assistant',content:'已生成成果文件，识别结果可供核对。'},parts:state.parts,frame:state.parts.at(-1).frame,tools:tools.value,running:state.running,timing:{startedAt,status:state.status,endedAt:state.running?undefined:Date.now()}})]);
}});app.use(createPinia());app.use(createRouter({history:createMemoryHistory(),routes:[{path:'/',component:{render:()=>null}}]}));for(const [name,component]of Object.entries({Icon,BrandMark,Button,Input,Textarea}))app.component(name,component);app.mount('#app');
</script></body></html>`;
const server=await createServer({root,configFile:join(root,'vite.config.ts'),server:{host:'127.0.0.1',port:0,open:false},plugins:[{name:'process-display-fixture',configureServer(s){s.middlewares.use('/api/notifications/sync',(_req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({items:[],pending:[],unread:0,next:null}));});s.middlewares.use('/__process',async(req,res)=>{res.setHeader('Content-Type','text/html');res.end(await s.transformIndexHtml('/__process',html));});}}]});
try{await server.listen();const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 const child=spawn(createRequire(import.meta.url)('electron'),[join(tests,'process-display-ui.cjs'),'http://127.0.0.1:'+server.httpServer.address().port+'/__process'],{env,windowsHide:true,stdio:'inherit'});
 process.exitCode=await new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject)});
}finally{await server.close();}
