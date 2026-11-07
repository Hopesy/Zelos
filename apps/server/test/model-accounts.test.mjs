import test from 'node:test';import assert from 'node:assert/strict';import {createServer} from 'node:http';
import {mkdtemp,rm,readFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve,relative,isAbsolute} from 'node:path';import {randomUUID} from 'node:crypto';import {setTimeout as delay} from 'node:timers/promises';
import {modelAccountsFixture} from './model-accounts-fixture.mjs';
test('Pi account auth is interactive, encrypted, owner-scoped, serialized and usable by real sessions',{timeout:180000},async t=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-model-auth-')),requests=[];
 const remote=createServer(async(req,res)=>{let raw='';for await(const c of req)raw+=c;requests.push({url:req.url,headers:req.headers,body:raw?JSON.parse(raw):null});res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'account-fixture',choices:[{index:0,delta:{role:'assistant',content:'账号模型连接成功。'},finish_reason:'stop'}],usage:{prompt_tokens:20,completion_tokens:10,total_tokens:30}})}\n\ndata: [DONE]\n\n`);});
 await new Promise(done=>remote.listen(0,'127.0.0.1',done));const origin=`http://127.0.0.1:${remote.address().port}`,fixture=modelAccountsFixture(origin);
 Object.assign(process.env,{DATA_DIR:join(directory,'data'),DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'',AGENT_API_KEY:'',OPENAI_API_KEY:'ambient-secret-must-not-be-used',ANTHROPIC_API_KEY:'ambient-anthropic-must-not-be-used'});
 const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{ModelAccounts}=await import('../dist/model-accounts.js'),{ModelsService}=await import('../dist/models.js'),{createModelRuntime}=await import('../dist/model-runtime.js');
 let app=await createApp(true),server=app.getHttpAdapter().getInstance(),db=app.get(Database),cookie,owner,accounts=app.get(ModelAccounts);
 const api=async(method,path,payload,expected=200,auth=cookie)=>{const r=await server.inject({method,url:'/api'+path,payload,headers:auth?{cookie:auth}:{}});assert.equal(r.statusCode,expected,r.body.slice(0,500));return r;};
 const wait=async(fn)=>{for(let n=0;n<500;n++){const value=await fn();if(value)return value;await delay(30);}throw Error('Timed out');};
 const state=id=>api('GET',`/model-accounts/flows/${id}`).then(r=>r.json());
 try{
  const registered=await api('POST','/auth/register',{email:'model-account@test.example',password:'Model-Account-2026',name:'Account'},201);cookie=registered.headers['set-cookie'].split(';')[0];owner=registered.json().id;
  const second=await api('POST','/auth/register',{email:'other-account@test.example',password:'Model-Account-2026',name:'Other'},201,''),otherCookie=second.headers['set-cookie'].split(';')[0];
  let connected,profileTask;
  await t.test('login callbacks, ownership, cancellation and secret error redaction',async()=>{
   const providers=(await api('GET','/model-accounts')).json();assert.ok(providers.some(p=>p.id==='anthropic'&&p.methods.some(m=>m.type==='oauth')));assert.ok(!providers.some(p=>p.connected));
   const runtime=await accounts.runtime(owner);assert.equal(await runtime.getAuth('openai'),undefined,'no ambient server credential');
   const cancelled=(await api('POST','/model-accounts/anthropic/login',{type:'oauth'},201)).json();await wait(async()=>{const s=await state(cancelled.id);return s.prompt&&s;});
   await api('GET',`/model-accounts/flows/${cancelled.id}`,undefined,404,otherCookie);await api('DELETE',`/model-accounts/flows/${cancelled.id}`);assert.equal((await state(cancelled.id)).status,'cancelled');
   const wrong=(await api('POST','/model-accounts/anthropic/login',{type:'oauth'},201)).json(),input=await wait(async()=>{const s=await state(wrong.id);return s.prompt&&s;});
   await api('POST',`/model-accounts/flows/${wrong.id}/answer`,{promptId:input.prompt.id,value:'do-not-print-code'},201);const failed=await wait(async()=>{const s=await state(wrong.id);return s.status==='failed'&&s;});assert.doesNotMatch(JSON.stringify(failed),/do-not-print-code/);
   connected=(await api('POST','/model-accounts/anthropic/login',{type:'oauth'},201)).json();const prompt=await wait(async()=>{const s=await state(connected.id);return s.prompt&&s;});assert.match(prompt.events[0].url,/authorize/);
   await api('POST',`/model-accounts/flows/${connected.id}/answer`,{promptId:prompt.prompt.id,value:'fixture-code'},201);
   const done=await wait(async()=>{const s=await state(connected.id);return s.status!=='pending'&&s;});assert.equal(done.status,'completed',done.error);
   await api('POST',`/model-accounts/flows/${connected.id}/answer`,{promptId:prompt.prompt.id,value:'fixture-code'},409);
   assert.doesNotMatch(JSON.stringify(done),/fixture-access|fixture-refresh/);assert.doesNotMatch((await db.one('SELECT secret FROM model_credentials WHERE owner_id=$1',[owner])).secret,/fixture-access|fixture-refresh/);
  });
  await t.test('selected account model, reasoning settings, original provider and request auth survive a task',async()=>{
   await api('POST','/model-accounts/anthropic/select',{modelIds:['not-real']},400);
   const config=(await api('POST','/model-accounts/anthropic/select',{modelIds:['account-fixture']},201)).json();assert.equal(config.configured,true);assert.equal(config.accountProvider,'anthropic');assert.ok(!config.apiKey&&!config.credentials&&!config.runtimeSecrets);
   await api('POST','/model-profiles',{name:'oauth',expectedRevision:0},201);await api('PATCH','/model-profiles/default',{name:'oauth'});
   const task=(await api('POST','/tasks',{prompt:'使用账号模型'},201)).json();const done=await wait(async()=>{const row=(await api('GET','/tasks/'+task.id)).json();return !['queued','running'].includes(row.status)&&row;});assert.equal(done.status,'completed',done.error);assert.match(done.output,/连接成功/);assert.equal(requests.at(-1).headers.authorization,'Bearer fixture-access');
   profileTask=task.id;const binding=await app.get(ModelsService).profiles.task(owner,profileTask);assert.equal(binding.metadata.profileName,'oauth');assert.doesNotMatch(JSON.stringify(binding),/fixture-access|fixture-refresh/);
   assert.doesNotMatch(JSON.stringify(done),/fixture-access|fixture-refresh/);
   const record=await db.one('SELECT session_path FROM tasks WHERE id=$1',[task.id]);assert.match(await readFile(record.session_path,'utf8'),/"provider":"anthropic"/);
   await api('POST','/model-accounts/anthropic/options',{thinkingLevel:'max',modelPrices:{'account-fixture':{input:1,output:2,cacheRead:0,cacheWrite:0}}},201);
   assert.equal((await api('GET','/models')).json().options.thinkingLevel,'max');
  });
  await t.test('concurrent native refresh uses the rotated credential once and does not recreate logout from ambient keys',async()=>{
   const store=accounts.credentials(owner);await store.modify('anthropic',current=>({...current,expires:1}));
   const first=await accounts.runtime(owner),second=await accounts.runtime(owner);const results=await Promise.all([first.getAuth('anthropic'),second.getAuth('anthropic')]);
   assert.equal(fixture.refreshes,1);assert.ok(results.every(r=>r.auth.apiKey==='fixture-new-access'));assert.equal((await store.read('anthropic')).refresh,'fixture-new-refresh');
   const config=await app.get(ModelsService).require(owner,undefined,undefined,undefined,profileTask),runtime=await createModelRuntime(config,join(directory,'runtime'),4096);assert.equal(runtime.getModel('anthropic','account-fixture').id,'account-fixture');
   assert.equal((await runtime.getAuth('anthropic')).auth.apiKey,'fixture-new-access');
   await api('DELETE','/model-accounts/anthropic');assert.equal((await api('GET','/models')).json().configured,false);assert.equal(await runtime.getAuth('anthropic'),undefined);
   await api('POST','/tasks',{prompt:'Logged out'},400);
   await assert.rejects(app.get(ModelsService).require(owner,undefined,undefined,undefined,profileTask),/配置模型/);
  });
  await t.test('encrypted credentials and model selection round-trip through the operator backup',async()=>{
   await accounts.credentials(owner).modify('anthropic',async()=>({type:'oauth',access:'backup-access',refresh:'backup-refresh',expires:Date.now()+3600_000}));
   await app.close();const {createBackup,restoreBackup}=await import('../dist/backup.js');const archive=await createBackup(process.env.DATA_DIR,'','Model-account-backup-2026');process.env.DATA_DIR=join(directory,'restored');await restoreBackup(archive,'Model-account-backup-2026',process.env.DATA_DIR,'');
   app=await createApp(true);server=app.getHttpAdapter().getInstance();db=app.get(Database);accounts=app.get(ModelAccounts);
   assert.equal((await accounts.credentials(owner).read('anthropic')).access,'backup-access');assert.equal((await app.get(ModelsService).public(owner)).configured,true);
  });
 }finally{await app.close();fixture.restore();remote.closeAllConnections();await new Promise(done=>remote.close(done));const inside=relative(resolve(tmpdir()),resolve(directory));assert.ok(inside.startsWith('zelos-model-auth-')&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
