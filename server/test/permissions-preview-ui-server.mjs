// Temporary database and HTML files only; no external model or user data.
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
const directory = await mkdtemp(join(tmpdir(), 'zelos-permission-preview-'));
Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'',AGENT_API_KEY:'',WEB_DIST:resolve('../web/dist'),PI_OFFLINE:'1'});
const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{AuthService}=await import('../dist/auth.js'),{FilesService}=await import('../dist/files.js'),{AgentService}=await import('../dist/agent.js'),{ModelsService}=await import('../dist/models.js'),{AgentExecution}=await import('../dist/agent-execution.js');
const app=await createApp(true),db=app.get(Database),auth=app.get(AuthService),files=app.get(FilesService);
const owner=await auth.register('preview@fixture.test',randomUUID(),'授权和预览验收'),id=randomUUID(),runId=randomUUID(),frameId=randomUUID(),startedAt=Date.now();
const event=(type,data)=>db.query('INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)',[id,type,JSON.stringify(data)]);
await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES($1,$2,'连续修改网页','逐轮修改同一个 HTML，并执行检查。','waiting')",[id,owner.id]);
await db.query("INSERT INTO messages(id,task_id,role,content,created) VALUES($1,$2,'user','逐轮修改同一个 HTML，并执行检查。',$3)",[randomUUID(),id,new Date(startedAt-1000)]);
await event('state',{status:'queued'});
const root=join(directory,'workspaces',owner.id,id);await mkdir(root,{recursive:true});
const html=n=>`<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/assets/base.css"><script type="module" src="/app.js"></script></head><body><h1>Preview revision ${n}</h1><p id="script-status">Loading script</p><label>作品名称<input id="name" name="name" value="Initial"></label><a href="second.html">Second page</a><div style="height:2200px">Same index.html, updated automatically.</div></body></html>`;
await mkdir(join(root,'assets'),{recursive:true});
await writeFile(join(root,'assets/base.css'),'body{font-family:system-ui;padding:30px;background:#edf4ff;color:rgb(25,56,86)}');
await writeFile(join(root,'app.js'),'document.querySelector("#script-status").textContent="External JS loaded";document.body.dataset.loaded="yes";');
await writeFile(join(root,'second.html'),html('second'));
await writeFile(join(root,'index.html'),html(1));
const initial=await files.put(owner.id,'index.html',Buffer.from(html(1)),{taskId:id,kind:'artifact'});await event('artifact',initial);
const second=await files.put(owner.id,'second.html',Buffer.from(html('second')),{taskId:id,kind:'artifact'});await event('artifact',second);
let effects=0,revision=1;
let finishRun=()=>{};
const definition={name:'workspace_exec',label:'执行检查',description:'fixture',parameters:{},execute:async()=>{effects++;return {content:[{type:'text',text:'fixture check passed'}],details:{}};}};
const args={command:'node --check index.js'};
const execution=new AgentExecution(db,{id,owner_id:owner.id,permission_mode:'default'},{autoCompact:true,retries:0},event,()=>{});
Object.assign(execution.state,{runId,startedAt});
await event('message_frame',{id:frameId,runId,startedAt,role:'assistant',final:true,blocks:[{index:0,type:'text',text:'页面已经生成，接下来执行检查。\n\n'+Array.from({length:16},(_,i)=>`检查说明 ${i+1}：保留正在阅读的内容位置，授权后继续执行。`).join('\n\n')},{index:1,type:'toolCall',id:'check',name:'workspace_exec',arguments:args}]});
await event('tool_start',{id:'check',runId,messageId:frameId,name:'workspace_exec',args,input:{text:JSON.stringify(args)},startedAt});
await execution.wrap(definition).execute('check',args);
await event('tool_end',{id:'check',runId,name:'workspace_exec',output:{text:'Waiting for permission'},durationMs:1});
await event('state',{status:'waiting'});
app.get(ModelsService).require=async()=>({});
app.get(AgentService).run=async(task,signal,emit)=>{
  const runFinished=new Promise(done=>finishRun=done);
  const run=new AgentExecution(db,task,{autoCompact:true,retries:0},emit,()=>{});
  const messageId=randomUUID(),callId=randomUUID();
  const frame={id:messageId,runId:run.state.runId,startedAt:Date.now(),role:'assistant',final:false,blocks:[{index:0,type:'text',text:'已获得许可，继续执行检查。'},{index:1,type:'toolCall',id:callId,name:'workspace_exec',arguments:args}]};
  await emit('message_frame',frame);
  await emit('tool_start',{id:callId,runId:run.state.runId,messageId,name:'workspace_exec',args,input:{text:JSON.stringify(args)},startedAt:Date.now()});
  await run.wrap(definition).execute(callId,args,signal);
  await emit('tool_end',{id:callId,runId:run.state.runId,name:'workspace_exec',output:{text:'fixture check passed'},durationMs:1});
  run.state.phase='running';await run.save();
  signal.addEventListener('abort',()=>finishRun(),{once:true});
  await runFinished;
  await emit('message_frame',{...frame,final:true});
  const answerId=randomUUID();
  await emit('message_frame',{id:answerId,runId:run.state.runId,startedAt:Date.now(),role:'assistant',final:true,stopReason:'stop',blocks:[{index:0,type:'text',text:'检查完成，网站已交付。'}]});
  await emit('assistant',{messageId:answerId,text:'检查完成，网站已交付。'});
  Object.assign(run.state,{phase:'completed',outcome:'completed',summary:'检查完成'});await run.save();return run.state;
};
await app.listen(0,'127.0.0.2');const origin=await app.getUrl();let cookie;
await auth.issue(owner,{setCookie(name,value){cookie=`${name}=${value}; Path=/; HttpOnly; SameSite=Strict`;}});
let stop;const stopped=new Promise(done=>stop=done);
const entry=createServer(async(req,res)=>{
  try {
    if(req.url==='/__fixture'){res.writeHead(302,{'Set-Cookie':cookie,Location:`${origin}/#/task/${id}`});res.end();return;}
    if(req.url==='/__advance'&&req.method==='POST'){
      revision++;await writeFile(join(root,'index.html'),html(revision));
      // Command-only edit: deliberately no artifact or presentation event.
      await event('tool_end',{id:'edit-'+revision,runId,name:'workspace_exec',args:{command:'update index.html'},output:{text:'updated'},durationMs:1});
      res.end(JSON.stringify({revision}));return;
    }
    if(req.url==='/__css'&&req.method==='POST'){
      await writeFile(join(root,'assets/base.css'),'body{font-family:system-ui;padding:30px;background:#edf4ff;color:rgb(153,25,51)}');
      await event('tool_end',{id:'css-'+Date.now(),runId,name:'workspace_exec',output:{text:'CSS updated'},durationMs:1});
      res.end('updated');return;
    }
    if(req.url==='/__state'){res.end(JSON.stringify({effects,revision,permissions:await db.rows('SELECT name,digest,allowed FROM task_tool_permissions WHERE task_id=$1',[id])}));return;}
    if(req.url==='/__finish'&&req.method==='POST'){finishRun();res.end('finished');return;}
    if(req.url==='/__stop'&&req.method==='POST'){finishRun();res.end('stopping');stop();return;}
    res.writeHead(404);res.end();
  }catch(error){res.writeHead(500);res.end(String(error));}
});
await new Promise(done=>entry.listen(0,'127.0.0.2',done));
console.log(JSON.stringify({origin,fixtureUrl:`http://127.0.0.2:${entry.address().port}/__fixture`,controlUrl:`http://127.0.0.2:${entry.address().port}`,directory,pid:process.pid}));
process.on('SIGINT',()=>stop());process.on('SIGTERM',()=>stop());await stopped;await app.close();entry.closeAllConnections();await new Promise(done=>entry.close(done));
const inside=relative(resolve(tmpdir()),resolve(directory));if(inside.startsWith('zelos-permission-preview-')&&!inside.startsWith('..')&&!isAbsolute(inside))await rm(directory,{recursive:true,force:true});
