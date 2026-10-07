import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {connect} from 'node:net';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createModelRuntime} from '../dist/model-runtime.js';
import {enterpriseStream} from '../dist/model-enterprise.js';

test('account HTTP proxy tunnels the native adapter, preserves hooks and never changes shared process routing',{timeout:40000},async()=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-proxy-test-')),requests=[],tunnels=[],sockets=new Set();
 const remote=createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;requests.push({headers:req.headers,body:JSON.parse(raw)});res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta:{role:'assistant',content:'PROXY_OK'},finish_reason:'stop'}],usage:{prompt_tokens:4,completion_tokens:2,total_tokens:6}})+'\n\ndata: [DONE]\n\n');});
 await new Promise(done=>remote.listen(0,'127.0.0.1',done));
 const proxy=createServer();proxy.on('connect',(req,client,head)=>{tunnels.push(req.url);const upstream=connect(remote.address().port,'127.0.0.1',()=>{client.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);client.pipe(upstream);upstream.pipe(client);});for(const socket of [client,upstream]){sockets.add(socket);socket.on('error',()=>socket.destroy());socket.on('close',()=>sockets.delete(socket));}client.on('close',()=>upstream.destroy());});await new Promise(done=>proxy.listen(0,'127.0.0.1',done));
 const before={fetch:globalThis.fetch,http:process.env.HTTP_PROXY,https:process.env.HTTPS_PROXY};
 try{
  const config={provider:'openai-completions',model:'fixture',baseUrl:'http://account-model.invalid/v1',apiKey:'scoped-key',options:{harness:{httpProxy:`http://127.0.0.1:${proxy.address().port}`,httpIdleTimeoutMs:3000}}};
  const runtime=await createModelRuntime(config,join(directory,'model'),4096),model=runtime.getModel('zelos','fixture');let responseStatus;
  const result=await runtime.complete(model,{messages:[{role:'user',content:'hello',timestamp:Date.now()}]},{onPayload:payload=>{payload.user='hook-preserved';},transformHeaders:headers=>({...headers,'x-fixture':'scoped'}),onResponse:response=>{responseStatus=response.status;}});
  assert.equal(result.stopReason,'stop',result.errorMessage);assert.equal(result.content[0].text,'PROXY_OK');assert.equal(responseStatus,200);assert.deepEqual(tunnels,['account-model.invalid:80']);assert.equal(requests[0].headers.authorization,'Bearer scoped-key');assert.equal(requests[0].headers['x-fixture'],'scoped');assert.equal(requests[0].body.user,'hook-preserved');
  assert.equal(globalThis.fetch,before.fetch);assert.equal(process.env.HTTP_PROXY,before.http);assert.equal(process.env.HTTPS_PROXY,before.https);
  const direct=await createModelRuntime({...config,baseUrl:`http://127.0.0.1:${remote.address().port}/v1`,options:{}},join(directory,'direct'),4096);
  const other=await direct.complete(direct.getModel('zelos','fixture'),{messages:[{role:'user',content:'direct',timestamp:Date.now()}]});assert.equal(other.stopReason,'stop');assert.equal(tunnels.length,1);
 }finally{for(const socket of sockets)socket.destroy();remote.closeAllConnections();await Promise.all([new Promise(done=>remote.close(done)),new Promise(done=>proxy.close(done))]);await rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});

test('configured HTTP idle timeout stops a silent native connection without a task deadline',{timeout:15000},async()=>{
 const remote=createServer(()=>{});await new Promise(done=>remote.listen(0,'127.0.0.1',done));
 try{const started=Date.now(),model={provider:'fixture',id:'fixture',api:'openai-completions',baseUrl:`http://127.0.0.1:${remote.address().port}/v1`,reasoning:false,input:['text'],contextWindow:8192,maxTokens:1024,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}};
  const result=await enterpriseStream('streamSimple',model,{messages:[{role:'user',content:'Wait',timestamp:1}]},{apiKey:'fixture',maxRetries:0,zelosHttpIdleTimeoutMs:100}).result();assert.equal(result.stopReason,'error');assert.ok(Date.now()-started<10000,result.errorMessage);
 }finally{remote.closeAllConnections();await new Promise(done=>remote.close(done));}
});
