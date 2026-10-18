import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { modelOptionsSchema } from '../dist/agent-policy.js';
import { resolveModelCapabilities } from '../dist/model-capabilities.js';
import { createModelRuntime } from '../dist/model-runtime.js';
import { usageCost } from '../dist/model-pricing.js';
import { NativeUsageLedger } from '../dist/agent-native-usage.js';

const rates = { input:2,output:8,cacheRead:0.2,cacheWrite:2.5 };
const pricing = { source:'custom',currency:'USD',rates };
const tokens = { input:1000,output:100,cacheRead:2000,cacheWrite:300,totalTokens:3400,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0} };
test('unknown, explicit free and per-model catalog/custom prices stay distinct', async () => {
  const config = { provider:'openai-completions',model:'fixture',baseUrl:'http://127.0.0.1:1/v1',apiKey:'test' };
  assert.equal((await resolveModelCapabilities(config)).pricing,undefined);
  assert.equal((await resolveModelCapabilities({...config,model:'gpt-5'})).pricing.source,'catalog');
  const options = modelOptionsSchema.parse({modelPrices:{fixture:rates,'gpt-5':null}});
  const custom = await resolveModelCapabilities({...config,options}); assert.deepEqual(custom.pricing,pricing);
  assert.equal((await resolveModelCapabilities({...config,options,model:'gpt-5'})).pricing,undefined);
  assert.equal(usageCost(tokens,pricing),'0.003950000'); assert.equal(usageCost(tokens),null);
  assert.equal(usageCost(tokens,{...pricing,rates:{input:0,output:0,cacheRead:0,cacheWrite:0}}),'0.000000000');
  assert.equal(usageCost(tokens,{...pricing,rates:{...rates,input:-1}}),null);
  assert.equal(modelOptionsSchema.safeParse({modelPrices:{fixture:{...rates,cacheWrite:-1}}}).success,false);
  assert.equal(modelOptionsSchema.parse({}).cacheWarming,'off');
  const directory = await mkdtemp(join(tmpdir(),'zelos-pricing-runtime-'));
  try {
    const runtime = await createModelRuntime(custom,directory,4096); assert.deepEqual(runtime.getModel('zelos','fixture').cost,rates);
    assert.equal(runtime.getModel('zelos','fixture').promptCache,undefined);
    const known = await createModelRuntime({...config,model:'gpt-5'},directory,4096);
    assert.ok(known.getModel('zelos','gpt-5').cost.input > 0);
  } finally {
    const inside=relative(resolve(tmpdir()),resolve(directory)); assert.ok(inside.startsWith('zelos-pricing-runtime-') && !inside.startsWith('..') && !isAbsolute(inside)); await rm(directory,{recursive:true,force:true});
  }
});

test('native usage persists prices and recovers idempotently without billing imported history', {timeout:45000}, async t => {
  const directory = await mkdtemp(join(tmpdir(),'zelos-pricing-ledger-'));
  Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'',PI_OFFLINE:'1'});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{AuthService}=await import('../dist/auth.js'),{UsageService}=await import('../dist/usage.js');
  const app=await createApp(true),db=app.get(Database),usage=app.get(UsageService);
  try {
    const owner=await app.get(AuthService).register('pricing@fixture.test',randomUUID(),'Price');
    const manager=SessionManager.create(directory,join(directory,'sessions')),ledger=new NativeUsageLedger(usage,owner.id,'task');
    manager.appendMessage({role:'user',content:'fixture',timestamp:1});
    manager.appendMessage({role:'assistant',content:[{type:'text',text:'fixture'}],api:'openai-completions',provider:'zelos',model:'fixture',stopReason:'stop',timestamp:1,usage:tokens});
    manager.appendUsage('cache_warm','zelos','fixture',tokens); // Historical/unmarked usage is not ours to bill.
    ledger.begin(manager,{model:'fixture',provider:'openai-completions',pricing});
    t.mock.timers.enable({apis:['Date'],now:Date.now()});
    const first=manager.appendUsage('cache_warm','zelos','fixture',tokens);
    const query=db.query.bind(db); let fail=true;
    db.query=async(sql,values)=>{ if(fail && sql.startsWith('INSERT INTO usage_entries')) {fail=false;throw Error('injected receipt failure');} return query(sql,values); };
    await assert.rejects(ledger.record(first,manager),/receipt failure/); db.query=query;
    // A later price change cannot affect the previous native usage on recovery.
    ledger.begin(manager,{model:'fixture',provider:'openai-completions',pricing:{...pricing,rates:{...rates,input:10}}});
    const second=manager.appendUsage('cache_warm','zelos','fixture',tokens);
    t.mock.timers.reset();
    assert.equal(first.timestamp,second.timestamp);
    const restored=SessionManager.open(manager.getSessionFile(),join(directory,'sessions'),directory);
    await ledger.recover(restored); await ledger.recover(restored);
    const rows=await db.rows('SELECT * FROM usage_entries');
    // Native entries can share a timestamp; receipt identity determines which
    // price snapshot belongs to each call, regardless of random-ID ordering.
    const byId=new Map(rows.map(row=>[row.id,row]));
    assert.equal(rows.length,2);
    assert.equal(byId.get(`native:task:${first.id}`)?.estimated_cost_usd,'0.003950000');
    assert.equal(byId.get(`native:task:${second.id}`)?.estimated_cost_usd,'0.011950000');
    const imported=new NativeUsageLedger(usage,owner.id,'imported-task'); await imported.recover(restored);
    assert.equal(Number((await db.one('SELECT count(*) AS n FROM usage_entries')).n),2);
    await usage.record(owner.id,'task',{...tokens,model:'unknown'});
    await usage.record(owner.id,'task',{...tokens,model:'free',pricing:{...pricing,rates:{input:0,output:0,cacheRead:0,cacheWrite:0}}});
    const summary=await usage.summary(owner.id);
    assert.equal(summary.estimated_cost_usd,'0.015900000');assert.equal(summary.unpriced_calls,1);assert.equal(summary.warming_calls,2);
    const records=await usage.records(owner.id,{offset:0});
    assert.equal(records.items.find(row=>row.model==='unknown').estimated_cost_usd,null);
    assert.equal(records.items.find(row=>row.model==='free').estimated_cost_usd,'0.000000000');
  } finally { await app.close();const inside=relative(resolve(tmpdir()),resolve(directory));assert.ok(inside.startsWith('zelos-pricing-ledger-')&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(directory,{recursive:true,force:true}); }
});
