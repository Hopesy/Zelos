import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {HuggingFaceClient} from '../dist/llama-native.js';

test('native llama router: account catalog, encrypted auth, load rollback, cancel, download, restart and owner isolation',{timeout:90000},async()=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-llama-')),models=[{id:'original',status:{value:'loaded'},meta:{n_ctx:16384}},{id:'next',status:{value:'unloaded'},meta:{n_ctx:32768}},{id:'failure',status:{value:'unloaded'}},{id:'slow',status:{value:'unloaded'}}],calls=[],streams=new Set();
 const router=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://local');let body='';for await(const chunk of req)body+=chunk;const data=body?JSON.parse(body):{};
  assert.equal(req.headers.authorization,'Bearer router-secret');calls.push([req.method,url.pathname,data.model]);
  if(url.pathname==='/models/sse'){res.writeHead(200,{'content-type':'text/event-stream'});res.write(': ready\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;}
  res.setHeader('content-type','application/json');
  if(url.pathname==='/props')return res.end(JSON.stringify({chat_template:'enable_thinking',models_autoload:false}));
  if(url.pathname==='/models'&&req.method==='GET')return res.end(JSON.stringify({data:models}));
  if(url.pathname==='/models'&&req.method==='POST'){models.push({id:data.model,status:{value:'downloading',progress:{file:{done:1,total:2}}}});setTimeout(()=>{models.find(m=>m.id===data.model).status={value:'unloaded'};},650);return res.end('{}');}
  const model=models.find(m=>m.id===data.model);assert.ok(model,body);
  if(url.pathname==='/models/unload')model.status={value:'unloaded'};
  if(url.pathname==='/models/load'){model.status={value:'loading'};if(model.id==='failure')model.status={value:'unloaded',failed:true,exit_code:1};else if(model.id!=='slow')setTimeout(()=>{model.status={value:'loaded'};for(const s of streams)s.write('data: '+JSON.stringify({model:model.id,event:'model_status',data:{status:'loaded',progress:{value:1}}})+'\n\n');},80);}
  res.end('{}');
 });await new Promise(done=>router.listen(0,'127.0.0.1',done));
 Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'',AGENT_API_KEY:''});
 const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{LlamaModels}=await import('../dist/llama-models.js'),{ModelAccounts}=await import('../dist/model-accounts.js');
 const app=await createApp(true),http=app.getHttpAdapter().getInstance(),db=app.get(Database),llama=app.get(LlamaModels);let cookie;
 const api=async(method,path,payload,expected)=>{const r=await http.inject({method,url:'/api'+path,payload,headers:cookie?{cookie}:{}});if(expected)assert.equal(r.statusCode,expected,r.body);else assert.ok(r.statusCode<400,r.body);return r.json();};
 const wait=async fn=>{for(let n=0;n<1000;n++){const value=await fn();if(value)return value;await delay(10);}throw Error('Timed out');};
 const settled=()=>wait(async()=>{const result=await api('GET','/llama');return result.operation?.status!=='running'&&result.operation;});
 try{
  const reg=await http.inject({method:'POST',url:'/api/auth/register',payload:{email:'llama@fixture.test',name:'Llama',password:randomUUID()}});cookie=reg.cookies.map(x=>x.name+'='+x.value).join('; ');const owner=reg.json().id;
  const url=`http://127.0.0.1:${router.address().port}`;let state=await api('POST','/llama/connection',{url,apiKey:'router-secret',hfToken:'hf-private'});assert.equal(state.connected,true);assert.equal(state.models.length,4);assert.equal(JSON.stringify(state).includes('router-secret'),false);
  assert.equal((await db.one('SELECT secret FROM model_credentials WHERE owner_id=$1 AND provider=$2',[owner,'llama.cpp'])).secret.includes('router-secret'),false);
  let config=await api('POST','/model-accounts/llama.cpp/select',{modelIds:['original']});assert.equal(config.options.contextWindow,16384);
  const request={action:'load',model:'next',replace:true,idempotencyKey:randomUUID()};const operation=await api('POST','/llama/operations',request);assert.equal((await api('POST','/llama/operations',request)).id,operation.id);assert.equal((await settled()).status,'completed');assert.equal(models[0].status.value,'unloaded');
  config=await api('POST','/model-accounts/llama.cpp/select',{modelIds:['next']});assert.equal(config.options.contextWindow,32768);assert.equal(config.provider,'openai-completions');
  await api('POST','/llama/operations',{action:'load',model:'failure',replace:true,idempotencyKey:randomUUID()});assert.equal((await settled()).status,'failed');assert.equal(models[1].status.value,'loaded');
  const slow=await api('POST','/llama/operations',{action:'load',model:'slow',replace:true,idempotencyKey:randomUUID()});await wait(()=>models[3].status.value==='loading');await api('POST','/llama/connection',{url,apiKey:'router-secret'},409);await api('DELETE',`/llama/operations/${slow.id}`);assert.equal((await settled()).status,'cancelled');assert.equal(models[1].status.value,'loaded');assert.equal(models[3].status.value,'unloaded');
  const originalDetails=llama.details.bind(llama);llama.details=async()=>({id:'fixture/model',gated:'manual',quantizations:[{name:'Q4_K_M',size:1}]});
  await api('POST','/llama/operations',{action:'download',model:'fixture/model:Q4_K_M',idempotencyKey:randomUUID()},400);
  await api('POST','/llama/operations',{action:'download',model:'fixture/model:Q4_K_M',gatedAccepted:true,idempotencyKey:randomUUID()});await wait(async()=>{const s=await api('GET','/llama');return s.operation.progress?.ratio===.5;});assert.equal((await settled()).status,'completed');llama.details=originalDetails;
  // Durable interrupted operations are reported, never replayed on restart.
  await db.query('UPDATE llama_operations SET operation=$2 WHERE owner_id=$1',[owner,JSON.stringify({...slow,status:'running'})]);const before=calls.length;await llama.onApplicationBootstrap();assert.equal((await api('GET','/llama')).operation.status,'interrupted');assert.equal(calls.length,before);
  const other=await http.inject({method:'POST',url:'/api/auth/register',payload:{email:'other-llama@fixture.test',name:'Other',password:randomUUID()}});const priorCookie=cookie;cookie=other.cookies.map(x=>x.name+'='+x.value).join('; ');assert.equal((await api('GET','/llama')).connected,false);await api('DELETE',`/llama/operations/${slow.id}`,undefined,409);cookie=priorCookie;
  const cached=await app.get(ModelAccounts).runtime(owner);assert.equal(cached.getModel('llama.cpp','next').contextWindow,32768);
  await api('DELETE','/llama/connection');assert.equal((await api('GET','/llama')).connected,false);assert.equal((await app.get(ModelAccounts).runtime(owner)).getModel('llama.cpp','next')?.contextWindow,32768);assert.equal((await(await app.get(ModelAccounts).runtime(owner)).getAvailable()).some(m=>m.provider==='llama.cpp'),false);
 }finally{await app.close();for(const s of streams)s.destroy();router.closeAllConnections();await new Promise(done=>router.close(done));await rm(directory,{recursive:true,force:true,maxRetries:4,retryDelay:100});}
});

test('native Hugging Face catalog searches GGUF and combines quantization shard sizes without ambient credentials',async()=>{
 const previous=process.env.HF_TOKEN;process.env.HF_TOKEN='ambient-must-not-leak';
 const server=createServer((req,res)=>{assert.equal(req.headers.authorization,'Bearer explicit-hf');res.setHeader('content-type','application/json');if(req.url.startsWith('/api/models?')){assert.match(req.url,/filter=gguf/);res.end(JSON.stringify([{id:'a/model',downloads:42}]));}else res.end(JSON.stringify({id:'a/model',gated:'manual',siblings:[{rfilename:'model-Q4_K_M-00001-of-00002.gguf',size:10},{rfilename:'model-Q4_K_M-00002-of-00002.gguf',size:20},{rfilename:'mmproj-F16.gguf',size:99}]}));});await new Promise(done=>server.listen(0,'127.0.0.1',done));
 try{const client=new HuggingFaceClient('explicit-hf',`http://127.0.0.1:${server.address().port}`);assert.deepEqual(await client.search('model'),[{id:'a/model',downloads:42}]);const detail=await client.details('a/model');assert.equal(detail.gated,'manual');assert.deepEqual(detail.quantizations,[{name:'Q4_K_M',size:30}]);}finally{if(previous===undefined)delete process.env.HF_TOKEN;else process.env.HF_TOKEN=previous;server.closeAllConnections();await new Promise(done=>server.close(done));}
});
