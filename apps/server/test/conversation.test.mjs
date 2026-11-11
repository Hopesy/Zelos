import storage from '../storage-layout.cjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp,rm,writeFile,mkdir,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { dialogueMessages } from './model-context.mjs';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';

test('durable user questions and native conversation branches',{timeout:180000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'zelos-conversations-'));
  Object.assign(process.env,{DATA_DIR:dir,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture-only'});
  const requests=[];const tool=(name,args)=>({role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]});
  const remote=createServer(async(req,res)=>{
    let raw='';for await(const c of req)raw+=c;const input=JSON.parse(raw);if(answerTitleRequest(input,res))return;requests.push(input);
    const user=dialogueMessages(input.messages).filter(m=>m.role==='user').at(-1);const text=JSON.stringify(user?.content||'');
    const called=input.messages.flatMap(m=>m.tool_calls||[]).map(c=>c.function.name);
    let delta={role:'assistant',content:'Reply for '+text};
    if(text.includes('QUESTION_START')&&!called.includes('ask_user'))delta=tool('ask_user',{title:'你希望使用哪一种输出格式？',options:['Markdown','PDF']});
    else if(text.includes('Markdown')&&!called.includes('finish_task'))delta=tool('finish_task',{outcome:'completed',summary:'用户选择已收到',checks:[{label:'答复',passed:true,evidence:'实际用户答复为 Markdown'}]});
    res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}]})}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(r=>remote.listen(0,'127.0.0.1',r));process.env.AGENT_BASE_URL=`http://127.0.0.1:${remote.address().port}/v1`;
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js');
  let app=await createApp(true),server=app.getHttpAdapter().getInstance(),cookie='';
  const api=async(method,path,payload,auth=cookie)=>{const r=await server.inject({method,url:'/api'+path,payload,headers:{cookie:auth}});return {status:r.statusCode,data:r.json(),cookie:r.cookies.map(c=>c.name+'='+c.value).join('; ')};};
  const owner=await api('POST','/auth/register',{email:'conversation@test.example',password:'Conversation-test-2026',name:'Conversation'});cookie=owner.cookie;
  const {McpService}=await import('../dist/mcp.js');await app.get(McpService).list(owner.data.id);
  await app.get(Database).query('UPDATE mcp_servers SET enabled=false WHERE owner_id=$1',[owner.data.id]);
  const other=await api('POST','/auth/register',{email:'other@test.example',password:'Conversation-test-2026',name:'Other'},'');
  const wait=async id=>{for(let i=0;i<500;i++){const r=await api('GET','/tasks/'+id);if(!['queued','running'].includes(r.data.status))return r.data;await delay(30);}throw Error('timeout');};
  const start=async prompt=>{const r=await api('POST','/tasks',{prompt,idempotencyKey:randomUUID()});assert.equal(r.status,201,JSON.stringify(r.data));return wait(r.data.id);};
  try{
    await t.test('ask_user actually pauses Pi and remains answerable after restart, with single-use answers',async()=>{
      const task=await start('QUESTION_START');assert.equal(task.status,'waiting',task.error);assert.equal(task.agent_state.question.options.length,2);
      const count=requests.length;await delay(400);assert.equal(requests.length,count,'waiting must not consume more model turns');
      const questionId=task.agent_state.question.id;
      await app.close();app=await createApp(true);server=app.getHttpAdapter().getInstance();
      assert.equal((await api('GET','/tasks/'+task.id)).data.status,'waiting');
      assert.equal((await api('POST',`/tasks/${task.id}/answer`,{questionId,answer:'Markdown'},other.cookie)).status,404);
      const answers=await Promise.all([api('POST',`/tasks/${task.id}/answer`,{questionId,answer:'Markdown'}),api('POST',`/tasks/${task.id}/answer`,{questionId,answer:'Markdown'})]);assert.ok(answers.every(a=>a.status===201),JSON.stringify(answers));
      const done=await wait(task.id);assert.equal(done.status,'completed',done.error);assert.equal(done.messages.filter(m=>m.content==='Markdown').length,1);assert.equal(done.events.filter(e=>e.type==='question_answer').length,1);
      assert.ok(JSON.stringify(requests.at(-1)).includes('你希望使用哪一种输出格式'));
    });
    await t.test('editing a legacy task forks, copies task-owned files and does not alter original history',async()=>{
      const original=await start('ORIGINAL_FIRST');await api('POST',`/tasks/${original.id}/messages`,{prompt:'ORIGINAL_SECOND',fileIds:[]});await wait(original.id);
      const scene=(await import('../dist/task-scenes.js')).resolveScene({id:'drawings'});
      await app.get(Database).query('UPDATE tasks SET scene_context=$2 WHERE id=$1',[original.id,JSON.stringify(scene)]);
      // New tasks share their selected workspace; this case exercises pre-workspace task-owned folders.
      await app.get(Database).query('UPDATE tasks SET workspace_id=NULL WHERE id=$1',[original.id]);
      const root=storage.workspace(dir,owner.data.id,original.id);await mkdir(join(root,'environment'),{recursive:true});await writeFile(join(root,'environment','proof.txt'),'current-file');
      const before=await api('GET','/tasks/'+original.id),tree=await api('GET',`/tasks/${original.id}/conversation`);assert.equal(tree.status,200);
      const user=tree.data.nodes.find(n=>n.role==='user'&&n.content.includes('ORIGINAL_FIRST'));assert.ok(user);
      const value={entryId:user.id,prompt:'EDITED_FIRST',idempotencyKey:randomUUID()};
      assert.equal((await api('POST',`/tasks/${original.id}/conversation/fork`,value,other.cookie)).status,404);
      const [a,b]=await Promise.all([api('POST',`/tasks/${original.id}/conversation/fork`,value),api('POST',`/tasks/${original.id}/conversation/fork`,value)]);assert.equal(a.status,201,JSON.stringify(a.data));assert.equal(a.data.id,b.data.id);
      const done=await wait(a.data.id);assert.equal(done.status,'completed',done.error);assert.equal(await readFile(join(storage.workspace(dir,owner.data.id,done.id),'environment','proof.txt'),'utf8'),'current-file');
      assert.deepEqual(done.scene_context,scene);
      const seen=requests.find(r=>JSON.stringify(r.messages.at(-1)).includes('EDITED_FIRST'));assert.ok(seen);assert.ok(!JSON.stringify(seen.messages).includes('ORIGINAL_SECOND'));assert.ok(!JSON.stringify(seen.messages).includes('ORIGINAL_FIRST'));
      assert.deepEqual((await api('GET','/tasks/'+original.id)).data.messages,before.data.messages);
      assert.equal((await api('GET',`/tasks/${original.id}/conversation`)).data.branches.length,1);
    });
    await t.test('message edit and regenerate use durable IDs, preserve the source, and reject invalid actions',async()=>{
      const original=await start('MESSAGE_ACTION_ORIGINAL');
      const user=original.messages.find(m=>m.role==='user'),assistant=original.messages.find(m=>m.role==='assistant');
      const editPath=`/tasks/${original.id}/conversation/messages/${user.id}/replay`;
      const regenPath=`/tasks/${original.id}/conversation/messages/${assistant.id}/replay`;
      const edit={action:'edit',prompt:'MESSAGE_ACTION_EDITED',idempotencyKey:randomUUID()};
      assert.equal((await api('POST',editPath,edit,other.cookie)).status,404);
      assert.equal((await api('POST',editPath,{...edit,prompt:'  '})).status,400);
      assert.equal((await api('POST',editPath,{action:'regenerate',idempotencyKey:randomUUID()})).status,400);
      assert.equal((await api('POST',regenPath,edit)).status,400);
      assert.equal((await api('POST',`/tasks/${original.id}/conversation/messages/${randomUUID()}/replay`,edit)).status,404);
      const edited=await api('POST',editPath,edit);assert.equal(edited.status,201,JSON.stringify(edited.data));
      const editedDone=await wait(edited.data.id);assert.equal(editedDone.status,'completed',editedDone.error);
      assert.equal(editedDone.messages[0].content,edit.prompt);
      const requestCount=requests.length;
      const regenerate={action:'regenerate',idempotencyKey:randomUUID()};
      const [a,b]=await Promise.all([api('POST',regenPath,regenerate),api('POST',regenPath,regenerate)]);
      assert.equal(a.status,201,JSON.stringify(a.data));assert.equal(a.data.id,b.data.id);
      const done=await wait(a.data.id);assert.equal(done.status,'completed',done.error);
      assert.equal(done.messages.filter(m=>m.role==='user').length,1);
      assert.equal(done.messages[0].content,user.content);
      const seen=requests.slice(requestCount).find(r=>JSON.stringify(r.messages).includes(user.content));
      assert.ok(seen);assert.equal(seen.messages.filter(m=>m.role==='assistant').length,0,'old reply must not become regeneration context');
      assert.deepEqual((await api('GET','/tasks/'+original.id)).data.messages,original.messages);
      assert.ok(done.events.filter(e=>e.type==='assistant').every(e=>done.messages.some(m=>m.id===e.data.messageId)),'SSE publishes persisted message IDs');
    });
    await t.test('regenerating the second identical prompt keeps its earlier context and excludes later turns',async()=>{
      const original=await start('REPEATED_PROMPT');
      await api('POST',`/tasks/${original.id}/messages`,{prompt:'REPEATED_PROMPT'});let detail=await wait(original.id);
      const selected=detail.messages.filter(m=>m.role==='assistant').at(-1);
      await api('POST',`/tasks/${original.id}/messages`,{prompt:'MUST_NOT_REPLAY_LATER'});await wait(original.id);
      const count=requests.length;
      const response=await api('POST',`/tasks/${original.id}/conversation/messages/${selected.id}/replay`,{action:'regenerate',idempotencyKey:randomUUID()});
      assert.equal(response.status,201,JSON.stringify(response.data));
      const done=await wait(response.data.id);assert.equal(done.status,'completed',done.error);
      const seen=requests[count];assert.equal(dialogueMessages(seen.messages).filter(m=>m.role==='user').length,2);
      assert.equal(seen.messages.filter(m=>JSON.stringify(m.content).includes('[ZELOS_TASK_CHECKPOINT]')).length,1,'the transient host checkpoint is not an extra user turn');
      assert.equal(seen.messages.filter(m=>m.role==='assistant').length,1);
      assert.ok(!JSON.stringify(seen.messages).includes('MUST_NOT_REPLAY_LATER'));
    });
    await t.test('branching an assistant response uses the native ancestral transcript and persists across restart',async()=>{
      const original=await start('ANCESTOR');await api('POST',`/tasks/${original.id}/messages`,{prompt:'LATER_OMITTED'});await wait(original.id);
      const tree=(await api('GET',`/tasks/${original.id}/conversation`)).data;const node=tree.nodes.find(n=>n.role==='assistant');assert.ok(node);
      const a=await api('POST',`/tasks/${original.id}/conversation/fork`,{entryId:node.id,prompt:'BRANCH_NEXT',idempotencyKey:randomUUID()});assert.equal(a.status,201,JSON.stringify(a.data));const done=await wait(a.data.id);assert.equal(done.status,'completed',done.error);
      const seen=requests.find(r=>JSON.stringify(r.messages.at(-1)).includes('BRANCH_NEXT'));assert.ok(JSON.stringify(seen.messages).includes('ANCESTOR'));assert.ok(!JSON.stringify(seen.messages).includes('LATER_OMITTED'));
      const row=await app.get(Database).one('SELECT session_path FROM tasks WHERE id=$1',[done.id]);assert.ok(row.session_path.includes(done.id));assert.match(await readFile(row.session_path,'utf8'),/parentSession/);
      await app.close();app=await createApp(true);server=app.getHttpAdapter().getInstance();assert.ok((await api('GET',`/tasks/${done.id}/conversation`)).data.nodes.some(n=>n.content.includes('BRANCH_NEXT')));
    });
  }finally{await app.close();remote.closeAllConnections();await new Promise(r=>remote.close(r));await rm(dir,{recursive:true,force:true});}
});
