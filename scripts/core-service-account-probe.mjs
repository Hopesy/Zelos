// Runs inside a disposable release-verification container, against its real HTTP
// service and PostgreSQL database. Credentials stay in the disposable data volume.
import assert from 'node:assert/strict';
import {createServer} from 'node:https';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile,unlink} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';

const base='http://127.0.0.1:3100',statePath='/app/data/.core-verification.json';
const request=async(path,method='GET',body,headers={})=>{
 const response=await fetch(base+path,{method,headers:{...headers,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000)});
 const text=await response.text();let data;try{data=JSON.parse(text);}catch{data=text;}
 return {response,data};
};
const api=async(path,method,body,headers)=>{const result=await request(path,method,body,headers);assert.ok(result.response.ok,`${path}: ${result.response.status} ${result.data?.message||''}`);return result;};
const sessions=new Map();
const login=async account=>{
 if(sessions.has(account.name))return sessions.get(account.name);
 const result=await api('/api/auth/login','POST',{email:account.email,password:account.password});
 const cookie=result.response.headers.get('set-cookie').split(';')[0];sessions.set(account.name,cookie);return cookie;
};
const rpc=async(account,method,params,allowError=false)=>{
 const result=await api('/api/a2a','POST',{jsonrpc:'2.0',id:randomUUID(),method,params},{authorization:'Bearer '+account.credential.token,'a2a-version':'1.0'});
 if(!allowError)assert.ok(!result.data.error,JSON.stringify(result.data.error));
 return result.data;
};
async function inspect(accounts){
 const checks=[];
 assert.equal((await request('/api/a2a','POST',{jsonrpc:'2.0',id:'unauthorized',method:'GetTask',params:{id:accounts[0].taskId}})).response.status,401);
 for(const account of accounts){
  const cookie=await login(account),models=(await api('/api/models','GET',undefined,{cookie})).data;
  assert.equal(models.model,account.model);
  const resources=(await api('/api/service-resources','GET',undefined,{cookie})).data;
  assert.deepEqual(resources.map(item=>item.name),[account.name]);
  const task=(await rpc(account,'GetTask',{id:account.taskId})).result;
  assert.equal(task.status.state,'TASK_STATE_COMPLETED');
  assert.equal(task.metadata.modelConfiguration.profileName,'caller');
  assert.equal(task.metadata.modelConfiguration.profileRevision,1);
  const output=await api('/api/a2a/files/'+account.artifactId,'GET',undefined,{authorization:'Bearer '+account.credential.token});
  assert.deepEqual(output.data,{account:account.name,proof:'core-image'});
  checks.push({account:account.name,taskId:account.taskId,model:account.model,status:task.status.state,artifactVerified:true});
 }
 for(const owner of accounts)for(const caller of accounts){
  if(owner===caller)continue;
  assert.ok((await rpc(caller,'GetTask',{id:owner.taskId},true)).error,'cross-account task access must be denied');
  const denied=await request('/api/a2a/files/'+owner.artifactId,'GET',undefined,{authorization:'Bearer '+caller.credential.token});
  assert.ok([403,404].includes(denied.response.status));
 }
 return checks;
}

if(process.argv[2]==='after'){
 const accounts=JSON.parse(await readFile(statePath,'utf8'));
 console.log(JSON.stringify({ok:true,phase:'after-restart',accounts:await inspect(accounts),crossAccountIsolation:true}));
 await unlink(statePath);
}else{
 const accounts=[],model=createServer({key:await readFile('/tmp/zelos-verification-key.pem'),cert:await readFile('/tmp/zelos-verification-ca.pem')},async(req,res)=>{
  try{
   let text='';for await(const chunk of req)text+=chunk;const input=JSON.parse(text);
   const account=accounts.find(item=>item.model===input.model);assert.ok(account);
   const called=input.messages.flatMap(item=>item.tool_calls||[]).map(item=>item.function.name);
   let name,args;
   if(input.tools?.length){
    if(!called.includes('write')){name='write';args={path:'service-result.json',content:JSON.stringify({account:account.name,proof:'core-image'})};}
    else if(!called.includes('read_file')){name='read_file';args={path:'service-result.json'};}
    else if(!called.includes('finish_task')){name='finish_task';args={outcome:'completed',summary:'Container account proof verified',checks:[{label:'Read back',passed:true,evidence:'read_file returned this account proof'}]};}
   }
   const delta=name?{role:'assistant',tool_calls:[{index:0,id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{role:'assistant',content:'Container account proof verified'};
   res.writeHead(200,{'content-type':'text/event-stream'});
   res.end('data: '+JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:input.model,choices:[{index:0,delta,finish_reason:name?'tool_calls':'stop'}],usage:{prompt_tokens:25,completion_tokens:10,total_tokens:35}})+'\n\ndata: [DONE]\n\n');
  }catch{res.writeHead(500);res.end('Protocol fixture failed');}
 });
 await new Promise(done=>model.listen(0,'127.0.0.1',done));
 try{
  const names=process.argv.slice(3);assert.ok(names.length>=2,'Pass at least two service account names');
  for(const [index,name]of names.entries()){
   const output='/tmp/'+name+'-verification.json';
   const account={...JSON.parse(await readFile(output,'utf8')),name,model:'core-fixture-'+index};await unlink(output);accounts.push(account);
   const cookie=await login(account);
   await api('/api/models','POST',{provider:'openai-completions',model:account.model,apiKey:'isolated-protocol-fixture',baseUrl:`https://127.0.0.1:${model.address().port}/v1`,options:{reasoning:false}},{cookie});
   await api('/api/model-profiles','POST',{name:'caller',expectedRevision:0},{cookie});
   await api('/api/service-resources','POST',{name,expectedRevision:0,execution:{kind:'isolated'}},{cookie});
   const created=(await rpc(account,'SendMessage',{message:{messageId:randomUUID(),role:'ROLE_USER',parts:[{text:'Write the service account proof, read it back and deliver it.'},{data:{type:'zelos.task.v1',modelProfile:'caller',resources:{name,revision:1}}}]},configuration:{returnImmediately:true}})).result.task;
   account.taskId=created.id;
   let final;const deadline=Date.now()+60000;
   do{final=(await rpc(account,'GetTask',{id:created.id})).result;if(!['TASK_STATE_SUBMITTED','TASK_STATE_WORKING'].includes(final.status.state))break;await delay(200);}while(Date.now()<deadline);
   assert.equal(final.status.state,'TASK_STATE_COMPLETED',JSON.stringify(final));
   account.artifactId=final.artifacts.find(artifact=>artifact.name==='service-result.json')?.artifactId;assert.ok(account.artifactId);
  }
  const checks=await inspect(accounts);
  // Exercise the public account management API used by live service operators.
  for(const account of accounts){
   const cookie=await login(account),previous=account.credential;
   const next=(await api('/api/a2a/credentials','POST',{name:'rotation-verification',permissionMode:'full'},{cookie})).data;
   account.credential=next;
   assert.equal((await rpc(account,'GetTask',{id:account.taskId})).result.id,account.taskId);
   await api('/api/a2a/credentials/'+previous.id,'DELETE',undefined,{cookie});
   const revoked=await request('/api/a2a','POST',{jsonrpc:'2.0',id:randomUUID(),method:'GetTask',params:{id:account.taskId}},
    {authorization:'Bearer '+previous.token,'a2a-version':'1.0'});
   assert.equal(revoked.response.status,401);
  }
  await inspect(accounts);
  await writeFile(statePath,JSON.stringify(accounts),{mode:0o600});
  console.log(JSON.stringify({ok:true,phase:'before-restart',accounts:checks,crossAccountIsolation:true,resourceProfiles:true,credentialRotation:true}));
 }finally{model.closeAllConnections();await new Promise(done=>model.close(done));}
}
