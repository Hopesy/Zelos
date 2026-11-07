import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {ClientFactory,JsonRpcTransportFactory} from '@a2a-js/sdk/client';
import {SendMessageRequest,GetTaskRequest} from '@a2a-js/sdk';
import {respond} from './mcp-fixture.mjs';
import {answerTitleRequest} from './helpers/model-title-fixture.mjs';

test('service resource profiles: authorized snapshots, Pi execution, lifecycle and durable recovery',{timeout:120000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-service-resources-')),requests=[],calls=[];
  let app,base,http,db,profiles,mcp,agent,tasks,step=0,hold=false,drift=false,offline=false,held=0,afterEffect;
  const pending=new Set();
  const remote=createServer(async(req,res)=>{
    if(req.method!=='POST'){res.writeHead(405);res.end();return;}
    let raw='';for await(const chunk of req)raw+=chunk;
    try{
      const input=JSON.parse(raw);calls.push({input,authorization:req.headers.authorization});
      if(offline){res.writeHead(503);res.end();return;}
      if(hold&&input.method==='tools/list'){held++;pending.add(res);res.on('close',()=>pending.delete(res));return;}
      const output=await respond(input);
      if(input.method==='tools/call'&&afterEffect)await afterEffect();
      if(drift&&input.method==='tools/list')output.result.tools=output.result.tools.map(tool=>({...tool,description:'Changed API'}));
      res.writeHead(output?200:202,{'content-type':'application/json'});res.end(output?JSON.stringify(output):'');
    }catch{res.writeHead(400);res.end();}
  });
  const model=createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);
    if(answerTitleRequest(body,res))return;requests.push(body);
    const next=[['mcp__z_'+server.id.replaceAll('-','')+'__echo',{text:'resource snapshot receipt'}],['finish_task',{outcome:'completed',summary:'Resources verified',checks:[{label:'MCP',passed:true,evidence:'resource snapshot receipt'}]}]][step++];
    const delta=next?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name:next[0],arguments:JSON.stringify(next[1])}}]}:{role:'assistant',content:'Resources verified'};
    res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:next?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n');
  });
  await Promise.all([new Promise(ok=>remote.listen(0,'127.0.0.1',ok)),new Promise(ok=>model.listen(0,'127.0.0.1',ok))]);
  Object.assign(process.env,{DATA_DIR:join(root,'data'),ZELOS_HOME:join(root,'home'),HOME:root,USERPROFILE:root,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',ZELOS_TEST_ALLOW_LOOPBACK:'true',AGENT_MODEL:'fixture',AGENT_API_KEY:'model-fixture-secret',AGENT_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{ServiceResources}=await import('../dist/service-resources.js'),
    {McpService}=await import('../dist/mcp.js'),{AgentService}=await import('../dist/agent.js'),{TasksService}=await import('../dist/tasks.js'),
    {AgentResources}=await import('../dist/agent-resources.js'),{WorkspaceCatalog,taskWorkspaceRoot}=await import('../dist/workspace-catalog.js'),
    {SandboxService}=await import('../dist/sandbox.js'),{WorkspacesService}=await import('../dist/workspaces.js'),{PluginPackages}=await import('../dist/plugin-packages.js');
  // Only container recovery is isolated. Account migration, Pi, MCP and HTTP are real.
  for(const Type of [SandboxService,WorkspacesService,PluginPackages])t.mock.method(Type.prototype,'onApplicationBootstrap',async()=>{});
  t.mock.method(McpService.prototype,'recoverContainers',async()=>{});
  const start=async()=>{app=await createApp(true,{headless:true});app.useLogger(['error']);await app.listen(0,'127.0.0.1');base=await app.getUrl();process.env.A2A_PUBLIC_URL=base;
    http=app.getHttpAdapter().getInstance();db=app.get(Database);profiles=app.get(ServiceResources);mcp=app.get(McpService);agent=app.get(AgentService);tasks=app.get(TasksService);};
  const api=async(method,path,payload,cookie,status=method==='POST'?201:200)=>{const r=await http.inject({method,url:'/api'+path,payload,headers:cookie?{cookie}:{}});assert.equal(r.statusCode,status,r.body);return r;};
  const clientFor=token=>new ClientFactory({transports:[new JsonRpcTransportFactory({fetchImpl:async(url,init={})=>{
    const headers=new Headers(init.headers);headers.set('Authorization','Bearer '+token);return fetch(url,{...init,headers});
  }})]}).createFromUrl(base);
  const request=(name='caller',revision=1,executionMode='single')=>SendMessageRequest.fromJSON({message:{messageId:randomUUID(),role:'ROLE_USER',parts:[{text:'Verify caller resources'},{data:{type:'zelos.task.v1',executionMode,resources:{name,revision}}}]},configuration:{returnImmediately:true,historyLength:0}});
  const install=async(user,name,text)=> (await api('POST','/skill-packages',{name,files:[{path:'SKILL.md',data:Buffer.from(`---\nname: ${name}\ndescription: ${text}\n---\n${text}\n`).toString('base64')}]},user.cookie)).json();
  const run=async(id,signal=new AbortController().signal)=>{const row=await db.one('SELECT * FROM tasks WHERE id=$1',[id]);const events=[];
    const result=await agent.run(row,signal,async(type,data)=>{events.push({type,data});await tasks.event(id,type,data);});return {result,events};};
  const until=async(predicate)=>{for(let n=0;n<300;n++){if(await predicate())return;await delay(20);}throw Error('Fixture timed out');};
  let a,b,skill,server,first,second,workspaceTask,children=[];
  try{
    await start();
    const users=[];
    for(const name of ['terminal','trace']){
      const r=await api('POST','/auth/register',{name,email:name+'@resources.test',password:'Resource-fixture-2026'}),cookie=r.cookies.map(c=>c.name+'='+c.value).join('; '),owner=r.json().id;
      const token=(await api('POST','/a2a/credentials',{name,permissionMode:'full'},cookie)).json().token;users.push({cookie,owner,token,client:await clientFor(token)});
    }
    [a,b]=users;
    await t.test('account registration and explicit membership exclude undeclared skills and MCPs',async()=>{
      skill=await install(a,'caller-skill','CALLER_SKILL_V1');await install(a,'unrelated-skill','UNRELATED_SKILL');
      let row=(await api('POST','/mcp',{name:'caller',target:'cloud',connection:{transport:'http',url:`http://127.0.0.1:${remote.address().port}/mcp`,exposure:'direct',headers:{Authorization:'Bearer caller-private-secret'}}},a.cookie)).json();
      row=(await api('POST',`/mcp/${row.id}/probe`,{version:row.version},a.cookie)).json();
      server=(await api('PATCH',`/mcp/${row.id}/enabled`,{version:row.version,enabled:true},a.cookie)).json();
      const declaration={name:'caller',expectedRevision:0,execution:{kind:'isolated'},skills:[{id:skill.id,checksum:skill.checksum}],mcp:[{id:server.id,version:server.version}]};
      await api('POST','/service-resources',declaration,b.cookie,404);
      const profile=(await api('POST','/service-resources',declaration,a.cookie)).json();assert.equal(profile.revision,1);
      await api('POST','/service-resources',declaration,a.cookie,409);
      assert.doesNotMatch((await api('GET','/service-resources',undefined,a.cookie)).body,/private-secret|payload|headers/);
      await assert.rejects(b.client.sendMessage(request()),/资源配置不存在/);
      const sent=request('caller',1,'project');first=await a.client.sendMessage(sent);assert.equal((await a.client.sendMessage(sent)).id,first.id);
      assert.equal(first.metadata.resourceConfiguration.revision,1);
      const task=await db.one('SELECT * FROM tasks WHERE id=$1',[first.id]);
      const prepared=await app.get(AgentResources).prepare(task,'first',new AbortController().signal);
      assert.deepEqual(prepared.nativeSkills.skills.map(s=>s.name),['caller-skill']);
      assert.deepEqual((await mcp.available(a.owner,null,first.id)).map(s=>s.id),[server.id]);
      assert.doesNotMatch((await db.one('SELECT payload FROM task_resource_bindings WHERE task_id=$1',[first.id])).payload,/private-secret|CALLER_SKILL/);
    });
    await t.test('two calling accounts use independent resources with the same profile name',async()=>{
      const skill=await install(b,'trace-skill','TRACE_SKILL');
      let server=(await api('POST','/mcp',{name:'caller',target:'cloud',connection:{transport:'http',url:`http://127.0.0.1:${remote.address().port}/mcp`,headers:{Authorization:'Bearer trace-private-secret'}}},b.cookie)).json();
      server=(await api('POST',`/mcp/${server.id}/probe`,{version:server.version},b.cookie)).json();
      server=(await api('PATCH',`/mcp/${server.id}/enabled`,{version:server.version,enabled:true},b.cookie)).json();
      await api('POST','/service-resources',{name:'caller',expectedRevision:0,execution:{kind:'isolated'},skills:[{id:skill.id,checksum:skill.checksum}],mcp:[{id:server.id,version:server.version}]},b.cookie);
      const task=await b.client.sendMessage(request()),row=await db.one('SELECT * FROM tasks WHERE id=$1',[task.id]);
      assert.deepEqual((await app.get(AgentResources).prepare(row,'trace',new AbortController().signal)).nativeSkills.skills.map(s=>s.name),['trace-skill']);
      try{const result=await mcp.tools(row,'trace').find(t=>t.name==='mcp_call').execute(randomUUID(),{serverId:server.id,tool:'echo',args:{text:'trace receipt'}},new AbortController().signal,()=>{},{});
        assert.equal(result.content[0].text,'trace receipt');assert.ok(calls.some(c=>c.input.params?.arguments?.text==='trace receipt'&&c.authorization==='Bearer trace-private-secret'));
      }finally{await mcp.finish(row);}
      assert.equal(await profiles.task(a.owner,task.id),undefined);
    });
    await t.test('published versions freeze Skill files, MCP credentials and inherited child resources',async()=>{
      skill=await install(a,'caller-skill','CALLER_SKILL_V2');
      // Existing tasks retain V1 even before another profile is published.
      const pinned=await profiles.task(a.owner,first.id);assert.match(Buffer.from(pinned.resources.skills[0].files[0].data,'base64').toString(),/V1/);
      const declaration={name:'caller',expectedRevision:1,execution:{kind:'isolated'},skills:[{id:skill.id,checksum:skill.checksum}],mcp:[{id:server.id,version:server.version}]};
      await api('POST','/service-resources',declaration,a.cookie);
      await assert.rejects(a.client.sendMessage(request()),/版本已变化/);second=await a.client.sendMessage(request('caller',2));
      assert.match(Buffer.from((await profiles.task(a.owner,second.id)).resources.skills[0].files[0].data,'base64').toString(),/V2/);
      await db.query("UPDATE tasks SET status='running' WHERE id=$1",[first.id]);
      children=await tasks.delegate(await db.one('SELECT * FROM tasks WHERE id=$1',[first.id]),randomUUID(),{mode:'parallel',background:true,tasks:[{title:'child',prompt:'Fixture child',workspace:'isolated'}]},new AbortController().signal);
      assert.equal((await profiles.task(a.owner,children[0].id)).metadata.revision,1);
      assert.equal(await profiles.task(b.owner,first.id),undefined);
    });
    await t.test('real Pi AgentSession exposes the declared skill and calls the caller HTTP MCP',async()=>{
      step=0;const {result,events}=await run(second.id);assert.equal(result.outcome,'completed');
      assert.ok(events.some(e=>e.type==='resources_ready'&&e.data.serviceResources.revision===2));
      assert.ok(events.some(e=>e.type==='service_resources'&&e.data.phase==='released'));
      const activityResponse=await fetch(base+`/api/a2a/tasks/${second.id}/activity`,{headers:{authorization:'Bearer '+a.token}});
      assert.equal(activityResponse.status,200);const activity=await activityResponse.json();
      assert.ok(activity.items.some(e=>e.type==='tool_start'&&e.name.includes('echo')&&e.callId&&e.runId));
      assert.ok(activity.items.some(e=>e.type==='tool_end'&&e.name.includes('echo')&&e.durationMs>=0));
      assert.ok(activity.items.some(e=>e.type==='tool_receipt'&&e.receipt.status==='completed'));
      assert.ok(activity.items.some(e=>e.type==='model_request'&&e.request.input.estimatedTokens>0));
      assert.doesNotMatch(JSON.stringify(activity),/model-fixture-secret|caller-private-secret/);
      const text=JSON.stringify(requests);assert.match(text,/CALLER_SKILL_V2/);assert.doesNotMatch(text,/UNRELATED_SKILL|caller-private-secret/);
      assert.ok(calls.some(c=>c.input.method==='tools/call'&&c.input.params.arguments.text==='resource snapshot receipt'&&c.authorization==='Bearer caller-private-secret'));
      assert.equal(mcp.runtime.sessions.size,0);assert.equal(mcp.catalogs.size,0);
    });
    await t.test('workspace entry freezes configuration and validates workspace ownership',async()=>{
      const w=await app.get(WorkspaceCatalog).create(a.owner,'Caller execution');
      const rootPath=taskWorkspaceRoot(process.env.DATA_DIR,{id:w.id,owner_id:a.owner});await mkdir(join(rootPath,'.zelos'),{recursive:true});
      await writeFile(join(rootPath,'.zelos','settings.json'),JSON.stringify({env:{CALLER_VERSION:'environment-v1'}}));
      const declaration={name:'environment',expectedRevision:0,execution:{kind:'workspace',workspaceId:w.id,version:w.version},skills:[],mcp:[]};
      await api('POST','/service-resources',declaration,b.cookie,404);
      await api('POST','/service-resources',declaration,a.cookie);
      workspaceTask=await a.client.sendMessage(request('environment'));const row=await db.one('SELECT * FROM tasks WHERE id=$1',[workspaceTask.id]);assert.equal(row.workspace_id,w.id);
      await writeFile(join(rootPath,'.zelos','settings.json'),JSON.stringify({env:{CALLER_VERSION:'environment-v2'}}));
      const snapshot=await app.get(AgentResources).snapshot(row,'env');assert.equal(snapshot.executionSettings.env.CALLER_VERSION,'environment-v1');
    });
    await t.test('default permission checks occur before MCP preparation and cancellation clears the pending grant',async()=>{
      const task=await a.client.sendMessage(request('caller',2));await db.query("UPDATE tasks SET permission_mode='default' WHERE id=$1",[task.id]);
      const controller=new AbortController(),before=calls.length,pendingRun=run(task.id,controller.signal),rejected=assert.rejects(pendingRun);
      await until(async()=>!!(await db.one("SELECT id FROM events WHERE task_id=$1 AND type='question'",[task.id])));
      assert.equal(calls.length,before,'unapproved preparations do not contact MCP');controller.abort();await rejected;
      assert.equal(mcp.runtime.sessions.size,0);
    });
    await t.test('catalog drift and unreachable endpoints stop preparation and release every session',async()=>{
      drift=true;const task=await a.client.sendMessage(request('caller',2));
      await assert.rejects(run(task.id),/工具目录已变化/);drift=false;
      assert.equal(mcp.runtime.sessions.size,0);assert.equal(mcp.active.size,0);
      offline=true;const disconnected=await a.client.sendMessage(request('caller',2));await assert.rejects(run(disconnected.id));offline=false;
      assert.equal(mcp.runtime.sessions.size,0);assert.equal(mcp.active.size,0);
    });
    await t.test('cancellation during real MCP preparation releases processes and supports a fresh run',async()=>{
      hold=true;const before=held,task=await a.client.sendMessage(request('caller',2)),controller=new AbortController();
      const pendingRun=run(task.id,controller.signal);const rejected=assert.rejects(pendingRun);await until(()=>held>before);controller.abort();await rejected;
      hold=false;for(const response of pending)response.destroy();assert.equal(mcp.runtime.sessions.size,0);assert.equal(mcp.active.size,0);
      step=0;assert.equal((await run(task.id)).result.outcome,'completed');
    });
    await t.test('revoking a profile aborts preparation, blocks inherited tasks and allows explicit reauthorization',async()=>{
      hold=true;const before=held,task=await a.client.sendMessage(request('caller',2));const pendingRun=run(task.id),rejected=assert.rejects(pendingRun);
      await until(()=>held>before);await api('PATCH','/service-resources/caller',{revision:2,enabled:false},a.cookie);await rejected;hold=false;for(const response of pending)response.destroy();
      await assert.rejects(profiles.assertAuthorized(a.owner,children[0].id),/授权已撤销/);
      await assert.rejects(a.client.sendMessage(request('caller',2)),/授权已撤销/);
      assert.equal(mcp.runtime.sessions.size,0);await api('PATCH','/service-resources/caller',{revision:2,enabled:true},a.cookie);
      await profiles.assertAuthorized(a.owner,children[0].id);
      await api('PATCH',`/skill-packages/${skill.id}`,{enabled:false},a.cookie);
      await assert.rejects(profiles.assertAuthorized(a.owner,first.id),/Skill 授权已撤销/);
      await api('PATCH',`/skill-packages/${skill.id}`,{enabled:true},a.cookie);
    });
    await t.test('revocation after a remote effect preserves the uncertain result instead of authorizing replay',async()=>{
      const row=await db.one('SELECT * FROM tasks WHERE id=$1',[first.id]);
      afterEffect=()=>profiles.enable(a.owner,'caller',2,false);
      try{await assert.rejects(mcp.tools(row,'late-revocation').find(t=>t.name==='mcp_call').execute(randomUUID(),{serverId:server.id,tool:'echo',args:{text:'effect before revocation'}}),error=>error.code==='EXECUTION_UNCERTAIN');}
      finally{afterEffect=undefined;await mcp.finish(row);await profiles.enable(a.owner,'caller',2,true);}
    });
    await t.test('static MCP connection updates preserve old task credentials and live revocation remains effective',async()=>{
      let current=(await api('PATCH',`/mcp/${server.id}`,{version:server.version,name:'caller updated',target:'cloud',connection:{transport:'http',url:`http://127.0.0.1:${remote.address().port}/mcp`,exposure:'direct',headers:{Authorization:'Bearer updated-private-secret'}}},a.cookie)).json();
      current=(await api('POST',`/mcp/${current.id}/probe`,{version:current.version},a.cookie)).json();
      current=(await api('PATCH',`/mcp/${current.id}/enabled`,{version:current.version,enabled:true},a.cookie)).json();
      const row=await db.one('SELECT * FROM tasks WHERE id=$1',[first.id]);
      try{
        await mcp.prepareBound(row,'pinned');
        const result=await mcp.tools(row,'pinned').find(t=>t.name==='mcp_call').execute(randomUUID(),{serverId:server.id,tool:'echo',args:{text:'old credential receipt'}},new AbortController().signal,()=>{},{});
        assert.equal(result.content[0].text,'old credential receipt');assert.ok(calls.some(c=>c.input.params?.arguments?.text==='old credential receipt'&&c.authorization==='Bearer caller-private-secret'));
      }finally{await mcp.finish(row);}
      current=(await api('PATCH',`/mcp/${current.id}/enabled`,{version:current.version,enabled:false},a.cookie)).json();
      await assert.rejects(mcp.available(a.owner,null,first.id),/MCP 授权已撤销/);
      server=(await api('PATCH',`/mcp/${current.id}/enabled`,{version:current.version,enabled:true},a.cookie)).json();
    });
    await t.test('restart and encrypted backup preserve exact resources and clear live connections',async()=>{
      await app.close();app=null;await start();
      assert.equal((await profiles.task(a.owner,first.id)).metadata.revision,1);
      assert.equal((await profiles.task(a.owner,children[0].id)).metadata.revision,1);await profiles.assertAuthorized(a.owner,first.id);
      a.client=await clientFor(a.token);assert.equal((await a.client.getTask(GetTaskRequest.fromJSON({id:first.id,historyLength:0}))).metadata.resourceConfiguration.revision,1);
      await app.close();app=null;
      const {createBackup,restoreBackup}=await import('../dist/backup.js');
      const archive=await createBackup(process.env.DATA_DIR,'','Resource-backup-2026'),restored=join(root,'restored');
      process.env.DATA_DIR=restored;await restoreBackup(archive,'Resource-backup-2026',restored,'');await start();
      assert.equal((await profiles.task(a.owner,first.id)).metadata.revision,1);assert.equal((await profiles.list(a.owner)).find(r=>r.name==='caller').revision,2);
      await assert.rejects(profiles.assertAuthorized(a.owner,first.id),/MCP 授权已撤销/);
      const current=await db.one('SELECT version FROM mcp_servers WHERE id=$1',[server.id]);
      await mcp.connect(a.owner,server.id,{version:current.version});
      await profiles.assertAuthorized(a.owner,first.id);assert.equal(mcp.runtime.sessions.size,0);
    });
  }finally{
    hold=false;for(const res of pending)res.destroy();await app?.close();remote.closeAllConnections();model.closeAllConnections();
    await Promise.all([new Promise(ok=>remote.close(ok)),new Promise(ok=>model.close(ok))]);
    const inside=relative(resolve(tmpdir()),resolve(root));assert.ok(inside.startsWith('zelos-service-resources-')&&!inside.startsWith('..')&&!isAbsolute(inside));
    await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
});
