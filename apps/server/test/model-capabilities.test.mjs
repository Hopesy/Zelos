import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeModel, resolveModelCapabilities } from '../dist/model-capabilities.js';
import { defaultModelOptions, modelOptionsSchema, resolveModelOptions } from '../dist/agent-policy.js';
import { storedThinkingLevel } from '../dist/session-model.js';
import { taskOptions } from '../dist/a2a-contract.js';
import { conversationRuntimeSettings,agentPolicy } from '../dist/agent-policy.js';
import { createModelRuntime } from '../dist/model-runtime.js';
import { mkdtemp,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { modelSpecifications } from '../dist/model-specifications.js';
import { applyModelOutputPolicy } from '../dist/model-output.js';

test('literal gateway model reuses capacity without importing another wire protocol',async()=>{
  const config={provider:'anthropic-messages',model:'deepseek-flash',baseUrl:'https://gateway.example/anthropic',apiKey:'fixture',options:{outputLimit:'auto'}};
  const value=await resolveModelCapabilities(config);
  assert.equal(value.provider,'anthropic-messages');assert.equal(await nativeModel(config),undefined);
  assert.equal(value.modelSpecifications['deepseek-flash'].maxTokens,384000);
  const declared=await resolveModelCapabilities({...config,modelSpecifications:{'deepseek-flash':{maxTokens:200000}}});
  assert.equal(declared.modelSpecifications['deepseek-flash'].maxTokens,200000);
});

test('DeepSeek Anthropic gateway transmits effort through adaptive protocol and native capacity',async()=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-deepseek-wire-'));const controller=new AbortController();let payload;
  try{
    const runtime=await createModelRuntime({provider:'anthropic-messages',model:'deepseek-flash',baseUrl:'https://fixture.invalid',apiKey:'fixture',
      options:{outputLimit:'auto',reasoning:true,thinkingLevel:'low'}},root,32768);
    const model=runtime.getModel('zelos','deepseek-flash');
    await runtime.streamSimple(model,{messages:[{role:'user',content:'Return JSON',timestamp:Date.now()}]},
      {reasoning:'low',signal:controller.signal,onPayload:value=>{payload=value;controller.abort();return value;}}).result();
    assert.equal(payload.max_tokens,384000);
    assert.equal(payload.thinking.type,'adaptive');assert.equal(payload.output_config.effort,'low');
    assert.equal(payload.thinking.budget_tokens,undefined);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('thinking defaults to Max across model and session fallbacks while preserving explicit levels', () => {
  assert.equal(defaultModelOptions.thinkingLevel, 'max');
  assert.equal(modelOptionsSchema.parse({}).thinkingLevel, 'max');
  assert.equal(resolveModelOptions().thinkingLevel, 'max');
  assert.equal(storedThinkingLevel(undefined), 'max');
  for (const invalid of ['off', 'minimal', 'unknown']) {
    assert.equal(resolveModelOptions({ thinkingLevel: invalid }).thinkingLevel, 'max');
    assert.equal(storedThinkingLevel(invalid, invalid), 'max');
  }
  for (const level of ['low', 'medium', 'high', 'xhigh', 'max']) {
    assert.equal(resolveModelOptions({ thinkingLevel: level }).thinkingLevel, level);
    assert.equal(storedThinkingLevel(undefined, level), level);
    assert.equal(taskOptions.parse({ type: 'zelos.task.v1', thinkingLevel: level }).thinkingLevel, level);
  }
});

test('model-list capacities validate literal IDs and common provider fields',()=>{
  assert.deepEqual(modelSpecifications([{id:123,context_window:1},{id:'alias',context_window:1048576,max_output_tokens:393216},{id:'bad',context_window:-1,max_output_tokens:Infinity},{id:'router',top_provider:{context_length:200000,max_completion_tokens:32000}}]),{alias:{contextWindow:1048576,maxTokens:393216},router:{contextWindow:200000,maxTokens:32000}});
  assert.deepEqual(modelSpecifications([{name:'models/gemini',inputTokenLimit:1000000,outputTokenLimit:64000}],true),{gemini:{contextWindow:1000000,maxTokens:64000}});
});

test('output protection retains SDK limits and uses measured context without changing model capacity',async()=>{
  let tokens=990000;
  const session={agent:{onPayload:async payload=>({...payload,custom:'retained'})},getContextUsage:()=>({tokens})};
  applyModelOutputPolicy(session);applyModelOutputPolicy(session);
  const model={api:'openai-responses',contextWindow:1048576,maxTokens:393216};
  const guarded=await session.agent.onPayload({max_output_tokens:393216},model);
  assert.equal(guarded.max_output_tokens,54480);assert.equal(guarded.custom,'retained');assert.equal(model.maxTokens,393216);
  assert.equal((await session.agent.onPayload({max_output_tokens:1024},model)).max_output_tokens,1024);
  tokens=null;assert.equal((await session.agent.onPayload({max_output_tokens:393216},model)).max_output_tokens,393216,'do not reuse pre-compaction usage');
});

test('automatic output capacity and compaction follow Pi instead of stale custom inputs',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-output-capacity-'));
  try {
    const config={provider:'openai-completions',model:'unknown-custom-model',apiKey:'fixture',baseUrl:'http://127.0.0.1:1/v1'};
    const runtime=await createModelRuntime({...config,options:resolveModelOptions({outputLimit:'auto',maxOutputTokens:4096})},directory,4096);
    assert.equal(runtime.getModel('zelos',config.model).maxTokens,16384);
    const custom=await createModelRuntime({...config,options:resolveModelOptions({outputLimit:'custom',maxOutputTokens:1024})},join(directory,'custom'),1024);
    assert.equal(custom.getModel('zelos',config.model).maxTokens,1024);
    assert.deepEqual(conversationRuntimeSettings(agentPolicy()).compaction,{enabled:true,reserveTokens:16384,keepRecentTokens:20000});
    assert.equal(conversationRuntimeSettings(agentPolicy(),{},1048576,393216).compaction.reserveTokens,65536);
    const override=conversationRuntimeSettings(agentPolicy({autoCompact:false}),{compaction:{enabled:true,reserveTokens:24000}});
    assert.equal(override.compaction.enabled,false);assert.equal(override.compaction.reserveTokens,24000);
  } finally {await rm(directory,{recursive:true,force:true});}
});

test('context sizing follows literal SDK model specifications while respecting custom gateways', async () => {
  const config = { provider: 'openai-completions', model: 'gpt-5', apiKey: '', baseUrl: 'http://gateway.invalid/v1' };
  const native = await nativeModel(config);
  assert.ok(native?.contextWindow > 0);
  const first = await resolveModelCapabilities(config);
  assert.equal(first.options.contextWindow, native.contextWindow);
  assert.equal(first.options.contextWindowMode, 'auto');
  const unknown = await resolveModelCapabilities({ ...first, model: 'unknown-custom-model' });
  assert.equal(unknown.options.contextWindow, 1000000, 'changing models must not reuse the previous model capacity');
  for (const contextWindow of [128000, 1000000]) {
    const legacy = await resolveModelCapabilities({ ...config, options: { contextWindow } });
    assert.equal(legacy.options.contextWindow, native.contextWindow);
    const legacyUnknown = await resolveModelCapabilities({ ...config, model: 'unknown-custom-model', options: { contextWindow } });
    assert.equal(legacyUnknown.options.contextWindow, 1000000, 'legacy automatic defaults follow the new fallback');
  }
  const explicit = await resolveModelCapabilities({ ...config, options: { contextWindow: 1000000, contextWindowMode: 'custom' } });
  assert.equal(explicit.options.contextWindow, 1000000);
  const customUnknown = await resolveModelCapabilities({ ...config, model: 'unknown-custom-model', options: { contextWindow: 128000, contextWindowMode: 'custom' } });
  assert.equal(customUnknown.options.contextWindow, 128000, 'explicit custom capacity must not migrate to the fallback');
  const oldCustom = await resolveModelCapabilities({ ...config, options: { contextWindow: 64000 } });
  assert.equal(oldCustom.options.contextWindow, 64000); assert.equal(oldCustom.options.contextWindowMode, 'custom');
  assert.equal(resolveModelOptions({ thinkingLevel: 'minimal' }).thinkingLevel, 'max');
  const declared = await resolveModelCapabilities({...config,modelSpecifications:{'gpt-5':{contextWindow:900000,maxTokens:32000}}});
  assert.equal(declared.options.contextWindow,900000,'gateway declarations outrank the bundled literal catalog');
  const account = await resolveModelCapabilities({...config,accountProvider:'openai',modelSpecifications:{'gpt-5':{contextWindow:900000}}},native);
  assert.equal(account.options.contextWindow,native.contextWindow,'native accounts do not inherit custom gateway specs');
});
