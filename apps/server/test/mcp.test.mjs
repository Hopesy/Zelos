import test from 'node:test';
import { storage } from '../dist/storage.js';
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
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';

test('Official MCP client: actual HTTP, desktop stdio, Pi loop, permissions, isolation and cancellation', { timeout: 150000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zelos-mcp-')), root = join(dir, 'workspace'); await mkdir(root);
  const calls = [], modelRequests = []; let modelServerId, fixtureAuthorization, approvals = 0, modelCodemode = false, modelResources = false, modelLarge = false;
  const mcp = createServer(async (req,res) => {
    if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
    let raw = ''; for await(const chunk of req) raw += chunk;
    fixtureAuthorization = req.headers.authorization;
    try { const input=JSON.parse(raw); calls.push(input); const output=await respond(input); res.writeHead(output ? 200 : 202, {'Content-Type':'application/json'}); res.end(output ? JSON.stringify(output) : ''); }
    catch { res.writeHead(400); res.end(); }
  });
  const model = createServer(async (req,res) => {
    let raw='';for await(const chunk of req) raw+=chunk;const body=JSON.parse(raw);if(answerTitleRequest(body,res))return;modelRequests.push(body);
    const n=body.messages.flatMap(m=>m.tool_calls||[]).length;
    const nativeName=`mcp__z_${modelServerId?.replaceAll('-','')}__echo`;
    const resourceServer=`z_${modelServerId?.replaceAll('-','')}`;
    const steps=modelResources ? [['tool_search',{query:'list_mcp_resources list_mcp_resource_templates read_mcp_resource',limit:8}],
      ['list_mcp_resources',{server:resourceServer}],['list_mcp_resource_templates',{}],
      ['read_mcp_resource',{server:resourceServer,uri:'fixture://files/report.txt'}],['read_mcp_resource',{server:resourceServer,uri:'fixture://files/report.bin'}]]
      : [['tool_search',{query:'echo failure',limit:8}],modelCodemode ? ['codemode',{code:modelLarge?`const result = await tools.${nativeName}({text:'__large__'}); const failure=await tools.${nativeName.replace(/__echo$/,'__failure')}({}); text({textLength:result.content[0].text.length,structuredLength:result.structuredContent.value.length,isError:failure.isError});`:`const result = await tools.${nativeName}({text:'真实 MCP 回执'}); text(result.content);`}] : [nativeName,{text:'真实 MCP 回执'}],['finish_task',{outcome:'completed',summary:'MCP 调用完成',checks:[{label:'真实回执',passed:true,evidence:'MCP echo 返回真实 MCP 回执'}]}]];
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
      assert.equal((await api('POST','/mcp',{...config,connection:{transport:'stdio',command:''}})).status,400);
      assert.equal((await api('POST','/mcp',{...config,connection:{...config.connection,headers:{Authorization:'!run-command'}}})).status,400);
      assert.equal((await api('POST','/mcp',{...config,connection:{...config.connection,url:'https://example.com/mcp?token=secret'}})).status,400);
      cloud=await create(config);assert.equal(cloud.enabled,false);assert.equal(JSON.stringify(cloud).includes('mcp-credential'),false);
      assert.equal((await db.one('SELECT connection FROM mcp_servers WHERE id=$1',[cloud.id])).connection.includes('mcp-credential'),false);
      const others = ok(await api('GET','/mcp',undefined,other.cookie));
      assert.deepEqual(others.map(row => row.name), ['PDF 文档', 'CAD 图纸']);
      assert.ok(others.every(row => row.enabled && row.id !== cloud.id));
      assert.equal((await api('POST',`/mcp/${cloud.id}/probe`,{version:1},other.cookie)).status,404);
      assert.equal((await api('PATCH',`/mcp/${cloud.id}/enabled`,{version:1,enabled:true})).status,400);
    });
    await t.test('HTTP discovery uses official client, sends configured headers and rejects stale versions',async()=>{
      cloud=await scan(cloud);assert.deepEqual(cloud.tools.map(t=>t.name),['echo','slow','failure']);assert.equal(fixtureAuthorization,'Bearer mcp-credential-123456');
      assert.equal((await api('PATCH',`/mcp/${cloud.id}/enabled`,{version:1,enabled:true})).status,409);
      cloud=await enable(cloud);assert.equal(cloud.enabled,true);
      const result=await call(cloud,'echo',{text:'ok'});assert.equal(result.content[0].text,'ok');
      const count=calls.filter(value=>value.method==='tools/call').length;
      const stale=service.tools(task(),'stale',undefined,new Map([[cloud.id,cloud.version-1]])).find(tool=>tool.name==='mcp_call');
      await assert.rejects(stale.execute(randomUUID(),{serverId:cloud.id,tool:'echo',args:{text:'must not execute'}},undefined,()=>{},{}),/配置已变化/);
      assert.equal(calls.filter(value=>value.method==='tools/call').length,count,'a catalog from a previous configuration must never execute');
      await assert.rejects(call(cloud,'echo',{}),/schema/);
      const failure=await call(cloud,'failure');assert.equal(failure.isError,true);assert.match(failure.content[0].text,/fixture failure/);assert.equal(failure.details.mcpResult.isError,true);
      const hidden=await call(cloud,'echo',{text:'mcp-credential-123456'});assert.equal(JSON.stringify(hidden).includes('mcp-credential-123456'),false);
    });
    await t.test('Pi actually discovers, describes and invokes MCP; events carry correct execution target',async()=>{
      modelServerId=cloud.id;const created=ok(await api('POST','/tasks',{prompt:'调用已启用的 MCP echo 验证连接',permissionMode:'full'}),201);
      const done=await wait(async()=>{const row=ok(await api('GET',`/tasks/${created.id}`));return !['queued','running'].includes(row.status)&&row;});
      assert.equal(done.status,'completed',done.error);assert.match(done.output,/真实返回/);
      const events=await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='tool_end'",[created.id]);
      assert.ok(events.some(e=>e.data.name.startsWith('mcp__')&&!e.data.error&&e.data.executionTarget==='cloud'));
      assert.ok(modelRequests.some(request=>request.tools?.some(tool=>tool.function.name==='tool_search')&&!request.tools?.some(tool=>tool.function.name.startsWith('mcp__'))));
      assert.ok(modelRequests.some(request=>request.tools?.some(tool=>tool.function.name.startsWith('mcp__')&&tool.function.parameters.properties.text)));
      assert.equal(JSON.stringify(modelRequests).includes('mcp-credential-123456'),false);
    });
    await t.test('default task permission pauses before external MCP call',async()=>{
      const count=calls.filter(c=>c.method==='tools/call').length;
      const created=ok(await api('POST','/tasks',{prompt:'默认权限 MCP 调用',permissionMode:'default'}),201);
      const done=await wait(async()=>{const row=ok(await api('GET',`/tasks/${created.id}`));return row.agent_state?.question?.kind==='permission'&&row;});
      assert.equal(done.agent_state.question.tool,'mcp_call');assert.equal(calls.filter(c=>c.method==='tools/call').length,count);
      assert.equal(done.status,'running');
      await api('POST',`/tasks/${created.id}/cancel`);
      await wait(async()=>ok(await api('GET',`/tasks/${created.id}`)).status==='cancelled');
    });
    await t.test('native resource definitions execute through HTTP, preserve paging and templates, and save owned binary files',async()=>{
      assert.ok(cloud.capabilities.resources);
      const context=task();
      try {
        const page=await service.resource(context,'resources',cloud.id,cloud.version,{action:'resources'});
        assert.equal(page.nextCursor,'next');
        assert.equal((await service.resource(context,'resources',cloud.id,cloud.version,{action:'resources',cursor:page.nextCursor})).resources[0].name,'report.bin');
        await assert.rejects(service.resource({...context,owner_id:other.data.id},'resources',cloud.id,cloud.version,{action:'resources'}),/不属于/);
        await assert.rejects(service.resource(context,'resources',cloud.id,cloud.version-1,{action:'resources'}),/配置已变化/);
        const count=calls.filter(c=>c.method==='resources/read'&&c.params.uri==='fixture://slow').length,controller=new AbortController();
        const pending=service.resource(context,'resources',cloud.id,cloud.version,{action:'read_resource',uri:'fixture://slow'},controller.signal);
        const stopped=assert.rejects(pending,error=>error.code==='MCP_ERROR');
        await wait(()=>calls.filter(c=>c.method==='resources/read'&&c.params.uri==='fixture://slow').length>count);
        controller.abort();await stopped;
        assert.equal((await service.resource(context,'resources',cloud.id,cloud.version,{action:'read_resource',uri:'fixture://files/report.txt'})).contents[0].text,'MCP 资源正文');
      } finally { await service.finish(context); }
      modelResources=true;
      try {
        const created=ok(await api('POST','/tasks',{prompt:'读取 MCP 资源和模板',permissionMode:'full'}),201);
        const done=await wait(async()=>{const row=ok(await api('GET',`/tasks/${created.id}`));return !['queued','running'].includes(row.status)&&row;});
        assert.equal(done.status,'completed',done.error);
        for(const name of ['list_mcp_resources','list_mcp_resource_templates','read_mcp_resource'])
          assert.ok(done.events.some(e=>e.type==='tool_end'&&e.data.name===name&&!e.data.error),JSON.stringify(done.events.filter(e=>e.type==='tool_end')));
        const file=done.files.find(f=>f.name==='report.bin'); assert.ok(file);
        const stored=await db.one('SELECT path FROM files WHERE id=$1',[file.id]);
        assert.equal(await readFile(stored.path,'utf8'),'MCP binary resource');
        assert.equal((await api('GET',`/files/${file.id}/download`,undefined,other.cookie)).status,404);
        const fetched=await server.inject({method:'GET',url:`/api/files/${file.id}/download`,headers:{cookie}});
        assert.equal(fetched.statusCode,200);assert.equal(fetched.body,'MCP binary resource');
        assert.equal(JSON.stringify(done.events).includes(Buffer.from('MCP binary resource').toString('base64')),false,'binary data does not enter execution diagnostics');
        assert.ok(modelRequests.some(r=>JSON.stringify(r.messages).includes('MCP 资源正文')));
        assert.ok(modelRequests.some(r=>JSON.stringify(r.messages).includes(`/api/files/${file.id}/download`)));
      } finally { modelResources=false; }
    });
    await t.test('resource reads wait for inline approval and support conversation-scoped always allow',async()=>{
      modelResources=true;
      try {
        const count=calls.filter(c=>c.method.startsWith('resources/')).length;
        const created=ok(await api('POST','/tasks',{prompt:'经授权后读取 MCP 资源',permissionMode:'default'}),201);
        let row=await wait(async()=>{const row=ok(await api('GET',`/tasks/${created.id}`));return row.agent_state?.question?.kind==='permission'&&row;});
        assert.equal(row.agent_state.question.tool,'list_mcp_resources');
        assert.equal(calls.filter(c=>c.method.startsWith('resources/')).length,count,'native discovery cannot bypass permission');
        const seen=new Set();
        const done=await wait(async()=>{
          row=ok(await api('GET',`/tasks/${created.id}`));
          const q=row.agent_state?.question;
          if(q?.kind==='permission'&&!seen.has(q.id)) {seen.add(q.id);ok(await api('POST',`/tasks/${created.id}/answer`,{questionId:q.id,answer:'总是允许'}),201);}
          return !['queued','running'].includes(row.status)&&row;
        });
        assert.equal(done.status,'completed',done.error);
        assert.equal(seen.size,3,'the second resource read shares the first read permission');
      } finally { modelResources=false; }
    });
    await t.test('native codemode calls the actual HTTP MCP server through the guarded child pipeline',async()=>{
      modelCodemode=true;
      const created=ok(await api('POST','/tasks',{prompt:'组合调用 MCP echo',permissionMode:'full'}),201);
      const done=await wait(async()=>{const row=ok(await api('GET',`/tasks/${created.id}`));return !['queued','running'].includes(row.status)&&row;});
      assert.equal(done.status,'completed',done.error);
      const events=await db.rows("SELECT type,data FROM events WHERE task_id=$1 ORDER BY id",[created.id]);
      assert.ok(events.some(e=>e.type==='tool_start'&&e.data.parentToolCallId&&e.data.executionTarget==='cloud'));
      assert.ok(events.some(e=>e.type==='tool_end'&&e.data.name==='codemode'&&!e.data.error&&e.data.output.text.includes('真实 MCP 回执')));
    });
    await t.test('codemode receives complete MCP data and domain errors; truncated output remains downloadable',async()=>{
      modelCodemode=true;modelLarge=true;
      try{
        const created=ok(await api('POST','/tasks',{prompt:'MCP raw result parity',permissionMode:'full'}),201);
        const done=await wait(async()=>{const row=ok(await api('GET',`/tasks/${created.id}`));return !['queued','running'].includes(row.status)&&row;});assert.equal(done.status,'completed',done.error);
        const events=await db.rows("SELECT type,data FROM events WHERE task_id=$1 ORDER BY id",[created.id]),script=events.find(e=>e.type==='tool_end'&&e.data.name==='codemode');assert.ok(script&&!script.data.error,JSON.stringify(script));const output=JSON.parse(script.data.output.text).content.find(part=>part.text?.startsWith('{'));assert.deepEqual(JSON.parse(output.text),{textLength:100020,structuredLength:100020,isError:true});
        const stored=await db.one("SELECT id,path FROM files WHERE task_id=$1 AND name LIKE 'mcp-result-%'",[created.id]);assert.ok(stored);const complete=JSON.parse(await readFile(stored.path,'utf8'));assert.equal(complete.content[0].text.length,100020);assert.equal(complete.structuredContent.value.length,100020);
        assert.equal((await server.inject({method:'GET',url:`/api/files/${stored.id}/download`,headers:{cookie}})).statusCode,200);
        assert.equal((await api('GET',`/files/${stored.id}/download`,undefined,other.cookie)).status,404);
      }finally{modelLarge=false;}
    });
    await t.test('desktop discovery and tool invocation run through actual WebSocket executor without desktop popups',async()=>{
      const device=await devices.register(user.id,{name:'MCP desktop',platform:process.platform});workspace=await devices.bind(user.id,device.id,{id:randomUUID(),name:'本机 MCP'});
      worker=spawn(process.execPath,[fileURLToPath(new URL('../dist/executor/worker.js',import.meta.url))],{windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
      worker.on('message',message=>{if(message.type==='approval'){approvals++;assert.fail('desktop approval must remain in the conversation');}});
      worker.send({type:'start',settings:{origin:await app.getUrl(),token:device.token,stateDir:join(dir,'desktop'),grants:[{id:workspace.id,name:'MCP',root}]}});await wait(()=>devices.online(device.id));
      local=await create({name:'本机测试',target:'desktop',workspaceId:workspace.id,connection:{transport:'stdio',command:process.execPath,args:[fileURLToPath(new URL('./mcp-fixture.mjs',import.meta.url)),'--stdio'],env:{}}});
      local=await enable(await scan(local));assert.equal(approvals,0);
      assert.equal((await call(local,'echo',{text:'本机回执'})).content[0].text,'本机回执');assert.equal(approvals,0);
      const resourceContext=task();
      try {
        assert.equal((await service.resource(resourceContext,'local-resources',local.id,local.version,{action:'resources'})).nextCursor,'next');
        assert.equal((await service.resource(resourceContext,'local-resources',local.id,local.version,{action:'read_resource',uri:'fixture://files/report.txt'})).contents[0].text,'MCP 资源正文');
        assert.equal((await service.resource({...resourceContext,workspace_id:null},'local-resources',local.id,local.version,{action:'resources'})).nextCursor,'next');
        assert.equal(approvals,0);
      } finally { await service.finish(resourceContext); }
      assert.equal((await service.available(user.id,null)).some(row=>row.id===local.id),true);
      modelServerId=local.id;const created=ok(await api('POST','/tasks',{prompt:'本机 MCP 实际调用',workspaceId:workspace.id,permissionMode:'full'}),201);
      const done=await wait(async()=>{const row=ok(await api('GET',`/tasks/${created.id}`));return !['queued','running'].includes(row.status)&&row;});assert.equal(done.status,'completed',done.error);
      assert.ok((await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='tool_end'",[created.id])).some(e=>e.data.name.startsWith('mcp__')&&e.data.executionTarget==='desktop'&&!e.data.error));
      assert.ok((await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='tool_end'",[created.id])).some(e=>e.data.name==='codemode'&&!e.data.error));
      const paused=ok(await api('POST','/tasks',{prompt:'本机 MCP 需要许可',workspaceId:workspace.id,permissionMode:'default'}),201);
      const waiting=await wait(async()=>{const value=ok(await api('GET',`/tasks/${paused.id}`));return value.agent_state?.question?.kind==='permission'&&value;});
      assert.equal(waiting.agent_state.question.kind,'permission');assert.ok(waiting.agent_state.question.options.includes('总是允许'));
      await api('POST',`/tasks/${paused.id}/cancel`);
      await wait(async()=>ok(await api('GET',`/tasks/${paused.id}`)).status==='cancelled');
    });
    await t.test('repeated local call IDs use durable receipts; revoking a grant cancels pending operations',async()=>{
      const existing = await readdir(join(dir,'desktop/mcp'));
      const context=task(),tools=service.tools(context,'replay'),tool=tools.find(t=>t.name==='mcp_call'),id=randomUUID(),args={serverId:local.id,tool:'echo',args:{text:'once'}};
      const before=approvals;
      const a=await tool.execute(id,args,undefined,()=>{},{}),b=await tool.execute(id,args,undefined,()=>{},{});
      assert.deepEqual(a,b);assert.equal(approvals,before);
      const stateArgs={serverId:local.id,tool:'echo',args:{text:'__session__'}};
      const first=(await tool.execute(randomUUID(),stateArgs,undefined,()=>{},{})).content[0].text.split(':'),second=(await tool.execute(randomUUID(),stateArgs,undefined,()=>{},{})).content[0].text.split(':');
      assert.equal(first[0],second[0],'successive calls must share the same actual stdio process');assert.equal(Number(second[1]),Number(first[1])+1);
      const nextRun = service.tools(context,'next-turn').find(value=>value.name==='mcp_call');
      const continued=(await nextRun.execute(randomUUID(),stateArgs,undefined,()=>{},{})).content[0].text.split(':');
      assert.equal(continued[0],second[0],'later turns in one conversation retain the MCP process');
      assert.equal(Number(continued[1]),Number(second[1])+1);
      await service.finish(context,'replay');
      assert.deepEqual(await readdir(join(dir,'desktop/mcp')),existing);
      const pending=call(local,'slow',{});const rejected=assert.rejects(pending,/撤销|不确定|取消/);
      await wait(()=>[...devices.pending.values()].some(item=>item.call.tool==='mcp_request'&&item.call.args.operation.tool==='slow'));
      await devices.revokeWorkspace(user.id,(await devices.target(user.id,workspace.id)).device_id,workspace.id);await rejected;

    });
    await t.test('cancel stops request, removes private runtime directories, and marks uncertain effects',async()=>{
      const runtime = storage.userPath(join(dir, 'cloud'), user.id, 'runtime', 'mcp');
      const existing = await readdir(runtime);
      const controller=new AbortController();const count=calls.filter(c=>c.method==='tools/call'&&c.params.name==='slow').length;
      const pending=call(cloud,'slow',{},controller.signal);const caught=assert.rejects(pending,error=>error.code==='EXECUTION_UNCERTAIN');
      await wait(()=>calls.filter(c=>c.method==='tools/call'&&c.params.name==='slow').length>count);controller.abort();await caught;
      assert.deepEqual(await readdir(runtime),existing);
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
  const bytes=Buffer.from('binary 1 value'),encoded=bytes.toString('base64');
  const connection={transport:'stdio',command:'node',args:[],env:{SHORT:encoded.slice(0,1),SECRET:'test-secret'}};
  const preserved=redactMcp({content:[{type:'image',data:encoded,mimeType:'image/png'}],contents:[{uri:'fixture://binary',blob:encoded,mimeType:'application/octet-stream'},{uri:'fixture://text',blob:Buffer.from('test-secret').toString('base64'),mimeType:'text/plain'}]},connection);
  assert.equal(preserved.content[0].data,encoded);assert.equal(preserved.contents[0].blob,encoded);
  assert.equal(Buffer.from(preserved.contents[1].blob,'base64').toString('utf8'),'[已隐藏]');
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

test('persistent MCP sessions evict the least recently used idle connection without interrupting active calls', {timeout:30000}, async()=>{
  const {McpRuntime}=await import('../dist/mcp-runtime.js');
  const dir=await mkdtemp(join(tmpdir(),'zelos-mcp-pool-')),runtime=new McpRuntime(2);
  const request=(sessionKey,tool='echo',signal)=>runtime.request({connection:{transport:'stdio',command:process.execPath,args:[fileURLToPath(new URL('./mcp-fixture.mjs',import.meta.url)),'--stdio'],env:{}},operation:{action:'call',tool,args:tool==='echo'?{text:'__session__'}:{}},sessionKey,stateDir:dir,cloud:false,timeoutMs:10000},signal);
  try {
    const first=(await request('first')).content[0].text.split(':');
    await request('second');
    assert.equal((await request('first')).content[0].text.split(':')[0],first[0]);
    await request('third');
    assert.deepEqual([...runtime.sessions.keys()],['first','third']);
    const directories=process.platform==='win32'
      ?(await Promise.all((await readdir(join(dir,'process-jobs'))).map(name=>readdir(join(dir,'process-jobs',name))))).flat()
      :await readdir(join(dir,'mcp'));
    assert.equal(directories.length,2,'two live sessions own exactly two private process directories');
    const controller=new AbortController(), pending=request('first','slow',controller.signal);
    const stopped=assert.rejects(pending,error=>error.code==='EXECUTION_UNCERTAIN');
    await request('fourth');
    assert.equal(runtime.sessions.has('first'),true,'an active connection must not be evicted');
    assert.equal(runtime.sessions.has('third'),false);
    controller.abort(); await stopped;
    await Promise.all([request('fifth'),request('sixth')]);
    assert.equal(runtime.sessions.size,2,'concurrent creation remains bounded');
  } finally {
    await runtime.close();
    if(resolve(dir).startsWith(resolve(tmpdir())+requireSeparator())&&dir.includes('zelos-mcp-pool-'))await rm(dir,{recursive:true,force:true});
  }
});

test('a resource-only stdio server probes successfully without requiring tools capability', {timeout:15000}, async()=>{
  const {McpRuntime}=await import('../dist/mcp-runtime.js');
  const dir=await mkdtemp(join(tmpdir(),'zelos-mcp-resources-only-')),runtime=new McpRuntime();
  try {
    const input={connection:{transport:'stdio',command:process.execPath,args:[fileURLToPath(new URL('./mcp-fixture.mjs',import.meta.url)),'--stdio','--resources-only'],env:{}},sessionKey:'resources-only',stateDir:dir,cloud:false,timeoutMs:5000};
    const scan=await runtime.request({...input,operation:{action:'scan'}});
    assert.deepEqual(scan.tools,[]);assert.ok(scan.capabilities.resources);assert.equal(scan.capabilities.tools,undefined);
    assert.equal((await runtime.request({...input,operation:{action:'resources'}})).nextCursor,'next');
    assert.equal((await runtime.request({...input,operation:{action:'resource_templates'}})).resourceTemplates[0].name,'Fixture files');
  } finally {
    await runtime.close();
    if(resolve(dir).startsWith(resolve(tmpdir())+requireSeparator())&&dir.includes('zelos-mcp-resources-only-'))await rm(dir,{recursive:true,force:true});
  }
});

test('desktop MCP can reconnect after cancelling all calls while retaining directory grants', {timeout:20000}, async()=>{
  const {LocalExecutor}=await import('../dist/executor/local.js');
  const dir=await mkdtemp(join(tmpdir(),'zelos-mcp-reconnect-')),root=join(dir,'root'); await mkdir(root);
  const grant={id:randomUUID(),name:'MCP reconnect',root},executor=new LocalExecutor(join(dir,'state'),[grant],async()=>true);
  const taskId=randomUUID(),serverId=randomUUID();
  const request=()=>executor.execute({version:1,id:randomUUID(),taskId,runId:'reconnect',workspaceId:grant.id,tool:'mcp_request',args:{name:'Fixture',serverId,version:1,timeoutMs:5000,connection:{transport:'stdio',command:process.execPath,args:[fileURLToPath(new URL('./mcp-fixture.mjs',import.meta.url)),'--stdio'],env:{}},operation:{action:'call',tool:'echo',args:{text:'__session__'}}},deadline:Date.now()+15000});
  try {
    const before=await request(); assert.equal(before.status,'completed',before.error?.message);
    await executor.cancelAll();
    const after=await request(); assert.equal(after.status,'completed',after.error?.message);
    assert.notEqual(before.result.content[0].text.split(':')[0],after.result.content[0].text.split(':')[0]);
  } finally {
    await executor.close();
    if(resolve(dir).startsWith(resolve(tmpdir())+requireSeparator())&&dir.includes('zelos-mcp-reconnect-'))await rm(dir,{recursive:true,force:true});
  }
});

test('cloud MCP cannot connect to loopback outside the explicit test override', {timeout:20000},async()=>{
  const {McpRuntime}=await import('../dist/mcp-runtime.js');const previous=process.env.ZELOS_TEST_ALLOW_LOOPBACK;process.env.ZELOS_TEST_ALLOW_LOOPBACK='false';
  const dir=await mkdtemp(join(tmpdir(),'zelos-mcp-guard-'));let connected=false;
  const server=createServer((req,res)=>{connected=true;res.end();});await new Promise(done=>server.listen(0,'127.0.0.1',done));
  try{await assert.rejects(new McpRuntime().request({connection:{transport:'http',url:`http://127.0.0.1:${server.address().port}/mcp`,headers:{}},operation:{action:'scan'},stateDir:dir,cloud:true,timeoutMs:5000}));assert.equal(connected,false);}
  finally{process.env.ZELOS_TEST_ALLOW_LOOPBACK=previous;await new Promise(done=>server.close(done));if(resolve(dir).startsWith(resolve(tmpdir())+requireSeparator())&&dir.includes('zelos-mcp-guard-'))await rm(dir,{recursive:true,force:true});}
});

test('MCP keeps its environment filter and a released old run preserves the newer conversation', {timeout:45000},async t=>{
  const {LocalExecutor}=await import('../dist/executor/local.js');
  const {listExecutionStorage}=await import('../dist/storage-execution.mjs');
  const prior=process.env.ZELOS_MCP_TEST_HOST_SECRET;process.env.ZELOS_MCP_TEST_HOST_SECRET='host-only-fixture';
  t.after(()=>{if(prior===undefined)delete process.env.ZELOS_MCP_TEST_HOST_SECRET;else process.env.ZELOS_MCP_TEST_HOST_SECRET=prior;});
  const dir=await mkdtemp(join(tmpdir(),'mcp-release-')),state=join(dir,'state'),root=join(dir,'root'),counter=join(dir,'calls.txt');await mkdir(root);
  const grant={id:randomUUID(),name:'MCP release',root},taskId=randomUUID(),serverId=randomUUID(),executor=new LocalExecutor(state,[grant],async()=>true);
  t.after(async()=>{await executor.close();const part=resolve(dir).slice(resolve(tmpdir()).length);assert.ok(part.startsWith(requireSeparator())&&dir.includes('mcp-release-'));await rm(dir,{recursive:true,force:true});});
  const request=(runId,text='__session__',tool='echo')=>executor.execute({version:1,id:randomUUID(),taskId,runId,workspaceId:grant.id,tool:'mcp_request',args:{name:'Fixture',serverId,version:1,timeoutMs:10000,
    connection:{transport:'stdio',command:process.execPath,args:[fileURLToPath(new URL('./mcp-fixture.mjs',import.meta.url)),'--stdio'],env:{ZELOS_MCP_TEST_EXPLICIT:'configured',MCP_FIXTURE_COUNTER:counter}},operation:{action:'call',tool,args:tool==='echo'?{text}:{}}},deadline:Date.now()+20000});
  const value=receipt=>{assert.equal(receipt.status,'completed',receipt.error?.message);return receipt.result.content[0].text;};
  const environment=JSON.parse(value(await request('old','__environment__')));assert.equal(environment.inherited,false);assert.equal(environment.explicit,true);
  if(process.platform==='win32'){assert.ok(environment.temp.startsWith(join(state,'process-jobs')));assert.equal(environment.tmp,environment.temp);assert.equal(environment.tmpdir,environment.temp);}
  const first=value(await request('old')).split(':');const next=value(await request('new')).split(':');assert.equal(next[0],first[0]);
  await executor.releaseRun(taskId,'old',grant.id);assert.equal(value(await request('new')).split(':')[0],first[0]);
  const pending=request('new','', 'slow');
  for(let n=0;n<200;n++){if((await readFile(counter,'utf8').catch(()=>'' )).includes('slow'))break;await delay(20);}
  assert.match(await readFile(counter,'utf8'),/slow/);await executor.releaseRun(taskId,'new',grant.id);
  assert.equal((await pending).status,'failed');assert.equal(executor.mcp.sessions.size,0);
  if(process.platform==='win32'){assert.equal((await listExecutionStorage(state,{kind:'desktop-process'})).length,0);assert.throws(()=>process.kill(Number(first[0]),0),{code:'ESRCH'});}
});
