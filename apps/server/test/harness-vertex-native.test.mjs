import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {generateKeyPairSync} from 'node:crypto';
import {PluginProcess} from '../dist/plugin-process.js';
import {enterpriseCredential,vertexCredentialKey} from '../dist/model-enterprise.js';

test('native Google Vertex adapter refreshes owner ADC, signs service-account JWT and preserves regional routing',{timeout:60000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-vertex-native-')),requests=[];let rejectAuth=false,waitForModel;
 const remote=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;requests.push({url:req.url,headers:req.headers,body});
  if(req.url==='/oauth'){res.writeHead(rejectAuth?400:200,{'content-type':'application/json'});res.end(JSON.stringify(rejectAuth?{error:'invalid_grant',error_description:'revoked fixture'}:{access_token:'owner-access-token',expires_in:3600,token_type:'Bearer'}));return;}
  if(waitForModel){waitForModel();return;}
  res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify({candidates:[{content:{role:'model',parts:[{text:'VERTEX_OK'}]},finishReason:'STOP'}],usageMetadata:{promptTokenCount:5,candidatesTokenCount:2,totalTokenCount:7}})+'\n\n');
 });await new Promise(done=>remote.listen(0,'127.0.0.1',done));
 const origin=`http://127.0.0.1:${remote.address().port}`,preload=join(root,'fixture.mjs');
 // Redirect only network I/O in this test process; production never imports this
 // fixture. GoogleAuth, its credential parsing/JWT/refresh and Pi remain native.
 await writeFile(preload,`import {createRequire} from 'node:module';const require=createRequire(${JSON.stringify(fileURLToPath(new URL('../package.json',import.meta.url)))});
 const {Gaxios}=require('gaxios'),request=Gaxios.prototype.request;
 Gaxios.prototype.request=function(options){if(String(options.url)==='https://oauth2.googleapis.com/token')options={...options,url:${JSON.stringify(origin+'/oauth')}};return request.call(this,options);};
 const fetch=globalThis.fetch;globalThis.fetch=(input,options)=>{const url=typeof input==='string'?input:input.url||String(input);if(url.includes('aiplatform.googleapis.com'))return fetch(${JSON.stringify(origin)}+'/vertex',{...options,headers:{...Object.fromEntries(new Headers(options?.headers)), 'x-fixture-original-url':url}});throw Error('Unexpected test network URL '+url);};`);
 const model={id:'gemini-2.5-flash',name:'Vertex fixture',provider:'google-vertex',api:'google-vertex',baseUrl:'https://{location}-aiplatform.googleapis.com',reasoning:false,input:['text'],contextWindow:32768,maxTokens:2048,cost:{input:1,output:1,cacheRead:0,cacheWrite:0}},workers=[];
 let sequence=0;
 async function run(json,signal){const directory=join(root,String(++sequence));await mkdir(directory);const worker=new PluginProcess(process.execPath,['--import',pathToFileURL(preload).href,fileURLToPath(new URL('../dist/model-enterprise-worker.mjs',import.meta.url))],directory,{HOME:directory,USERPROFILE:directory,APPDATA:directory,PI_OFFLINE:'1',ELECTRON_RUN_AS_NODE:'1',SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP});workers.push(worker);
  const credential=enterpriseCredential('google-vertex',{type:'api_key',env:{GOOGLE_CLOUD_PROJECT:'owner-project',GOOGLE_CLOUD_LOCATION:'europe-west4',[vertexCredentialKey]:JSON.stringify(json)}});
  try{return await worker.request({type:'model',method:'streamSimple',model,context:{messages:[{role:'user',content:'Hello',timestamp:Date.now()}]},options:{apiKey:'gcp-vertex-credentials',env:credential.env,maxRetries:0}},signal,async request=>{assert.equal(request.method,'update');});}finally{await worker.close();}
 }
 try{
  const adc={type:'authorized_user',client_id:'owner-client',client_secret:'owner-secret',refresh_token:'owner-refresh'};
  let result=await run(adc);assert.equal(result.stopReason,'stop',result.errorMessage);assert.equal(result.content[0].text,'VERTEX_OK');
  const token=requests.find(item=>item.url==='/oauth'),form=new URLSearchParams(token.body);assert.equal(form.get('refresh_token'),'owner-refresh');assert.equal(form.get('client_secret'),'owner-secret');
  const call=requests.find(item=>item.url==='/vertex');assert.equal(call.headers.authorization,'Bearer owner-access-token');assert.match(call.headers['x-fixture-original-url'],/^https:\/\/europe-west4-aiplatform.googleapis.com\/v1\/projects\/owner-project\/locations\/europe-west4\//);
  const privateCredential=JSON.parse(await readFile(join(root,'1','credential.json'),'utf8'));assert.equal(privateCredential.refresh_token,'owner-refresh');
  const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});result=await run({type:'service_account',private_key:privateKey.export({format:'pem',type:'pkcs8'}),client_email:'service@owner-project.iam.gserviceaccount.com',project_id:'owner-project'});assert.equal(result.stopReason,'stop',result.errorMessage);
  const signed=requests.filter(item=>item.url==='/oauth').at(-1),assertion=new URLSearchParams(signed.body).get('assertion');assert.ok(assertion);const claims=JSON.parse(Buffer.from(assertion.split('.')[1],'base64url'));assert.equal(claims.iss,'service@owner-project.iam.gserviceaccount.com');assert.equal(claims.aud,'https://oauth2.googleapis.com/token');
  rejectAuth=true;result=await run(adc);assert.equal(result.stopReason,'error');assert.match(result.errorMessage,/invalid_grant|revoked fixture/);assert.equal(requests.filter(item=>item.url==='/vertex').length,2);
  rejectAuth=false;const arrived=new Promise(done=>waitForModel=done),controller=new AbortController(),pending=run(adc,controller.signal);await arrived;controller.abort(Error('Cancel Vertex'));await assert.rejects(pending,/Cancel Vertex/);
 }finally{for(const worker of workers)await worker.close();remote.closeAllConnections();await new Promise(done=>remote.close(done));await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
