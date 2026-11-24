import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
test('service configuration management preserves account defaults, pins actual native defaults and isolates owners',{timeout:60000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'managed-model-'));
 Object.assign(process.env,{DATA_DIR:join(root,'data'),ZELOS_HOME:join(root,'home'),DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'',AGENT_API_KEY:''});
 const {createApp}=await import('../dist/app.js'),{ModelsService}=await import('../dist/models.js'),{TasksService}=await import('../dist/tasks.js'),{A2AAuth}=await import('../dist/a2a-auth.js');
 const app=await createApp(true);app.get(TasksService).deferQueueStart();const http=app.getHttpAdapter().getInstance(),models=app.get(ModelsService),auth=app.get(A2AAuth);
 try{
  const register=async name=>{const r=await http.inject({method:'POST',url:'/api/auth/register',payload:{email:name+'@fixture.test',name,password:'Managed-model-test-2026'}});assert.equal(r.statusCode,201,r.body);return r.json().id;};
  const owner=await register('managed-a'),other=await register('managed-b');
  await models.save(owner,{provider:'anthropic-messages',baseUrl:'http://127.0.0.1:1',apiKey:'fixture-secret',model:'deepseek-flash',options:{thinkingLevel:'low'}});
  const original=await models.resolve(owner),originalPublic=await models.public(owner);
  await models.profiles.capture(owner,'stale-default',0,{...original,options:{...original.options,thinkingLevel:'high'}},null);
  await models.profiles.setDefault(owner,'stale-default');
  const token=(await auth.create(owner,'management')).token,otherToken=(await auth.create(other,'other')).token;
  const call=async(action,payload={},expected=201,key=token)=>{const r=await http.inject({method:'POST',url:'/api/a2a/model-configurations/'+action,payload,headers:{authorization:'Bearer '+key}});assert.equal(r.statusCode,expected,r.body);assert.ok(!r.body.includes('fixture-secret'));return r.json();};
  const inspected=await call('inspect');assert.equal(inspected.draft.effort,'low');assert.deepEqual(inspected.capabilities.thinkingLevels,['low','high','max']);
  const native=await call('default');assert.equal(native.thinkingLevel,'low');
  const draft={...inspected.draft,effort:'high',usePurposes:true,purposes:{topology:{effort:'low'}}};
  const published=await call('publish',{draft,requestId:'same-request'});
  assert.deepEqual(await call('publish',{draft,requestId:'same-request'}),published);
  assert.equal((await call('inspect',{profile:published.modelProfile})).draft.effort,'high');
  assert.equal((await call('inspect',{profile:published.purposeProfiles.topology})).draft.effort,'low');
  assert.deepEqual(await models.public(owner),originalPublic);
  await call('publish',{draft:{...draft,effort:'medium'}},400);
  await call('inspect',{profile:published.modelProfile},404,otherToken);
  const pinned=await call('pin',{profile:published.modelProfile});assert.equal(pinned.name,published.modelProfile);
  assert.equal((await call('identity')).accountId,owner);
  const custom={...draft,connectionMode:'custom'};
  const first=await call('publish',{draft:custom,apiKey:'fixture-a'}),snapshot=await models.profiles.select(owner,first.modelProfile);
  const before=await models.profiles.list(owner);
  await call('publish',{draft:{...custom,purposes:{topology:{effort:'medium'}}},apiKey:'fixture-b'},400);
  assert.deepEqual(await models.profiles.list(owner),before);
  assert.equal(snapshot.model.apiKey,'fixture-a');assert.deepEqual(await models.profiles.credentials(owner,snapshot),{});
  const second=await call('publish',{draft:custom,apiKey:'fixture-b'});assert.notEqual(first.modelProfile,second.modelProfile);
  assert.equal((await models.profiles.select(owner,first.modelProfile)).model.apiKey,'fixture-a');
  await assert.rejects(models.profiles.capture(owner,first.modelProfile,1,{...original,apiKey:'fixture-b'},null),/固定/);
  const {Database}=await import('../dist/database.js'),db=app.get(Database),transaction=db.transaction.bind(db);
  const preFailure=await models.profiles.list(owner);let inserted=0;
  db.transaction=fn=>transaction(tx=>fn({...tx,query:async(...args)=>{if(String(args[0]).includes('INSERT INTO model_profiles')&&++inserted===2)throw Error('injected transaction failure');return tx.query(...args);}}));
  try{await call('publish',{draft:custom,apiKey:'fixture-c'},500);}finally{db.transaction=transaction;}
  assert.deepEqual(await models.profiles.list(owner),preFailure,'all purposes roll back together');
  await models.profiles.capture(owner,'purpose-original',0,{...original,options:{...original.options,contextWindowMode:'custom',contextWindow:131072}},null);
  const preserved=await call('publish',{draft,basePurposeProfiles:{topology:'purpose-original'}});
  assert.equal((await models.profiles.select(owner,preserved.purposeProfiles.topology)).model.options.contextWindow,131072);
  assert.deepEqual((await call('capabilities',{model:'gpt-5',protocol:'openai-responses',connectionMode:'custom'})).thinkingLevels,['low','medium','high']);
 }finally{await app.close();await rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:100});}
});
