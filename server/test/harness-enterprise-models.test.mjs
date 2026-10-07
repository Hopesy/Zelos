import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,rm,readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {enterpriseCredential,enterpriseLogin,enterpriseStream,vertexCredentialKey} from '../dist/model-enterprise.js';

test('managed enterprise login collects only account-owned material and canonicalizes Google JSON',async()=>{
 const signal=new AbortController().signal,answers=['iam','owner-access','owner-secret','','eu-west-1'];
 const iam=await enterpriseLogin('amazon-bedrock')({signal,prompt:async()=>answers.shift()});assert.deepEqual(iam.env,{AWS_ACCESS_KEY_ID:'owner-access',AWS_SECRET_ACCESS_KEY:'owner-secret',AWS_REGION:'eu-west-1'});
 const adc={type:'authorized_user',client_id:'owner-client',client_secret:'owner-client-secret',refresh_token:'owner-refresh',token_uri:'https://other.invalid/steal',credential_source:{file:'/host/credential'}};
 const value=enterpriseCredential('google-vertex',{type:'api_key',env:{GOOGLE_CLOUD_PROJECT:'owner-project',GOOGLE_CLOUD_LOCATION:'global',[vertexCredentialKey]:JSON.stringify(adc)}});
 const saved=JSON.parse(value.env[vertexCredentialKey]);assert.equal(saved.token_uri,'https://oauth2.googleapis.com/token');assert.equal(saved.credential_source,undefined);
 assert.throws(()=>enterpriseCredential('amazon-bedrock',{type:'api_key',env:{AWS_PROFILE:'host-profile'}}),/账号自己的/);
 assert.throws(()=>enterpriseCredential('google-vertex',{type:'api_key',env:{GOOGLE_CLOUD_PROJECT:'x',GOOGLE_CLOUD_LOCATION:'global',[vertexCredentialKey]:JSON.stringify({type:'external_account',credential_source:{file:'/host/secret'}})}}),/支持服务账号/);
});

test('actual enterprise child signs IAM requests with owner region and excludes ambient credentials; cancellation stops a pending request',{timeout:40000},async()=>{
 const requests=[];let waiting;const remote=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;requests.push({headers:req.headers,body:JSON.parse(body)});if(waiting){waiting();return;}res.writeHead(403,{'content-type':'application/json','x-amzn-errortype':'AccessDeniedException'});res.end(JSON.stringify({message:'fixture-denied'}));});
 await new Promise(resolve=>remote.listen(0,'127.0.0.1',resolve));
 const previous={AWS_BEARER_TOKEN_BEDROCK:process.env.AWS_BEARER_TOKEN_BEDROCK,AWS_PROFILE:process.env.AWS_PROFILE,AWS_SESSION_TOKEN:process.env.AWS_SESSION_TOKEN};Object.assign(process.env,{AWS_BEARER_TOKEN_BEDROCK:'ambient-bearer',AWS_PROFILE:'ambient-profile',AWS_SESSION_TOKEN:'ambient-session'});
 const model={id:'test-model',name:'test',provider:'amazon-bedrock',api:'bedrock-converse-stream',baseUrl:`http://127.0.0.1:${remote.address().port}`,reasoning:false,input:['text'],contextWindow:8192,maxTokens:1024,cost:{input:1,output:1,cacheRead:0,cacheWrite:0}},context={messages:[{role:'user',content:'Hello',timestamp:Date.now()}]},options={env:{AWS_ACCESS_KEY_ID:'OWNER_ACCESS',AWS_SECRET_ACCESS_KEY:'owner-secret',AWS_REGION:'eu-west-1',AWS_BEDROCK_FORCE_HTTP1:'1'},region:'eu-west-1',maxRetries:0,onPayload:payload=>{payload.additionalModelRequestFields={fixture:true};}};
 const ownedTemporary=async()=>{const names=(await readdir(tmpdir())).filter(name=>name.startsWith('zelos-enterprise-'));return (await Promise.all(names.map(async name=>{try{return JSON.parse(await readFile(join(tmpdir(),name,'.zelos-owner.json'),'utf8')).pid===process.pid?name:undefined;}catch{return undefined;}}))).filter(Boolean).sort();};const tempBefore=await ownedTemporary();
 try{
  const result=await enterpriseStream('streamSimple',model,context,options).result();assert.equal(result.stopReason,'error');assert.match(result.errorMessage,/fixture-denied/);assert.equal(requests.length,1);
  assert.match(requests[0].headers.authorization,/Credential=OWNER_ACCESS\/\d+\/eu-west-1\/bedrock\/aws4_request/);assert.equal(requests[0].headers['x-amz-security-token'],undefined);assert.equal(requests[0].body.additionalModelRequestFields.fixture,true);assert.ok(!JSON.stringify(requests).includes('ambient'));
  const arrived=new Promise(resolve=>waiting=resolve),cancel=new AbortController(),pending=enterpriseStream('streamSimple',model,context,{...options,signal:cancel.signal}).result();await arrived;cancel.abort(Error('cancel enterprise request'));await assert.rejects(pending,/cancel enterprise request/);
  assert.deepEqual(await ownedTemporary(),tempBefore);
 }finally{for(const [key,value]of Object.entries(previous))value===undefined?delete process.env[key]:process.env[key]=value;remote.closeAllConnections();await new Promise(resolve=>remote.close(resolve));}
});

test('enterprise credentials encrypt per owner and logout revokes existing runtimes',{timeout:60000},async()=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-enterprise-account-'));Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'',AGENT_API_KEY:''});
 const {createApp}=await import('../dist/app.js'),{ModelAccounts}=await import('../dist/model-accounts.js'),{Database}=await import('../dist/database.js');const app=await createApp(true),http=app.getHttpAdapter().getInstance(),accounts=app.get(ModelAccounts),db=app.get(Database);
 try{
  const user=await http.inject({method:'POST',url:'/api/auth/register',payload:{email:'enterprise@fixture.test',name:'Enterprise',password:randomUUID()}});assert.equal(user.statusCode,201);const owner=user.json().id;
  const store=accounts.credentials(owner);await store.modify('amazon-bedrock',()=>({type:'api_key',env:{AWS_ACCESS_KEY_ID:'owner-access',AWS_SECRET_ACCESS_KEY:'owner-secret',AWS_REGION:'ap-southeast-1'}}));
  const runtime=await accounts.runtime(owner);assert.equal((await runtime.getAuth('amazon-bedrock')).env.AWS_REGION,'ap-southeast-1');assert.ok(!(await db.one('SELECT secret FROM model_credentials WHERE owner_id=$1',[owner])).secret.includes('owner-secret'));
  assert.equal(await accounts.credentials('unrelated').read('amazon-bedrock'),undefined);
  await accounts.logout(owner,'amazon-bedrock');assert.equal(await runtime.getAuth('amazon-bedrock'),undefined);
  const json={type:'authorized_user',client_id:'client',client_secret:'private-client',refresh_token:'private-refresh'};
  await store.modify('google-vertex',()=>({type:'api_key',env:{GOOGLE_CLOUD_PROJECT:'owner-project',GOOGLE_CLOUD_LOCATION:'global',[vertexCredentialKey]:JSON.stringify(json)}}));
  const vertex=await accounts.runtime(owner);assert.equal((await vertex.getAuth('google-vertex')).env.GOOGLE_CLOUD_PROJECT,'owner-project');assert.equal((await vertex.getAuth('google-vertex')).auth.apiKey,'gcp-vertex-credentials');
  await accounts.logout(owner,'google-vertex');assert.equal(await vertex.getAuth('google-vertex'),undefined);
 }finally{await app.close();await rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
