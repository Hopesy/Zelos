import { storage } from '../dist/storage.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {SessionManager} from '@earendil-works/pi-coding-agent';
import {PluginProcess} from '../dist/plugin-process.js';
import {maintenanceModelGate} from '../dist/plugin-maintenance.js';

test('custom compaction uses the governed model broker, persists its summary and bills the physical call once',{timeout:60000},async()=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-maintenance-model-'));let requests=0;
 const remote=createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;const input=JSON.parse(raw);requests++;assert.match(JSON.stringify(input),/fixture-flag/);assert.equal(input.user,'payload-callback');
  res.writeHead(200,{'Content-Type':'text/event-stream','set-cookie':'provider-private-cookie'});res.end('data: '+JSON.stringify({id:'summary',object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta:{role:'assistant',content:'CUSTOM_HOST_BILLED_SUMMARY'},finish_reason:'stop'}],usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120}})+'\n\ndata: [DONE]\n\n');});
 await new Promise(resolve=>remote.listen(0,'127.0.0.1',resolve));
 Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'fixture',AGENT_API_KEY:'maintenance-secret',AGENT_BASE_URL:`http://127.0.0.1:${remote.address().port}/v1`,PI_OFFLINE:'1'});
 const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{AgentContext}=await import('../dist/agent-context.js'),{PluginPackages}=await import('../dist/plugin-packages.js');
 const app=await createApp(true),http=app.getHttpAdapter().getInstance(),db=app.get(Database),context=app.get(AgentContext),plugins=app.get(PluginPackages);let worker,cookie='';
 const api=async(method,path,payload)=>{const result=await http.inject({method,url:'/api'+path,payload,headers:{cookie}});assert.ok(result.statusCode<400,result.body);return result;};
 try{
  const user=await api('POST','/auth/register',{email:'maintenance@fixture.test',name:'Maintenance',password:randomUUID()});cookie=user.cookies.map(item=>item.name+'='+item.value).join('; ');const owner=user.json().id;
  await api('POST','/models',{provider:'openai-completions',model:'fixture',baseUrl:process.env.AGENT_BASE_URL,apiKey:'maintenance-secret',options:{harness:{flags:{'compact-style':'fixture-flag'}}}});
  const workspace=(await db.one("SELECT id FROM workspace_catalog WHERE owner_id=$1 AND execution_target='cloud' ORDER BY created LIMIT 1",[owner])).id;
  const taskId=randomUUID(),runtime=storage.session(directory,{id:taskId,owner_id:owner,workspace_id:workspace});await mkdir(runtime,{recursive:true});
  const manager=SessionManager.create(runtime,runtime);manager.appendModelChange('zelos','fixture');
  const usage={input:28000,output:100,cacheRead:0,cacheWrite:0,totalTokens:28100,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
  for(let n=0;n<9;n++){manager.appendMessage({role:'user',content:'User '+n+'x'.repeat(8000),timestamp:Date.now()});manager.appendMessage({role:'assistant',api:'openai-completions',provider:'zelos',model:'fixture',content:[{type:'text',text:'Assistant '+n+'y'.repeat(8000)}],stopReason:'stop',usage,timestamp:Date.now()});}
  await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,session_path,agent_state,workspace_id,permission_mode) VALUES($1,$2,'Fixture','Summarize','completed',$3,'{}',$4,'full')",[taskId,owner,manager.getSessionFile(),workspace]);
  const packageDir=join(directory,'fixture'),pkg=join(packageDir,'package');await mkdir(pkg,{recursive:true});await writeFile(join(packageDir,'settings.json'),JSON.stringify({packages:[pkg]}));await writeFile(join(pkg,'package.json'),JSON.stringify({name:'custom-compaction',version:'1.0.0',type:'module',pi:{extensions:['index.ts']}}));
  await writeFile(join(pkg,'index.ts'),`export default pi=>{pi.registerFlag('compact-style',{type:'string',default:'missing'});pi.on('session_before_compact',async(event,ctx)=>{
   const result=await ctx.modelRegistry.complete(ctx.model,{messages:[{role:'user',content:pi.getFlag('compact-style'),timestamp:Date.now()}]},{signal:event.signal,onPayload:payload=>{payload.user='payload-callback';},onResponse:response=>{if(response.headers['set-cookie']!=='[REDACTED]')throw Error('Private response header leaked');ctx.ui.notify('PROVIDER_RESPONSE_'+response.status);}});
   return {compaction:{summary:result.content.filter(part=>part.type==='text').map(part=>part.text).join(''),firstKeptEntryId:event.preparation.firstKeptEntryId,tokensBefore:event.preparation.tokensBefore,usage:result.usage}};
  });};`);
  plugins.enabled=async()=>[{source:'fixture',revision:'1'}];plugins.prepare=async(_task,_packages,signal,_resourcesOnly,flags)=>{worker=PluginProcess.local(directory);const catalog=await worker.request({type:'load',cwd:directory,packages:[{directory:packageDir}],flags},signal);return {catalog,request:worker.request,release:()=>worker.close()};};
  const detail=(await api('GET',`/tasks/${taskId}/context`)).json();await api('POST',`/tasks/${taskId}/context/compact`,{idempotencyKey:randomUUID(),version:detail.version});
  let operation;for(let i=0;i<1600;i++){operation=(await db.one('SELECT agent_state FROM tasks WHERE id=$1',[taskId])).agent_state.contextOperation;if(operation&&!['running','cancelling','prepared'].includes(operation.status)&&!context.active.has(taskId))break;await delay(20);}
  assert.equal(operation.status,'completed',JSON.stringify(operation));assert.match(operation.result.summary,/CUSTOM_HOST_BILLED_SUMMARY/);assert.equal(requests,1);
  const bills=await db.rows('SELECT * FROM usage_entries WHERE resource_id=$1',[taskId]);assert.equal(bills.length,1);assert.equal(bills[0].purpose,'plugin-model');assert.equal(Number(bills[0].input_tokens),100);
  const receipts=await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='tool_receipt'",[taskId]);assert.deepEqual(receipts.map(row=>row.data.status),['started','succeeded']);
  assert.ok((await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='extension_notice'",[taskId])).some(row=>row.data.message==='PROVIDER_RESPONSE_200'));
 }finally{await app.close();await worker?.close();remote.closeAllConnections();await new Promise(resolve=>remote.close(resolve));await rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});

test('maintenance broker rejects revoked permission and expired operation before invoking a provider',async()=>{
 let invoked=0,status='running',allowed=false;const events=[],model={provider:'p',id:'m'},task={id:'task',owner_id:'owner'};
 const db={one:async sql=>sql.includes('FROM tasks')?{owner_id:'owner',permission_mode:'default',agent_state:{contextOperation:{id:'op',status}}}:{allowed}};
 const tool=maintenanceModelGate(db,task,'op',()=>model,async(type,data)=>events.push({type,data}))({name:'model_complete',execute:async()=>{invoked++;return {content:[]};}});
 await assert.rejects(tool.execute('call',{provider:'p',model:'m'},new AbortController().signal),/允许/);assert.equal(invoked,0);
 allowed=true;await tool.execute('call',{provider:'p',model:'m'},new AbortController().signal);assert.equal(invoked,1);status='completed';await assert.rejects(tool.execute('late',{provider:'p',model:'m'},new AbortController().signal),/失效/);assert.equal(invoked,1);
});
