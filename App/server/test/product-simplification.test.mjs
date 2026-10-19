import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {respond} from './mcp-fixture.mjs';
import {agentPolicy,conversationRuntimeSettings} from '../dist/agent-policy.js';

test('visible conversation settings own compaction and retry, even with legacy overrides',()=>{
 const result=conversationRuntimeSettings(agentPolicy({autoCompact:false,retries:0}),{compaction:{enabled:true,reserveTokens:2048},retry:{enabled:true,maxRetries:100,provider:{maxRetries:4,timeoutMs:9000}}},64000);
 assert.equal(result.compaction.enabled,false);assert.equal(result.compaction.reserveTokens,2048);
 assert.equal(result.retry.enabled,false);assert.equal(result.retry.maxRetries,0);assert.equal(result.retry.provider.maxRetries,0);assert.equal(result.retry.provider.timeoutMs,9000);
 const enabled=conversationRuntimeSettings(agentPolicy({autoCompact:true,retries:3}),{compaction:{enabled:false},retry:{enabled:false,maxRetries:0}});
 assert.equal(enabled.compaction.enabled,true);assert.equal(enabled.retry.enabled,true);assert.equal(enabled.retry.maxRetries,3);
});

test('simplified product: account connectors, optional local directories, workspace instructions and retained project records',{timeout:180000},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'zelos-simple-'));
 Object.assign(process.env,{DATA_DIR:join(dir,'data'),DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',ZELOS_TEST_ALLOW_LOOPBACK:'true',AGENT_API_KEY:'',AGENT_BASE_URL:'',AGENT_MODEL:''});
 const fixture=createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;try{const result=await respond(JSON.parse(raw));res.writeHead(result?200:202,{'Content-Type':'application/json'});res.end(result?JSON.stringify(result):'');}catch{res.writeHead(400);res.end();}});
 await new Promise(done=>fixture.listen(0,'127.0.0.1',done));
 const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{McpService}=await import('../dist/mcp.js'),{DeviceExecution}=await import('../dist/device-execution.js'),{ProjectsService}=await import('../dist/projects.js'),{FilesService}=await import('../dist/files.js');
 const app=await createApp(true);await app.listen(0,'127.0.0.1');const db=app.get(Database),mcp=app.get(McpService),devices=app.get(DeviceExecution),http=app.getHttpAdapter().getInstance();
 let cookie='',worker,owner,other;
 const api=async(method,path,payload,status=method==='POST'?201:200,auth=cookie)=>{const res=await http.inject({method,url:'/api'+path,payload,headers:auth?{cookie:auth}:{}});assert.equal(res.statusCode,status,res.body);return {data:res.json(),cookie:res.headers['set-cookie']?.split(';')[0]};};
 const wait=async predicate=>{for(let n=0;n<400;n++){if(await predicate())return;await delay(25);}throw Error('wait timed out');};
 try{
  let registered=await api('POST','/auth/register',{email:'simple@fixture.test',password:randomUUID(),name:'Simple'});cookie=registered.cookie;owner=registered.data.id;
  other=(await api('POST','/auth/register',{email:'other-simple@fixture.test',password:randomUUID(),name:'Other'},201,'')).cookie;
  const first=(await api('POST','/workspaces',{name:'First'})).data,second=(await api('POST','/workspaces',{name:'Second'})).data;
  const config={name:'Shared',connection:{transport:'http',url:'http://127.0.0.1:'+fixture.address().port+'/mcp',headers:{Authorization:'Bearer connector-secret'}}};
  let shared;
  await t.test('connect validates and enables once; same definition is available in every workspace',async()=>{
   shared=(await api('POST','/mcp',config)).data;
   shared=(await api('POST','/mcp/'+shared.id+'/connect',{version:shared.version})).data;
   assert.equal(shared.enabled,true);assert.equal(shared.workspaceId,null);assert.ok(shared.tools.length);
   for(const id of [undefined,first.id,second.id])assert.ok((await mcp.available(owner,id)).some(row=>row.id===shared.id));
   const otherConnectors=(await api('GET','/mcp',undefined,200,other)).data;
   assert.ok(otherConnectors.every(row=>row.id!==shared.id&&row.name!=='Shared'));
   assert.equal(JSON.stringify(otherConnectors).includes('connector-secret'),false);
   await api('PATCH','/mcp/'+shared.id+'/workspaces/'+first.id,{version:shared.version,settings:{enabled:false}},400);
   assert.equal(JSON.stringify(shared).includes('connector-secret'),false);
  });
  await t.test('workspace instructions use optimistic versions and keep file ownership isolated',async()=>{
   const updated=(await api('PATCH','/workspaces/'+first.id+'/instructions',{version:first.version,instructions:'Use metric units.'})).data;
   assert.equal(updated.instructions,'Use metric units.');
   await api('PATCH','/workspaces/'+first.id+'/instructions',{version:first.version,instructions:'stale'},409);
   await api('PATCH','/workspaces/'+first.id+'/instructions',{version:updated.version,instructions:'other'},404,other);
   const task=randomUUID();await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status) VALUES($1,$2,$3,'files','files','completed')",[task,owner,first.id]);
   await app.get(FilesService).put(owner,'report.md',Buffer.from('Report'),{taskId:task,kind:'artifact'});
   const files=(await api('GET','/files')).data;assert.equal(files.find(f=>f.name==='report.md').workspace_id,first.id);
   assert.equal((await api('GET','/files',undefined,200,other)).data.length,0);
  });
  await t.test('old project plans and notes become one editable document without duplicates',async()=>{
   const project=(await api('POST','/projects',{title:'Prior project',description:'Keep'})).data;
   await db.query('UPDATE projects SET plan=$2,notes=$3 WHERE id=$1',[project.id,JSON.stringify([{id:'one',title:'Retained plan',status:'已完成',owner:'me'}]),JSON.stringify([{id:'two',text:'Retained note',created:'2026-10-08'}])]);
   const projects=app.get(ProjectsService);await projects.onApplicationBootstrap();await projects.onApplicationBootstrap();
   const files=await db.rows('SELECT * FROM files WHERE project_id=$1',[project.id]);assert.equal(files.length,1);assert.equal(files[0].kind,'document');
   const content=await readFile(files[0].path,'utf8');assert.match(content,/Retained plan/);assert.match(content,/Retained note/);
   await api('DELETE','/projects/'+project.id);assert.ok(await db.one('SELECT id FROM files WHERE id=$1',[files[0].id]));
  });
  await t.test('local program connectors run through the real executor without a folder grant',async()=>{
   const device=await devices.register(owner,{name:'Account connector',platform:process.platform});
   worker=spawn(process.execPath,[fileURLToPath(new URL('../dist/executor/worker.js',import.meta.url))],{windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
   worker.send({type:'start',settings:{origin:await app.getUrl(),token:device.token,stateDir:join(dir,'desktop'),grants:[]}});
   await wait(()=>devices.online(device.id));
   let row=(await api('POST','/mcp',{name:'Local account',target:'desktop',connection:{transport:'stdio',command:process.execPath,args:[fileURLToPath(new URL('./mcp-fixture.mjs',import.meta.url)),'--stdio'],env:{}}})).data;
   row=(await api('POST','/mcp/'+row.id+'/connect',{version:row.version})).data;assert.equal(row.enabled,true);
   const task={id:randomUUID(),owner_id:owner,workspace_id:second.id};
   try{
    const result=await mcp.tools(task,'test').find(tool=>tool.name==='mcp_call').execute(randomUUID(),{serverId:row.id,tool:'echo',args:{text:'Account local'}},new AbortController().signal,()=>{},{});
    assert.equal(result.content[0].text,'Account local');
    const receipts=await db.rows('SELECT workspace_id FROM execution_calls WHERE task_id=$1',[task.id]);assert.equal(receipts[0].workspace_id,null);
   }finally{await mcp.finish(task);}
   await assert.rejects(devices.call(owner,{id:randomUUID(),taskId:randomUUID(),runId:'forged',workspaceId:'mcp-account:'+createHash('sha256').update(owner).digest('hex'),accountScope:owner,tool:'bash',args:{command:'echo bad'},authorized:true}),/账号连接器请求无效/);
  });
  await t.test('migration keeps duplicate configurations and conservative disabled/hidden rules',async()=>{
   for(const space of [first,second])await db.query("INSERT INTO mcp_servers(id,owner_id,name,target,workspace_id,connection,transport,enabled,catalog) SELECT $1,owner_id,'Legacy','cloud',$2,connection,transport,true,catalog FROM mcp_servers WHERE id=$3",[randomUUID(),space.id,shared.id]);
   const rows=await db.rows("SELECT id FROM mcp_servers WHERE owner_id=$1 AND name='Legacy' ORDER BY created",[owner]);
   await db.query('UPDATE mcp_servers SET tool_exposure=$2,tool_exposure_order=$3 WHERE id=$1',[rows[0].id,JSON.stringify({'*':'direct',echo:'direct'}),['*','echo']]);
   await db.query('INSERT INTO mcp_workspace_overrides(server_id,workspace_id,settings) VALUES($1,$2,$3)',[rows[0].id,first.id,JSON.stringify({enabled:false,toolExposure:{'e*':'hidden'}})]);
   await mcp.onApplicationBootstrap();
   const migrated=await db.rows("SELECT * FROM mcp_servers WHERE owner_id=$1 AND name LIKE 'Legacy%' ORDER BY created",[owner]);
   assert.equal(migrated.length,2);assert.notEqual(migrated[0].name,migrated[1].name);assert.equal(migrated[0].enabled,false);assert.equal(migrated[0].tool_exposure.echo,'hidden');assert.ok(migrated.every(row=>row.account_migrated&&row.legacy_scope&&row.workspace_id===null));
   const {toolExposure}=await import('../dist/mcp-exposure.js');assert.equal(toolExposure(migrated[0],'external_tool'),'hidden');assert.equal(toolExposure(migrated[0],'safe_tool'),'direct');
   await mcp.onApplicationBootstrap();assert.equal((await mcp.list(owner)).filter(row=>row.name.startsWith('Legacy')).length,2);
  });
  await t.test('automatic stdio routing honors its optional folder even in a cloud conversation',async()=>{
   await db.query("UPDATE workspace_catalog SET execution_target='desktop' WHERE id=$1",[first.id]);
   const row=(await api('POST','/mcp',{name:'Folder connector',target:'auto',workspaceId:first.id,connection:{transport:'stdio',command:'node',args:[],env:{}}})).data;
   await db.query('UPDATE mcp_servers SET enabled=true WHERE id=$1',[row.id]);
   assert.equal((await mcp.available(owner,second.id)).find(value=>value.id===row.id).target,'desktop');
  });
 }finally{
  if(worker){worker.send({type:'stop'});await Promise.race([new Promise(done=>worker.once('exit',done)),delay(3000)]);if(worker.exitCode===null)worker.kill();}
  await app.close();await new Promise(done=>fixture.close(done));await rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});
 }
});
