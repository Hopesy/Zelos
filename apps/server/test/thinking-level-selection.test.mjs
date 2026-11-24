import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('DeepSeek exposes its native levels and each accepted level reaches the Pi wire unchanged',async()=>{
  const {configuredThinkingLevels,requireConfiguredThinking}=await import('../dist/model-capabilities.js');
  const {createModelRuntime}=await import('../dist/model-runtime.js');
  const root=await mkdtemp(join(tmpdir(),'levels-wire-'));
  const base={provider:'anthropic-messages',model:'deepseek-flash',baseUrl:'https://fixture.invalid',apiKey:'fixture',options:{reasoning:true,outputLimit:'auto',thinkingLevel:'high'}};
  try{
    assert.deepEqual(await configuredThinkingLevels(base),['low','high','max']);
    for(const invalid of ['medium','xhigh'])await assert.rejects(requireConfiguredThinking({...base,options:{...base.options,thinkingLevel:invalid}}),/low、high、max/);
    const runtime=await createModelRuntime(base,root,32768),model=runtime.getModel('zelos',base.model);
    for(const level of ['low','high','max']){
      await requireConfiguredThinking({...base,options:{...base.options,thinkingLevel:level}});
      let payload;const controller=new AbortController();
      await runtime.streamSimple(model,{messages:[{role:'user',content:'Return ok',timestamp:Date.now()}]},
        {reasoning:level,signal:controller.signal,onPayload:value=>{payload=value;controller.abort();return value;}}).result();
      assert.equal(payload.output_config.effort,level);assert.equal(payload.thinking.type,'adaptive');
    }
    assert.ok((await configuredThinkingLevels({...base,provider:'openai-responses',model:'gpt-5'})).includes('medium'));
  }finally{await rm(root,{recursive:true,force:true});}
});

test('configuration and task selection reject unsupported levels before persistence while frozen tasks remain readable',{timeout:60000},async()=>{
  const root=await mkdtemp(join(tmpdir(),'levels-api-'));
  Object.assign(process.env,{DATA_DIR:join(root,'data'),ZELOS_HOME:join(root,'home'),DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_API_KEY:'',AGENT_MODEL:''});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{ModelsService}=await import('../dist/models.js'),{TasksService}=await import('../dist/tasks.js');
  const app=await createApp(true);app.useLogger(['error']);
  const db=app.get(Database),models=app.get(ModelsService),tasks=app.get(TasksService),http=app.getHttpAdapter().getInstance();tasks.deferQueueStart();
  try{
    const registered=await http.inject({method:'POST',url:'/api/auth/register',payload:{email:'levels@fixture.test',name:'Levels',password:'Native-level-test-2026'}});
    assert.equal(registered.statusCode,201,registered.body);
    const owner=registered.json().id,cookie=registered.cookies.map(value=>value.name+'='+value.value).join('; ');
    const request=async(method,url,payload,expected)=>{const response=await http.inject({method,url:'/api'+url,payload,headers:{cookie}});assert.equal(response.statusCode,expected,response.body);return response.json();};
    const value={provider:'anthropic-messages',model:'deepseek-flash',modelIds:['deepseek-flash'],baseUrl:'http://127.0.0.1:1',apiKey:'fixture',options:{thinkingLevel:'medium'}};
    assert.deepEqual((await request('POST','/models/thinking-levels',{provider:value.provider,model:value.model},201)).levels,['low','high','max']);
    assert.match((await request('POST','/models',value,400)).message,/low、high、max/);
    assert.equal(await db.one('SELECT user_id FROM models WHERE user_id=$1',[owner]),undefined);
    const saved=await request('POST','/models',{...value,options:{thinkingLevel:'high'}},201);
    assert.deepEqual(saved.thinkingLevelsByModel['deepseek-flash'],['low','high','max']);
    await request('PATCH','/models/thinking',{thinkingLevel:'medium'},400);
    assert.equal((await models.resolve(owner)).options.thinkingLevel,'high');
    await assert.rejects(models.require(owner,undefined,'xhigh'),/low、high、max/);
    const selected=await models.require(owner,undefined,'low');assert.equal(selected.options.thinkingLevel,'low');
    const original=await models.resolve(owner);
    await models.profiles.capture(owner,'legacy-medium',0,{...original,options:{...original.options,thinkingLevel:'medium'}},null);
    await assert.rejects(models.profiles.pin(owner,'legacy-medium'),/low、high、max/);
    // Durable profiles published by the previous version retain their declared payload.
    await db.query("UPDATE model_profiles SET metadata=metadata||$3::jsonb WHERE owner_id=$1 AND name=$2",[owner,'legacy-medium',JSON.stringify({pinned:true,effectiveDigest:'a'.repeat(64),sourceProfile:'legacy-medium',sourceRevision:1})]);
    const historical=await models.require(owner,undefined,undefined,undefined,undefined,'legacy-medium');
    assert.equal(historical.options.thinkingLevel,'medium');
    assert.equal(historical.binding.metadata.effectiveDigest,'a'.repeat(64));
    await assert.rejects(models.require(owner,undefined,'medium',undefined,undefined,'legacy-medium'),/low、high、max/);
    const oldTask=await tasks.create(owner,{prompt:'Preserve the saved selection',modelProfile:'legacy-medium'});
    assert.equal(oldTask.thinking_level,'medium');
    await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[oldTask.id]);
    await tasks.followup(owner,oldTask.id,'Continue the bound task',[]);
    assert.equal((await tasks.get(owner,oldTask.id)).thinking_level,'medium');
    await assert.rejects(tasks.create(owner,{prompt:'Reject an unsupported explicit selection',modelProfile:'legacy-medium',thinkingLevel:'medium'}),/low、high、max/);
    assert.equal((await request('GET','/models',undefined,200)).options.thinkingLevel,'high');
  }finally{await app.close();await rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:100});}
});
