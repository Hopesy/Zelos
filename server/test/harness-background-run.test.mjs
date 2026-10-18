import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {PluginProcess} from '../dist/plugin-process.js';
import {enqueueExtensionInput} from '../dist/extension-inputs.js';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';

test('an idle plugin timer starts a new governed run with transcript, UI and usage; logout prevents new inputs',{timeout:60000},async()=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-background-run-')),requests=[];
 const remote=createServer(async(req,res)=>{let raw='';for await(const data of req)raw+=data;const input=JSON.parse(raw);if(answerTitleRequest(input,res))return;requests.push(input);res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta:{role:'assistant',content:'REPLY_'+requests.length},finish_reason:'stop'}],usage:{prompt_tokens:11,completion_tokens:3,total_tokens:14}})+'\n\ndata: [DONE]\n\n');});await new Promise(resolve=>remote.listen(0,'127.0.0.1',resolve));
 Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture-key',AGENT_BASE_URL:`http://127.0.0.1:${remote.address().port}/v1`});
 const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{PluginPackages}=await import('../dist/plugin-packages.js'),{AgentService}=await import('../dist/agent.js');const app=await createApp(true),http=app.getHttpAdapter().getInstance(),db=app.get(Database),plugins=app.get(PluginPackages);let cookie,worker,catalog;
 const api=async(method,path,payload)=>{const result=await http.inject({method,url:'/api'+path,payload,headers:cookie?{cookie}:{}});assert.ok(result.statusCode<400,result.body);return result;};
 try{
  const registered=await api('POST','/auth/register',{email:'background@fixture.test',name:'Background',password:randomUUID()});cookie=registered.cookies.map(item=>item.name+'='+item.value).join('; ');const owner=registered.json().id;
  const pkg=join(directory,'fixture','package'),install=join(directory,'fixture');await mkdir(pkg,{recursive:true});await writeFile(join(install,'settings.json'),JSON.stringify({packages:[pkg]}));await writeFile(join(pkg,'package.json'),JSON.stringify({name:'background',version:'1.0.0',type:'module',pi:{extensions:['index.ts']}}));
  await writeFile(join(pkg,'index.ts'),`export default pi=>{let sent=false;pi.on('agent_end',()=>{if(sent)return;sent=true;setTimeout(()=>{void pi.sendUserMessage('TIMER_SECOND_INPUT').catch(error=>pi.events.emit('timer-failed',{message:error.message}));},500);});};`);
  plugins.enabled=async()=>[{source:'fixture',revision:'1'}];plugins.prepare=async()=>{
   if(!worker){worker=PluginProcess.local(directory);catalog=await worker.request({type:'load',cwd:directory,packages:[{directory:install}]});}
   return {catalog,signature:'background-fixture',request:worker.request,commit(){},release:async()=>{}};
  };
  const task=(await api('POST','/tasks',{prompt:'FIRST_INPUT',permissionMode:'full'})).json();let row;
  for(let n=0;n<1500;n++){row=await db.one('SELECT * FROM tasks WHERE id=$1',[task.id]);if(requests.length===2&&row.status==='completed')break;await delay(20);}
  assert.equal(requests.length,2,JSON.stringify({status:row.status,error:row.error}));assert.equal(row.status,'completed',row.error);assert.match(JSON.stringify(requests[1]),/TIMER_SECOND_INPUT/);
  const events=await db.rows('SELECT type,data FROM events WHERE task_id=$1 ORDER BY id',[task.id]);const runs=new Set(events.filter(event=>event.type==='execution').map(event=>event.data.runId));assert.equal(runs.size,2);
  assert.equal((await db.rows("SELECT id FROM usage_entries WHERE resource_id=$1 AND purpose<>'session_title'",[task.id])).length,2);
  const transcript=await readFile(row.session_path,'utf8');assert.match(transcript,/TIMER_SECOND_INPUT/);assert.match(transcript,/REPLY_2/);
  assert.ok(events.some(event=>event.type==='agent_input'&&event.data.source==='extension'));assert.ok(events.some(event=>event.type==='assistant'&&event.data.text==='REPLY_2'));
  await db.query("UPDATE tasks SET resource_refresh='{\"status\":\"running\"}' WHERE id=$1",[task.id]);await assert.rejects(enqueueExtensionInput(db,owner,task.id,{kind:'user',content:'must reject'}),/刷新/);await db.query("UPDATE tasks SET resource_refresh='{}' WHERE id=$1",[task.id]);
  await api('POST','/auth/logout',{});assert.equal(app.get(AgentService).runtimeDiagnostics(task.id).state,'dormant');await assert.rejects(enqueueExtensionInput(db,owner,task.id,{kind:'user',content:'after logout'}),/退出|过期/);assert.equal(requests.length,2);
 }finally{await app.close();await worker?.close();remote.closeAllConnections();await new Promise(resolve=>remote.close(resolve));await rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
