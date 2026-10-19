// Isolated acceptance fixture: no real account, model service or user files.
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
const directory = await mkdtemp(join(tmpdir(), 'zelos-experience-ui-'));
Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_MODEL: '', AGENT_API_KEY: '', AGENT_HEADERS_JSON: '{}', WEB_DIST: resolve('../web/dist'), PI_OFFLINE: '1' });
const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { AuthService } = await import('../dist/auth.js'), { AgentResources } = await import('../dist/agent-resources.js');
const app = await createApp(true), db = app.get(Database), auth = app.get(AuthService);
const owner = await auth.register('experience@zelos.test', randomUUID(), '体验验收'), id = randomUUID(), runId = randomUUID();
const root = join(directory, 'workspaces', owner.id, id); await mkdir(join(root, '.pi', 'prompts'), { recursive: true });
await writeFile(join(root, 'AGENTS.md'), '# 项目规范\n\n默认中文回复，修改后说明验证依据。');
await writeFile(join(root, '.pi', 'prompts', 'review.md'), '---\ndescription: 检查文件的质量与遗漏\nargument-hint: "<文件名> [重点]"\n---\n请检查 $1，重点关注 ${2:-正确性和完整性}。');
const state = { runId, phase: 'halted', startedAt: Date.now()-10000, tools: 1, turns: 1, tokens: 720, retryCount: 0, compactions: 0, policy: { maxTurns: 30, maxTools: 60, maxTokens: 200000 }, steps: [], summary: '已停止，可在继续前整理待处理要求' };
await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,agent_state) VALUES($1,$2,'项目规范与任务检查','检查工作空间规范与项目说明','cancelled',$3)", [id, owner.id, JSON.stringify(state)]);
const event = (type,data) => db.query('INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)', [id,type,JSON.stringify(data)]);
const messageId = randomUUID(), initial = randomUUID(), timestamp = Date.now()-8000;
await db.query("INSERT INTO messages(id,task_id,role,content,created) VALUES($1,$2,'user','检查工作空间规范与项目说明',$3),($4,$2,'assistant','已读取项目规范，后续修改将遵循该约定。',$5)", [initial,id,new Date(timestamp-1000),messageId,new Date(timestamp+1000)]);
await event('execution',state);
await event('resources_ready',{...(await app.get(AgentResources).snapshot({id,owner_id:owner.id},runId)).metadata,runId});
await event('message_frame',{id:messageId,runId,startedAt:timestamp,role:'assistant',final:true,stopReason:'stop',blocks:[{index:0,type:'thinking',text:'这是用于页面验收的公开内容示例：先读取项目约定，再核对文件；尚未执行的要求保留在输入队列。'},{index:1,type:'text',text:'已读取项目规范，后续修改将遵循该约定。'}]});
await event('assistant',{messageId,text:'已读取项目规范，后续修改将遵循该约定。'});
for (const [index,prompt] of ['整理变更说明，包含验证结果。','补充一份部署说明。'].entries()) {
  const key=randomUUID(),messageId=randomUUID();
  await db.query("INSERT INTO messages(id,task_id,role,content,created) VALUES($1,$2,'user',$3,$4)",[messageId,id,prompt,new Date(timestamp+2000+index)]);
  await event('agent_input',{key,messageId,prompt,mode:'followUp',version:1});
}
await event('state',{status:'cancelled'});
await app.listen(0,'127.0.0.2'); const origin=await app.getUrl();
let cookie; await auth.issue(owner,{setCookie(name,value){cookie=`${name}=${value}; Path=/; HttpOnly; SameSite=Strict`;}});
let stopResolve; const stopping=new Promise(done=>stopResolve=done);
const entry=createServer((req,res)=>{
  if(req.url==='/__fixture'){res.writeHead(302,{'Set-Cookie':cookie,Location:`${origin}/#/task/${id}`});res.end();return;}
  if(req.url==='/__stop' && req.method==='POST'){res.writeHead(200);res.end('Fixture closing');stopResolve();return;}
  res.writeHead(404);res.end();
});
await new Promise(done=>entry.listen(0,'127.0.0.2',done));
console.log(JSON.stringify({origin,fixtureUrl:`http://127.0.0.2:${entry.address().port}/__fixture`,stopUrl:`http://127.0.0.2:${entry.address().port}/__stop`,directory,root,taskId:id,pid:process.pid}));
process.on('SIGINT',()=>stopResolve());process.on('SIGTERM',()=>stopResolve());
await stopping; await app.close();entry.closeAllConnections();await new Promise(done=>entry.close(done));
const inside=relative(resolve(tmpdir()),resolve(directory));if(inside.startsWith('zelos-experience-ui-')&&!inside.startsWith('..')&&!isAbsolute(inside))await rm(directory,{recursive:true,force:true});
