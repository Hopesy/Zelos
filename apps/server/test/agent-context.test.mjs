import { storage } from '../dist/storage.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { readNativeContext, contextHash } from '../dist/agent-context-native.js';

const usage={input:28000,output:100,cacheRead:0,cacheWrite:0,totalTokens:28100,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
const assistant=text=>({role:'assistant',content:[{type:'text',text}],api:'openai-completions',provider:'zelos',model:'fixture',stopReason:'stop',timestamp:Date.now(),usage});

test('manual compaction uses actual Pi while preserving task authority, cancellation and recovery', {timeout:120000}, async t=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-context-'));
  let behavior='success', requests=[], release=()=>{}, reached=()=>{}, failSummaries=0;
  const remote=createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    requests.push(JSON.parse(raw));
    if (failSummaries > 0) { failSummaries--; res.writeHead(503, {'Content-Type':'application/json'}); res.end(JSON.stringify({error:{message:'temporarily overloaded context-fixture-secret'}})); return; }
    if(behavior==='gate'){reached();await new Promise(done=>release=done);}
    if(behavior==='error'){res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:'Provider refused context-fixture-secret'}}));return;}
    const text=behavior==='agent' ? '已核对保留状态' : '## Goal\n保留约定，继续验证未完成工作。\n\n## Progress\nCOMPRESSED_FIXTURE_SUMMARY\n\ncontext-fixture-secret';
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta:{role:'assistant',content:text},finish_reason:'stop'}],usage:{prompt_tokens:320,completion_tokens:65,total_tokens:385}})}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done=>remote.listen(0,'127.0.0.1',done));
  Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'fixture',AGENT_API_KEY:'context-fixture-secret',AGENT_BASE_URL:`http://127.0.0.1:${remote.address().port}/v1`,AGENT_HEADERS_JSON:'{}',PI_OFFLINE:'1'});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{AgentContext}=await import('../dist/agent-context.js');
  let app=await createApp(true),http=app.getHttpAdapter().getInstance(),db=app.get(Database),context=app.get(AgentContext);
  const api=async(method,path,body,cookie)=>{const response=await http.inject({method,url:'/api'+path,payload:body,headers:cookie?{cookie}:{}});return{status:response.statusCode,data:response.json(),cookie:response.cookies.map(c=>`${c.name}=${c.value}`).join('; ')};};
  const owner=await api('POST','/auth/register',{email:'context@test.example',name:'Context',password:randomUUID()}),other=await api('POST','/auth/register',{email:'other-context@test.example',name:'Other',password:randomUUID()});
  const seeded=async(options={})=>{
    const id=randomUUID(),runtime=storage.session(directory,{id,owner_id:owner.data.id,workspace_id:options.workspaceId});await mkdir(runtime,{recursive:true});
    const manager=SessionManager.create(runtime,runtime);manager.appendModelChange('zelos','fixture');manager.appendThinkingLevelChange('off');
    for(let n=0;n<(options.small?1:9);n++){manager.appendMessage({role:'user',content:`TURN_${n} `+'u'.repeat(options.small?30:8000),timestamp:Date.now()});manager.appendMessage(assistant(`ANSWER_${n} `+'a'.repeat(options.small?30:8000)));}
    const state={runId:randomUUID(),phase:'interrupted',goal:'ORIGINAL_GOAL',request:'CURRENT_REQUIREMENT',steps:[{id:'verify',title:'继续核对',status:'pending'}],tools:1,turns:2,tokens:300,policy:{maxTurns:30,maxTools:60,maxTokens:200000},retryCount:0,compactions:0};
    await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,session_path,agent_state,workspace_id) VALUES($1,$2,'Context fixture','CURRENT_REQUIREMENT','cancelled',$3,$4,$5)",[id,owner.data.id,manager.getSessionFile(),JSON.stringify(state),options.workspaceId||null]);
    await db.query("INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,'user','CURRENT_REQUIREMENT')",[randomUUID(),id]);
    return{id,manager,path:manager.getSessionFile(),state,runtime};
  };
  const detail=async task=>(await api('GET',`/tasks/${task.id}/context`,undefined,owner.cookie)).data;
  const request=async(task,more={})=>({idempotencyKey:randomUUID(),version:(await detail(task)).version,instructions:'保留目标、未完成工作和验证依据',...more});
  const start=(task,body,cookie=owner.cookie)=>api('POST',`/tasks/${task.id}/context/compact`,body,cookie);
  const wait=async (task,until=()=>false)=>{
    for(let n=0;n<1200;n++){
      const row=await db.one('SELECT agent_state FROM tasks WHERE id=$1',[task.id]);
      const op=row.agent_state.contextOperation;
      if(op&&(until(op)||(!['running','cancelling','prepared'].includes(op.status)&&!context.active.has(task.id))))return op;
      await delay(20);
    }
    throw Error('compaction did not settle');
  };
  try{
    await t.test('a same-ID provider change after model resolution is rejected before any summary request',async()=>{
      const task=await seeded(),req=await request(task),before=requests.length,models=context.models,original=models.require;
      let changed=false;models.require=async function(...args){const model=await original.apply(this,args);if(args[4]===task.id&&!changed){changed=true;await db.query('UPDATE tasks SET model=$2,model_provider=$3 WHERE id=$1',[task.id,model.model,'other-provider']);}return model;};
      try{const result=await start(task,req);assert.equal(result.status,409,JSON.stringify(result.data));assert.equal(changed,true);assert.equal(requests.length,before);assert.equal((await db.one('SELECT agent_state FROM tasks WHERE id=$1',[task.id])).agent_state.contextOperation,undefined);}finally{models.require=original;}
    });
    await t.test('idle context follows the current fallback while live runs keep their bound capacity', async () => {
      const task = await seeded();
      const snapshot = { tokens: 28000, estimatedTokens: 28000, contextWindow: 128000, percent: 21.875 };
      await db.query('UPDATE tasks SET agent_state=agent_state || $2::jsonb WHERE id=$1', [task.id, JSON.stringify({ context: snapshot })]);
      const idle = await detail(task);
      assert.equal(idle.model.contextWindow, 1000000);
      assert.equal(idle.context.contextWindow, 1000000);
      assert.equal(idle.context.percent, idle.context.estimatedTokens / 1000000 * 100);
      await db.query("UPDATE tasks SET status='running' WHERE id=$1", [task.id]);
      try {
        const live = await detail(task);
        assert.equal(live.model.contextWindow, 128000);
        assert.equal(live.context.contextWindow, 128000);
        assert.equal(live.context.percent, snapshot.percent);
      } finally {
        await db.query("UPDATE tasks SET status='cancelled' WHERE id=$1", [task.id]);
      }
    });
    await t.test('manual compaction uses the conversation depth and records it in the native branch', async () => {
      const task = await seeded(), before = requests.length;
      const staleTask = await db.one('SELECT * FROM tasks WHERE id=$1', [task.id]);
      assert.equal((await api('PATCH', `/tasks/${task.id}/thinking`, {thinkingLevel:'low'}, owner.cookie)).status, 200);
      await context.start(staleTask, await request(task));
      const operation = await wait(task); assert.equal(operation.status, 'completed', JSON.stringify(operation));
      assert.ok(requests.length > before);
      assert.ok(requests.slice(before).every(request => request.reasoning_effort === 'low'));
      const snapshot = await readNativeContext(task.path,64000);
      assert.equal(snapshot.branch.filter(entry => entry.type === 'thinking_level_change').at(-1).thinkingLevel, 'low');
    });
    await t.test('manual summary retries transient failures and records safe recovery progress', async () => {
      const task = await seeded(), count = requests.length; failSummaries = 1;
      assert.equal((await start(task, await request(task))).status, 201);
      const operation = await wait(task); assert.equal(operation.status, 'completed', JSON.stringify(operation));
      assert.equal(requests.length, count + 2); assert.equal(operation.recovery.status, 'completed'); assert.equal(operation.recovery.attempt, 1);
      const events = await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='context_compaction' ORDER BY id", [task.id]);
      assert.ok(events.some(event => event.data.recovery?.status === 'waiting'));
      assert.ok(events.some(event => event.data.recovery?.status === 'running' && event.data.recovery.attempt === 1));
      assert.doesNotMatch(JSON.stringify(events), /context-fixture-secret/);
    });
    await t.test('cancelling summary retry backoff preserves the original transcript and prevents a late request', async () => {
      const task = await seeded(), before = await readFile(task.path), req = await request(task), count = requests.length; failSummaries = 1;
      assert.equal((await start(task, req)).status, 201);
      // Observe the persisted transition once. Rebuilding the full context twice
      // can consume the retry window before the cancellation request is sent.
      const retry = await wait(task,op=>op.recovery?.status==='waiting');
      assert.equal(retry.recovery?.status, 'waiting');
      assert.equal((await api('POST', `/tasks/${task.id}/context/cancel`, {id:req.idempotencyKey}, owner.cookie)).status, 201);
      const operation = await wait(task); assert.equal(operation.status, 'cancelled'); assert.equal(operation.recovery.status, 'cancelled');
      assert.deepEqual(await readFile(task.path), before); await delay(1200); assert.equal(requests.length, count + 1);
    });
    await t.test('successful summary is native, original history and host facts remain, usage is idempotent',async()=>{
      const task=await seeded(),before=await readFile(task.path),initial=await detail(task);
      assert.equal(initial.canCompact,true);assert.equal(initial.context.tokens,28100);
      await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'tool_receipt',$2),($1,'agent_input',$3)",[task.id,JSON.stringify({key:'write:unconfirmed',name:'write_file',status:'started',runId:task.state.runId}),JSON.stringify({key:randomUUID(),prompt:'PENDING_DO_NOT_LEAK',mode:'followUp'})]);
      const req=await request(task),count=requests.length;
      assert.equal((await start(task,req,other.cookie)).status,404);
      assert.equal((await start(task,{...req,version:'0'.repeat(64)})).status,409);
      const [a,b]=await Promise.all([start(task,req),start(task,req)]);assert.equal(a.status,201,JSON.stringify(a.data));assert.equal(b.status,201,JSON.stringify(b.data));
      const operation=await wait(task);assert.equal(operation.status,'completed',JSON.stringify(operation));assert.match(operation.result.summary,/REDACTED/);assert.doesNotMatch(operation.result.summary,/context-fixture-secret/);
      const after=await readNativeContext(task.path,64000);assert.notEqual(after.version,contextHash(before));assert.equal(after.branch.filter(e=>e.type==='compaction').length,1);assert.equal(after.branch.filter(e=>e.type==='message').length,18);assert.equal(after.context.tokens,null);assert.ok(after.context.estimatedTokens>0);
      const stored=await db.one('SELECT status,agent_state FROM tasks WHERE id=$1',[task.id]);assert.equal(stored.status,'cancelled');for(const key of ['goal','request','steps','tools','turns','tokens'])assert.deepEqual(stored.agent_state[key],task.state[key]);
      const usageRows=await db.rows("SELECT * FROM usage_entries WHERE resource_id=$1 AND kind='tokens'",[task.id]);assert.equal(usageRows.length,1);assert.ok(usageRows[0].output_tokens>0);assert.equal(usageRows[0].model,'fixture');assert.equal(usageRows[0].provider,'openai-completions');
      const observations=await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='model_request' ORDER BY id",[task.id]);
      assert.equal(observations.length,requests.length-count);assert.ok(observations.every(row=>row.data.purpose==='compaction'&&row.data.runId===operation.id));
      assert.ok(operation.measurement.durationMs>0);assert.equal(operation.measurement.tokenSource,'pi-sdk-estimate');
      const countAfter=requests.length;assert.ok(countAfter>count);assert.ok(requests.slice(count).every(item=>!item.tools?.length));assert.doesNotMatch(JSON.stringify(requests.slice(count)),/PENDING_DO_NOT_LEAK/);
      assert.equal((await start(task,req)).status,201);assert.equal(requests.length,countAfter);
      assert.equal((await start(task,{...req,instructions:'different'})).status,409);
      const view=await detail(task);assert.equal(view.canCompact,false);assert.match(view.history[0].summary,/COMPRESSED_FIXTURE_SUMMARY/);assert.doesNotMatch(JSON.stringify(view),/context-fixture-secret/);
      behavior='agent';const resume=await api('POST',`/tasks/${task.id}/resume`,{idempotencyKey:randomUUID()},owner.cookie);assert.equal(resume.status,201);
      for(let n=0;n<1000;n++){const row=await db.one('SELECT status FROM tasks WHERE id=$1',[task.id]);if(!['queued','running'].includes(row.status))break;await delay(20);}
      const nativeRequest=JSON.stringify(requests.at(-1).messages);assert.match(nativeRequest,/ZELOS_TASK_CHECKPOINT/);assert.match(nativeRequest,/write:unconfirmed/);assert.match(nativeRequest,/ORIGINAL_GOAL/);
      const resumed=await db.one('SELECT status FROM tasks WHERE id=$1',[task.id]);assert.notEqual(resumed.status,'completed','summary cannot bypass unresolved effect receipts');behavior='success';
    });
    await t.test('pending model request can be cancelled; other session writers and archive cannot race',async()=>{
      const space=(await api('POST','/workspaces',{name:'Compaction lock'},owner.cookie)).data,task=await seeded({workspaceId:space.id}),before=await readFile(task.path),req=await request(task);
      behavior='gate';const arrived=new Promise(done=>reached=done);assert.equal((await start(task,req)).status,201);await arrived;
      assert.equal((await api('POST',`/tasks/${task.id}/messages`,{prompt:'race'},owner.cookie)).status,409);
      assert.equal((await api('PATCH',`/tasks/${task.id}/thinking`,{thinkingLevel:'max'},owner.cookie)).status,409);
      assert.equal((await api('POST',`/tasks/${task.id}/resume`,{idempotencyKey:randomUUID()},owner.cookie)).status,409);
      const removal=await api('DELETE',`/tasks/${task.id}`,undefined,owner.cookie);assert.equal(removal.status,400,JSON.stringify(removal.data));
      assert.ok(await db.one('SELECT id FROM tasks WHERE id=$1',[task.id]));
      assert.equal((await api('POST',`/tasks/${task.id}/conversation/fork`,{entryId:task.manager.getBranch().find(e=>e.type==='message').id,prompt:'race',idempotencyKey:randomUUID()},owner.cookie)).status,409);
      assert.equal((await start(task,{...req,idempotencyKey:randomUUID()})).status,409);
      assert.equal((await api('POST',`/workspaces/${space.id}/archive`,{version:space.version},owner.cookie)).status,409);
      assert.equal((await api('POST',`/tasks/${task.id}/context/cancel`,{id:req.idempotencyKey},other.cookie)).status,404);
      assert.equal((await api('POST',`/tasks/${task.id}/context/cancel`,{id:req.idempotencyKey},owner.cookie)).status,201);
      const operation=await wait(task);assert.equal(operation.status,'cancelled',JSON.stringify(operation));assert.deepEqual(await readFile(task.path),before);assert.ok(!(await readdir(task.runtime)).some(name=>name.endsWith('.tmp')));release();behavior='success';
    });
    await t.test('provider failure, small sessions and changed source cannot replace original context',async()=>{
      const small=await seeded({small:true}),count=requests.length;assert.equal((await detail(small)).canCompact,false);assert.equal((await start(small,await request(small))).status,400);assert.equal(requests.length,count);
      const task=await seeded(),before=await readFile(task.path);behavior='error';assert.equal((await start(task,await request(task))).status,201);
      const failed=await wait(task);assert.equal(failed.status,'failed');assert.doesNotMatch(failed.error,/context-fixture-secret/);assert.deepEqual(await readFile(task.path),before);
      behavior='gate';const arrived=new Promise(done=>reached=done);assert.equal((await start(task,await request(task))).status,201);await arrived;
      const native=SessionManager.open(task.path);native.appendMessage({role:'user',content:'EXTERNAL_SESSION_CHANGE',timestamp:Date.now()});const changed=await readFile(task.path);
      behavior='success';release();const conflict=await wait(task);assert.equal(conflict.status,'failed');assert.match(conflict.error,/被修改/);assert.deepEqual(await readFile(task.path),changed);
    });
    await t.test('source changed during commit preparation is preserved instead of replaced',async()=>{
      const task=await seeded();let changed;
      const original=context.finish.bind(context);
      context.finish=async(t,op)=>{
        await original(t,op);
        if(t.id===task.id&&op.status==='prepared'){
          const manager=SessionManager.open(task.path);
          manager.appendMessage({role:'user',content:'CHANGED_DURING_PREPARATION',timestamp:Date.now()});
          changed=await readFile(task.path);
        }
      };
      try{
        assert.equal((await start(task,await request(task))).status,201);
        const operation=await wait(task);assert.equal(operation.status,'failed');assert.match(operation.error,/保存时原会话被修改/);
        assert.deepEqual(await readFile(task.path),changed);
      }finally{context.finish=original;}
    });
    await t.test('native commit with lost database acknowledgement is reconciled without a second model call',async()=>{
      const task=await seeded();let injected=false;
      const original=context.finish.bind(context);context.finish=async(t,op)=>{if(t.id===task.id&&op.status==='completed'&&!injected){injected=true;throw Error('injected final acknowledgement failure');}return original(t,op);};
      assert.equal((await start(task,await request(task))).status,201);
      for(let n=0;n<1000;n++){if(injected&&!context.active.has(task.id))break;await delay(20);}assert.ok(injected);context.finish=original;
      const count=requests.length,view=await detail(task);assert.equal(view.operation.status,'completed');assert.equal(requests.length,count);
      assert.equal((await db.rows("SELECT * FROM usage_entries WHERE resource_id=$1 AND kind='tokens'",[task.id])).length,1);
    });
    await t.test('startup recovers an interrupted operation without retrying and preserves paths',async()=>{
      const task=await seeded(),before=await readFile(task.path),req=await request(task);
      const operation={id:req.idempotencyKey,version:req.version,instructionHash:contextHash(req.instructions),usageId:randomUUID(),startedAt:new Date().toISOString(),status:'running',model:'fixture',provider:'openai-completions',contextWindow:64000};
      await db.query("UPDATE tasks SET agent_state=jsonb_set(agent_state,'{contextOperation}',$2::jsonb) WHERE id=$1",[task.id,JSON.stringify(operation)]);
      await writeFile(join(task.runtime,`context-${operation.id}.jsonl.tmp`),before);
      const count=requests.length;await app.close();app=await createApp(true);http=app.getHttpAdapter().getInstance();db=app.get(Database);context=app.get(AgentContext);
      const view=await detail(task);assert.equal(view.operation.status,'interrupted');assert.equal(requests.length,count);assert.deepEqual(await readFile(task.path),before);assert.ok(!(await readdir(task.runtime)).some(name=>name.endsWith('.tmp')));
    });
    await t.test('commit boundary rejects late cancellation; retired quotas do not block compaction and damaged paths fail before requests',async()=>{
      const task=await seeded(),req=await request(task),before=await readFile(task.path);let reachedCommit,releaseCommit;
      const arrived=new Promise(done=>reachedCommit=done),gate=new Promise(done=>releaseCommit=done),original=context.finish.bind(context);
      context.finish=async(t,op)=>{await original(t,op);if(t.id===task.id&&op.status==='prepared'){reachedCommit();await gate;}};
      try{
        assert.equal((await start(task,req)).status,201);await arrived;
        assert.deepEqual(await readFile(task.path),before);
        assert.equal((await api('POST',`/tasks/${task.id}/context/cancel`,{id:req.idempotencyKey},owner.cookie)).status,409);
      }finally{releaseCommit();context.finish=original;}
      assert.equal((await wait(task)).status,'completed');
      const otherTask=await seeded(),otherRequest=await request(otherTask);
      process.env.MONTHLY_TASK_LIMIT='1';try{assert.equal((await start(otherTask,otherRequest)).status,201);assert.equal((await wait(otherTask)).status,'completed');}finally{delete process.env.MONTHLY_TASK_LIMIT;}
      const count=requests.length;
      assert.equal(Number((await db.one("SELECT count(*) AS n FROM usage_entries WHERE kind <> 'tokens'")).n),0);
      await db.query("UPDATE tasks SET status='running' WHERE id=$1",[otherTask.id]);assert.equal((await start(otherTask,{...otherRequest,idempotencyKey:randomUUID()})).status,409);
      await db.query("UPDATE tasks SET status='cancelled',session_path=$2 WHERE id=$1",[otherTask.id,join(directory,'outside.jsonl')]);
      const protectedView=await detail(otherTask);assert.equal(protectedView.canCompact,false);assert.ok(!JSON.stringify(protectedView).includes(directory));
      await db.query('UPDATE tasks SET session_path=$2 WHERE id=$1',[otherTask.id,otherTask.path]);await writeFile(otherTask.path,'{broken-native-record');
      const damaged=await detail(otherTask);assert.equal(damaged.canCompact,false);assert.match(damaged.reason,/损坏/);assert.equal(requests.length,count);
    });
    await t.test('delete rechecks a task resumed after authorization before stopping its workspace',async()=>{
      const {TasksService}=await import('../dist/tasks.js'),{WorkspacesService}=await import('../dist/workspaces.js');
      const service=app.get(TasksService),workspaces=app.get(WorkspacesService),task=await seeded();
      const get=service.get.bind(service),stop=workspaces.stopTask.bind(workspaces);let stopped=false;
      service.get=async(...args)=>{const result=await get(...args);if(args[1]===task.id)await db.query("UPDATE tasks SET status='running' WHERE id=$1",[task.id]);return result;};
      workspaces.stopTask=async()=>{stopped=true;};
      try{assert.equal((await api('DELETE',`/tasks/${task.id}`,undefined,owner.cookie)).status,409);assert.equal(stopped,false);assert.ok(await db.one('SELECT id FROM tasks WHERE id=$1',[task.id]));}
      finally{service.get=get;workspaces.stopTask=stop;await db.query("UPDATE tasks SET status='cancelled' WHERE id=$1",[task.id]);}
    });
  }finally{
    behavior='success';release();await app.close();remote.closeAllConnections();await new Promise(done=>remote.close(done));
    const inside=relative(resolve(tmpdir()),resolve(directory));assert.ok(inside.startsWith('zelos-context-')&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(directory,{recursive:true,force:true});
  }
});
