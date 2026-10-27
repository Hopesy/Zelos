import { createServer } from 'vite';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const tests = dirname(fileURLToPath(import.meta.url)), root = join(tests, '..');
const html = `<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div><script type="module">
import {createApp,h} from 'vue';import {createPinia} from 'pinia';import {createRouter,createMemoryHistory,RouterView} from 'vue-router';
import {useZelos} from '/src/stores/zelos.ts';import MarketPage from '/src/pages/MarketPage.vue';
import Icon from '/src/components/Icon.vue';import Modal from '/src/components/Modal.vue';import EmptyState from '/src/components/EmptyState.vue';import SearchBox from '/src/components/SearchBox.vue';import {Input} from '/src/components/ui/input';import {Button} from '/src/components/ui/button';import {Switch} from '/src/components/ui/switch';import {Textarea} from '/src/components/ui/textarea';
import '/src/style.css';import '/src/theme.css';import '/src/account.css';import '/src/features.css';import '/src/visual-system.css';import '/src/menus.css';
window.zelosDesktop={resources:{list:async()=>({items:[{id:'imported',kind:'mcp',name:'导入测试',source:'Claude'}],errors:[]}),prepare:async()=>({name:'导入测试',connection:{transport:'stdio',command:'node',args:['C:/资料 文件/server.js','--flag'],env:{FIXTURE:'imported-value'},cwd:'tools'}})}};
const app=createApp({render:()=>h('div',{class:'app-shell'},[h('div',{class:'app-body'},[h('aside',{class:'sidebar'},'Zelos'),h('main',{class:'main-canvas'},[h(RouterView)])])])});app.use(createPinia());
const router=createRouter({history:createMemoryHistory(),routes:[{path:'/',redirect:'/market/connectors'},{path:'/market/:kind',component:MarketPage}]});app.use(router);await router.push('/market/connectors');await router.isReady();
for(const [name,component]of Object.entries({Icon,Modal,EmptyState,SearchBox,Input,Button,Switch,Textarea}))app.component(name,component);
const zelos=useZelos();zelos.authenticated=true;zelos.user={id:'mcp-ui-fixture',name:'UI fixture'};zelos.userSkills=Array.from({length:24},(_,i)=>({id:'skill-'+i,name:'技能 '+i,enabled:true,instructions:'供版面检查的测试技能。',description:'技能描述'}));
const records=Array.from({length:24},(_,i)=>({id:'connector-'+i,name:'连接器 '+i,description:'读取文档与资料，在任务中按需使用。',target:'auto',workspaceId:null,transport:'http',endpoint:'https://example.com/mcp',enabled:true,version:1,timeoutMs:60000,secretKeys:[],tools:[{name:'read',description:'读取资料'}],checkedAt:null,error:null,oauth:{supported:false,status:'none'}}));
const requests=[];window.fetch=async(path,options={})=>{const url=String(path),method=options.method||'GET',body=options.body?JSON.parse(options.body):undefined;requests.push({url,method,body});let result={};
if(url==='/api/mcp'&&method==='GET')result=records;
else if(url==='/api/mcp'&&method==='POST'){const item={...records[0],...body,id:'created-'+records.length,enabled:false,transport:body.connection.transport,endpoint:body.connection.url||body.connection.command};records.unshift(item);result=item;}
else if(url.endsWith('/enabled')&&method==='PATCH'){const item=records.find(r=>url==='/api/mcp/'+r.id+'/enabled');item.enabled=body.enabled;result=item;}
else if(url.startsWith('/api/mcp/')&&method==='PATCH'){const item=records.find(r=>url==='/api/mcp/'+r.id);Object.assign(item,{name:body.name});result=item;}
else if(url.startsWith('/api/mcp/')&&method==='DELETE'){records.splice(records.findIndex(r=>url==='/api/mcp/'+r.id),1);result={ok:true};}
else if(url.endsWith('/connect')){const item=records.find(r=>url==='/api/mcp/'+r.id+'/connect');item.enabled=true;result={ok:true};}
else if(url==='/api/plugins')result={packages:Array.from({length:24},(_,i)=>({id:'package-'+i,source:'npm:fixture-package-'+i,enabled:true,metadata:{resources:{extensions:['index.ts']}}})),operation:{},runtimes:[]};
else if(url==='/api/task-scenes')result=['drawings','documents','finance','data','slides','research','development','web-development','web-design','branding'].map(id=>({id,name:'场景 '+id,icon:'Sparkles',mode:'office',guidance:'用于检查目录页面的布局与滚动。',templates:[{id:id,title:'完成任务',prompt:'任务'}]}));
else throw Error('Unexpected fixture request '+method+' '+url);
return new Response(JSON.stringify(result),{status:200,headers:{'Content-Type':'application/json'}});};window.audit={zelos,router,requests};app.mount('#app');
</script></body></html>`;
const server = await createServer({ root, configFile: join(root, 'vite.config.ts'), server: { host: '127.0.0.1', port: 0, open: false }, plugins: [{ name: 'mcp-layout-fixture', configureServer(s) { s.middlewares.use('/__mcp-layout', async (req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(await s.transformIndexHtml('/__mcp-layout', html)); }); } }] });
try {
  await server.listen(); const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(createRequire(import.meta.url)('electron'), [join(tests, 'mcp-settings-ui.cjs'), `http://127.0.0.1:${server.httpServer.address().port}/__mcp-layout`], { env, windowsHide: true, stdio: 'inherit' });
  process.exitCode = await new Promise((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
} finally { await server.close(); }
