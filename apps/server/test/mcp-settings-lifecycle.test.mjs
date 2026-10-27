import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {answerTitleRequest} from './helpers/model-title-fixture.mjs';

test('desktop MCP retains configured env and state across automatic catalog refreshes', {timeout:60000}, async()=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-mcp-settings-')),root=join(directory,'workspace');
 await mkdir(join(root,'.zelos'),{recursive:true});
 await writeFile(join(root,'.zelos/settings.json'),JSON.stringify({env:{MCP_CONFIGURED:'workspace-env-fixture'}}));
 const requests=[],calls=[];let selected,worker,app,catalogFailureInjected=false;
 const model=createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  const body=JSON.parse(raw);if(answerTitleRequest(body,res))return;
  requests.push(body);
  const prefix=`mcp__z_${selected.id.replaceAll('-','')}__`;
  const steps=[['tool_search',{query:'inspect',limit:8}],[prefix+'inspect',{}],[prefix+'inspect',{}],[prefix+'inspect',{}],
   ['finish_task',{outcome:'completed',summary:'会话保持验证完成',checks:[{label:'会话状态',passed:true,evidence:'两次读取已完成'}]}]];
  const step=steps[requests.length-1];
  const delta=step?{role:'assistant',tool_calls:[{index:0,id:'state-'+requests.length,type:'function',function:{name:step[0],arguments:JSON.stringify(step[1])}}]}:{role:'assistant',content:'完成'};
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:step?'tool_calls':'stop'}]})}\n\ndata: [DONE]\n\n`);
 });
 await new Promise(done=>model.listen(0,'127.0.0.1',done));
 Object.assign(process.env,{DATA_DIR:join(directory,'data'),DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'fixture',AGENT_API_KEY:'model-fixture',AGENT_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`,PI_OFFLINE:'1'});
 const wait=async predicate=>{for(let i=0;i<1000;i++){const value=await predicate();if(value)return value;await delay(25);}throw Error('Timed out');};
 try{
  const {createApp}=await import('../dist/app.js'),{DeviceExecution}=await import('../dist/device-execution.js'),{Database}=await import('../dist/database.js');
  app=await createApp(true);await app.listen(0,'127.0.0.1');
  const http=app.getHttpAdapter().getInstance(),devices=app.get(DeviceExecution),db=app.get(Database);let cookie;
  const api=async(method,path,payload)=>{const r=await http.inject({method,url:'/api'+path,payload,headers:cookie?{cookie}:{}});assert.ok(r.statusCode<300,r.body);cookie||=r.headers['set-cookie']?.split(';')[0];return r.json();};
  const user=await api('POST','/auth/register',{email:'settings@test.example',password:randomUUID(),name:'Settings QA'});
  const device=await devices.register(user.id,{name:'MCP settings desktop',platform:process.platform});
  const workspace=await devices.bind(user.id,device.id,{id:randomUUID(),name:'Settings workspace'});
  worker=spawn(process.execPath,[fileURLToPath(new URL('../dist/executor/worker.js',import.meta.url))],{windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
  worker.send({type:'start',settings:{origin:await app.getUrl(),token:device.token,stateDir:join(directory,'executor'),grants:[{id:workspace.id,name:'Settings',root}]}});
  await wait(()=>devices.online(device.id));
  const {activeSettingsVersion}=await import('../dist/workspace-execution-settings.js');
  const call=devices.call.bind(devices);devices.call=(...args)=>{
   calls.push({...args[1],settingsVersion:activeSettingsVersion()});
   if(args[1].tool==='mcp_catalog'&&!catalogFailureInjected){catalogFailureInjected=true;return Promise.reject(Error('fixture transient catalog failure'));}
   return call(...args);
  };
  selected=await api('POST','/mcp',{name:'Stateful',target:'desktop',workspaceId:workspace.id,connection:{transport:'stdio',command:process.execPath,args:[fileURLToPath(new URL('./mcp-native-fixture.mjs',import.meta.url))],env:{MCP_TEST_LOG:join(directory,'protocol.jsonl')}}});
  selected=await api('POST',`/mcp/${selected.id}/probe`,{version:selected.version});
  selected=await api('PATCH',`/mcp/${selected.id}/enabled`,{version:selected.version,enabled:true});
  const task=await api('POST','/tasks',{prompt:'验证连续两轮读取 MCP 会话状态',workspaceId:workspace.id,permissionMode:'full'});
  const done=await wait(async()=>{const row=await db.one('SELECT status,error FROM tasks WHERE id=$1',[task.id]);return !['running','queued'].includes(row.status)&&row;});
  assert.equal(done.status,'completed',done.error);
  const events=await db.rows('SELECT type,data FROM events WHERE task_id=$1 ORDER BY id',[task.id]);
  const warnings=events.filter(e=>e.type==='extension_notice'&&/工具目录刷新失败/.test(e.data.message));
  assert.equal(warnings.length,1,JSON.stringify(warnings));
  assert.match(warnings[0].data.message,/fixture transient catalog failure/);
  assert.equal(warnings[0].data.key,`mcp-catalog:${selected.id}`);
  const recovered=events.findIndex(e=>e.type==='extension_notice'&&e.data.key===warnings[0].data.key&&e.data.resolved);
  assert.ok(recovered>events.indexOf(warnings[0]),'successful refresh resolves the earlier warning');
  const values=events.filter(e=>e.type==='tool_end'&&e.data.name.endsWith('__inspect')).map(e=>JSON.parse(JSON.parse(e.data.output.text).content[0].text));
  assert.equal(values.length,3);
  for(const [index,value] of values.entries()){
   assert.equal(value.configured,true);assert.equal(value.pid,values[0].pid);assert.equal(value.count,index+1);
  }
  const operation=calls.find(c=>c.taskId===task.id&&c.tool==='mcp_request'&&c.args.operation.action==='call');
  const refreshes=calls.filter(c=>c.taskId===task.id&&c.tool==='mcp_catalog');
  assert.ok(operation.settingsVersion);assert.ok(refreshes.length>=2);
  assert.ok(refreshes.every(c=>c.settingsVersion===operation.settingsVersion));
 }finally{
  if(worker?.connected){const exited=new Promise(done=>worker.once('exit',done));worker.send({type:'shutdown'});await exited;}
  await app?.close();model.closeAllConnections();await new Promise(done=>model.close(done));
  const inside=relative(resolve(tmpdir()),resolve(directory));assert.ok(inside.startsWith('zelos-mcp-settings-')&&!inside.startsWith('..')&&!isAbsolute(inside));
  await rm(directory,{recursive:true,force:true});
 }
});
