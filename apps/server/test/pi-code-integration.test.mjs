import test from 'node:test';
import storage from '../storage-layout.cjs';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {answerTitleRequest} from './helpers/model-title-fixture.mjs';

test('real Pi task uses account-scoped prompt/agent hooks and settles an async cloud hook',{timeout:90000},async t=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-pi-code-integration-'));let promptCalls=0,agentCalls=0;const traces=[];
 const remote=createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);if(answerTitleRequest(body,res))return;
  assert.equal(req.headers.authorization,'Bearer isolated-hook-fixture');
  const system=JSON.stringify(body.messages.filter(message=>['system','developer'].includes(message.role)));
  const tools=body.messages.filter(message=>message.role==='tool');
  const call=(name,args)=>({role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]});
  let delta;
  if(system.includes('Claude Code hook evaluating')){promptCalls++;delta={role:'assistant',content:'{"ok":true}'};}
  else if(system.includes('Verify the supplied condition')){
   agentCalls++;assert.ok(body.tools.every(tool=>['read','read_file','grep','find','ls','search_file','list_files'].includes(tool.function.name)));
   if(!tools.length){assert.match(JSON.stringify(body.messages),/task_summary|last_assistant_message/);delta=call('read',{path:'proof.txt'});}
   else{assert.match(JSON.stringify(tools),/HOOK_PROOF/);delta={role:'assistant',content:'{"ok":true}'};}
  }else{
   const called=body.messages.flatMap(message=>message.tool_calls||[]).map(tool=>tool.function.name);
   delta=!called.includes('write')?call('write',{path:'proof.txt',content:'HOOK_PROOF'}):!called.includes('read_file')?call('read_file',{path:'proof.txt'}):!called.includes('finish_task')?call('finish_task',{outcome:'completed',summary:'Verified proof',checks:[{label:'read back',passed:true,evidence:'HOOK_PROOF'}]}):{role:'assistant',content:'Verified proof'};
  }
  traces.push({kind:system.includes('Claude Code hook evaluating')?'prompt':system.includes('Verify the supplied condition')?'agent':'task',delta});
  res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}],usage:{prompt_tokens:12,completion_tokens:8,total_tokens:20}})}\n\ndata: [DONE]\n\n`);
 });
 await new Promise(done=>remote.listen(0,'127.0.0.1',done));
 Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_PROVIDER:'openai-completions',AGENT_API_KEY:'isolated-hook-fixture',AGENT_BASE_URL:`http://127.0.0.1:${remote.address().port}/v1`});
 const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{WorkspacesService}=await import('../dist/workspaces.js');const app=await createApp(true),http=app.getHttpAdapter().getInstance(),db=app.get(Database);let cookie;
 t.after(async()=>{try{for(const task of await db.rows('SELECT * FROM tasks'))await app.get(WorkspacesService).stopTask(task);}finally{await app.close();remote.closeAllConnections();await new Promise(done=>remote.close(done));const rel=relative(resolve(tmpdir()),resolve(directory));assert.ok(rel.startsWith('zelos-pi-code-integration-')&&!isAbsolute(rel));await rm(directory,{recursive:true,force:true,maxRetries:5});}});
 const api=async(method,path,payload)=>{const result=await http.inject({method,url:'/api'+path,payload,headers:cookie?{cookie}:{}});assert.ok(result.statusCode<400,result.body);return result;};
 const owner=await api('POST','/auth/register',{email:'hooks@test.example',password:randomUUID(),name:'Hooks'});cookie=owner.headers['set-cookie'].split(';')[0];
 const {McpService}=await import('../dist/mcp.js');await app.get(McpService).list(owner.json().id);
 await db.query('UPDATE mcp_servers SET enabled=false WHERE owner_id=$1',[owner.json().id]);
 const workspace=(await api('POST','/workspaces',{name:'Hook fixture'})).json();const root=storage.workspace(directory,owner.json().id,workspace.id);await mkdir(join(root,'.claude'),{recursive:true});
 await writeFile(join(root,'.claude/settings.json'),JSON.stringify({hooks:{
  SessionStart:[{hooks:[{type:'prompt',prompt:'Confirm the fixture may start.'}]}],
  PreToolUse:[{matcher:'Write',hooks:[{type:'prompt',prompt:'Check $ARGUMENTS'}]}],
  PostToolUse:[{matcher:'Write',hooks:[{type:'command',command:'node -e "console.log(JSON.stringify({systemMessage:\'async fixture done\'}))"',async:true}]}],
  Stop:[{hooks:[{type:'agent',prompt:'Read proof.txt and verify the result: $ARGUMENTS'}]}],
 }}));
 const task=(await api('POST','/tasks',{prompt:'Create proof.txt and verify it.',workspaceId:workspace.id,permissionMode:'full'})).json();let done;
 for(let n=0;n<2500;n++){done=await db.one('SELECT * FROM tasks WHERE id=$1',[task.id]);if(!['queued','running'].includes(done.status))break;await delay(20);}
 const evidence=await db.rows("SELECT data FROM events WHERE task_id=$1 AND type='tool_end'",[task.id]);
 assert.equal(done.status,'completed',JSON.stringify({error:done.error||done.agent_state.summary,traces,evidence}));assert.equal(done.agent_state.verificationNeeded,false);
 assert.equal(promptCalls,2);assert.equal(agentCalls,2);
 const events=await db.rows('SELECT type,data FROM events WHERE task_id=$1',[task.id]);assert.ok(events.some(event=>event.type==='extension_notice'&&event.data.message==='async fixture done'));
 const receipts=events.filter(event=>event.type==='tool_receipt'&&event.data.name==='run_workspace_hook');assert.equal(receipts.filter(event=>event.data.status==='started').length,4);assert.equal(receipts.filter(event=>event.data.status==='completed').length,4);
 const usage=await db.rows("SELECT id FROM usage_entries WHERE resource_id=$1 AND purpose='workspace-hook'",[task.id]);assert.equal(usage.length,4);
});
