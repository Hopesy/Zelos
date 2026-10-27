import { createServer } from 'vite';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const tests=dirname(fileURLToPath(import.meta.url)),root=join(tests,'..');
const html=`<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div><script type="module">
import {createApp,h,ref} from 'vue';import {createPinia} from 'pinia';import {createRouter,createMemoryHistory} from 'vue-router';
import {useZelos} from '/src/stores/zelos.ts';import SettingsPanel from '/src/components/SettingsPanel.vue';import ModelPicker from '/src/components/composer/ModelPicker.vue';import Icon from '/src/components/Icon.vue';import SearchBox from '/src/components/SearchBox.vue';import {Input} from '/src/components/ui/input';import {Button} from '/src/components/ui/button';import {Switch} from '/src/components/ui/switch';
import '/src/style.css';import '/src/theme.css';import '/src/account.css';import '/src/features.css';import '/src/visual-system.css';import '/src/markdown.css';import '/src/composer.css';import '/src/menus.css';
const app=createApp({setup(){const zelos=useZelos();return()=>h('main',{style:'padding:60px'},[h(ModelPicker,{taskId:router.currentRoute.value.params.id,modelValue:'base'}),h(SettingsPanel)]);}});
app.use(createPinia());const router=createRouter({history:createMemoryHistory(),routes:[{path:'/task/:id',component:{render:()=>null}},{path:'/',component:{render:()=>null}}]});app.use(router);await router.push('/task/with-plugin');await router.isReady();
for(const [name,component]of Object.entries({Icon,SearchBox,Input,Button,Switch}))app.component(name,component);
const zelos=useZelos();zelos.authenticated=true;zelos.user={id:'plugin-ui-fixture',name:'UI fixture'};zelos.tasks=[{id:'with-plugin',status:'completed'},{id:'without-plugin',status:'completed'}];Object.assign(zelos.modelConfig,{model:'base',modelIds:['base'],configured:true,hasApiKey:true});
let connected=false,flow;const requests=[];
const nativeProviders=[{id:'openai',name:'OpenAI'},{id:'anthropic',name:'Anthropic'},{id:'google',name:'Google'},{id:'deepseek',name:'DeepSeek'},{id:'amazon-bedrock',name:'Amazon Bedrock'},{id:'qwen-token-plan',name:'Qwen Token Plan'},{id:'moonshotai',name:'Moonshot AI'},{id:'minimax',name:'MiniMax'},{id:'openrouter',name:'OpenRouter'}].map(p=>({...p,methods:[...(['openai','anthropic','openrouter'].includes(p.id)?[{type:'oauth',label:'浏览器登录'}]:[]),{type:'api_key',label:'使用 API Key'}],connected:false}));
window.fetch=async(path,options={})=>{const url=String(path),method=options.method||'GET',body=options.body?JSON.parse(options.body):{};requests.push({url,method});let result={};
if(url.endsWith('/model-accounts'))result=[...nativeProviders,...(url.includes('/with-plugin/')?[{id:'fixture-provider',name:'测试供应商',session:true,ready:true,connected,methods:[{type:'api_key',label:'使用 API Key'}]}]:[])];
else if(url.endsWith('/models')&&url.includes('/model-accounts/'))result=[];
else if(url==='/api/llama/status?refresh=false')result={};
else if(url.endsWith('/model-catalog'))result={available:true,providers:[],models:connected?[{id:'plugin-model',provider:'fixture-provider',available:true}]:[]};
else if(url.endsWith('/model-login')){if(body.provider!=='fixture-provider')throw Error('Wrong provider');flow={id:'fixture-flow',provider:body.provider,status:'pending',prompt:{id:'key',type:'secret',message:'输入测试密钥'}};result=flow;}
else if(url==='/api/model-accounts/flows/fixture-flow/answer'){if(body.promptId!=='key'||body.value!=='fixture-only-key')throw Error('Wrong login input');connected=true;result=flow={id:'fixture-flow',provider:'fixture-provider',status:'completed'};}
else if(url==='/api/model-accounts/flows/fixture-flow'){if(method==='DELETE')flow={id:'fixture-flow',provider:'fixture-provider',status:'cancelled'};result=flow;}
else if(url.endsWith('/model-selection'))result={...zelos.tasks[0],model_provider:body.provider,model:body.model};
else if(url==='/api/model-accounts/fixture-provider'&&method==='DELETE'){connected=false;result={ok:true};}
else if(url==='/api/models')result=zelos.modelConfig;
return new Response(JSON.stringify(result),{status:200,headers:{'Content-Type':'application/json'}});};
window.audit={zelos,router,requests};app.mount('#app');
</script></body></html>`;
const server=await createServer({root,configFile:join(root,'vite.config.ts'),server:{host:'127.0.0.1',port:0,open:false},plugins:[{name:'plugin-model-ui',configureServer(s){s.middlewares.use('/__plugin-models',async(req,res)=>{res.setHeader('Content-Type','text/html');res.end(await s.transformIndexHtml('/__plugin-models',html));});}}]});
try{await server.listen();const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;const child=spawn(createRequire(import.meta.url)('electron'),[join(tests,'plugin-model-settings-ui.cjs'),`http://127.0.0.1:${server.httpServer.address().port}/__plugin-models`],{env,windowsHide:true,stdio:'inherit'});process.exitCode=await new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject)});}finally{await server.close();}
