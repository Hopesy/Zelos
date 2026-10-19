import test from 'node:test';import assert from 'node:assert/strict';
import {createServer} from 'node:http';import {mkdtemp,rm} from 'node:fs/promises';import {join,relative,resolve,isAbsolute} from 'node:path';import {tmpdir} from 'node:os';
import {createModelRuntime} from '../dist/model-runtime.js';import {defaultModelOptions} from '../dist/agent-policy.js';

test('Gemini, Mistral and Azure use native request/stream codecs and explicit account endpoints',{timeout:60000},async t=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-protocols-')),requests=[];
 const remote=createServer(async(req,res)=>{
  let raw='';for await(const part of req)raw+=part;const body=JSON.parse(raw);requests.push({url:req.url,headers:req.headers,body});
  res.writeHead(200,{'Content-Type':'text/event-stream'});const emit=event=>res.write(`data: ${JSON.stringify(event)}\n\n`);
  if(req.url.includes('streamGenerateContent'))emit({candidates:[{content:{role:'model',parts:[{text:'Protocol OK'}]},finishReason:'STOP',index:0}],usageMetadata:{promptTokenCount:20,candidatesTokenCount:3,totalTokenCount:23}});
  else if(req.url.includes('/responses')){
   const item={id:'msg_fixture',type:'message',role:'assistant',content:[],status:'in_progress'};
   emit({type:'response.created',response:{id:'resp_fixture',object:'response',status:'in_progress',output:[]}});
   emit({type:'response.output_item.added',output_index:0,item});
   emit({type:'response.content_part.added',item_id:item.id,output_index:0,content_index:0,part:{type:'output_text',text:'',annotations:[]}});
   emit({type:'response.output_text.delta',item_id:item.id,output_index:0,content_index:0,delta:'Protocol OK'});
   item.content=[{type:'output_text',text:'Protocol OK',annotations:[]}];item.status='completed';
   emit({type:'response.output_item.done',output_index:0,item});
   emit({type:'response.completed',response:{id:'resp_fixture',object:'response',status:'completed',model:body.model,output:[item],usage:{input_tokens:20,output_tokens:3,total_tokens:23}}});
  }else {emit({id:'fixture',object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta:{role:'assistant',content:'Protocol OK'},finish_reason:'stop'}],usage:{prompt_tokens:20,completion_tokens:3,total_tokens:23}});res.write('data: [DONE]\n\n');}
  res.end();
 });
 await new Promise(done=>remote.listen(0,'127.0.0.1',done));const origin=`http://127.0.0.1:${remote.address().port}`;
 const ambient={AZURE_OPENAI_BASE_URL:process.env.AZURE_OPENAI_BASE_URL,AZURE_OPENAI_DEPLOYMENT_NAME_MAP:process.env.AZURE_OPENAI_DEPLOYMENT_NAME_MAP,AZURE_OPENAI_API_VERSION:process.env.AZURE_OPENAI_API_VERSION};
 Object.assign(process.env,{AZURE_OPENAI_BASE_URL:'http://127.0.0.1:1/wrong-account',AZURE_OPENAI_DEPLOYMENT_NAME_MAP:'fixture-deployment=wrong-deployment',AZURE_OPENAI_API_VERSION:'wrong-version'});
 try{
  for(const [provider,model,path,endpoint,header] of [
   ['google-generative-ai','fixture-gemini','/v1beta','/v1beta/models/fixture-gemini:streamGenerateContent','x-goog-api-key'],
   ['mistral-conversations','fixture-mistral','','/v1/chat/completions','authorization'],
   ['azure-openai-responses','fixture-deployment','/openai/v1','/openai/v1/responses','api-key'],
  ])await t.test(provider,async()=>{
   const config={provider,model,baseUrl:origin+path,apiKey:'protocol-fixture-only',options:defaultModelOptions};
   const runtime=await createModelRuntime(config,join(directory,provider),4096),chosen=runtime.getModel('zelos',model);
   const result=await runtime.completeSimple(chosen,{messages:[{role:'user',content:'Protocol test',timestamp:Date.now()}]},{signal:AbortSignal.timeout(15000)});
   assert.equal(result.stopReason,'stop',result.errorMessage);assert.equal(result.content.filter(c=>c.type==='text').map(c=>c.text).join(''),'Protocol OK');
   const request=requests.at(-1);assert.ok(request.url.startsWith(endpoint),request.url);assert.equal(request.headers[header],(header==='authorization'?'Bearer ':'')+config.apiKey);
   assert.equal(result.usage.input,20);assert.equal(result.usage.output,3);
   if(provider==='azure-openai-responses'){assert.equal(request.body.model,model);assert.doesNotMatch(request.url,/wrong/);}
  });
 }finally{for(const [key,value]of Object.entries(ambient)){if(value===undefined)delete process.env[key];else process.env[key]=value;}remote.closeAllConnections();await new Promise(done=>remote.close(done));const inside=relative(resolve(tmpdir()),resolve(directory));assert.ok(inside.startsWith('zelos-protocols-')&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(directory,{recursive:true,force:true});}
});
