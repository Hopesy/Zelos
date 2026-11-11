import test from 'node:test';
import storage from '../storage-layout.cjs';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {modelAccountsFixture} from './model-accounts-fixture.mjs';
import {answerTitleRequest} from './helpers/model-title-fixture.mjs';

test('delegation selects independent supplier credentials for same-id models and preserves selection on recovery',{timeout:120000},async t=>{
  const base=await mkdtemp(join(tmpdir(),'zelos-subtask-models-')),requests=[],errors=[];
  const remote=createServer(async(req,res)=>{
    try{
      let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);
      if(answerTitleRequest(body,res))return;
      const user=JSON.stringify(body.messages.find(message=>message.role==='user')?.content),tools=body.messages.filter(message=>message.role==='tool');
      requests.push({user,authorization:req.headers.authorization,body});
      const respond=(name,args,text)=>{
        const delta=name?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{role:'assistant',content:text};
        res.writeHead(200,{'content-type':'text/event-stream'});
        res.end('data: '+JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta,finish_reason:name?'tool_calls':'stop'}],usage:{prompt_tokens:30,completion_tokens:10,total_tokens:40}})+'\n\ndata: [DONE]\n\n');
      };
      if(user.includes('MODEL_PARENT')){
        assert.equal(req.headers.authorization,'Bearer parent-private');
        if(!tools.length)return respond('delegate_tasks',{mode:'parallel',tasks:[
          {title:'Role worker',prompt:'ROLE_WORKER',agent:'worker',workspace:'isolated'},
          {title:'Explicit worker',prompt:'EXPLICIT_WORKER',provider:'anthropic',model:'worker-model',workspace:'isolated'},
          {title:'Inherited worker',prompt:'INHERITED_WORKER',workspace:'isolated'},
        ]});
        if(tools.length===1){assert.doesNotMatch(JSON.stringify(tools),/isError.{0,5}true|模型.*缺失|尚未就绪/);return respond('finish_task',{outcome:'completed',summary:'Three workers completed',checks:[{label:'workers',passed:true,evidence:'Separate suppliers checked'}]});}
        return respond(null,null,'Parent completed');
      }
      assert.equal(req.headers.authorization,user.includes('INHERITED_WORKER')?'Bearer parent-private':'Bearer worker-private');
      assert.equal(body.model,user.includes('EXPLICIT_WORKER')?'worker-model':'account-fixture');
      return respond(null,null,'Worker completed');
    }catch(error){errors.push(error);res.writeHead(500);res.end('Fixture assertion failed');}
  });
  await new Promise(done=>remote.listen(0,'127.0.0.1',done));const origin=`http://127.0.0.1:${remote.address().port}`,fixture=modelAccountsFixture(origin,['account-fixture','worker-model']);
  Object.assign(process.env,{DATA_DIR:join(base,'data'),DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_PROVIDER:'openai-completions',AGENT_MODEL:'account-fixture',AGENT_API_KEY:'parent-private',AGENT_BASE_URL:origin+'/parent/v1',AGENT_HEADERS_JSON:'{}'});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{ModelAccounts}=await import('../dist/model-accounts.js'),{TasksService}=await import('../dist/tasks.js');
  const {parseAgentDefinition}=await import('../dist/workspace-agent-definitions.js');
  const app=await createApp(true),http=app.getHttpAdapter().getInstance(),db=app.get(Database),tasks=app.get(TasksService);let cookie;
  t.after(async()=>{await app.close();fixture.restore();remote.closeAllConnections();await new Promise(done=>remote.close(done));const rel=relative(resolve(tmpdir()),resolve(base));assert.ok(rel.startsWith('zelos-subtask-models-')&&!rel.startsWith('..')&&!isAbsolute(rel));await rm(base,{recursive:true,force:true,maxRetries:5});});
  const api=async(method,path,payload)=>{const result=await http.inject({method,url:'/api'+path,payload,headers:cookie?{cookie}:{}});assert.ok(result.statusCode<400,result.body);return result;};
  const registered=await api('POST','/auth/register',{email:'subtask-models@test.example',password:randomUUID(),name:'Models'});cookie=registered.headers['set-cookie'].split(';')[0];const owner=registered.json().id;
  await app.get(ModelAccounts).credentials(owner).modify('anthropic',()=>({type:'oauth',access:'worker-private',refresh:'worker-refresh',expires:Date.now()+3600000}));
  const workspace=(await api('POST','/workspaces',{name:'Independent models'})).json(),root=storage.workspace(process.env.DATA_DIR,owner,workspace.id);
  await mkdir(join(root,'.zelos/agents'),{recursive:true});
  const role='---\nname: worker\ndescription: Worker with separate supplier\nprovider: anthropic\nmodel: account-fixture\n---\nComplete the assigned work.';
  await writeFile(join(root,'.zelos/agents/worker.md'),role);
  const parent=(await api('POST','/tasks',{prompt:'MODEL_PARENT',workspaceId:workspace.id,permissionMode:'full'})).json();let final;
  for(let n=0;n<2000;n++){final=await db.one('SELECT * FROM tasks WHERE id=$1',[parent.id]);if(!['queued','running'].includes(final.status))break;await delay(20);}
  assert.deepEqual(errors,[]);assert.equal(final.status,'completed',final.error||final.agent_state?.summary);
  const children=await db.rows('SELECT * FROM tasks WHERE parent_task_id=$1 ORDER BY subtask_index',[parent.id]);assert.equal(children.length,3);
  assert.deepEqual(children.map(child=>[child.model,child.model_provider,child.status]),[['account-fixture','anthropic','completed'],['worker-model','anthropic','completed'],['account-fixture','zelos','completed']]);
  assert.ok(requests.some(request=>request.user.includes('ROLE_WORKER')));assert.ok(requests.some(request=>request.user.includes('EXPLICIT_WORKER')));assert.ok(requests.some(request=>request.user.includes('INHERITED_WORKER')));
  assert.equal(final.model_provider,'zelos');assert.equal(children[0].subtask_spec.agentDefinition.provider,'anthropic');
  for(const child of children){const transcript=await readFile(child.session_path,'utf8');assert.ok(transcript.includes('"provider":"'+child.model_provider+'"'));assert.doesNotMatch(transcript,/parent-private|worker-private|worker-refresh/);}
  const details=await tasks.subtasks(owner,parent.id);assert.deepEqual(details.map(child=>child.model_provider),['anthropic','anthropic','zelos']);
  const {subtaskModel}=await import('../dist/subtask-model.js');
  const definition=parseAgentDefinition({path:'.zelos/agents/worker.md',hash:'fixture',content:role});
  assert.deepEqual(subtaskModel(final,{agentDefinition:definition,model:'inherit',provider:'inherit'}),{model:'account-fixture',provider:'zelos'});
  assert.throws(()=>parseAgentDefinition({path:'worker.md',hash:'fixture',content:role.replace('provider: anthropic','provider: [anthropic]')}));

  // Exercise durable dispatch and recovery without the scheduler racing fixture state edits.
  clearInterval(tasks.timer);await tasks.pollTask;
  await db.query("UPDATE tasks SET status='running' WHERE id=$1",[parent.id]);
  const spec={title:'Queued worker',prompt:'EXPLICIT_WORKER',workspace:'isolated',provider:'anthropic',model:'worker-model'};
  const dispatch=(entries,id=randomUUID())=>tasks.delegate(final,id,{mode:'parallel',background:true,tasks:entries},new AbortController().signal);
  await assert.rejects(dispatch([{...spec,provider:'unconfigured'}]),/尚未就绪/);
  await assert.rejects(dispatch([{...spec,model:'unconfigured'}]),/尚未就绪/);
  const callId=randomUUID(),[queued]=await dispatch([spec],callId);assert.equal(queued.model_provider,'anthropic');
  assert.equal((await dispatch([spec],callId))[0].id,queued.id);
  await db.query("UPDATE tasks SET status='failed' WHERE id=$1",[queued.id]);
  await assert.rejects(dispatch([{...spec,retryOf:queued.id,provider:'zelos'}]),/沿用原模型和供应商/);
  const {provider:_provider,model:_model,...inherited}=spec;
  const [resumed]=await dispatch([{...inherited,retryOf:queued.id}]);assert.equal(resumed.id,queued.id);assert.equal(resumed.model_provider,'anthropic');
  await db.query("UPDATE tasks SET status='failed' WHERE id=$1",[queued.id]);
  const [replacement]=await dispatch([{...inherited,retryOf:queued.id,replaceFailedStartup:true}]);assert.notEqual(replacement.id,queued.id);assert.equal(replacement.model_provider,'anthropic');assert.equal(replacement.model,'worker-model');
  assert.equal((await dispatch([spec],callId))[0].id,replacement.id);
  const preference={provider:'anthropic',model:'worker-model'};
  assert.deepEqual((await api('PATCH','/settings',{subtaskModel:preference})).json().settings.subtaskModel,preference);
  const [defaultWorker]=await dispatch([inherited]);assert.equal(defaultWorker.model_provider,'anthropic');assert.equal(defaultWorker.model,'worker-model');
  const [parentWorker]=await dispatch([{...inherited,provider:'inherit',model:'inherit'}]);assert.equal(parentWorker.model_provider,'zelos');assert.equal(parentWorker.model,'account-fixture');
  const [roleWorker]=await dispatch([{...inherited,agentDefinition:definition}]);assert.equal(roleWorker.model_provider,'anthropic');assert.equal(roleWorker.model,'account-fixture');
  await api('PATCH','/settings',{subtaskModel:null});
  const [clearedWorker]=await dispatch([inherited]);assert.equal(clearedWorker.model_provider,'zelos');
  assert.doesNotMatch(JSON.stringify(await db.rows("SELECT data FROM events WHERE task_id=$1 OR task_id IN (SELECT id FROM tasks WHERE parent_task_id=$1)",[parent.id])),/parent-private|worker-private|worker-refresh/);
});
