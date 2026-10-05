// Isolated browser acceptance: real Pi compaction with a loopback summary model.
import { createServer } from 'node:http';
import { mkdtemp,mkdir,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve,relative,isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { SessionManager } from '@earendil-works/pi-coding-agent';
const directory=await mkdtemp(join(tmpdir(),'zelos-context-ui-'));
const model=createServer(async(req,res)=>{
  for await(const _chunk of req){} await delay(30000);
  const content='## 目标\n完善 Zelos 的 Agent 执行体验。\n\n## 已确认\n- 云端运行 Agent 循环，本机执行授权工具。\n- 已实现项目规范、提示模板与补充指令队列。\n\n## 待完成\n继续核对任务计划、已有成果和工具回执，再执行后续步骤。\n\n> 本摘要由隔离验收模型返回，用于检查界面与保存流程。';
  res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'验收模型',choices:[{index:0,delta:{role:'assistant',content},finish_reason:'stop'}],usage:{prompt_tokens:18000,completion_tokens:180,total_tokens:18180}})}\n\ndata: [DONE]\n\n`);
});await new Promise(done=>model.listen(0,'127.0.0.1',done));
Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'验收模型',AGENT_API_KEY:'context-ui-fixture',AGENT_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`,AGENT_HEADERS_JSON:'{}',WEB_DIST:resolve('../web/dist'),PI_OFFLINE:'1'});
const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{AuthService}=await import('../dist/auth.js');
const app=await createApp(true),db=app.get(Database),auth=app.get(AuthService),owner=await auth.register('context-ui@zelos.test',randomUUID(),'上下文验收'),id=randomUUID();
const runtime=join(directory,'runtime',owner.id,id);await mkdir(runtime,{recursive:true});const manager=SessionManager.create(runtime,runtime);manager.appendModelChange('zelos','验收模型');manager.appendThinkingLevelChange('off');
manager.appendMessage({role:'system',content:'Zelos QA context prompt',sections:{skills:'QA skill catalog'.repeat(60)},toolsAdded:[{name:'write_file',description:'Write a file'.repeat(400),parameters:{}},{name:'mcp_call',description:'Call a plugin'.repeat(200),parameters:{}}],timestamp:Date.now()});
const {ModelsService}=await import('../dist/models.js');
await app.get(ModelsService).save(owner.id,{provider:'openai-completions',baseUrl:process.env.AGENT_BASE_URL,apiKey:'context-ui-fixture',model:'deepseek-v4.1-flash',modelIds:['deepseek-v4.1-flash','claude-sonnet-4-5','gpt-5','gemini-2.5-pro','qwen3-coder','local-model','custom-provider/long-model-id-for-overflow-and-keyboard-verification','another-model'],options:{contextWindow:64000,outputLimit:'auto',maxOutputTokens:4096,reasoning:true,vision:true,thinkingLevel:'high'}});
const usage={input:28000,output:100,cacheRead:0,cacheWrite:0,totalTokens:28100,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
for(let n=0;n<9;n++){manager.appendMessage({role:'user',content:`第 ${n+1} 轮任务约定。`+'保留已验证结果和未完成事项。'.repeat(600),timestamp:Date.now()});manager.appendMessage({role:'assistant',content:[{type:'text',text:'这是界面验收用的历史内容。'.repeat(700)}],api:'openai-completions',provider:'zelos',model:'验收模型',stopReason:'stop',timestamp:Date.now(),usage});}
const {projectedContext}=await import('../dist/agent-context-native.js');
const state={runId:randomUUID(),phase:'interrupted',goal:'完善 Agent 上下文控制',steps:[{id:'context',title:'核对项目规范和执行记录',status:'completed',evidence:'已保留来源和工具回执'}],turns:9,tools:0,tokens:28100,retryCount:0,compactions:0,policy:{maxTurns:30,maxTools:60,maxTokens:200000},context:projectedContext(manager.buildSessionProjection(),manager.getBranch(),64000)};
await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,session_path,agent_state) VALUES($1,$2,'Agent 上下文整理','请保留项目约定，继续完善 Agent。','cancelled',$3,$4)",[id,owner.id,manager.getSessionFile(),JSON.stringify(state)]);
await db.query("INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,'user','请保留项目约定，继续完善 Agent。'),($3,$2,'assistant','项目约定和执行记录已保留。可以先整理较早的对话，再继续下一步。')",[randomUUID(),id,randomUUID()]);
await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'execution',$2),($1,'state',$3)",[id,JSON.stringify(state),JSON.stringify({status:'cancelled'})]);
await app.listen(0,'127.0.0.2');const origin=await app.getUrl();let cookie;await auth.issue(owner,{setCookie(name,value){cookie=`${name}=${value}; Path=/; HttpOnly; SameSite=Strict`;}});
let stopResolve;const stopping=new Promise(done=>stopResolve=done);
const entry=createServer((req,res)=>{if(req.url==='/__fixture'){res.writeHead(302,{'Set-Cookie':cookie,Location:`${origin}/#/task/${id}`});res.end();return;}if(req.url==='/__stop'&&req.method==='POST'){res.writeHead(200);res.end('Fixture closing');stopResolve();return;}res.writeHead(404);res.end();});
await new Promise(done=>entry.listen(0,'127.0.0.2',done));
console.log(JSON.stringify({origin,fixtureUrl:`http://127.0.0.2:${entry.address().port}/__fixture`,stopUrl:`http://127.0.0.2:${entry.address().port}/__stop`,directory,pid:process.pid}));
process.on('SIGINT',()=>stopResolve());process.on('SIGTERM',()=>stopResolve());await stopping;await app.close();entry.closeAllConnections();await new Promise(done=>entry.close(done));model.closeAllConnections();await new Promise(done=>model.close(done));
const inside=relative(resolve(tmpdir()),resolve(directory));if(inside.startsWith('zelos-context-ui-')&&!inside.startsWith('..')&&!isAbsolute(inside))await rm(directory,{recursive:true,force:true});
