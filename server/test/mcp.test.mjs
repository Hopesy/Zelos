import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { respond } from './mcp-fixture.mjs';

test('Official MCP client: actual HTTP, desktop stdio, Pi loop, permissions, isolation and cancellation', { timeout: 150000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zelos-mcp-')), root = join(dir, 'workspace'); await mkdir(root);
  const calls = [], modelRequests = []; let modelServerId, fixtureAuthorization, approvals = 0;
  const mcp = createServer(async (req,res) => {
    if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
    let raw = ''; for await(const chunk of req) raw += chunk;
    fixtureAuthorization = req.headers.authorization;
    try { const input=JSON.parse(raw); calls.push(input); const output=await respond(input); res.writeHead(output ? 200 : 202, {'Content-Type':'application/json'}); res.end(output ? JSON.stringify(output) : ''); }
    catch { res.writeHead(400); res.end(); }
  });
  const model = createServer(async (req,res) => {
    let raw='';for await(const chunk of req) raw+=chunk;const body=JSON.parse(raw);modelRequests.push(body);
    const n=body.messages.flatMap(m=>m.tool_calls||[]).length;
    const steps=[['mcp_list',{}],['mcp_describe',{serverId:modelServerId,tool:'echo'}],['mcp_call',{serverId:modelServerId,tool:'echo',args:{text:'真实 MCP 回执'}}],['finish_task',{outcome:'completed',summary:'MCP 调用完成',checks:[{label:'真实回执',passed:true,evidence:'MCP echo 返回真实 MCP 回执'}]}]];
    const step=steps[n],delta=step?{role:'assistant',tool_calls:[{index:0,id:'mcp-test-'+n,type:'function',function:{name:step[0],arguments:JSON.stringify(step[1])}}]}:{role:'assistant',content:'已收到 MCP 的真实返回结果。'};
    res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:step?'tool_calls':'stop'}]})}\n\ndata: [DONE]\n\n`);
  });
  await Promise.all([new Promise(done=>mcp.listen(0,'127.0.0.1',done)),new Promise(done=>model.listen(0,'127.0.0.1',done))]);
  Object.assign(process.env,{ DATA_DIR:join(dir,'cloud'),DATABASE_URL:'',NODE_ENV:'test',ZELOS_TEST_ALLOW_LOOPBACK:'true',ALLOW_REGISTRATION:'true',AGENT_MODEL:'fixture',AGENT_API_KEY:'model-secret-not-for-mcp',AGENT_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`,PI_OFFLINE:'1' });
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{McpService}=await import('../dist/mcp.js'),{DeviceExecution}=await import('../dist/device-execution.js');
  const app=await createApp(true);await app.listen(0,'127.0.0.1');const server=app.getHttpAdapter().getInstance(),db=app.get(Database),service=app.get(McpService),devices=app.get(DeviceExecution);
  let cookie='',worker,cloud,local,user,workspace,other;
  const api=async(method,path,payload,auth=cookie)=>{const r=await server.inject({method,url:'/api'+path,payload,headers:auth?{cookie:auth}:{}});return {status:r.statusCode,data:r.json(),cookie:r.headers['set-cookie']?.split(';')[0]};};
  const ok=(r,status=200)=>{assert.equal(r.status,status,JSON.stringify(r.data));return r.data;};
  const wait=async predicate=>{for(let i=0;i<800;i++){const result=await predicate();if(result)return result;await delay(40);}throw Error('Timed out');};
  const create=async input=>ok(await api('POST','/mcp',input),201);
  const scan=async row=>ok(await api('POST',`/mcp/${row.id}/probe`,{version:row.version}),201);
  const enable=async row=>ok(await api('PATCH',`/mcp/${row.id}/enabled`,{version:row.version,enabled:true}));
  const config={name:'远程测试',target:'cloud',connection:{transport:'http',url:`http://127.0.0.1:${mcp.address().port}/mcp`,headers:{Authorization:'Bearer mcp-credential-123456'}}};
  const task=()=>({id:randomUUID(),owner_id:user.id,workspace_id:workspace?.id});
  const call=async(row,tool,args={},signal)=>{const context=task();try{return await service.tools(context,'test').find(t=>t.name==='mcp_call').execute(randomUUID(),{serverId:row.id,tool,args},signal,()=>{},{});}finally{await service.finish(context,'test');}};
  try {
    const registered=await api('POST','/auth/register',{email:'mcp@zelos.test',password:'Mcp-test-2026',name:'MCP QA'});user=ok(registered,201);cookie=registered.cookie;
    other=await api('POST','/auth/register',{email:'other-mcp@zelos.test',password:randomUUID(),name:'Other'},'');
    await t.test('authenticated owner-only configuration, strict schemas and encrypted credentials',async()=>{
      assert.equal((await api('GET','/mcp',undefined,'')).status,401);
      assert.equal((await api('POST','/mcp',{...config,connection:{transport:'stdio',command:'node'}})).status,400);
      assert.equal((await api('POST','/mcp',{...config,connection:{...config.connection,headers:{Authorization:'!run-command'}}})).status,400);
      assert.equal((await api('POST','/mcp',{...config,connection:{...config.connection,url:'https://example.com/mcp?token=secret'}})).status,400);
      cloud=await create(config);assert.equal(cloud.enabled,false);assert.equal(JSON.stringify(cloud).includes('mcp-credential'),false);
      assert.equal((await db.one('SELECT connection FROM mcp_servers WHERE id=$1',[cloud.id])).connection.includes('mcp-credential'),false);
      assert.deepEqual(ok(await api('GET','/mcp',undefined,other.cookie)),[]);
      assert.equal((await api('POST',`/mcp/${cloud.id}/probe`,{version:1},other.cookie)).status,404);
      assert.equal((await api('PATCH',`/mcp/${cloud.id}/enabled`,{version:1,enabled:true})).status,400);
    });
    await t.test('HTTP discovery uses official client, sends configured headers and rejects stale versions',async()=>{
      cloud=await scan(cloud);assert.deepEqual(cloud.tools.map(t=>t.name),['echo','slow','failure']);assert.equal(fixtureAuthorization,'Bearer mcp-credential-123456');
      assert.equal((await api('PATCH',`/mcp/${cloud.id}/enabled`,{version:1,enabled:true})).status,409);
      cloud=await enable(cloud);assert.equal(cloud.enabled,true);
      const result=await call(cloud,'echo',{text:'ok'});assert.equal(result.content[0].text,'ok');
      await assert.rejects(call(cloud,'echo',{}),/schema/);
      await assert.rejects(call(cloud,'failure'),/fixture failure/);
      const hidden=await call(cloud,'echo',{text:'mcp-credential-123456'});assert.equal(JSON.stringify(hidden).includes('mcp-credential-123456'),false);
    });
    await t.test('Pi actually discovers, describes and invokes MCP; events carry correct execution target',async()=>{
      modelServerId=cloud.id;const created=ok(await api('POST','/tasks',{prompt:'调用已启用的 MCP echo 验证连接',permissionMode:'full'}),201);
      const done=await wait(async()=>{const row=ok(await api('GET',`/tasks/${created.id}`));return !['queued','running'].includes(row.status)&&row;});
      assert.equal(done.status,'completed',done.error);assert.match(done.output,/真实返回/);
      const events=await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='tool_end'",[created.id]);
      assert.ok(events.some(e=>e.data.name==='mcp_call'&&!e.data.error&&e.data.executionTarget==='cloud'));
      assert.equal(JSON.stringify(modelRequests).includes('mcp-credential-123456'),false);
    });
    await t.test('default task permission pauses before external MCP call',async()=>{
      const count=calls.filter(c=>c.method==='tools/call').length;
      const created=ok(await api('POST','/tasks',{prompt:'默认权限 MCP 调用'}),201);
      const done=await wait(async()=>{const row=ok(await api('GET',`/tasks/${created.id}`));return row.status==='waiting'&&row;});
      assert.equal(done.agent_state.question.tool,'mcp_call');assert.equal(calls.filter(c=>c.method==='tools/call').length,count);
    });
    await t.test('desktop discovery and tool invocation run through actual WebSocket executor without desktop popups',async()=>{
      const device=await devices.register(user.id,{name:'MCP desktop',platform:process.platform});workspace=await devices.bind(user.id,device.id,{id:randomUUID(),name:'本机 MCP'});
      worker=spawn(process.execPath,[fileURLToPath(new URL('../dist/executor/worker.js',import.meta.url))],{windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
      worker.on('message',message=>{if(message.type==='approval'){approvals++;assert.fail('desktop approval must remain in the conversation');}});
      worker.send({type:'start',settings:{origin:await app.getUrl(),token:device.token,stateDir:join(dir,'desktop'),grants:[{id:workspace.id,name:'MCP',root}]}});await wait(()=>devices.online(device.id));
      local=await create({name:'本机测试',target:'desktop',workspaceId:workspace.id,connection:{transport:'stdio',command:process.execPath,args:[fileURLToPath(new URL('./mcp-fixture.mjs',import.meta.url)),'--stdio'],env:{}}});
      local=await enable(await scan(local));assert.equal(approvals,0);
      assert.equal((await call(local,'echo',{text:'本机回执'})).content[0].text,'本机回执');assert.equal(approvals,0);
      assert.equal((await service.available(user.id,null)).some(row=>row.id===local.id),false);
      modelServerId=local.id;const created=ok(await api('POST','/tasks',{prompt:'本机 MCP 实际调用',workspaceId:workspace.id,permissionMode:'full'}),201);
      const done=await wait(async()=>{const row=ok(await api('GET',`/tasks/${created.id}`));return !['queued','running'].includes(row.status)&&row;});assert.equal(done.status,'completed',done.error);
      assert.ok((await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='tool_end'",[created.id])).some(e=>e.data.name==='mcp_call'&&e.data.executionTarget==='desktop'&&!e.data.error));
      const paused=ok(await api('POST','/tasks',{prompt:'本机 MCP 需要许可',workspaceId:workspace.id}),201);
      const waiting=await wait(async()=>{const value=ok(await api('GET',`/tasks/${paused.id}`));return value.status==='waiting'&&value;});
      assert.equal(waiting.agent_state.question.kind,'permission');assert.ok(waiting.agent_state.question.options.includes('总是允许'));
      await api('POST',`/tasks/${paused.id}/cancel`);
    });
    await t.test('repeated local call IDs use durable receipts; revoking a grant cancels pending operations',async()=>{
      const context=task(),tools=service.tools(context,'replay'),tool=tools.find(t=>t.name==='mcp_call'),id=randomUUID(),args={serverId:local.id,tool:'echo',args:{text:'once'}};
      const before=approvals;
      const a=await tool.execute(id,args,undefined,()=>{},{}),b=await tool.execute(id,args,undefined,()=>{},{});
      assert.deepEqual(a,b);assert.equal(approvals,before);
      const stateArgs={serverId:local.id,tool:'echo',args:{text:'__session__'}};
      const first=(await tool.execute(randomUUID(),stateArgs,undefined,()=>{},{})).content[0].text.split(':'),second=(await tool.execute(randomUUID(),stateArgs,undefined,()=>{},{})).content[0].text.split(':');
      assert.equal(first[0],second[0],'successive calls must share the same actual stdio process');assert.equal(Number(second[1]),Number(first[1])+1);
      await service.finish(context,'replay');
      assert.deepEqual(await readdir(join(dir,'desktop/mcp')),[]);
      const pending=call(local,'slow',{});const rejected=assert.rejects(pending,/撤销|不确定|取消/);
      await wait(()=>[...devices.pending.values()].some(item=>item.call.tool==='mcp_request'&&item.call.args.operation.tool==='slow'));
      await devices.revokeWorkspace(user.id,(await devices.target(user.id,workspace.id)).device_id,workspace.id);await rejected;

    });
    await t.test('cancel stops request, removes private runtime directories, and marks uncertain effects',async()=>{
      const controller=new AbortController();const count=calls.filter(c=>c.method==='tools/call'&&c.params.name==='slow').length;
      const pending=call(cloud,'slow',{},controller.signal);const caught=assert.rejects(pending,error=>error.code==='EXECUTION_UNCERTAIN');
      await wait(()=>calls.filter(c=>c.method==='tools/call'&&c.params.name==='slow').length>count);controller.abort();await caught;
      assert.deepEqual(await readdir(join(dir,'cloud/runtime',user.id,'mcp')),[]);
      const changed=ok(await api('PATCH',`/mcp/${cloud.id}/enabled`,{version:cloud.version,enabled:false}));cloud=changed;
      await assert.rejects(call(cloud,'echo',{text:'disabled'}),/未启用/);
      assert.equal((await api('DELETE',`/mcp/${cloud.id}`,{version:cloud.version},other.cookie)).status,404);
      ok(await api('DELETE',`/mcp/${cloud.id}`,{version:cloud.version}));
    });
  } finally {
    if(worker?.connected){const stopped=new Promise(done=>worker.once('exit',done));worker.send({type:'shutdown'});await stopped;}
    await app.close();mcp.closeAllConnections();model.closeAllConnections();await Promise.all([new Promise(done=>mcp.close(done)),new Promise(done=>model.close(done))]);
    if(resolve(dir).startsWith(resolve(tmpdir())+requireSeparator())&&dir.includes('zelos-mcp-'))await rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:200});
  }
});
function requireSeparator(){return process.platform==='win32'?'\\':'/';}

test('MCP credentials containing short values, quotes and escapes cannot corrupt result JSON',async()=>{
  const {redactMcp}=await import('../dist/mcp-schema.js');
  const result=redactMcp({count:1,content:'x"\\y secret 1',array:[1,'1']},{transport:'stdio',command:'node',args:[],env:{NUM:'1',KEY:'x"\\y'}});
  assert.equal(result.count,1);assert.equal(result.array[0],1);assert.equal(result.array[1],'[已隐藏]');assert.equal(result.content,'[已隐藏] secret [已隐藏]');
});

test('short environment values do not corrupt real worker correlation IDs', {timeout:30000},async()=>{
  const {McpRuntime}=await import('../dist/mcp-runtime.js');
  const dir=await mkdtemp(join(tmpdir(),'zelos-mcp-correlation-')),runtime=new McpRuntime();
  try {
    const result=await runtime.request({connection:{transport:'stdio',command:process.execPath,args:[fileURLToPath(new URL('./mcp-fixture.mjs',import.meta.url)),'--stdio'],env:{NUM:'1'}},operation:{action:'call',tool:'echo',args:{text:'value 1'}},stateDir:dir,cloud:false,timeoutMs:5000});
    assert.equal(result.content[0].text,'value [\u5df2\u9690\u85cf]');
    assert.deepEqual(await readdir(join(dir,'mcp')),[]);
  } finally {
    await runtime.close();
    if(resolve(dir).startsWith(resolve(tmpdir())+requireSeparator())&&dir.includes('zelos-mcp-correlation-'))await rm(dir,{recursive:true,force:true});
  }
});

test('cloud MCP cannot connect to loopback outside the explicit test override', {timeout:20000},async()=>{
  const {McpRuntime}=await import('../dist/mcp-runtime.js');const previous=process.env.ZELOS_TEST_ALLOW_LOOPBACK;process.env.ZELOS_TEST_ALLOW_LOOPBACK='false';
  const dir=await mkdtemp(join(tmpdir(),'zelos-mcp-guard-'));let connected=false;
  const server=createServer((req,res)=>{connected=true;res.end();});await new Promise(done=>server.listen(0,'127.0.0.1',done));
  try{await assert.rejects(new McpRuntime().request({connection:{transport:'http',url:`http://127.0.0.1:${server.address().port}/mcp`,headers:{}},operation:{action:'scan'},stateDir:dir,cloud:true,timeoutMs:5000}));assert.equal(connected,false);}
  finally{process.env.ZELOS_TEST_ALLOW_LOOPBACK=previous;await new Promise(done=>server.close(done));if(resolve(dir).startsWith(resolve(tmpdir())+requireSeparator())&&dir.includes('zelos-mcp-guard-'))await rm(dir,{recursive:true,force:true});}
});
