import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

test('service image A2A runs the PI harness, validates JSON and delivers artifacts without business tools', {timeout:90000}, async()=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-a2a-harness-')),seen=[];
  const tool=(name,args)=>({role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]});
  const model=createServer(async(req,res)=>{
    let raw='';for await(const part of req)raw+=part;const input=JSON.parse(raw);seen.push(input);
    const called=input.messages.flatMap(m=>m.tool_calls||[]).map(c=>c.function.name);
    let delta;
    if(!called.includes('write'))delta=tool('write',{path:'structured-result.json',content:JSON.stringify({count:2,evidence:'fixture'})});
    else if(!called.includes('read_file'))delta=tool('read_file',{path:'structured-result.json'});
    else if(!called.includes('finish_task'))delta=tool('finish_task',{outcome:'completed',summary:'结构化结果已读取核验',checks:[{label:'结果',passed:true,evidence:'read_file 返回 count=2'}]});
    else delta={role:'assistant',content:'已完成结构化文件交付。'};
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}],usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120}})}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
  const profile = 'core';
  Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:process.env.ZELOS_TEST_DATABASE_URL || '',NODE_ENV:'test',ZELOS_IMAGE_PROFILE:profile,A2A_PUBLIC_URL:'https://external.example',A2A_INTERNAL_URL:'http://zelos:3100',ALLOW_REGISTRATION:'true',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture',
    AGENT_PROVIDER:'openai-completions',AGENT_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`,AGENT_HEADERS_JSON:'{}',PI_OFFLINE:'1'});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js');
  const app=await createApp(true),server=app.getHttpAdapter().getInstance(),db=app.get(Database);
  try{
    const registration=await server.inject({method:'POST',url:'/api/auth/register',payload:{name:'Harness',email:'a2a-harness@test.example',password:'A2A-test-2026!'}});
    const cookie=registration.cookies.map(c=>c.name+'='+c.value).join('; ');
    const credential=await server.inject({method:'POST',url:'/api/a2a/credentials',headers:{cookie},payload:{name:'harness',permissionMode:'full'}});
    const headers={host:'zelos:3100',authorization:'Bearer '+credential.json().token,'a2a-version':'1.0'};
    const rpc=async(method,params)=>{
      const response=await server.inject({method:'POST',url:'/api/a2a',headers,payload:{jsonrpc:'2.0',id:randomUUID(),method,params}});
      const data=response.json();assert.ok(!data.error,JSON.stringify(data));return data.result;
    };
    const created=(await rpc('SendMessage',{message:{messageId:randomUUID(),role:'ROLE_USER',parts:[{text:'生成用于协议验证的 JSON，读取核验后交付。'},
      {data:{type:'zelos.task.v1',resultSchema:{type:'object',required:['count'],properties:{count:{const:2},evidence:{const:'fixture'}},additionalProperties:false}}}]},configuration:{returnImmediately:true}})).task;
    let final;
    for(let i=0;i<500;i++){final=await rpc('GetTask',{id:created.id});if(!['TASK_STATE_SUBMITTED','TASK_STATE_WORKING'].includes(final.status.state))break;await delay(100);}
    assert.equal(final.status.state,'TASK_STATE_COMPLETED',JSON.stringify(final));assert.equal(final.metadata.validation.passed,true);
    assert.ok(seen.length>=4);
    const names = seen[0].tools.map(t => t.function.name);
    for (const name of ['create_document','create_spreadsheet','create_pdf','ocr_file','browse_url','convert_document','render_artifact','cloud_browser']) assert.ok(!names.includes(name), name);
    assert.doesNotMatch(JSON.stringify(seen[0].messages), /<skill name="(?:terminal-strip|extract-terminal-strip-drawings)"/);
    const health = await server.inject({method:'GET',url:'/api/health'});
    assert.equal(health.json().imageProfile,profile);
    const card = await server.inject({method:'GET',url:'/.well-known/agent-card.json'});
    assert.equal(card.statusCode,200);
    assert.deepEqual(card.json().skills.map(skill => skill.id),['task']);
    const connectors = await db.rows('SELECT id FROM mcp_servers WHERE owner_id=(SELECT owner_id FROM tasks WHERE id=$1)',[created.id]);
    assert.equal(connectors.length,0);
    const task=await db.one('SELECT owner_id,session_path,workspace_id FROM tasks WHERE id=$1',[created.id]);assert.equal(task.workspace_id,null);
    const session=await readFile(task.session_path,'utf8');assert.match(session,/toolResult/);assert.match(session,/structured-result/);
    const artifact=final.artifacts.find(a=>a.name==='structured-result.json');
    assert.equal(artifact.parts[0].url,'http://zelos:3100/api/a2a/files/'+artifact.artifactId);
    assert.equal(card.json().supportedInterfaces[0].url,'https://external.example/api/a2a');
    const output=await server.inject({method:'GET',url:new URL(artifact.parts[0].url).pathname,headers});
    assert.equal(output.statusCode,200);assert.equal(output.json().count,2);
    assert.equal(Number((await db.one('SELECT count(*) AS n FROM notifications WHERE task_id=$1',[created.id])).n),0);
  }finally{await app.close();await new Promise(resolve=>model.close(resolve));await rm(root,{recursive:true,force:true});}
});
