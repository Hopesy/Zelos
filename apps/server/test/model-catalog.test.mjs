import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { startModelCatalogFixture } from './model-catalog-fixture.mjs';

test('model catalog discovery, persistence and actual per-turn model selection', {timeout:180000}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-model-catalog-'));
  Object.assign(process.env, {DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'',AGENT_API_KEY:'',AGENT_HEADERS_JSON:'{}',PI_OFFLINE:'1'});
  const mock = await startModelCatalogFixture();
  const {createApp} = await import('../dist/app.js'), {Database} = await import('../dist/database.js');
  const app = await createApp(true), server = app.getHttpAdapter().getInstance();
  let cookie = '';
  const api = (method, path, payload) => server.inject({method,url:'/api'+path,payload,headers:{cookie}});
  const config = {provider:'openai-completions',model:'deepseek-v4.1-flash',baseUrl:mock.baseUrl,apiKey:'sensitive-fixture-key'};
  const save = async value => { const r=await api('POST','/models',{...config,...value}); assert.equal(r.statusCode,201,r.body); return r.json(); };
  try {
    const register = await api('POST','/auth/register',{email:'catalog@zelos.test',password:'Catalog-test-only-2026',name:'Catalog'});
    assert.equal(register.statusCode,201,register.body);
    cookie=register.cookies.map(c=>`${c.name}=${c.value}`).join('; ');
    const user = register.json(), db=app.get(Database);
    await t.test('legacy single-model rows are preserved, and lists deduplicate with a valid default',async()=>{
      const defaults = await save({});
      assert.equal(defaults.options.thinkingLevel,'max');
      assert.equal(defaults.options.reasoning,true);
      await db.query('UPDATE models SET model_ids=NULL WHERE user_id=$1',[user.id]);
      await app.get((await import('../dist/models.js')).ModelsService).publishConfiguration(user.id);
      assert.deepEqual((await api('GET','/models')).json().modelIds,['deepseek-v4.1-flash']);
      const saved=await save({modelIds:['deepseek-v4.1-flash',' gpt-5 ','gpt-5']});
      assert.deepEqual(saved.modelIds,['deepseek-v4.1-flash','gpt-5']);
      assert.equal(saved.model,'deepseek-v4.1-flash');
      assert.equal(saved.apiKey,undefined);
      assert.equal((await save({model:'not-enabled',modelIds:['gpt-5']})).model,'gpt-5');
      for (const modelIds of [[''],['x'.repeat(201)],['two\nlines']])
        assert.equal((await api('POST','/models',{...config,modelIds})).statusCode,400);
    });
    await t.test('discovery uses draft credentials, joins /v1/models and leaves saved configuration untouched',async()=>{
      for(const [baseUrl,path] of [[mock.origin,'/v1/models'],[mock.baseUrl,'/v1/models'],[mock.baseUrl+'/','/v1/models'],[mock.origin+'/gateway/v1','/gateway/v1/models']]) {
        const r=await api('POST','/models/discover',{...config,baseUrl,headers:{'x-gateway-key':'catalog-header'}});
        assert.equal(r.statusCode,201,r.body);
        assert.deepEqual(r.json().modelIds,['deepseek-v4.1-flash','gpt-5','custom-model']);
        assert.equal(mock.requests.at(-1).path,path);
        assert.equal(mock.requests.at(-1).headers.authorization,'Bearer sensitive-fixture-key');
        assert.equal(mock.requests.at(-1).headers['x-gateway-key'],'catalog-header');
      }
      assert.deepEqual((await api('GET','/models')).json().modelIds,['gpt-5']);
    });
    await t.test('discovered capacities persist per connection and preserve explicit overrides',async()=>{
      await save({headers:{},options:{contextWindowMode:'auto',outputLimit:'auto'}});
      assert.equal((await api('POST','/models/discover',{...config,headers:{}})).statusCode,201);
      const {ModelsService}=await import('../dist/models.js');
      const {createModelRuntime}=await import('../dist/model-runtime.js');
      const selected=await app.get(ModelsService).require(user.id);
      assert.equal(selected.options.contextWindow,1048576);
      const runtime=await createModelRuntime(selected,join(directory,'capacity-runtime'),4096);
      assert.equal(runtime.getModel('zelos',config.model).maxTokens,393216);
      const record=await db.one('SELECT specifications FROM models WHERE user_id=$1',[user.id]);
      assert.equal(record.specifications.models[config.model].maxTokens,393216);
      assert.ok(!JSON.stringify((await api('GET','/models')).json()).includes(record.specifications.connection));
      const custom=await save({headers:{},options:{contextWindowMode:'custom',contextWindow:64000,outputLimit:'custom',maxOutputTokens:2048}});
      assert.equal(custom.options.contextWindow,64000);
      const changed=await save({apiKey:'different-fixture-key',headers:{},options:{contextWindowMode:'auto'}});
      const changedResolved=await app.get(ModelsService).require(user.id);
      assert.notEqual(changedResolved.options.contextWindow,1048576,'credentials cannot share discovered capacities');
      assert.deepEqual(changedResolved.modelSpecifications,{[config.model]:{contextWindow:1000000,maxTokens:384000}},'falls back to native catalog specifications without sharing discovered capacities');
      assert.equal(changed.modelSpecifications,undefined,'internal discovery cache is not a user configuration field');
      await save({headers:{},options:{contextWindowMode:'auto'}});
    });
    await t.test('stored credentials are retained only for the same endpoint and protocol',async()=>{
      await save({headers:{authorization:'Bearer custom-fixture','x-gateway-key':'catalog-header'}});
      let r=await api('POST','/models/discover',{...config,apiKey:'',headers:{authorization:'','x-gateway-key':''}});
      assert.equal(r.statusCode,201,r.body);
      assert.equal(mock.requests.at(-1).headers.authorization,'Bearer custom-fixture');
      assert.equal(mock.requests.at(-1).headers['x-gateway-key'],'catalog-header');
      r=await api('POST','/models/discover',{...config,baseUrl:mock.origin+'/elsewhere',apiKey:''});
      assert.equal(r.statusCode,400);
      r=await api('POST','/models/discover',{...config,provider:'anthropic-messages',apiKey:''});
      assert.equal(r.statusCode,400);
      r=await api('POST','/models/discover',{...config,provider:'anthropic-messages',headers:{}});
      assert.equal(r.statusCode,201,r.body);
      assert.equal(mock.requests.at(-1).headers['x-api-key'],config.apiKey);
    });
    await t.test('provider errors, redirects and empty lists do not overwrite enabled IDs or expose keys',async()=>{
      for(const mode of ['redirect','unauthorized','unsupported','malformed','empty']) {
        mock.state.mode=mode;
        const r=await api('POST','/models/discover',config);
        assert.equal(r.statusCode,mode==='empty'?201:400,r.body);
        assert.ok(!r.body.includes(config.apiKey));
        if(mode==='empty') assert.deepEqual(r.json().modelIds,[]);
      }
      assert.ok(!mock.requests.some(r=>r.path==='/forwarded'));
      mock.state.mode='ok';
    });
    await t.test('new tasks, followups and real provider requests use the selected literal ID',async()=>{
      await save({modelIds:['deepseek-v4.1-flash','gpt-5'],headers:{}});
      const invalid=await api('POST','/tasks',{prompt:'Reply briefly',model:'disabled-model'});
      assert.equal(invalid.statusCode,400);
      const r=await api('POST','/tasks',{prompt:'Reply briefly',model:'gpt-5'});
      assert.equal(r.statusCode,201,r.body); assert.equal(r.json().model,'gpt-5');
      const id=r.json().id;
      const completed=async(taskId=id)=>{let task;for(let i=0;i<1000;i++){
        task=(await api('GET',`/tasks/${taskId}`)).json();if(!['queued','running'].includes(task.status))break;await delay(25);
      }assert.equal(task.status,'completed',task.error);return task;};
      const first=await completed(); assert.ok(first.output.includes('gpt-5'));assert.equal(mock.requests.at(-1).input.model,'gpt-5');
      const context=first.agent_state.context;
      assert.equal(context.breakdown.version,1);
      assert.equal(Object.values(context.breakdown.categories).reduce((a,b)=>a+b,0),context.tokens ?? context.estimatedTokens);
      const persisted=(await api('GET',`/tasks/${id}/context`)).json().context;
      assert.deepEqual(persisted.breakdown,context.breakdown,'live and reopened usage share the same projection');
      const tree=(await api('GET',`/tasks/${id}/conversation`)).json();
      const entry=tree.nodes.find(node=>node.role==='user');assert.ok(entry);
      const fork=await api('POST',`/tasks/${id}/conversation/fork`,{entryId:entry.id,prompt:'Branch reply',idempotencyKey:randomUUID()});
      assert.equal(fork.statusCode,201,fork.body);assert.equal(fork.json().model,'gpt-5');
      const branch=await completed(fork.json().id);assert.equal(branch.workspace_id,first.workspace_id);
      assert.equal(mock.requests.at(-1).input.model,'gpt-5');
      const follow=await api('POST',`/tasks/${id}/messages`,{prompt:'Reply again',model:'deepseek-v4.1-flash'});
      assert.equal(follow.statusCode,201,follow.body); assert.equal(follow.json().model,'deepseek-v4.1-flash');
      const second=await completed();assert.ok(second.output.includes('deepseek-v4.1-flash'));
      assert.equal(mock.requests.at(-1).input.model,'deepseek-v4.1-flash');
      assert.ok(mock.requests.at(-1).input.messages.some(m=>m.role==='user'&&JSON.stringify(m.content).includes('Reply again')));
    });
    await t.test('thinking depth persists independently and reaches actual requests on existing conversations',async()=>{
      const before=await save({modelIds:['deepseek-v4.1-flash','gpt-5'],headers:{'x-thinking-fixture':'retained'},options:{contextWindow:64000,maxOutputTokens:4096,vision:true,outputLimit:'auto',reasoning:true,thinkingLevel:'high'}});
      for (const retired of ['off','minimal']) {
        await db.query("UPDATE models SET options=options || $2::jsonb WHERE user_id=$1",[user.id,JSON.stringify({reasoning:retired!=='off',thinkingLevel:retired})]);
        await app.get((await import('../dist/models.js')).ModelsService).publishConfiguration(user.id);
        const restored=(await api('GET','/models')).json();
        assert.equal(restored.options.thinkingLevel,'max');
        assert.equal(restored.options.reasoning,true);
        assert.equal(restored.options.contextWindow,64000);
        assert.equal((await api('PATCH','/models/thinking',{thinkingLevel:retired})).statusCode,400);
      }
      assert.equal((await api('PATCH','/models/thinking',{thinkingLevel:'invented'})).statusCode,400);
      assert.equal((await api('PATCH','/models/thinking',{thinkingLevel:'high',model:'other'})).statusCode,400);
      assert.equal((await server.inject({method:'PATCH',url:'/api/models/thinking',payload:{thinkingLevel:'high'}})).statusCode,401);
      for (const unsupported of ['medium','xhigh'])
        assert.equal((await api('PATCH','/models/thinking',{thinkingLevel:unsupported})).statusCode,400);
      for (const level of ['low','high','max']) {
        const response=await api('PATCH','/models/thinking',{thinkingLevel:level});
        assert.equal(response.statusCode,200,response.body);
        const saved=response.json();
        assert.equal(saved.options.thinkingLevel,level);assert.equal(saved.options.reasoning,true);
        assert.equal(saved.options.vision,true);assert.equal(saved.options.contextWindow,64000);
        assert.equal(saved.baseUrl,before.baseUrl);assert.deepEqual(saved.modelIds,before.modelIds);
        assert.deepEqual(saved.headerNames,['x-thinking-fixture']);assert.equal(saved.hasApiKey,true);
        assert.equal((await api('GET','/models')).json().options.thinkingLevel,level);
      }
      for (const unsupported of ['xhigh','max'])
        assert.equal((await api('POST','/tasks',{prompt:`Reject ${unsupported}`,model:'gpt-5',thinkingLevel:unsupported})).statusCode,400);
      let id;
      for (const level of ['low','medium','high']) {
        const start=await api('POST',id?`/tasks/${id}/messages`:'/tasks',{prompt:`Reply ${level}`,model:'gpt-5',thinkingLevel:level});
        assert.equal(start.statusCode,201,start.body);id ||= start.json().id;
        let task;
        for(let i=0;i<1000;i++){task=(await api('GET',`/tasks/${id}`)).json();if(!['queued','running'].includes(task.status))break;await delay(20);}
        assert.equal(task.status,'completed',task.error);
        assert.equal(mock.requests.at(-1).input.reasoning_effort,level,`GPT-5 sends supported native level ${level}`);
        assert.equal(mock.requests.at(-1).headers['x-thinking-fixture'],'retained');
        assert.equal((await api('GET','/models')).json().options.thinkingLevel,'max');
      }
    });
    await t.test('unchecking the last model disables execution while retaining connection credentials',async()=>{
      const saved=await save({apiKey:'',modelIds:[]});
      assert.equal(saved.configured,false);assert.equal(saved.hasApiKey,true);assert.equal(saved.model,'');
      assert.deepEqual((await api('GET','/models')).json().modelIds,[]);
      assert.equal((await api('POST','/tasks',{prompt:'No model'})).statusCode,400);
      assert.equal((await save({apiKey:'',modelIds:['gpt-5']})).configured,true);
    });
  } finally { await app.close();await mock.close();await rm(directory,{recursive:true,force:true}); }
});
