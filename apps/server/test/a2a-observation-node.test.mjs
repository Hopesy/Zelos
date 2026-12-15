import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createCanvas} from '@napi-rs/canvas';
import {setTimeout as delay} from 'node:timers/promises';
import './helpers/no-container-bootstrap.mjs';
import {answerTitleRequest} from './helpers/model-title-fixture.mjs';

test('A2A observation uses Pi without tools and publishes only schema-valid model output',{timeout:90000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-observation-'));let scenario,app;
  const remote=createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    const input=JSON.parse(body);if(answerTitleRequest(input,res))return;
    scenario.requests.push(input);
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta:{role:'assistant',content:scenario.answer},finish_reason:scenario.finish}]})}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done=>remote.listen(0,'127.0.0.1',done));
  Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:'',NODE_ENV:'test',ZELOS_IMAGE_PROFILE:'core',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'fixture',AGENT_API_KEY:'fixture',AGENT_PROVIDER:'openai-completions',AGENT_BASE_URL:`http://127.0.0.1:${remote.address().port}/v1`});
  try{
    const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js');
    const {A2AService}=await import('../dist/a2a-service.js');
    app=await createApp(true);const http=app.getHttpAdapter().getInstance(),db=app.get(Database);
    const registration=await http.inject({method:'POST',url:'/api/auth/register',payload:{name:'Observer',email:'observation@test.example',password:randomUUID()}});
    assert.equal(registration.statusCode,201,registration.body);
    const owner=registration.json().id,cookie=registration.cookies.map(c=>c.name+'='+c.value).join('; ');
    const credential=await http.inject({method:'POST',url:'/api/a2a/credentials',headers:{cookie},payload:{name:'observer',permissionMode:'full'}});
    const headers={authorization:'Bearer '+credential.json().token,'a2a-version':'1.0'};
    const rpc=async(method,params)=>{
      const r=await http.inject({method:'POST',url:'/api/a2a',headers,payload:{jsonrpc:'2.0',id:randomUUID(),method,params}});
      const value=r.json();assert.ok(!value.error,JSON.stringify(value));return value.result;
    };
    const canvas=createCanvas(48,48);canvas.getContext('2d').fillRect(0,0,48,48);
    const image=await app.get(A2AService).upload(owner,'image.png',canvas.toBuffer('image/png'));
    const options={type:'zelos.task.v1',executionMode:'observation',fileIds:[image.id],resultFile:'observation.json',resultSchema:{type:'object',required:['value'],properties:{value:{type:'string'}},additionalProperties:false}};
    const run=async(answer,{finish='stop',maxOutputTokens='model'}={})=>{
      options.maxOutputTokens=maxOutputTokens;
      scenario={answer,finish,requests:[]};
      const message={messageId:randomUUID(),role:'ROLE_USER',parts:[{text:'查看图片，按合同返回观察。'},{data:options}]};
      const created=(await rpc('SendMessage',{message,configuration:{returnImmediately:true}})).task;
      let final;for(let i=0;i<500;i++){final=await rpc('GetTask',{id:created.id});if(!['TASK_STATE_SUBMITTED','TASK_STATE_WORKING'].includes(final.status.state))break;await delay(50);}
      const requests=scenario.requests;
      assert.equal(requests.length,1,'one observation should need one model response');
      assert.equal(requests[0].max_tokens??requests[0].max_completion_tokens,typeof maxOutputTokens==='number'?maxOutputTokens:16384);
      assert.equal(requests[0].tools?.length||0,0,'no shell, installers, codemode or file tools');
      assert.match(JSON.stringify(requests[0].messages),/data:image\/png;base64/);
      const system=requests[0].messages.filter(m=>['system','developer'].includes(m.role)).map(m=>m.content).join('\n');
      assert.match(system,/观察节点/);assert.doesNotMatch(system,/finish_task|install_dependencies|编程助手/);
      const events=await db.rows('SELECT type,data FROM events WHERE task_id=$1',[created.id]);
      assert.equal(events.filter(e=>e.type==='tool_start'||e.type==='completion_review').length,0);
      return {created,final,message};
    };
    await t.test('valid JSON is saved, downloaded and deduplicated through A2A',async()=>{
      const {created,final,message}=await run('{"value":"001"}');
      assert.equal(final.status.state,'TASK_STATE_COMPLETED',JSON.stringify(final));assert.equal(final.metadata.validation.passed,true);
      const artifact=final.artifacts.find(a=>a.name==='observation.json');assert.ok(artifact);
      const download=await http.inject({method:'GET',url:'/api/a2a/files/'+artifact.artifactId,headers});assert.deepEqual(download.json(),{value:'001'});
      assert.equal((await rpc('SendMessage',{message,configuration:{returnImmediately:true}})).task.id,created.id);
      const task=await db.one('SELECT * FROM tasks WHERE id=$1',[created.id]);
      assert.match(await readFile(task.session_path,'utf8'),/001/);
      assert.equal(Number((await db.one("SELECT count(*) n FROM files WHERE task_id=$1 AND kind='artifact'",[created.id])).n),1);
    });
    await t.test('owner sees completed provider calls and only their own A2A capacity',async()=>{
      const response=await http.inject({method:'GET',url:'/api/a2a/runtime',headers});
      assert.equal(response.statusCode,200);
      const info=response.json();
      assert.equal(info.ownerId,owner);
      assert.equal(info.model.inFlight,0);
      assert.equal(info.model.requests,1);
      assert.equal(info.model.finished,1);
      assert.equal(info.running,0);
    });
    for(const answer of ['{"value":42}','broken JSON'])await t.test('invalid response remains in transcript without artifact: '+answer,async()=>{
      const {created,final}=await run(answer);assert.equal(final.status.state,'TASK_STATE_FAILED',JSON.stringify(final));
      assert.equal(final.metadata.failure.code,'invalid_observation');
      assert.equal(Number((await db.one("SELECT count(*) n FROM files WHERE task_id=$1 AND kind='artifact'",[created.id])).n),0);
      const task=await db.one('SELECT session_path FROM tasks WHERE id=$1',[created.id]);assert.ok((await readFile(task.session_path,'utf8')).includes(answer==='broken JSON'?answer:'42'));
    });
    await t.test('explicit capacity reaches the provider and length is a structured failure',async()=>{
      const {final}=await run('{"value":',{finish:'length',maxOutputTokens:131072});
      assert.equal(final.status.state,'TASK_STATE_FAILED');
      assert.equal(final.metadata.failure.code,'model_output_truncated');
      assert.equal(final.metadata.failure.requestOptions.maxOutputTokens,131072);
    });
  }finally{await app?.close();await new Promise(done=>remote.close(done));await rm(root,{recursive:true,force:true});}
});
