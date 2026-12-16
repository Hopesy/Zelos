import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ClientFactory, JsonRpcTransportFactory } from '@a2a-js/sdk/client';
import { SendMessageRequest, GetTaskRequest, ListTasksRequest, CancelTaskRequest, SubscribeToTaskRequest, TaskState } from '@a2a-js/sdk';

test('A2A official client: durable task adapter, isolation, delivery and authorization', {timeout:120000}, async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-a2a-'));
  Object.assign(process.env,{A2A_INTERNAL_URL:'http://zelos:3100',DATA_DIR:root,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture',AGENT_CONCURRENCY:'2'});
  const {createApp}=await import('../dist/app.js');
  const {AgentService}=await import('../dist/agent.js');
  const {Database}=await import('../dist/database.js');
  const {FilesService}=await import('../dist/files.js');
  let app,base,db,files;const started=[],held=new Map();
  async function startApp(){
    app=await createApp(true);db=app.get(Database);files=app.get(FilesService);
    app.get(AgentService).run=async(task,signal,emit)=>{
      started.push(task);
      if(task.prompt.includes('HOLD'))await new Promise((resolve,reject)=>{
        const abort=()=>{held.delete(task.id);reject(signal.reason||Error('aborted'));};
        held.set(task.id,()=>{signal.removeEventListener('abort',abort);held.delete(task.id);resolve();});
        signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
      });
      if(task.prompt.includes('WAIT_QUESTION')){
        const question={id:'question-'+task.id,title:'请选择柜体',kind:'text',options:['A','B']};
        await db.query('UPDATE tasks SET agent_state=$2 WHERE id=$1',[task.id,JSON.stringify({question})]);
        await emit('question',question);return {outcome:'waiting'};
      }
      if(task.prompt.includes('SCHEMA_'))await files.put(task.owner_id,'structured-result.json',Buffer.from(JSON.stringify({count:task.prompt.includes('SCHEMA_BAD')?'wrong':2})),{taskId:task.id,kind:'artifact'});
      await emit('delta',{text:'识别执行完成'});await emit('assistant',{text:'识别执行完成'});return {outcome:'completed'};
    };
    await app.listen(0,'127.0.0.1');base=await app.getUrl();process.env.A2A_PUBLIC_URL=base;
  }
  await startApp();
  const http=async(method,path,body,headers={})=>{
    const res=await fetch(base+path,{method,headers:{...(body===undefined?{}:{'content-type':'application/json'}),...headers},body:body===undefined?undefined:JSON.stringify(body)});
    return {status:res.status,data:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0]};
  };
  const register=async name=>{const user=await http('POST','/api/auth/register',{name,email:`${name}@test.example`,password:'A2A-test-2026!'});assert.equal(user.status,201,JSON.stringify(user.data));return user;};
  const user=await register('a2a'),other=await register('other');
  const credential=await http('POST','/api/a2a/credentials',{name:'XDTerminal',permissionMode:'full'},{cookie:user.cookie});
  assert.equal(credential.status,201,JSON.stringify(credential.data));const token=credential.data.token;
  const foreign=await http('POST','/api/a2a/credentials',{name:'other'},{cookie:other.cookie});
  const auth=token=>async(url,init={})=>{const headers=new Headers(init.headers);headers.set('Authorization','Bearer '+token);return fetch(url,{...init,headers});};
  const clientFor=token=>new ClientFactory({transports:[new JsonRpcTransportFactory({fetchImpl:auth(token)})]}).createFromUrl(base);
  let client=await clientFor(token),outsider=await clientFor(foreign.data.token);
  const request=(prompt,options={},extra={})=>SendMessageRequest.fromJSON({message:{messageId:randomUUID(),role:'ROLE_USER',parts:[{text:prompt},{data:{type:'zelos.task.v1',...options}}],...extra},configuration:{returnImmediately:true,historyLength:0}});
  const send=async r=>{const value=await client.sendMessage(r);assert.ok(value.id,JSON.stringify(value));return value;};
  const get=(id,c=client)=>c.getTask(GetTaskRequest.fromJSON({id,historyLength:0}));
  const until=async(read,check)=>{for(let i=0;i<300;i++){const value=await read();if(check(value))return value;await delay(25);}throw Error('timeout');};
  const finish=id=>until(()=>get(id),v=>[3,4,5,7].includes(v.status.state));
  let original,upload;
  try{
    await t.test('discovery, scoped credentials and file transport',async()=>{
      const card=await http('GET','/.well-known/agent-card.json');assert.equal(card.data.supportedInterfaces[0].protocolVersion,'1.0');assert.equal(card.data.capabilities.streaming,true);
      assert.equal((await http('POST','/api/a2a',{jsonrpc:'2.0',id:1,method:'ListTasks',params:{}})).status,401);
      assert.equal((await http('GET','/api/models',undefined,{authorization:'Bearer '+token})).status,401);
      const listed=await http('GET','/api/a2a/credentials',undefined,{cookie:user.cookie});assert.ok(!JSON.stringify(listed.data).includes(token));assert.ok(!JSON.stringify(listed.data).includes('token_hash'));
      const form=new FormData();form.append('file',new Blob(['sample drawing evidence']),'sample.txt');
      const res=await fetch(base+'/api/a2a/files',{method:'POST',headers:{authorization:'Bearer '+token},body:form});assert.equal(res.status,201);upload=await res.json();
      assert.equal(await (await auth(token)(upload.url)).text(),'sample drawing evidence');
      assert.equal((await auth(foreign.data.token)(upload.url)).status,404);
      const unsupported=await http('POST','/api/a2a',{jsonrpc:'2.0',id:1,method:'ListTasks',params:{}},{authorization:'Bearer '+token});assert.ok(unsupported.data.error);
    });
    await t.test('atomic idempotency and scene loading contract',async()=>{
      const r=request('SCHEMA_OK',{scene:{id:'drawings'},fileIds:[upload.id],resultSchema:{type:'object',required:['count'],properties:{count:{type:'integer'}},additionalProperties:false}});
      const [a,b]=await Promise.all([send(r),send(r)]);assert.equal(a.id,b.id);original=await finish(a.id);
      assert.equal(original.status.state,TaskState.TASK_STATE_COMPLETED,JSON.stringify(original));
      assert.equal(original.metadata.validation.passed,true);assert.ok(original.artifacts.some(a=>a.artifactId==='structured-result'));
      const run=started.find(t=>t.id===a.id);assert.equal(run.source,'a2a');assert.equal(run.workspace_id,null);assert.equal(run.permission_mode,'full');assert.deepEqual(run.scene_context.requiredSkills,['extract-terminal-strip-drawings']);
      assert.equal(started.filter(t=>t.id===a.id).length,1);
      const server=app.getHttpAdapter().getInstance();
      const inject=(host,url,body)=>server.inject({url,method:body?'POST':'GET',
        headers:{host,authorization:'Bearer '+token,'A2A-Version':'1.0'},payload:body});
      const card=await inject('zelos:3100','/.well-known/agent-card.json');
      assert.equal(card.json().supportedInterfaces[0].url,'http://zelos:3100/api/a2a');
      const rpc={jsonrpc:'2.0',id:1,method:'GetTask',params:{id:a.id,historyLength:0}};
      const [internal,external,unknown]=await Promise.all(['zelos:3100',new URL(base).host,'unconfigured.local'].map(host=>inject(host,'/api/a2a',rpc)));
      for(const [response,origin] of [[internal,'http://zelos:3100'],[external,base],[unknown,base]]){
        const file=response.json().result.artifacts.find(item=>item.artifactId===original.metadata.validation.fileId);
        assert.equal(file.parts[0].url,origin+'/api/a2a/files/'+file.artifactId);
      }
      const mismatch=structuredClone(r);mismatch.message.parts[0].content.value='different';await assert.rejects(()=>send(mismatch),/messageId/);
      await assert.rejects(()=>get(a.id,outsider));
      assert.equal((await http('POST',`/api/tasks/${a.id}/messages`,{prompt:'mutate'},{cookie:user.cookie})).status,409);
    });
    await t.test('malformed contracts and unrelated files never enqueue work',async()=>{
      const count=()=>db.one('SELECT count(*) AS n FROM tasks');const before=await count();
      await assert.rejects(()=>send(request('bad schema',{resultSchema:{$async:true,type:'object'}})),/Schema/);
      await assert.rejects(()=>send(request('external ref',{resultSchema:{$ref:'https://invalid.example/schema.json'}})),/Schema/);
      await assert.rejects(()=>send(request('foreign file',{fileIds:[randomUUID()]})));
      const external=request('external URL');external.message.parts.push({content:{$case:'url',value:'http://127.0.0.1:1/private'},filename:'private',mediaType:'text/plain'});
      await assert.rejects(()=>send(external),/URL/);
      const invalidHistory=request('bad history');invalidHistory.configuration.historyLength=-1;await assert.rejects(()=>send(invalidHistory),/historyLength/);
      assert.equal((await count()).n,before.n);
    });
    await t.test('structured output failure is observable; immutable task refinements',async()=>{
      const bad=await finish((await send(request('SCHEMA_BAD',{resultSchema:{type:'object',properties:{count:{type:'integer'}}}}))).id);
      assert.equal(bad.status.state,TaskState.TASK_STATE_FAILED);assert.match(bad.status.message.parts[0].content.value,/Schema/);
      await assert.rejects(()=>send(request('restart old',{}, {taskId:original.id})),/结束/);
      const next=await send(request('review',{}, {contextId:original.contextId,referenceTaskIds:[original.id]}));assert.notEqual(next.id,original.id);assert.equal(next.contextId,original.contextId);await finish(next.id);
      const unchanged=await get(original.id);assert.deepEqual(unchanged,original);
      await assert.rejects(async()=>{for await(const event of client.resubscribeTask(SubscribeToTaskRequest.fromJSON({id:original.id})))void event;},/GetTask/);
      const list=await client.listTasks(ListTasksRequest.fromJSON({status:'TASK_STATE_FAILED',pageSize:1,historyLength:0}));assert.equal(list.tasks.length,1);assert.equal(list.tasks[0].id,bad.id);
      const page=await client.listTasks(ListTasksRequest.fromJSON({contextId:original.contextId,pageSize:1,historyLength:0}));
      assert.equal(page.totalSize,2);assert.ok(page.nextPageToken);
      const nextPage=await client.listTasks(ListTasksRequest.fromJSON({contextId:original.contextId,pageSize:1,pageToken:page.nextPageToken}));
      assert.notEqual(page.tasks[0].id,nextPage.tasks[0].id);assert.equal(nextPage.nextPageToken,'');
    });
    await t.test('separate tasks run concurrently; cancel and disconnect are independent',async()=>{
      const a=await send(request('HOLD first')),b=await send(request('HOLD second'));
      await until(()=>[held.has(a.id),held.has(b.id)],x=>x.every(Boolean));
      const controller=new AbortController();
      const stream=await auth(token)(base+'/api/a2a',{method:'POST',signal:controller.signal,headers:{'Content-Type':'application/json','A2A-Version':'1.0'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'SubscribeToTask',params:{id:a.id}})});
      assert.match(stream.headers.get('content-type'),/event-stream/);const reader=stream.body.getReader();assert.ok((await reader.read()).value);controller.abort();await reader.cancel().catch(()=>{});
      await delay(50);assert.equal((await get(a.id)).status.state,TaskState.TASK_STATE_WORKING);
      const canceled=await client.cancelTask(CancelTaskRequest.fromJSON({id:a.id}));assert.equal(canceled.status.state,TaskState.TASK_STATE_CANCELED);
      assert.equal((await client.cancelTask(CancelTaskRequest.fromJSON({id:a.id}))).status.state,TaskState.TASK_STATE_CANCELED);
      held.get(b.id)();assert.equal((await finish(b.id)).status.state,TaskState.TASK_STATE_COMPLETED);
    });
    await t.test('one live instance limit applies to observations from all callers', async()=>{
      const runtime=async()=> (await http('GET','/api/a2a/runtime',undefined,{authorization:'Bearer '+token})).data;
      const initial=await runtime();
      const path=join(root,'agent-limits.json');
      // Windows PowerShell 5.1 Set-Content -Encoding UTF8 prefixes the JSON with a BOM.
      await writeFile(path,'\uFEFF'+JSON.stringify({agent:{maxConcurrency:1,maxChildren:0,maxDepth:1}}));
      await until(runtime,r=>r.limit===1&&r.globalLimit===1&&r.maxChildren===0);
      const a=await send(request('HOLD quota A'));
      await until(()=>held.has(a.id),Boolean);
      const b=await send(request('HOLD quota B'));
      const otherTask=await outsider.sendMessage(request('another owner shares the work queue'));
      assert.equal((await get(otherTask.id,outsider)).status.state,TaskState.TASK_STATE_SUBMITTED);
      assert.equal(held.has(b.id),false);
      assert.equal((await runtime()).queued,1);
      await rm(path);
      await until(runtime,r=>r.globalLimit===initial.globalLimit);
      assert.equal((await until(()=>get(otherTask.id,outsider),v=>v.status.state===TaskState.TASK_STATE_COMPLETED)).id,otherTask.id);
      await until(()=>held.has(b.id),Boolean);
      held.get(a.id)();held.get(b.id)();
      await Promise.all([finish(a.id),finish(b.id)]);
    });
    await t.test('official streaming client sees task first and status/artifact updates',async()=>{
      const events=[];const r=request('SCHEMA_OK',{resultSchema:{type:'object'}});
      for await(const event of client.sendMessageStream(r))events.push(event);
      assert.equal(events[0].payload.$case,'task');assert.ok(events.some(e=>e.payload.$case==='artifactUpdate'));
      assert.equal(events.at(-1).payload.value.status.state,TaskState.TASK_STATE_COMPLETED);
      const blocking=request('blocking completion');blocking.configuration.returnImmediately=false;
      assert.equal((await send(blocking)).status.state,TaskState.TASK_STATE_COMPLETED);
    });
    await t.test('revoking an observing credential ends SSE with a protocol error and preserves execution',async()=>{
      const observation=await http('POST','/api/a2a/credentials',{name:'observer'},{cookie:user.cookie});
      const observer=await clientFor(observation.data.token),task=await send(request('HOLD observer'));
      await until(()=>held.has(task.id),Boolean);
      const stream=observer.resubscribeTask(SubscribeToTaskRequest.fromJSON({id:task.id}));assert.equal((await stream.next()).value.payload.$case,'task');
      await http('DELETE','/api/a2a/credentials/'+observation.data.id,undefined,{cookie:user.cookie});
      await assert.rejects(()=>stream.next(),/撤销/);assert.equal((await get(task.id)).status.state,TaskState.TASK_STATE_WORKING);
      held.get(task.id)();await finish(task.id);
    });
    await t.test('input-required can continue with duplicate-safe question response',async()=>{
      const a=await send(request('WAIT_QUESTION'));const waiting=await until(()=>get(a.id),v=>v.status.state===TaskState.TASK_STATE_INPUT_REQUIRED);
      const questionId=waiting.status.message.metadata.question.id;
      const r=request('A',{questionId},{taskId:a.id,contextId:a.contextId});
      await Promise.all([send(r),send(r)]);assert.equal((await finish(a.id)).status.state,TaskState.TASK_STATE_COMPLETED);
      assert.equal(Number((await db.one("SELECT count(*) AS n FROM events WHERE task_id=$1 AND type='question_answer'",[a.id])).n),1);
    });
    await t.test('a temporary result read failure leaves the delivery available for validation on retry',async()=>{
      const task=await send(request('HOLD SCHEMA_OK',{resultSchema:{type:'object'}}));
      await until(()=>held.has(task.id),Boolean);
      held.get(task.id)();
      await until(()=>db.one('SELECT status FROM tasks WHERE id=$1',[task.id]),row=>row.status==='completed');
      const read=files.bytes;
      files.bytes=async()=>{throw Object.assign(Error('temporary file busy'),{code:'EBUSY'});};
      try{await assert.rejects(get(task.id));}finally{files.bytes=read;}
      assert.equal((await db.one('SELECT final_snapshot FROM a2a_tasks WHERE task_id=$1',[task.id])).final_snapshot,null);
      assert.equal((await get(task.id)).status.state,TaskState.TASK_STATE_COMPLETED);
    });
    await t.test('restart preserves tasks, idempotency and credential revocation',async()=>{
      const pending=await send(request('HOLD restart'));await until(()=>held.has(pending.id),Boolean);
      await app.close();await startApp();client=await clientFor(token);
      const interrupted=await get(pending.id);assert.equal(interrupted.status.state,TaskState.TASK_STATE_FAILED);assert.equal(interrupted.metadata.interrupted,true);
      const current=await get(original.id),expected=structuredClone(original);
      const file=expected.artifacts.find(a=>a.artifactId===original.metadata.validation.fileId);
      file.parts[0].content.value=base+'/api/a2a/files/'+file.artifactId;
      assert.deepEqual(current,expected);
      const downloaded=await auth(token)(file.parts[0].content.value);
      assert.deepEqual(await downloaded.json(),{count:2});
      const revoke=await http('DELETE','/api/a2a/credentials/'+credential.data.id,undefined,{cookie:user.cookie});assert.equal(revoke.status,200);
      assert.equal((await auth(token)(base+'/api/a2a',{method:'POST',headers:{'content-type':'application/json','A2A-Version':'1.0'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'GetTask',params:{id:original.id}})})).status,401);
    });
    await t.test('offline backup preserves protocol mappings and revokes service credentials on restore',async()=>{
      await app.close();app=undefined;
      const {createBackup,inspectBackup,restoreBackup}=await import('../dist/backup.js');
      const bytes=await createBackup(root,'','A2A-backup-passphrase-2026'),bundle=await inspectBackup(bytes,'A2A-backup-passphrase-2026');
      assert.ok(bundle.rows.a2a_tasks.some(t=>t.task_id===original.id));assert.ok(bundle.rows.a2a_uploads.some(f=>f.file_id===upload.id));
      const restored=join(root,'restored');process.env.DATA_DIR=restored;
      await restoreBackup(bytes,'A2A-backup-passphrase-2026',restored,'');
      const {Config}=await import('../dist/config.js');const restoredDb=new Database(new Config());await restoredDb.onModuleInit();
      try{
        assert.equal((await restoredDb.one('SELECT final_snapshot FROM a2a_tasks WHERE task_id=$1',[original.id])).final_snapshot.id,original.id);
        assert.equal(Number((await restoredDb.one('SELECT count(*) AS n FROM a2a_credentials WHERE revoked IS NULL')).n),0);
      }finally{await restoredDb.onApplicationShutdown();}
    });
  }finally{for(const release of held.values())release();await app?.close();await rm(root,{recursive:true,force:true});}
});
