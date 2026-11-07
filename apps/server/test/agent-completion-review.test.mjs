import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {randomUUID,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import './helpers/no-container-bootstrap.mjs';
import {installLocalProcessWorkspace} from './helpers/local-process-workspace.mjs';
import {answerTitleRequest} from './helpers/model-title-fixture.mjs';
import {taskWorkspaceRoot} from '../dist/workspace-catalog.js';

const completed=['finish_task',{outcome:'completed',summary:'成果已核验',checks:[{label:'成果',passed:true,evidence:'result.txt 内容为 retained-result'}]}];
const content='retained-result',sha=value=>createHash('sha256').update(value).digest('hex');
const write=['bash',{command:"printf 'retained-result' > result.txt"}];
const publish=['publish_file',{path:'result.txt'}];
const inspect=['bash',{command:"printf 'checked' > review.txt; cat result.txt"}];
const blocked=['finish_task',{outcome:'blocked',summary:'缺少后续输入',checks:[{label:'输入',passed:false,evidence:'等待补充原件'}]}];

test('Pi completion review preserves verified artifacts and bounded native continuation',{timeout:180000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-completion-review-')),executions=[];
  let app,db,owner,restore,scenario,cookie='';
  const remote=createServer(async(req,res)=>{
    try{
      let body='';for await(const chunk of req)body+=chunk;
      const request=JSON.parse(body);if(answerTitleRequest(request,res))return;
      scenario.requests.push(request);
      let call=scenario.calls[scenario.requests.length-1];
      if(typeof call==='function')call=await call(request);
      const finishReason=call?.finishReason;
      if(finishReason)call=null;
      const delta=call?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name:call[0],arguments:JSON.stringify(call[1])}}]}:{role:'assistant',content:'成果处理完成'};
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:finishReason||(call?'tool_calls':'stop')}]})}\n\ndata: [DONE]\n\n`);
    }catch(error){scenario.error=error;res.writeHead(500);res.end('fixture failure');}
  });
  await new Promise(done=>remote.listen(0,'127.0.0.1',done));
  Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_PROVIDER:'openai-completions',AGENT_MODEL:'fixture',AGENT_API_KEY:'local-fixture-only',AGENT_BASE_URL:`http://127.0.0.1:${remote.address().port}/v1`});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js');
  const {TasksService}=await import('../dist/tasks.js'),{AgentCoordination}=await import('../dist/agent-coordination.js');
  const {AgentExecution}=await import('../dist/agent-execution.js'),{AgentCheckpoint}=await import('../dist/agent-checkpoint.js');
  try{
    app=await createApp(true);db=app.get(Database);restore=installLocalProcessWorkspace(app,{dataDir:root,onExecution:e=>executions.push(e)});
    const http=app.getHttpAdapter().getInstance();
    const api=async(method,url,payload)=>{const r=await http.inject({method,url:'/api'+url,payload,headers:{cookie}});assert.ok(r.statusCode<400,r.body);return r;};
    const registered=await api('POST','/auth/register',{email:'completion@test.example',name:'Owner',password:randomUUID()});owner=registered.json();cookie=registered.cookies.map(c=>`${c.name}=${c.value}`).join('; ');
    const run=async(calls,options={},project=false)=>{
      scenario={calls,requests:[]};executions.length=0;
      const value={prompt:'生成 result.txt，发布并核对成果',permissionMode:'full',...options};
      const id=project?(await app.get(TasksService).create(owner.id,value,false,false,{source:'a2a',created:async(tx,task)=>{await tx.query('UPDATE tasks SET coordination_id=id WHERE id=$1',[task.id]);}})).id:(await api('POST','/tasks',value)).json().id;
      scenario.id=id;
      const deadline=Date.now()+60000;let task;
      while(Date.now()<deadline){task=await db.one('SELECT * FROM tasks WHERE id=$1',[id]);if(!['queued','running'].includes(task.status))break;await delay(50);}
      if(scenario.error)throw scenario.error;
      assert.ok(!['queued','running'].includes(task.status),'task must settle');
      const events=await db.rows('SELECT type,data FROM events WHERE task_id=$1 ORDER BY id',[id]);
      return {task,events,requests:scenario.requests,reviews:events.filter(e=>e.type==='completion_review'),ends:events.filter(e=>e.type==='tool_end')};
    };
    await t.test('Bash after the first recovery and successful finish receives a second review and retains the original publication',async()=>{
      const result=await run([write,publish,null,completed,inspect,null,completed,null]);
      assert.equal(result.task.status,'completed',JSON.stringify(result.ends));
      assert.equal(result.reviews.length,2);
      assert.equal(result.requests.length,8);
      assert.ok(JSON.stringify(result.requests[6].messages).includes('finish_task'));
      assert.equal(executions.length,2,'completed writes are not replayed');
      const files=await db.rows("SELECT * FROM files WHERE task_id=$1 AND name='result.txt'",[result.task.id]);assert.equal(files.length,1);
      const bytes=await readFile(join(taskWorkspaceRoot(root,result.task),'result.txt'));assert.equal(sha(bytes),sha(content));
      const download=await api('GET',`/files/${files[0].id}/download`);assert.equal(sha(download.rawPayload),sha(content));
      assert.equal(result.ends.filter(e=>e.data.name==='finish_task'&&!e.data.error).length,2);
      const entries=(await readFile(result.task.session_path,'utf8')).trim().split('\n').map(JSON.parse);
      assert.equal(entries.filter(e=>e.type==='custom_message'&&e.customType==='zelos-verification'&&e.display===false).length,2);
      assert.ok(!entries.some(e=>e.type==='message'&&e.message.role==='user'&&JSON.stringify(e).includes('ZELOS_VERIFY')));
    });
    await t.test('initial omission uses one native review; already verified work uses none',async()=>{
      let result=await run([write,null,completed,null]);
      assert.equal(result.task.status,'completed');assert.equal(result.reviews.length,1);assert.equal(result.requests.length,4);
      result=await run([write,completed,null]);
      assert.equal(result.task.status,'completed');assert.equal(result.reviews.length,0);assert.equal(result.requests.length,3);
    });
    await t.test('unknown tool recovery uses the native loadout and preserves successful effects',async()=>{
      const missing=['codemodule_placeholder',{}];
      const result=await run([missing,missing,missing,request=>{
        const messages=JSON.stringify(request.messages);
        assert.match(messages,/ZELOS_TOOL_RECOVERY/);
        assert.match(messages,/tool_search/);
        assert.match(messages,/codemode/);
        return write;
      },publish,completed,null]);
      assert.equal(result.task.status,'completed');assert.equal(result.requests.length,7);
      assert.equal(executions.length,1);
      assert.deepEqual(result.events.filter(e=>e.type==='tool_recovery').map(e=>e.data.status),['requested','recovered']);
      const entries=(await readFile(result.task.session_path,'utf8')).trim().split('\n').map(JSON.parse);
      assert.equal(entries.filter(e=>e.type==='custom_message'&&e.customType==='zelos-tool-recovery').length,1);
      assert.equal(sha(await readFile(join(taskWorkspaceRoot(root,result.task),'result.txt'))),sha(content));
    });
    await t.test('persistent unknown tools stop after six turns with the original file retained',async()=>{
      const missing=['codemodule_placeholder',{}];
      const result=await run([write,...Array.from({length:8},()=>missing),null]);
      assert.equal(result.task.status,'failed');assert.match(result.task.error,/工具.*连续/);
      assert.equal(result.requests.length,7,'one write plus six failed turns');
      assert.equal(executions.length,1);assert.equal(result.reviews.length,0);
      assert.deepEqual(result.events.filter(e=>e.type==='tool_recovery').map(e=>e.data.status),['requested','exhausted']);
      assert.equal(result.task.agent_state.toolRecovery.consecutive,6);
      assert.equal(sha(await readFile(join(taskWorkspaceRoot(root,result.task),'result.txt'))),sha(content));
    });
    await t.test('a registered tool attempt resets unknown-tool streaks and cancellation remains authoritative',async()=>{
      const missing=['codemodule_placeholder',{}];
      let result=await run([missing,missing,write,missing,missing,publish,completed,null]);
      assert.equal(result.task.status,'completed');assert.equal(result.requests.length,8);
      assert.equal(result.events.filter(e=>e.type==='tool_recovery').length,0);assert.equal(executions.length,1);
      result=await run([missing,missing,missing,async()=>{await api('POST',`/tasks/${scenario.id}/cancel`);return write;}]);
      assert.equal(result.task.status,'cancelled');assert.equal(result.requests.length,4);assert.equal(executions.length,0);
    });
    await t.test('continued omission stops after two provider continuations and preserves one write',async()=>{
      const result=await run([write,null,null,null]);
      assert.equal(result.task.status,'blocked');assert.match(result.task.error,/核验/);
      assert.equal(result.requests.length,4);assert.equal(executions.length,1);
      assert.deepEqual(result.reviews.map(e=>[e.data.attempt,e.data.status]),[[1,'requested'],[2,'requested'],[2,'exhausted']]);
    });
    await t.test('explicit blocked and output truncation retain their terminal cause',async()=>{
      let result=await run([write,blocked,null]);
      assert.equal(result.task.status,'blocked');assert.equal(result.task.agent_state.summary,'缺少后续输入');assert.equal(result.reviews.length,0);assert.equal(result.requests.length,3);
      result=await run([write,{finishReason:'length'}]);
      assert.equal(result.task.status,'blocked');assert.match(result.task.error,/容量上限/);assert.equal(result.reviews.length,0);assert.equal(result.requests.length,2);
    });
    await t.test('an uncertain receipt stays pending and triggers no automatic retry',async()=>{
      const key=randomUUID();
      const result=await run([write,async()=>{
        await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'tool_receipt',$2)",[scenario.id,JSON.stringify({key,name:'bash',status:'started',callId:'lost-receipt'})]);return null;
      }]);
      assert.equal(result.task.status,'blocked');assert.match(result.task.error,/操作结果需要核对/);
      assert.equal(result.requests.length,2);assert.equal(result.reviews.length,0);assert.equal(executions.length,1);
      assert.equal(result.events.filter(e=>e.type==='tool_receipt'&&e.data.key===key).length,1);
    });
    await t.test('cancelling during a native review stops further tool execution',async()=>{
      const result=await run([write,null,async()=>{await api('POST',`/tasks/${scenario.id}/cancel`);return completed;}]);
      assert.equal(result.task.status,'cancelled');assert.equal(result.requests.length,3);
      assert.equal(result.reviews.filter(e=>e.data.status==='requested').length,1);assert.equal(executions.length,1);
      assert.equal(result.ends.filter(e=>e.data.name==='finish_task').length,0);
    });
    await t.test('read-only plan completion keeps pending implementation steps without a review',async()=>{
      const result=await run([['update_plan',{steps:[{id:'future',title:'实现方案',status:'pending'}]}],null],{permissionMode:'plan'});
      assert.equal(result.task.status,'completed');assert.equal(result.task.agent_state.steps[0].status,'pending');assert.equal(result.reviews.length,0);assert.equal(result.requests.length,2);
    });
    await t.test('late child delivery and acknowledgement after verification get a fresh final check',async()=>{
      let messageId;
      const result=await run([write,publish,null,completed,async()=>{
        const childId=randomUUID();
        await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,parent_task_id,coordination_id,subtask_spec,output) VALUES($1,$2,'Child','Fixture','completed',$3,$3,$4,'Child result')",[childId,owner.id,scenario.id,JSON.stringify({background:true,workspace:'isolated'})]);
        const child=await db.one('SELECT * FROM tasks WHERE id=$1',[childId]);
        await db.transaction(tx=>new AgentCoordination(db).publishResult(tx,child,'late-result','completed'));
        messageId=(await db.one('SELECT id FROM agent_messages WHERE sender_id=$1',[childId])).id;
        return null;
      },request=>{
        assert.ok(JSON.stringify(request.messages).includes(messageId),'native Pi consumes the durable child delivery');
        return ['ack_agent_message',{messageId}];
      },null,completed,null],{},true);
      assert.equal(result.task.status,'completed',JSON.stringify(result.ends));
      assert.equal(result.reviews.length,2);assert.equal(result.requests.length,9);assert.equal(executions.length,1);
      assert.equal(result.ends.filter(e=>e.data.name==='ack_agent_message'&&!e.data.error).length,1);
      assert.equal(result.events.filter(e=>e.type==='input_delivered'&&e.data.key===messageId).length,1);
      assert.ok((await db.one('SELECT processed_at FROM agent_messages WHERE id=$1',[messageId])).processed_at);
      assert.equal((await db.rows("SELECT id FROM files WHERE task_id=$1 AND name='result.txt'",[result.task.id])).length,1);
    });
    await t.test('active children and explicit stop conditions settle through their existing recovery paths',async()=>{
      const task={id:randomUUID(),owner_id:owner.id,permission_mode:'full'};
      await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,coordination_id) VALUES($1,$2,'Guard','Guard','completed',$1)",[task.id,owner.id]);
      for(const state of [{outcome:'blocked'},{outcome:'waiting'},{outcome:'completed'},{responseIncomplete:true},{contextRecoveryFailed:true},{termination:{kind:'tool',name:'return_result',callId:'done'}},{inputHandled:true}]){
        const execution=new AgentExecution(db,task,{},async()=>{},()=>{});
        Object.assign(execution.state,{verificationNeeded:true},state);
        assert.equal(await execution.requestCompletionReview(),undefined,JSON.stringify(state));assert.equal(execution.state.completionReview,undefined);
      }
      const child=randomUUID();
      await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,parent_task_id,coordination_id,subtask_spec) VALUES($1,$2,'Pending child','Fixture','waiting',$3,$3,$4)",[child,owner.id,task.id,JSON.stringify({background:true})]);
      const execution=new AgentExecution(db,task,{},async()=>{},()=>{});execution.state.verificationNeeded=true;
      assert.equal(await execution.requestCompletionReview(),undefined);
      assert.equal((await execution.finish(true)).outcome,'waiting');assert.equal(execution.state.coordinationWait,true);
    });
    await t.test('a failed finish check stays blocked with its original pending plan',async()=>{
      const result=await run([['update_plan',{steps:[{id:'pending',title:'待完成工作',status:'pending'}]}],null,completed,blocked,null]);
      assert.equal(result.task.status,'blocked');assert.equal(result.task.agent_state.steps[0].status,'pending');
      assert.equal(result.ends.filter(e=>e.data.name==='finish_task'&&e.data.error).length,1);assert.equal(result.reviews.length,1);
    });
    await t.test('extension recreation preserves the review budget and persistence failure halts the session',async()=>{
      const task={id:randomUUID(),owner_id:owner.id,permission_mode:'full'};
      await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES($1,$2,'Budget','Budget','completed')",[task.id,owner.id]);
      const events=[],execution=new AgentExecution(db,task,{},async(type,data)=>events.push({type,data}),()=>{});execution.state.verificationNeeded=true;
      const checkpoint=new AgentCheckpoint(db,task.id,execution,[],8192),context={signal:new AbortController().signal};
      for(let i=0;i<4;i++){
        const result=await checkpoint.extension().handlers.get('agent_before_settle')[0]({outcome:'completed'},context);
        assert.equal(!!result?.continue,i<2);
      }
      assert.equal(events.filter(e=>e.type==='completion_review').length,3);
      assert.deepEqual((await db.one('SELECT agent_state FROM tasks WHERE id=$1',[task.id])).agent_state.completionReview,{attempt:2,status:'exhausted'});
      let aborted=false;
      const broken=new AgentExecution(db,task,{},async type=>{if(type==='completion_review')throw Error('receipt unavailable');},()=>{aborted=true;});broken.state.verificationNeeded=true;
      const brokenCheckpoint=new AgentCheckpoint(db,task.id,broken,[],8192);
      await assert.rejects(brokenCheckpoint.extension().handlers.get('agent_before_settle')[0]({outcome:'completed'},context),/结束核验状态/);
      assert.equal(aborted,true);assert.ok(broken.failure);
    });
    await t.test('tool recovery survives extension reload and excludes registered errors and mixed batches',async()=>{
      const {toolRecoveryExtension}=await import('../dist/agent-tool-recovery.js');
      const task={id:randomUUID(),owner_id:owner.id,permission_mode:'full'};
      await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES($1,$2,'Tool recovery','Guard','completed')",[task.id,owner.id]);
      const events=[],execution=new AgentExecution(db,task,{},async()=>{},()=>{});
      const session={getToolDefinition:name=>name==='known'?{}:undefined,getActiveToolNames:()=>['known','tool_search']};
      const turn=(names=['absent'])=>({outcome:'completed',message:{role:'assistant',content:names.map((name,i)=>({type:'toolCall',id:String(i),name,arguments:{}}))},
        toolResults:names.map((name,i)=>({toolCallId:String(i),toolName:name,isError:true,content:[{type:'text',text:`Tool ${name} not found`}]}))});
      const handle=(target=execution,emit=async(type,data)=>events.push({type,data}))=>toolRecoveryExtension(target,()=>session,emit).handlers.get('turn_end')[0];
      const context={signal:new AbortController().signal};
      await handle()(turn(),context);await handle()(turn(),context);
      const hint=await handle()(turn(),context);assert.equal(hint.entries[0].customType,'zelos-tool-recovery');
      assert.equal(execution.state.toolRecovery.consecutive,3);
      await handle()(turn(['known']),context);assert.equal(execution.state.toolRecovery.consecutive,0);
      await handle()(turn(),context);await handle()(turn(['absent','known']),context);assert.equal(execution.state.toolRecovery.consecutive,0);
      await handle()(turn(),context);
      const aborted=AbortSignal.abort();await handle()(turn(),{signal:aborted});assert.equal(execution.state.toolRecovery.consecutive,1);
      let stopped=false;const broken=new AgentExecution(db,task,{},async()=>{},()=>{stopped=true;});
      broken.state.toolRecovery={consecutive:2,status:'observing',names:['absent']};
      await assert.rejects(handle(broken,async()=>{throw Error('unavailable');})(turn(),context),/工具恢复状态/);
      assert.equal(stopped,true);assert.ok(broken.failure);
    });
  }finally{
    await app?.close();restore?.();remote.closeAllConnections();await new Promise(done=>remote.close(done));
    const inside=relative(resolve(tmpdir()),resolve(root));assert.ok(inside.startsWith('zelos-completion-review-')&&!inside.includes('..')&&!isAbsolute(inside));await rm(root,{recursive:true,force:true,maxRetries:4});
  }
});
