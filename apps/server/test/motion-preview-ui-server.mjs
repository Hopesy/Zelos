// Real task/SSE/file endpoints with isolated data; no model calls or user files.
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
const directory=await mkdtemp(join(tmpdir(),'zelos-motion-ui-'));
Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'',AGENT_API_KEY:'',WEB_DIST:resolve('../web/dist'),PI_OFFLINE:'1'});
const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{AuthService}=await import('../dist/auth.js'),{FilesService}=await import('../dist/files.js');
const app=await createApp(true),db=app.get(Database),auth=app.get(AuthService),files=app.get(FilesService);
const owner=await auth.register('motion@fixture.test',randomUUID(),'动画验收'),id=randomUUID(),runId=randomUUID(),frameId=randomUUID(),startedAt=Date.now();
const state={runId,startedAt,phase:'running',turns:1,tools:0,tokens:0,retryCount:0,compactions:0,policy:{autoCompact:true,retries:0},steps:[]};
await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,agent_state) VALUES($1,$2,'SVG 动画预览','制作动画页面并检查运行效果。','running',$3)",[id,owner.id,JSON.stringify(state)]);
await db.query("INSERT INTO messages(id,task_id,role,content,created) VALUES($1,$2,'user','制作动画页面并检查运行效果。',$3)",[randomUUID(),id,new Date(startedAt-1000)]);
const event=(type,data)=>db.query('INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)',[id,type,JSON.stringify(data)]);
let thought='这是公开的界面验收示例：检查页面布局和动画是否正常。';
const thinking=(final=false)=>event('message_frame',{id:frameId,runId,startedAt,role:'assistant',final,blocks:[{index:0,type:'thinking',text:thought}]});
await event('execution',state);await thinking();
const root=join(directory,'workspaces',owner.id,id);await mkdir(root,{recursive:true});
let revision=0;
const html=n=>`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>
*{box-sizing:border-box}body{margin:0;padding:30px 20px;font:14px/1.7 system-ui,sans-serif;color:#272727;background:#f5f5f3}h1{font-size:23px;margin:4px 0}small{color:#777}section{padding:18px;margin-top:18px;border-radius:16px;background:#fff;border:1px solid #e9e9e7}svg{display:block;width:100%;height:58px;margin-top:12px}p{margin:0;font-weight:600}.track{stroke:#ededeb;stroke-width:2}.css-ball{animation:travel 1.7s ease-in-out infinite alternate}@keyframes travel{to{transform:translateX(240px)}}button{margin-top:24px;padding:8px 14px;border:0;border-radius:8px;background:#272727;color:#fff}
</style></head><body data-revision="${n}"><small>动画预览 · 版本 ${n}</small><h1>让页面动起来</h1>
<section><p>CSS 动画</p><svg viewBox="0 0 300 58"><path class="track" d="M30 29H270"/><circle class="css-ball" cx="30" cy="29" r="12" fill="#588475"/></svg></section>
<section><p>SVG 原生动画</p><svg viewBox="0 0 300 58"><path class="track" d="M30 29H270"/><circle id="smil-ball" cx="30" cy="29" r="12" fill="#8394b1"><animate attributeName="cx" values="30;270;30" dur="2.3s" repeatCount="indefinite"/></circle></svg></section>
<section><p>JavaScript 动画</p><svg viewBox="0 0 300 58"><path class="track" d="M30 29H270"/><circle id="js-ball" cx="30" cy="29" r="12" fill="#c9a173"/></svg></section>
<button id="toggle">暂停 JavaScript 动画</button>
<script>let moving=true;document.querySelector('#toggle').onclick=()=>{moving=!moving;document.querySelector('#toggle').textContent=moving?'暂停 JavaScript 动画':'继续 JavaScript 动画'};
function tick(t){if(moving)document.querySelector('#js-ball').setAttribute('cx',150+120*Math.sin(t/650));requestAnimationFrame(tick)}requestAnimationFrame(tick);
window.__isolation={};try{parent.document.body.dataset.previewEscaped='true'}catch{window.__isolation.parentBlocked=true}try{localStorage.getItem('zelos-web-v1')}catch{window.__isolation.storageBlocked=true}fetch('/api/motion-probe').then(()=>window.__isolation.fetchBlocked=false).catch(()=>window.__isolation.fetchBlocked=true);
</script></body></html>`;
async function present(){revision++;const content=html(revision);await writeFile(join(root,'motion.html'),content);const file=await files.put(owner.id,'motion.html',Buffer.from(content),{taskId:id,kind:'artifact'});await event('artifact',file);await event('artifact_present',{runId,fileIds:[file.id]});return {revision};}
async function revise(){revision++;await writeFile(join(root,'motion.html'),html(revision));await event('tool_end',{id:'revision-'+revision,runId,name:'workspace_exec',args:{command:'update motion.html'},output:{text:'updated'},durationMs:1});return {revision};}
await app.listen(0,'127.0.0.2');const origin=await app.getUrl();let cookie;
await auth.issue(owner,{setCookie(name,value){cookie=`${name}=${value}; Path=/; HttpOnly; SameSite=Strict`;}});
let stop;const stopped=new Promise(done=>stop=done);
const entry=createServer(async(req,res)=>{try{
 if(req.url==='/__fixture'){res.writeHead(302,{'Set-Cookie':cookie,Location:origin+'/#/task/'+id});res.end();return;}
 if(req.method==='POST'){
  if(req.url==='/__present'){res.end(JSON.stringify(await present()));return;}
  if(req.url==='/__revise'){res.end(JSON.stringify(await revise()));return;}
  if(req.url==='/__think'){thought+='\n\n更新示例：三种动画正在持续运行。';await thinking();res.end('updated');return;}
  if(req.url==='/__finish'){await thinking(true);await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[id]);await event('state',{status:'completed'});res.end('completed');return;}
  if(req.url==='/__stop'){res.end('stopping');stop();return;}
 }
 res.writeHead(404);res.end();
}catch(error){res.writeHead(500);res.end(String(error));}});
await new Promise(done=>entry.listen(0,'127.0.0.2',done));
console.log(JSON.stringify({origin,fixtureUrl:`http://127.0.0.2:${entry.address().port}/__fixture`,controlUrl:`http://127.0.0.2:${entry.address().port}`,directory,pid:process.pid}));
process.on('SIGINT',()=>stop());process.on('SIGTERM',()=>stop());await stopped;await app.close();entry.closeAllConnections();await new Promise(done=>entry.close(done));
const inside=relative(resolve(tmpdir()),resolve(directory));if(inside.startsWith('zelos-motion-ui-')&&!inside.startsWith('..')&&!isAbsolute(inside))await rm(directory,{recursive:true,force:true});
