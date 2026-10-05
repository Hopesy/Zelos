// Real resume API and persistence, isolated data, no model or external tool calls.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { ServiceUnavailableException } from '@nestjs/common';
const directory=await mkdtemp(join(tmpdir(),'zelos-resume-ui-'));
Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'',AGENT_API_KEY:'',AGENT_HEADERS_JSON:'{}',WEB_DIST:resolve('../web/dist'),PI_OFFLINE:'1'});
const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{AuthService}=await import('../dist/auth.js'),{TasksService}=await import('../dist/tasks.js'),{ModelsService}=await import('../dist/models.js'),{AgentService}=await import('../dist/agent.js');
const app=await createApp(true),db=app.get(Database),auth=app.get(AuthService),tasks=app.get(TasksService);
const owner=await auth.register('resume-ui@zelos.test',randomUUID(),'继续执行验收');
const ids=[];
for(const failure of ['任务已停止',null]) {
  const id=randomUUID();ids.push(id);
  await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,error) VALUES($1,$2,'停止与继续验收','整理项目资料','cancelled',$3)",[id,owner.id,failure]);
  for(const [role,content] of [['user','整理项目资料'],['assistant','已整理已有材料，接下来继续核对内容。']])await db.query('INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,$3,$4)',[randomUUID(),id,role,content]);
}
app.get(ModelsService).require=async()=>({});
app.get(AgentService).run=async(task,signal,emit)=>{
  const runId=randomUUID(),startedAt=Date.now();
  const state={runId,startedAt,phase:'running',steps:[],turns:1,tools:0,tokens:0};
  await db.query('UPDATE tasks SET agent_state=$2 WHERE id=$1',[task.id,JSON.stringify(state)]);
  await emit('execution',state);
  await emit('message_frame',{id:randomUUID(),runId,startedAt,role:'assistant',final:false,blocks:[{index:0,type:'text',text:'正在从已有进度继续核对。'}]});
  await new Promise(done=>{if(signal.aborted)done();else signal.addEventListener('abort',done,{once:true});});
  throw signal.reason || Error('任务已停止');
};
let failNext=true;const requests=[];
const resume=tasks.resume.bind(tasks);
tasks.resume=async(owner,id,key)=>{requests.push({id,key});await delay(800);if(failNext){failNext=false;throw new ServiceUnavailableException('暂时无法继续，请重试');}return resume(owner,id,key);};
await app.listen(0,'127.0.0.2');const origin=await app.getUrl();let cookie,stop;
await auth.issue(owner,{setCookie(name,value){cookie=`${name}=${value}; Path=/; HttpOnly; SameSite=Strict`;}});
const stopping=new Promise(done=>stop=done);
const entry=createServer(async(req,res)=>{
  if(req.url==='/__fixture'){res.writeHead(302,{'Set-Cookie':cookie,Location:origin+'/#/task/'+ids[0]});res.end();return;}
  if(req.url==='/__state'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({requests,tasks:await db.rows('SELECT id,status,error FROM tasks WHERE owner_id=$1',[owner.id])}));return;}
  if(req.url==='/__stop'&&req.method==='POST'){res.end('closing');stop();return;}
  res.writeHead(404);res.end();
});
await new Promise(done=>entry.listen(0,'127.0.0.2',done));const controlUrl=`http://127.0.0.2:${entry.address().port}`;
console.log(JSON.stringify({origin,fixtureUrl:controlUrl+'/__fixture',controlUrl,ids}));
process.on('SIGINT',stop);process.on('SIGTERM',stop);await stopping;
await app.close();entry.closeAllConnections();await new Promise(done=>entry.close(done));
const inside=relative(resolve(tmpdir()),resolve(directory));if(inside.startsWith('zelos-resume-ui-')&&!inside.startsWith('..')&&!isAbsolute(inside))await rm(directory,{recursive:true,force:true});
