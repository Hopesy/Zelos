import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp,readFile,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,relative,resolve,isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { SendMessageRequest,GetTaskRequest } from '@a2a-js/sdk';

test('model profiles bind service tasks and children to versions, reuse Pi transports and survive restore',{timeout:90000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-model-profiles-')),data=join(root,'data'),requests=[];
  const remote=createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    const payload=JSON.parse(body);requests.push({path:req.url,key:req.headers.authorization,model:payload.model});
    res.writeHead(200,{'content-type':'text/event-stream'});
    res.end('data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:1,model:payload.model,
      choices:[{index:0,delta:{role:'assistant',content:'model profile response'},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:3,total_tokens:13}})+'\n\ndata: [DONE]\n\n');
  });
  await new Promise(ok=>remote.listen(0,'127.0.0.1',ok));
  const base='http://127.0.0.1:'+remote.address().port;
  Object.assign(process.env,{DATA_DIR:data,ZELOS_HOME:join(root,'home'),DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_API_KEY:'',AGENT_MODEL:''});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{ModelsService}=await import('../dist/models.js'),
    {TasksService}=await import('../dist/tasks.js'),{A2AService}=await import('../dist/a2a-service.js'),{A2AAuth}=await import('../dist/a2a-auth.js'),
    {createModelRuntime}=await import('../dist/model-runtime.js'),{modelSecrets}=await import('../dist/model-headers.js');
  let app,db,models,tasks,a2a,http;
  const start=async()=>{app=await createApp(true);app.useLogger(['error']);db=app.get(Database);models=app.get(ModelsService);tasks=app.get(TasksService);tasks.deferQueueStart();a2a=app.get(A2AService);http=app.getHttpAdapter().getInstance();};
  const api=async(method,path,payload,cookie,status=method==='POST'?201:200)=>{
    const response=await http.inject({method,url:'/api'+path,payload,headers:cookie?{cookie}:{}});
    assert.equal(response.statusCode,status,response.body);return response;
  };
  await start();
  try {
    const users=[];
    for(const name of ['terminal','trace']){
      const response=await api('POST','/auth/register',{email:name+'@profiles.test',name,password:'Test-profile-password-2026'});
      const cookie=response.cookies.map(c=>c.name+'='+c.value).join('; '),owner=response.json().id,token=await app.get(A2AAuth).create(owner,name);
      users.push({cookie,owner,token:token.token,context:{tenant:'',state:new Map([['principal',{id:token.id,owner_id:owner,permission_mode:'full'}]])}});
    }
    const [a,b]=users;
    const save=async(user,path,model,key,children=false)=>{
      await api('POST','/models',{provider:'openai-completions',model,modelIds:[model,'child','explicit'],baseUrl:base+'/'+path+'/v1',apiKey:key,options:{thinkingLevel:'low',reasoning:false}},user.cookie);
      if(children)await api('PATCH','/settings',{subtaskModel:{model:'child',provider:'zelos'}},user.cookie);
    };
    const capture=async(user,name,expectedRevision)=> (await api('POST','/model-profiles',{name,expectedRevision},user.cookie)).json();
    const request=(options={})=>SendMessageRequest.fromJSON({message:{messageId:randomUUID(),role:'ROLE_USER',parts:[{text:'profile fixture'},{data:{type:'zelos.task.v1',...options}}]},configuration:{returnImmediately:true}});
    const submit=async(user,options={})=>a2a.sendMessage(request(options),user.context);
    await save(a,'fast','fast-model','terminal-fast-secret',true);assert.equal((await capture(a,'fast',0)).revision,1);
    await save(a,'quality','quality-model','terminal-quality-secret');await capture(a,'quality',0);
    await save(b,'trace','trace-model','trace-private-secret');await capture(b,'fast',0);
    const publicProfiles=(await api('GET','/model-profiles',undefined,a.cookie)).json();
    assert.equal(publicProfiles.length,2);assert.doesNotMatch(JSON.stringify(publicProfiles),/secret|apiKey|payload/);
    await api('POST','/model-profiles',{name:'fast',expectedRevision:0},a.cookie,409);
    await api('PATCH','/model-profiles/default',{name:'fast'},a.cookie);
    await api('PATCH','/model-profiles/default',{name:'quality'},b.cookie,404);
    await assert.rejects(submit(b,{modelProfile:'quality'}),/模型配置不存在/);
    const [first,quality,trace]=await Promise.all([submit(a,{executionMode:'project'}),submit(a,{modelProfile:'quality'}),submit(b,{modelProfile:'fast'})]);
    const selected=async(user,id)=>{const task=await db.one('SELECT * FROM tasks WHERE id=$1',[id]);return models.require(user.owner,task.model,task.thinking_level,task.model_provider,id);};
    assert.equal((await selected(a,first.id)).apiKey,'terminal-fast-secret');
    assert.equal((await selected(a,quality.id)).apiKey,'terminal-quality-secret');
    assert.equal((await selected(b,trace.id)).apiKey,'trace-private-secret');
    await assert.rejects(models.profiles.select(b.owner,'quality'));
    assert.equal(await models.profiles.task(b.owner,first.id),undefined);
    // Exercise the installed Pi ModelRuntime and actual HTTP streams concurrently.
    await Promise.all([[a,first],[a,quality],[b,trace]].map(async([user,task])=>{
      const config=await selected(user,task.id),runtime=await createModelRuntime(config,join(root,task.id),512);
      const result=await runtime.complete(runtime.getModel('zelos',config.model),{messages:[{role:'user',content:'fixture',timestamp:Date.now()}]});
      assert.equal(result.content.filter(p=>p.type==='text').map(p=>p.text).join(''),'model profile response');
    }));
    assert.deepEqual(requests.map(r=>[r.path,r.key,r.model]).sort(),[
      ['/fast/v1/chat/completions','Bearer terminal-fast-secret','fast-model'],
      ['/quality/v1/chat/completions','Bearer terminal-quality-secret','quality-model'],
      ['/trace/v1/chat/completions','Bearer trace-private-secret','trace-model'],
    ].sort());
    await save(a,'updated','updated-model','updated-secret');assert.equal((await capture(a,'fast',1)).revision,2);
    assert.equal((await selected(a,first.id)).model,'fast-model','queued task retains submitted configuration');
    assert.equal((await selected(a,first.id)).apiKey,'terminal-fast-secret');
    const latest=await submit(a);assert.equal((await selected(a,latest.id)).model,'updated-model');
    const pinned=await models.profiles.pin(a.owner,'fast');
    const published=await http.inject({method:'POST',url:'/api/a2a/model-configurations/pin',payload:{profile:'fast'},headers:{authorization:'Bearer '+a.token}});
    assert.equal(published.statusCode,201,published.body);assert.deepEqual(published.json(),pinned);
    const unauthorized=await http.inject({method:'POST',url:'/api/a2a/model-configurations/pin',payload:{profile:'fast'}});
    assert.equal(unauthorized.statusCode,401);
    assert.equal(pinned.sourceRevision,2);assert.equal(pinned.pinned,true);
    assert.deepEqual(await models.profiles.pin(a.owner,'fast'),pinned);
    await assert.rejects(capture(a,pinned.name,1),/固定/);
    const bound=await submit(a,{modelProfile:pinned.name,modelConfiguration:{revision:1,digest:pinned.effectiveDigest}});
    assert.equal((await selected(a,bound.id)).model,'updated-model');
    await save(a,'updated','updated-model','rotated-native-secret');await capture(a,'fast',2);
    const rotated=await selected(a,bound.id);
    assert.equal(rotated.model,'updated-model');assert.equal(rotated.apiKey,'rotated-native-secret');
    assert.equal(rotated.binding.metadata.effectiveDigest,pinned.effectiveDigest);
    assert.equal((await selected(a,first.id)).apiKey,'terminal-fast-secret');
    const rotatedRuntime=await createModelRuntime(rotated,join(root,'rotated-profile'),512);
    await rotatedRuntime.complete(rotatedRuntime.getModel('zelos',rotated.model),{messages:[{role:'user',content:'rotated credential fixture',timestamp:Date.now()}]});
    assert.deepEqual(requests.at(-1),{path:'/updated/v1/chat/completions',key:'Bearer rotated-native-secret',model:'updated-model'});
    await assert.rejects(submit(a,{modelProfile:pinned.name,modelConfiguration:{revision:2,digest:pinned.effectiveDigest}}),/版本/);
    await assert.rejects(models.profiles.pin(b.owner,'quality'));
    const meta=(await a2a.getTask(GetTaskRequest.fromJSON({id:first.id,historyLength:0}),a.context)).metadata.modelConfiguration;
    assert.equal(meta.profileName,'fast');assert.equal(meta.profileRevision,1);assert.equal(meta.model,'fast-model');
    assert.doesNotMatch(JSON.stringify(meta),/secret|apiKey/);
    const encrypted=await db.one('SELECT payload FROM task_model_bindings WHERE task_id=$1',[first.id]);assert.doesNotMatch(encrypted.payload,/terminal-fast-secret|fast-model/);
    assert.ok(modelSecrets(await models.resolveTask(a.owner,first.id)).includes('terminal-fast-secret'),'history redaction uses the bound secret');
    // Parent defaults are frozen at submission even after account settings change.
    await api('PATCH','/settings',{subtaskModel:{model:'updated-model',provider:'zelos'}},a.cookie);
    await db.query("UPDATE tasks SET status='running' WHERE id=$1",[first.id]);
    const parent=await db.one('SELECT * FROM tasks WHERE id=$1',[first.id]);
    const children=await tasks.delegate(parent,randomUUID(),{mode:'parallel',background:true,tasks:[
      {title:'Default',prompt:'fixture',workspace:'isolated'},
      {title:'Inherited',prompt:'fixture',workspace:'isolated',model:'inherit',provider:'inherit'},
      {title:'Explicit',prompt:'fixture',workspace:'isolated',model:'explicit',provider:'zelos'},
    ]},new AbortController().signal);
    for(const child of children){
      const config=await selected(a,child.id);assert.equal(config.model,{Default:'child',Inherited:'fast-model',Explicit:'explicit'}[child.title]);assert.equal(config.apiKey,'terminal-fast-secret');
      assert.equal(config.binding.metadata.profileRevision,1);
    }
    // Clear the named default to explicitly return to account file/API settings.
    await api('PATCH','/model-profiles/default',{name:null},a.cookie);
    const live=await submit(a);assert.equal((await selected(a,live.id)).model,'updated-model');
    const accountFile=join(data,'accounts',a.owner,'models.json'),record=JSON.parse(await readFile(accountFile,'utf8'));
    assert.equal(record.providers.find(p=>p.id===record.defaultProvider).model,'updated-model');
    const fileProvider=record.providers.find(p=>p.id===record.defaultProvider);
    fileProvider.model='file-model';fileProvider.modelIds.push('file-model');record.subtaskModel={model:'explicit',provider:'zelos'};
    await writeFile(accountFile,JSON.stringify(record));
    await capture(a,'from-file',0);
    const fromFile=await submit(a,{modelProfile:'from-file'}),fileModel=await selected(a,fromFile.id);
    assert.equal(fileModel.model,'file-model');assert.equal(fileModel.binding.subtaskModel.model,'explicit');
    await assert.rejects(submit(a,{modelProfile:'from-file',model:'disabled'}),/所选模型已停用/);
    await app.close();app=null;await start();
    assert.equal((await selected(a,first.id)).apiKey,'terminal-fast-secret');
    assert.equal((await models.profiles.list(a.owner)).find(p=>p.name==='fast').revision,3);
    await app.close();app=null;
    const {createBackup,restoreBackup}=await import('../dist/backup.js');
    const archive=await createBackup(data,'','Profile-backup-passphrase-2026'),restored=join(root,'restored');process.env.DATA_DIR=restored;
    await restoreBackup(archive,'Profile-backup-passphrase-2026',restored,'');await start();
    assert.equal((await selected(a,first.id)).apiKey,'terminal-fast-secret');
    assert.equal((await models.profiles.list(a.owner)).filter(row=>!row.metadata.pinned).length,3);
    assert.equal((await selected(a,bound.id)).binding.metadata.effectiveDigest,pinned.effectiveDigest);
    assert.equal((await selected(a,children.find(child=>child.title==='Default').id)).model,'child');
  }finally{
    await app?.close();await new Promise(ok=>remote.close(ok));
    const inside=relative(resolve(tmpdir()),resolve(root));assert.ok(inside.startsWith('zelos-model-profiles-')&&!isAbsolute(inside)&&!inside.startsWith('..'));
    await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
});
