import { createServer } from 'node:http';
import { mkdtemp,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve,relative,isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { respond } from './mcp-fixture.mjs';
const harnessUi=process.env.HARNESS_UI==='1';
const routerModels=[{id:'qwen3-8b-Q4_K_M',status:{value:'loaded'},meta:{size:4800000000,n_ctx:32768}},{id:'slow-model',status:{value:'unloaded'}}],routerStreams=new Set();
const router=createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;const data=raw?JSON.parse(raw):{};if(req.url==='/models/sse'){res.writeHead(200,{'content-type':'text/event-stream'});res.write(': ready\n\n');routerStreams.add(res);req.on('close',()=>routerStreams.delete(res));return;}res.setHeader('content-type','application/json');if(req.url==='/props')return res.end(JSON.stringify({models_autoload:false}));if(req.url?.split('?')[0]==='/models'&&req.method==='GET')return res.end(JSON.stringify({data:routerModels}));const m=routerModels.find(m=>m.id===data.model);if(m)m.status={value:req.url==='/models/load'?'loading':'unloaded'};res.end('{}');});if(harnessUi)await new Promise(done=>router.listen(0,'127.0.0.1',done));
const directory=await mkdtemp(join(tmpdir(),'zelos-advanced-ui-'));
const remote=createServer(async(req,res)=>{if(process.env.ACCOUNT_SHELL_UI==='1'&&req.method==='GET'&&req.url==='/v1/models'){res.setHeader('content-type','application/json');res.end(JSON.stringify({data:Array.from({length:24},(_,i)=>({id:'fixture-model-'+i}))}));return;}if(req.method!=='POST'){res.writeHead(405);res.end();return;}let raw='';for await(const part of req)raw+=part;const result=await respond(JSON.parse(raw));res.writeHead(result?200:202,{'content-type':'application/json'});res.end(result?JSON.stringify(result):'');});
await new Promise(done=>remote.listen(0,'127.0.0.1',done));
Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',ZELOS_TEST_ALLOW_LOOPBACK:'true',AGENT_MODEL:'',AGENT_API_KEY:'',WEB_DIST:resolve('../web/dist'),PI_OFFLINE:'1'});
const {createApp}=await import('../dist/app.js'),{AuthService}=await import('../dist/auth.js'),{ModelsService}=await import('../dist/models.js'),{ModelAccounts}=await import('../dist/model-accounts.js'),{McpService}=await import('../dist/mcp.js');
const accountFixture=process.env.MODEL_CONTROLS_UI==='1'?(await import('./model-accounts-fixture.mjs')).modelAccountsFixture(`http://127.0.0.1:${remote.address().port}`):undefined;
const app=await createApp(true),auth=app.get(AuthService),mcp=app.get(McpService),models=app.get(ModelsService),accounts=app.get(ModelAccounts);
const owner=await auth.register('advanced-ui@fixture.test',randomUUID(),'高级能力验收');
if(process.env.USAGE_LAYOUT_UI==='1'){
 const {UsageService}=await import('../dist/usage.js'),usage=app.get(UsageService);
 for(let i=0;i<27;i++)await usage.record(owner.id,randomUUID(),{input:123456+i,output:3456+i,cacheRead:10000+i,cacheWrite:2000+i},{model:i%2?'fixture-long-model-name-for-layout-review':'fixture-model',provider:'openai',pricing:{input:1,output:2,cacheRead:.1,cacheWrite:.2,source:'custom'}});
}
await models.save(owner.id,{provider:'openai-completions',model:'fixture',modelIds:['fixture'],baseUrl:`http://127.0.0.1:${remote.address().port}/v1`,apiKey:'fixture-only-key'});
await accounts.credentials(owner.id).modify('typesafe',()=>({type:'api_key',key:'fixture-only-classifier'}));
let server=await mcp.save(owner.id,{name:'工具策略验收',target:'cloud',connection:{transport:'http',url:`http://127.0.0.1:${remote.address().port}/mcp`}});
server=await mcp.probe(owner.id,server.id,{version:server.version});server=await mcp.enable(owner.id,server.id,{version:server.version,enabled:true});
const cimd=await mcp.save(owner.id,{name:'CIMD 验收',target:'cloud',connection:{transport:'http',url:`http://127.0.0.1:${remote.address().port}/mcp`,oauth:{clientRegistration:'cimd',clientMetadataUrl:'https://zelos.test/client.json'}}});
let workspaceId;
if(harnessUi){const {Database}=await import('../dist/database.js');const db=app.get(Database);workspaceId=(await db.one('SELECT id FROM workspace_catalog WHERE owner_id=$1 LIMIT 1',[owner.id])).id;await db.query(`INSERT INTO pi_packages(id,owner_id,source,revision,enabled,metadata,scope,execution_target,filters) VALUES($1,$2,$3,$4,false,$5,'personal','cloud',$6)`,[randomUUID(),owner.id,'npm:fixture-package@1.0.0',randomUUID(),JSON.stringify({resources:{extensions:['index.ts','second.ts'],skills:['summary/SKILL.md'],prompts:['polish.md']}}),JSON.stringify({extensions:['index.ts']})]);}
let simplifyTaskId, simplifyFileId;
if(process.env.SIMPLIFY_UI==='1'){
 const {Database}=await import('../dist/database.js'),db=app.get(Database);
 simplifyTaskId=randomUUID();const runId=randomUUID(),inputKey=randomUUID(),messageId=randomUUID();
 const state={runId,phase:'completed',startedAt:Date.now()-12000,endedAt:Date.now(),turns:1,tools:0,tokens:100,retryCount:0,compactions:0,steps:[]};
 await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status,agent_state) VALUES($1,$2,$3,'简化交互验收','整理资料','completed',$4)",[simplifyTaskId,owner.id,workspaceId,JSON.stringify(state)]);
 await db.query("INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,'assistant','资料已整理完成。')",[messageId,simplifyTaskId]);
 for(const [type,data]of [
  ['execution',state],['assistant',{messageId,text:'资料已整理完成。',runId}],
  ['agent_input',{key:inputKey,prompt:'已处理的补充要求',mode:'steer',version:1}],['input_delivered',{key:inputKey}],
  ['tool_receipt',{key:'fixture',name:'write_file',runId,status:'resolved',resolution:{outcome:'applied',note:'已有文件已核对'}}],
  ['resources_ready',{runId,version:'fixture',scannedAt:new Date().toISOString(),agents:[],prompts:[],skills:[],diagnostics:[{path:'AGENTS.md',message:'验收用加载异常',severity:'error'}]}],
  ['state',{status:'completed'}],
 ])await db.query('INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)',[simplifyTaskId,type,JSON.stringify(data)]);
}
if(simplifyTaskId){
 const {FilesService}=await import('../dist/files.js');
 simplifyFileId=(await app.get(FilesService).put(owner.id,'cloud-search-result.md',Buffer.from('# 成果预览验收\n任务内的文件预览仍然可用。'),{taskId:simplifyTaskId,kind:'document'})).id;
}
await app.listen(0,'127.0.0.2');const origin=await app.getUrl();let cookie;
await auth.issue(owner,{setCookie(name,value){cookie=`${name}=${value}; Path=/; HttpOnly; SameSite=Strict`;}});
let stop;const stopped=new Promise(done=>stop=done);
const control=createServer(async(req,res)=>{if(req.url==='/__fixture'){res.writeHead(302,{'Set-Cookie':cookie,location:origin+'/#/settings/models'});res.end();}else if(req.url==='/__stop'){res.end('ok');stop();}else{res.writeHead(404);res.end();}});
await new Promise(done=>control.listen(0,'127.0.0.2',done));const controlUrl=`http://127.0.0.2:${control.address().port}`;
const info={origin,fixtureUrl:controlUrl+'/__fixture',controlUrl,serverId:server.id,cimdId:cimd.id,workspaceId,simplifyTaskId,simplifyFileId,routerUrl:harnessUi?`http://127.0.0.1:${router.address().port}`:undefined};
if(process.env.PI_ADVANCED_UI_INFO)await writeFile(process.env.PI_ADVANCED_UI_INFO,JSON.stringify(info));console.log(JSON.stringify(info));
process.on('SIGTERM',stop);process.on('SIGINT',stop);await stopped;await app.close();accountFixture?.restore();for(const stream of routerStreams)stream.destroy();if(harnessUi){router.closeAllConnections();await new Promise(done=>router.close(done));}control.closeAllConnections();remote.closeAllConnections();await Promise.all([new Promise(done=>control.close(done)),new Promise(done=>remote.close(done))]);
const inside=relative(resolve(tmpdir()),resolve(directory));if(inside.startsWith('zelos-advanced-ui-')&&!inside.startsWith('..')&&!isAbsolute(inside))await rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100});
