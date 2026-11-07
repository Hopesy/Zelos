import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

test('A2A uses the real PI harness, required drawing Skill and native file tools', {timeout:90000}, async()=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-a2a-harness-')),seen=[];
  const tool=(name,args)=>({role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]});
  const model=createServer(async(req,res)=>{
    let raw='';for await(const part of req)raw+=part;const input=JSON.parse(raw);seen.push(input);
    const called=input.messages.flatMap(m=>m.tool_calls||[]).map(c=>c.function.name);
    const system=input.messages.filter(m=>['system','developer'].includes(m.role)).map(m=>m.content).join('\n');
    const location=system.match(/<skill name="extract-terminal-strip-drawings" location="([^"]+)"/)?.[1];
    let delta;
    if(!called.includes('read'))delta=tool('read',{path:location?.replace(/SKILL.md$/,'references/output-contract.md')||'missing-skill'});
    else if(!called.includes('write'))delta=tool('write',{path:'structured-result.json',content:JSON.stringify({count:2,evidence:'fixture'})});
    else if(!called.includes('read_file'))delta=tool('read_file',{path:'structured-result.json'});
    else if(!called.includes('finish_task'))delta=tool('finish_task',{outcome:'completed',summary:'结构化结果已读取核验',checks:[{label:'结果',passed:true,evidence:'read_file 返回 count=2'}]});
    else delta={role:'assistant',content:'已完成结构化文件交付。'};
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}],usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120}})}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
  Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture',
    AGENT_PROVIDER:'openai-completions',AGENT_BASE_URL:`http://127.0.0.1:${model.address().port}/v1`,AGENT_HEADERS_JSON:'{}',PI_OFFLINE:'1'});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js');
  const app=await createApp(true),server=app.getHttpAdapter().getInstance(),db=app.get(Database);
  try{
    const registration=await server.inject({method:'POST',url:'/api/auth/register',payload:{name:'Harness',email:'a2a-harness@test.example',password:'A2A-test-2026!'}});
    // This fixture exercises Skill loading and native file tools. Document MCP
    // execution has separate real local stdio/HTTP tests and independent data.
    const {McpService}=await import('../dist/mcp.js');await app.get(McpService).list(registration.json().id);
    await db.query('UPDATE mcp_servers SET enabled=false WHERE owner_id=$1',[registration.json().id]);
    const cookie=registration.cookies.map(c=>c.name+'='+c.value).join('; ');
    const credential=await server.inject({method:'POST',url:'/api/a2a/credentials',headers:{cookie},payload:{name:'harness',permissionMode:'full'}});
    const headers={authorization:'Bearer '+credential.json().token,'a2a-version':'1.0'};
    const rpc=async(method,params)=>{
      const response=await server.inject({method:'POST',url:'/api/a2a',headers,payload:{jsonrpc:'2.0',id:randomUUID(),method,params}});
      const data=response.json();assert.ok(!data.error,JSON.stringify(data));return data.result;
    };
    const created=(await rpc('SendMessage',{message:{messageId:randomUUID(),role:'ROLE_USER',parts:[{text:'加载图纸技能并生成用于协议验证的 JSON，不进行真实识别。'},
      {data:{type:'zelos.task.v1',scene:{id:'drawings'},resultSchema:{type:'object',required:['count'],properties:{count:{const:2},evidence:{const:'fixture'}},additionalProperties:false}}}]},configuration:{returnImmediately:true}})).task;
    let final;
    for(let i=0;i<500;i++){final=await rpc('GetTask',{id:created.id});if(!['TASK_STATE_SUBMITTED','TASK_STATE_WORKING'].includes(final.status.state))break;await delay(100);}
    assert.equal(final.status.state,'TASK_STATE_COMPLETED',JSON.stringify(final));assert.equal(final.metadata.validation.passed,true);
    assert.ok(seen.length>=5);assert.match(JSON.stringify(seen[0].messages),/extract-terminal-strip-drawings/);
    const event=await db.one("SELECT data FROM events WHERE task_id=$1 AND type='scene_ready'",[created.id]);assert.deepEqual(event.data.skills,['extract-terminal-strip-drawings']);
    const task=await db.one('SELECT owner_id,session_path,workspace_id FROM tasks WHERE id=$1',[created.id]);assert.equal(task.workspace_id,null);
    const session=await readFile(task.session_path,'utf8');assert.match(session,/toolResult/);assert.match(session,/structured-result/);
    const output=await server.inject({method:'GET',url:'/api/a2a/files/'+final.artifacts.find(a=>a.name==='structured-result.json').artifactId,headers});
    assert.equal(output.statusCode,200);assert.equal(output.json().count,2);
    assert.equal(Number((await db.one('SELECT count(*) AS n FROM notifications WHERE task_id=$1',[created.id])).n),0);
  }finally{await app.close();await new Promise(resolve=>model.close(resolve));await rm(root,{recursive:true,force:true});}
});
