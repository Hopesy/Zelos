// Isolated UI fixture for inline streaming tools. Uses real persistence/SSE,
// without calling a model, executing a tool or touching the user's account.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
const directory = await mkdtemp(join(tmpdir(), 'zelos-stream-ui-'));
Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_MODEL: '', AGENT_API_KEY: '', AGENT_HEADERS_JSON: '{}', WEB_DIST: resolve('../web/dist'), PI_OFFLINE: '1' });
const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { AuthService } = await import('../dist/auth.js');
const app = await createApp(true), db = app.get(Database), auth = app.get(AuthService);
const owner = await auth.register('stream@zelos.test', randomUUID(), '消息流验收'), id = randomUUID(), runId = randomUUID(), frameId = randomUUID(), startedAt = Date.now();
const state = {runId, startedAt, phase:'running', turns:1, tools:0, tokens:0, retryCount:0, compactions:0, policy:{maxTurns:30,maxTools:60,maxTokens:200000}, steps:[]};
await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,agent_state) VALUES($1,$2,'工具消息流验收','读取项目规范，然后检查构建。','running',$3)",[id,owner.id,JSON.stringify(state)]);
await db.query("INSERT INTO messages(id,task_id,role,content,created) VALUES($1,$2,'user','读取项目规范，然后检查构建。',$3)",[randomUUID(),id,new Date(startedAt-1000)]);
const event = (type,data) => db.query('INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)',[id,type,JSON.stringify(data)]);
const blocks = [{index:0,type:'thinking',text:'这是界面验收用的公开示例：先读取规范，再检查构建。'}];
const frame = (final=false) => event('message_frame',{id:frameId,runId,startedAt,role:'assistant',blocks:[...blocks],final,stopReason:final?'toolUse':undefined});
await event('execution',state); await frame();
let stage=0;
async function advance() {
  stage++;
  if(stage===1){
    await event('tool_start',{runId,id:'plan',name:'update_plan',messageId:frameId,startedAt:Date.now(),args:{steps:[{id:'read',title:'读取项目规范',status:'running'},{id:'build',title:'检查构建',status:'pending'}]}});
    await event('tool_end',{runId,id:'plan',name:'update_plan',error:false,durationMs:5,output:{text:'执行计划已保存'}});
    Object.assign(state,{steps:[{id:'read',title:'读取项目规范',status:'running'},{id:'build',title:'检查构建',status:'pending'}]});
    await event('execution',state);
    blocks.push({index:1,type:'text',text:'先读取项目规范。'},{index:2,type:'toolCall',id:'read',name:'read'});
    await event('tool_prepare',{runId,id:'read',name:'read',messageId:frameId});await frame(true);
    await event('tool_start',{runId,id:'read',name:'read',startedAt:Date.now(),executionTarget:'desktop',args:{path:'AGENTS.md'},input:{text:'{"path":"AGENTS.md"}'}});
    await event('tool_update',{runId,id:'read',output:{text:'正在读取第 1–20 行…'}});
  }else if(stage===2){
    await event('tool_update',{runId,id:'read',output:{text:'已读取第 1–40 行，正在核对项目约定…'}});
  }else if(stage===3){
    await event('tool_end',{runId,id:'read',name:'read',error:false,durationMs:1200,output:{text:'项目规范：中文回复，修改后说明验证依据。'}});
    const nextId=randomUUID();
    await event('message_frame',{id:nextId,runId,startedAt:Date.now(),role:'assistant',final:true,blocks:[{index:0,type:'text',text:'规范已读取，接下来检查构建。'},{index:1,type:'toolCall',id:'build',name:'bash'}]});
    await event('tool_start',{runId,id:'build',name:'bash',messageId:nextId,startedAt:Date.now(),executionTarget:'desktop',args:{command:'npm run build'},input:{text:'{"command":"npm run build"}'}});
    await event('tool_update',{runId,id:'build',output:{text:'Type checking…\nBuilding assets…'}});
  }else if(stage===4){
    await event('tool_end',{runId,id:'build',name:'bash',error:false,durationMs:2100,output:{text:'Build complete. 0 errors.'}});
    const answerId=randomUUID(),text='规范与构建检查已完成。工具调用按发生顺序保留，点击每条调用可以查看参数与输出。';
    await event('message_frame',{id:answerId,runId,startedAt:Date.now(),role:'assistant',final:false,blocks:[{index:0,type:'thinking',text:'根据已完成的工具结果，整理检查结论。'},{index:1,type:'text',text}]});
  }else if(stage===5){
    const latest=await db.one("SELECT data FROM events WHERE task_id=$1 AND type='message_frame' ORDER BY id DESC LIMIT 1",[id]);
    await event('message_frame',{...latest.data,final:true,stopReason:'stop'});
    await db.query("INSERT INTO messages(id,task_id,role,content,created) VALUES($1,$2,'assistant',$3,$4)",[latest.data.id,id,latest.data.blocks.at(-1).text,new Date(latest.data.startedAt)]);
    Object.assign(state,{phase:'verified',outcome:'completed',tools:3,tokens:720,steps:state.steps.map(step=>({...step,status:'completed'})),checks:[{label:'构建检查',passed:true,evidence:'验收示例：0 errors'}]});
    await db.query("UPDATE tasks SET status='completed',agent_state=$2 WHERE id=$1",[id,JSON.stringify(state)]);
    await event('execution',state);await event('state',{status:'completed'});
  }
  return {stage};
}
await app.listen(0,'127.0.0.2');const origin=await app.getUrl();let cookie;
await auth.issue(owner,{setCookie(name,value){cookie=`${name}=${value}; Path=/; HttpOnly; SameSite=Strict`;}});
let stopResolve;const stopping=new Promise(done=>stopResolve=done);
const entry=createServer(async(req,res)=>{
  if(req.url==='/__fixture'){res.writeHead(302,{'Set-Cookie':cookie,Location:`${origin}/#/task/${id}`});res.end();return;}
  if(req.url==='/__advance'&&req.method==='POST'){try{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await advance()));}catch(e){res.writeHead(500);res.end(String(e));}return;}
  if(req.url==='/__stop'&&req.method==='POST'){res.end('Fixture closing');stopResolve();return;}
  res.writeHead(404);res.end();
});
await new Promise(done=>entry.listen(0,'127.0.0.2',done));
console.log(JSON.stringify({origin,fixtureUrl:`http://127.0.0.2:${entry.address().port}/__fixture`,controlUrl:`http://127.0.0.2:${entry.address().port}`,directory,pid:process.pid}));
process.on('SIGINT',()=>stopResolve());process.on('SIGTERM',()=>stopResolve());await stopping;await app.close();entry.closeAllConnections();await new Promise(done=>entry.close(done));
const inside=relative(resolve(tmpdir()),resolve(directory));if(inside.startsWith('zelos-stream-ui-')&&!inside.startsWith('..')&&!isAbsolute(inside))await rm(directory,{recursive:true,force:true});
