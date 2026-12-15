import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { ModelRuntime, SessionManager } from '@earendil-works/pi-coding-agent';
import { modelOptionsSchema } from '../dist/agent-policy.js';
import { createModelRuntime } from '../dist/model-runtime.js';

const cleanup = async directory => { const inside=relative(resolve(tmpdir()),resolve(directory));assert.ok(inside.startsWith('zelos-advanced-')&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100}); };
const stream = (res, delta) => {res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}],usage:{prompt_tokens:40,completion_tokens:10,total_tokens:50}})}\n\ndata: [DONE]\n\n`);};

test('sampling reaches native request payload at the effective thinking level and ambient keys stay unavailable',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-advanced-sampling-')),requests=[];
  const server=createServer(async(req,res)=>{let raw='';for await(const part of req)raw+=part;requests.push(JSON.parse(raw));stream(res,{role:'assistant',content:'ok'});});
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  const previous=process.env.OPENROUTER_API_KEY;process.env.OPENROUTER_API_KEY='must-not-be-used';
  try{
    const options=modelOptionsSchema.parse({samplingParams:{temperature:0.7,top_p:0.9},samplingParamsByThinkingLevel:{high:{temperature:0.2},max:{temperature:0.1}}});
    assert.equal(modelOptionsSchema.safeParse({samplingParams:{model:'override'}}).success,false);
    assert.equal(modelOptionsSchema.safeParse({samplingParamsByThinkingLevel:{off:{temperature:1}}}).success,false);
    assert.equal(modelOptionsSchema.safeParse({samplingParams:{temperature:9}}).success,false);
    const runtime=await createModelRuntime({provider:'openai-completions',model:'fixture',modelIds:['fixture','other'],baseUrl:`http://127.0.0.1:${server.address().port}/v1`,apiKey:'local-fixture-key',options},directory,4096);
    for(const level of ['high','max','low'])assert.equal((await runtime.completeSimple(runtime.getModel('zelos','fixture'),{messages:[{role:'user',content:'test',timestamp:1}]},{reasoning:level})).stopReason,'stop');
    assert.deepEqual(requests.map(r=>r.temperature),[0.2,0.1,0.7]);assert.ok(requests.every(r=>r.top_p===0.9));
    assert.deepEqual(runtime.getModel('zelos','other').samplingParamsByThinkingLevel,options.samplingParamsByThinkingLevel);
    assert.deepEqual(await runtime.getAvailableOfType('image','openrouter'),[]);
  }finally{if(previous===undefined)delete process.env.OPENROUTER_API_KEY;else process.env.OPENROUTER_API_KEY=previous;server.closeAllConnections();await new Promise(done=>server.close(done));await cleanup(directory);}
});

test('native Codemode model APIs have inline approval, per-model usage, owned images, cancellation and recovery', {timeout:150000}, async t=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-advanced-models-'));
  const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
  let source='',requests=[],effects=[],slow=false,denied=false;
  const server=createServer(async(req,res)=>{
    let raw='';for await(const part of req)raw+=part;const body=JSON.parse(raw);
    if(body.model==='fixture-image'){
      assert.equal(req.method,'POST');assert.equal(req.url,'/v1/images');
      assert.equal(body.prompt,'draw');assert.equal(body.response_format,'b64_json');
      assert.equal(req.headers.authorization,'Bearer account-model-key');effects.push('image');
      if(slow)await delay(400);
      res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:'image-result',data:[{b64_json:png,media_type:'image/png'}],usage:{prompt_tokens:100,completion_tokens:20}}));return;
    }
    requests.push(body);const n=body.messages.flatMap(m=>m.tool_calls||[]).length;
    const delta=n===0?{role:'assistant',tool_calls:[{index:0,id:'script',type:'function',function:{name:'codemode',arguments:JSON.stringify({code:source})}}]}:n===1?{role:'assistant',tool_calls:[{index:0,id:'finish',type:'function',function:{name:'finish_task',arguments:JSON.stringify({outcome:denied?'blocked':'completed',summary:'模型接口核验',checks:[{label:'核对执行',passed:!denied,evidence:'fixture response'}]})}}]}:{role:'assistant',content:'完成'};
    stream(res,delta);
  });await new Promise(done=>server.listen(0,'127.0.0.1',done));const endpoint=`http://127.0.0.1:${server.address().port}/v1`;
  const originalCreate=ModelRuntime.create;
  const {generateImages}=await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-ai'))),'api/openrouter-images.js')).href);
  ModelRuntime.create=async function(options){
    const runtime=await originalCreate.call(this,options);
    runtime.registerProvider('fixture-models',{baseUrl:endpoint,api:'openai-completions',
      images:{'openrouter-images':{generateImages}},
      classifiers:{'fixture-classifier':{classify:async(model,context,options)=>{
        assert.equal(options.apiKey,'account-model-key');effects.push('classifier');if(slow)await delay(5000,undefined,{signal:options.signal});
        return {api:model.api,provider:model.provider,model:model.id,answers:{ok:{type:'bool',probability:0.9}},stopReason:'stop',timestamp:Date.now(),usage:{input:200,output:10,cacheRead:0,cacheWrite:0,totalTokens:210,cost:{input:0.0004,output:0.00003,cacheRead:0,cacheWrite:0,total:0.00043}}};
      }}},models:[
        {id:'fixture-image',name:'Image',type:'image',api:'openrouter-images',input:['text','image'],output:['image','text'],cost:{input:1,output:3,cacheRead:0,cacheWrite:0}},
        {id:'fixture-classifier',name:'Classifier',type:'classifier',api:'fixture-classifier',input:['text'],contextWindow:8192,cost:{input:2,output:3,cacheRead:0,cacheWrite:0}},
      ]});
    await runtime.setRuntimeApiKey('fixture-models','account-model-key');return runtime;
  };
  Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_PROVIDER:'openai-completions',AGENT_MODEL:'fixture',AGENT_API_KEY:'chat-fixture-key',AGENT_BASE_URL:endpoint,AGENT_HEADERS_JSON:'{}',AGENT_CONCURRENCY:'1',PI_OFFLINE:'1'});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{AgentService}=await import('../dist/agent.js');
  const app=await createApp(true),http=app.getHttpAdapter().getInstance(),db=app.get(Database),agent=app.get(AgentService);
  let cookie,owner;
  const api=async(method,path,body)=>{const result=await http.inject({method,url:'/api'+path,payload:body,headers:cookie?{cookie}:{}});return {status:result.statusCode,data:result.json(),cookie:result.cookies.map(c=>`${c.name}=${c.value}`).join('; ')};};
  const history=id=>db.rows('SELECT type,data FROM events WHERE task_id=$1 ORDER BY id',[id]);
  const wait=async(id,predicate=row=>!['running','queued'].includes(row.status))=>{for(let i=0;i<1000;i++){const row=await db.one('SELECT * FROM tasks WHERE id=$1',[id]);if(await predicate(row))return row;if(['failed','completed','blocked','cancelled'].includes(row.status))throw Error('Unexpected terminal state '+JSON.stringify(row.agent_state)+' '+JSON.stringify(await history(id)));await delay(20);}throw Error('Timed out '+JSON.stringify(await history(id)));};
  const output=async id=>(await history(id)).find(e=>e.type==='tool_end'&&e.data.name==='codemode')?.data.output?.text;
  const start=async(code,permissionMode='default')=>{source=code;requests=[];effects=[];const result=await api('POST','/tasks',{prompt:'核验原生模型接口',permissionMode});assert.equal(result.status,201);return result.data.id;};
  const question=(id,previous)=>wait(id,row=>row.agent_state?.question?.kind==='permission'&&row.agent_state.question.id!==previous);
  const answer=(row,text='总是允许')=>api('POST',`/tasks/${row.id}/answer`,{questionId:row.agent_state.question.id,answer:text});
  const classify=`models.classify(await models.getModelOfType('classifier','fixture-models','fixture-classifier'),{state:{value:1},questions:{ok:{type:'bool',instructions:'valid?',criteria:{true:'yes',false:'no'}}}})`;
  const generate=`models.generateImages({...await models.getModelOfType('image','fixture-models','fixture-image'),baseUrl:'https://must-never-receive-key.invalid'}, {input:[{type:'text',text:'draw'}]})`;
  try{
    const user=await api('POST','/auth/register',{email:'advanced@fixture.test',password:randomUUID(),name:'Advanced'});assert.equal(user.status,201);cookie=user.cookie;owner=user.data.id;
    await t.test('parallel model calls serialize approval and record exact per-model costs while images become owned artifacts',async()=>{
      const id=await start(`text((await models.getAvailableOfType('image','fixture-models')).map(m=>m.id)); text(await Promise.all([${classify}, ${generate}]));`);
      const first=await question(id);assert.equal(effects.length,0);assert.equal(first.agent_state.question.tool,'model_classify');assert.equal((await answer(first)).status,201);
      const second=await question(id,first.agent_state.question.id);assert.equal(second.agent_state.question.tool,'model_generate_images');assert.deepEqual(effects,['classifier']);await answer(second);
      const done=await wait(id);assert.equal(done.status,'completed',await output(id));assert.deepEqual(effects,['classifier','image'],await output(id));
      const usage=await db.rows("SELECT * FROM usage_entries WHERE resource_id=$1 AND purpose LIKE 'model_%' ORDER BY model",[id]);assert.equal(usage.length,2);
      assert.deepEqual(usage.map(u=>[u.model,Number(u.estimated_cost_usd)]),[['fixture-classifier',0.00043],['fixture-image',0.00016]]);
      const files=await db.rows("SELECT * FROM files WHERE task_id=$1 AND kind='artifact'",[id]);assert.equal(files.length,1);assert.equal((await readFile(files[0].path)).toString('base64'),png);
      assert.equal((await http.inject({method:'GET',url:`/api/files/${files[0].id}/download`})).statusCode,401);
      assert.equal((await http.inject({method:'GET',url:`/api/files/${files[0].id}/download`,headers:{cookie}})).statusCode,200);
      const events=await history(id),receipts=events.filter(e=>e.type==='tool_receipt'&&e.data.status==='completed');assert.equal(receipts.length,2);assert.ok(!JSON.stringify(receipts).includes(png));
      assert.equal(events.filter(e=>e.type==='tool_start'&&e.data.parentToolCallId==='script').length,2);
      assert.ok(events.filter(e=>e.type==='tool_end'&&e.data.name.startsWith('model_')).every(e=>e.data.result?.url));
      assert.ok(!JSON.stringify(events).includes('account-model-key'));
      const manager=SessionManager.open(done.session_path);assert.equal(manager.getEntries().filter(e=>e.type==='usage'&&e.kind.startsWith('model_')).length,2);
      const {NativeUsageLedger}=await import('../dist/agent-native-usage.js'),{UsageService}=await import('../dist/usage.js');await new NativeUsageLedger(app.get(UsageService),owner,id).recover(manager);
      assert.equal((await db.one("SELECT count(*)::int AS n FROM usage_entries WHERE resource_id=$1 AND purpose LIKE 'model_%'",[id])).n,2);
    });
    await t.test('always-allow is model scoped; rejection and plan mode execute no external model',async()=>{
      const id=await start(`text(await ${classify});text(await ${classify});`);await answer(await question(id));assert.equal((await wait(id)).status,'completed');assert.deepEqual(effects,['classifier','classifier']);assert.equal((await history(id)).filter(e=>e.type==='question').length,1);
      denied=true;const rejected=await start(`text(await ${generate});`);await answer(await question(rejected),'拒绝本次操作');assert.equal((await wait(rejected)).status,'blocked');assert.equal(effects.length,0);assert.match(await output(rejected),/拒绝/);
      const plan=await start(`text(await ${generate});`,'plan');await wait(plan);assert.equal(effects.length,0);assert.match(await output(plan),/只读/);denied=false;
    });
    await t.test('cancelling approval or an unawaited model call cleans up before settlement',async()=>{
      const id=await start(`text(await ${generate});`),pending=await question(id);assert.equal((await api('POST',`/tasks/${id}/cancel`,{})).status,201);assert.equal((await wait(id)).status,'cancelled');assert.equal(effects.length,0);assert.equal(agent.hasPendingPermission(id,pending.agent_state.question.id),false);
      slow=true;const abandoned=await start(`${classify};text('early exit');`,'full');await wait(abandoned);slow=false;
      const events=await history(abandoned),child=events.findIndex(e=>e.type==='tool_end'&&e.data.name==='model_classify'),parent=events.findIndex(e=>e.type==='tool_end'&&e.data.name==='codemode');assert.ok(child>=0&&parent>child);
      assert.ok(!events.some(e=>e.type==='tool_receipt'&&e.data.status==='completed'));
    });
  }finally{await app.close();ModelRuntime.create=originalCreate;server.closeAllConnections();await new Promise(done=>server.close(done));await cleanup(directory);}
});
