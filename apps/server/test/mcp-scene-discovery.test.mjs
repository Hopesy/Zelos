import './helpers/no-container-bootstrap.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,relative} from 'node:path';
import {randomUUID} from 'node:crypto';
import {respond} from './mcp-fixture.mjs';
import {answerTitleRequest} from './helpers/model-title-fixture.mjs';
import {setTimeout as delay} from 'node:timers/promises';

test('MCP scenes discover schemas from the service, preserving selections and approval versions', {timeout:60000}, async t=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-mcp-scene-')),calls=[],modelRequests=[];
  let modelTool;
  let toolName='fresh_from_server';
  const remote=createServer(async(req,res)=>{
    if(req.method!=='POST'){res.writeHead(405);res.end();return;}
    let raw='';for await(const chunk of req)raw+=chunk;
    const input=JSON.parse(raw);calls.push(input);
    const output=await respond(input);
    if(input.method==='tools/list')output.result.tools=[{name:toolName,description:'From the current MCP service',inputSchema:{type:'object',properties:{message:{type:'string'}},required:['message']}}];
    if(input.method==='tools/call')output.result={content:[{type:'text',text:input.params.arguments.message}]};
    res.writeHead(output?200:202,{'content-type':'application/json'});res.end(output?JSON.stringify(output):'');
  });
  const model=createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);if(answerTitleRequest(body,res))return;modelRequests.push(body);
    const count=body.messages.flatMap(message=>message.tool_calls||[]).length;
    const step=[[modelTool,{message:'SCENE_MCP_DISCOVERED'}],['finish_task',{outcome:'completed',summary:'Scene MCP discovered and called',checks:[{label:'MCP result',passed:true,evidence:'SCENE_MCP_DISCOVERED'}]}]][count];
    const delta=step?{role:'assistant',tool_calls:[{index:0,id:'scene-'+count,type:'function',function:{name:step[0],arguments:JSON.stringify(step[1])}}]}:{role:'assistant',content:'SCENE_DONE'};
    res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:step?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n');
  });
  await Promise.all([new Promise(done=>remote.listen(0,'127.0.0.1',done)),new Promise(done=>model.listen(0,'127.0.0.1',done))]);
  Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ZELOS_TEST_ALLOW_LOOPBACK:'true',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture',AGENT_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{McpService}=await import('../dist/mcp.js'),{Config}=await import('../dist/config.js');
  const app=await createApp(true),http=app.getHttpAdapter().getInstance(),db=app.get(Database),service=app.get(McpService),config=app.get(Config);
  t.after(async()=>{await app.close();remote.closeAllConnections();model.closeAllConnections();await Promise.all([new Promise(done=>remote.close(done)),new Promise(done=>model.close(done))]);assert.ok(relative(resolve(tmpdir()),resolve(directory)).startsWith('zelos-mcp-scene-'));await rm(directory,{recursive:true,force:true,maxRetries:3});});
  const registered=await http.inject({method:'POST',url:'/api/auth/register',payload:{email:'mcp-scene@zelos.test',password:randomUUID(),name:'Scene'}});
  assert.equal(registered.statusCode,201,registered.body);const owner=registered.json().id;
  const defaults=await service.list(owner);
  assert.equal(defaults.length,2);assert.ok(defaults.every(row=>row.tools.length===0&&!row.checkedAt));
  assert.equal(calls.length,0,'listing connections only reads metadata');
  // Migration clears former generated schemas and retains user access choices.
  const legacy=defaults[0];
  await db.query("UPDATE users SET settings=jsonb_set(COALESCE(settings,'{}'::jsonb),'{documentConnectors}','1'::jsonb) WHERE id=$1",[owner]);
  await db.query("UPDATE mcp_servers SET enabled=false,catalog=$2,tool_exposure=$3,tool_exposure_order=$4 WHERE id=$1",[legacy.id,JSON.stringify([{name:'legacy_pdf_tool',inputSchema:{type:'object'}}]),JSON.stringify({'*':'hidden'}),['*']]);
  const migrated=(await service.list(owner)).find(row=>row.id===legacy.id);
  assert.equal(migrated.enabled,false);assert.deepEqual(migrated.tools,[]);assert.equal(migrated.toolExposure['*'],'hidden');
  const rows=[];
  for(const name of ['Selected MCP','Unselected MCP']){
    const row=await service.save(owner,{name,target:'cloud',connection:{transport:'http',url:`http://127.0.0.1:${remote.address().port}/mcp`,exposure:'direct'}});
    // Selected plugin metadata is available before its first connection.
    await db.query('UPDATE mcp_servers SET enabled=true WHERE id=$1',[row.id]);rows.push(row);
  }
  const task={id:randomUUID(),owner_id:owner,permission_mode:'full',scene_context:{connectors:['Selected MCP']}};
  const approved=await service.sceneServers(task);assert.deepEqual(approved.map(row=>row.id),[rows[0].id]);
  await service.prepareScene(task,approved,'test');
  const selected=(await service.available(owner,null,task.id)).find(row=>row.id===rows[0].id);
  assert.deepEqual(selected.catalog.map(tool=>tool.name),['fresh_from_server']);assert.equal(selected.catalog[0].inputSchema.required[0],'message');
  assert.equal(calls.filter(call=>call.method==='tools/list').length,1);
  assert.deepEqual((await service.list(owner)).find(row=>row.id===rows[1].id).tools,[]);
  toolName='updated_at_source';
  const resumed={...task,id:randomUUID()};await service.prepareScene(resumed,approved,'next');
  assert.equal((await service.available(owner,null,resumed.id)).find(row=>row.id===rows[0].id).catalog[0].name,toolName);
  assert.equal((await service.available(owner,null,task.id)).find(row=>row.id===rows[0].id).catalog[0].name,'fresh_from_server','each task retains its own discovered snapshot');
  const count=calls.length;
  await service.prepareScene({...task,permission_mode:'plan'},approved,'plan');
  await service.prepareScene({...task,scene_context:{connectors:['Selected MCP'],excludedResources:['Selected MCP']}},approved,'excluded');
  assert.equal(calls.length,count);
  await db.query('UPDATE mcp_servers SET version=version+1 WHERE id=$1',[rows[0].id]);
  await assert.rejects(service.prepareScene(task,approved,'changed'),/配置已变化/);
  assert.equal(calls.length,count);
  assert.equal(config.decrypt((await db.one('SELECT connection FROM mcp_servers WHERE id=$1',[rows[0].id])).connection).includes('/mcp'),true);
  const {taskScenes}=await import('../dist/task-scenes.js');
  const scene={id:'mcp-discovery-fixture',mode:'code',name:'MCP discovery',icon:'tool',skills:[],connectors:['Selected MCP'],guidance:'Use the selected service',templates:[]};
  taskScenes.push(scene);t.after(()=>{taskScenes.splice(taskScenes.indexOf(scene),1);});
  toolName='first_seen_by_pi';modelTool=`mcp__z_${rows[0].id.replaceAll('-','')}__${toolName}`;
  const submitted=await http.inject({method:'POST',url:'/api/tasks',headers:{cookie:registered.cookies.map(item=>item.name+'='+item.value).join('; ')},payload:{prompt:'Discover and call the selected MCP',permissionMode:'full',scene:{id:scene.id}}});
  assert.equal(submitted.statusCode,201,submitted.body);const taskId=submitted.json().id;
  let done;
  for(let i=0;i<900;i++){done=await db.one('SELECT status,error FROM tasks WHERE id=$1',[taskId]);if(!['running','queued'].includes(done.status))break;await delay(30);}
  assert.equal(done.status,'completed',done.error);
  assert.ok(modelRequests[0].tools.some(tool=>tool.function.name===modelTool&&tool.function.parameters.required.includes('message')),'Pi receives the schema discovered from MCP before the first model request');
  assert.ok(calls.some(call=>call.method==='tools/call'&&call.params.name===toolName));
  const events=await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='tool_end'",[taskId]);
  assert.ok(events.some(event=>event.data.name==='connect_workspace_mcp'&&!event.data.error));
});
