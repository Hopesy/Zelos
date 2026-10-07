import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, appendFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { SessionManager, SettingsManager, createExtensionRuntime } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { AgentSessions } from '../dist/agent-sessions.js';
import { createModelRuntime } from '../dist/model-runtime.js';

test('conversation runtimes reuse fresh host bindings and invalidate on resource or transcript changes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-session-pool-'));
  const pool = new AgentSessions(600000, 2), calls = [], lifecycle = [];
  const modelRuntime = await createModelRuntime({ provider: 'openai-completions', model: 'fixture', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'test-only' }, directory, 4096);
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false } });
  let sessionPath;
  const options = (run, prompt = 'Stable instructions') => ({
    cwd: directory, agentDir: directory, modelRuntime, model: modelRuntime.getModel('zelos', 'fixture'), settingsManager,
    sessionManager: sessionPath ? SessionManager.open(sessionPath, directory, directory) : SessionManager.create(directory, directory),
    noTools: 'builtin', tools: ['inspect'],
    customTools: [{ name: 'inspect', label: 'Inspect', description: 'Inspect fixture', parameters: Type.Object({}), execute: async () => {
      calls.push(run); return { content: [{ type: 'text', text: run }], details: {} };
    } }],
    resourceLoader: {
      getExtensions: () => ({ errors: [], runtime: createExtensionRuntime(), extensions: [{
        path: '<fixture>', resolvedPath: '<fixture>', handlers: new Map([
          ['session_start', [async () => lifecycle.push(`start:${run}`)]],
          ['session_shutdown', [async () => lifecycle.push(`stop:${run}`)]],
          ['context', [async event => { calls.push(`context:${run}`); return { messages: event.messages }; }]],
        ]), tools: new Map(), messageRenderers: new Map(), commands: new Map(), flags: new Map(), shortcuts: new Map(),
      }] }),
      getSkills: () => ({ skills: [], diagnostics: [] }), getPrompts: () => ({ prompts: [], diagnostics: [] }),
      getThemes: () => ({ themes: [], diagnostics: [] }), getAgentsFiles: () => ({ agentsFiles: [] }),
      getSystemPrompt: () => prompt, getSystemPromptSource: () => undefined,
      getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [], extendResources: () => {}, reload: async () => {},
    },
  });
  try {
    const first = await pool.acquire('conversation', { model: 'fixture' }, options('first'));
    await first.bind({ mode: 'json' });
    sessionPath = first.session.sessionFile;
    first.sessionManager.appendMessage({ role: 'user', content: 'Persisted context', timestamp: Date.now() });
    first.sessionManager.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'Answer' }], api: 'openai-completions', provider: 'zelos', model: 'fixture', stopReason: 'stop', timestamp: Date.now(), usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
    await first.release();
    const second = await pool.acquire('conversation', { model: 'fixture' }, options('second'));
    await second.bind({ mode: 'json' });
    assert.equal(second.session, first.session);
    await second.session.getToolDefinition('inspect').execute('call', {});
    assert.deepEqual(calls, ['second'], 'a cached tool must never use the previous run closure');
    assert.deepEqual(lifecycle, ['start:first'], 'session_start fires once for a continuous runtime');
    await assert.rejects(pool.acquire('conversation', {}, options('conflict')), /仍在执行/);
    await second.release();
    const changed = await pool.acquire('conversation', { model: 'fixture' }, options('third', 'Updated instructions'));
    await changed.bind({ mode: 'json' });
    assert.notEqual(changed.session, second.session);
    assert.deepEqual(lifecycle, ['start:first', 'stop:second', 'start:third']);
    await changed.release();
    const appendedOptions = options('append-only', 'Updated instructions');
    appendedOptions.resourceLoader.getAppendSystemPrompt = () => ['Changed host or APPEND_SYSTEM instructions'];
    const appended = await pool.acquire('conversation', { model: 'fixture' }, appendedOptions);
    assert.notEqual(appended.session, changed.session, 'append-only changes must rebuild the cached system prompt');
    assert.match(appended.session.systemPrompt, /Changed host or APPEND_SYSTEM instructions/);
    await appended.release();
    await appendFile(sessionPath, '\n');
    const edited = await pool.acquire('conversation', { model: 'fixture' }, options('fourth', 'Updated instructions'));
    assert.notEqual(edited.session, changed.session, 'manual compaction/replacement cannot leave a stale in-memory transcript');
    assert.ok(edited.sessionManager.getEntries().some(entry => entry.type === 'message' && entry.message.content === 'Persisted context'));
    await edited.release(false);
    const a = await pool.acquire('a', {}, options('a')); await a.release();
    const b = await pool.acquire('b', {}, options('b')); await b.release();
    const recent = await pool.acquire('a', {}, options('a2')); await recent.release();
    const c = await pool.acquire('c', {}, options('c')); await c.release();
    assert.deepEqual([...pool.entries.keys()], ['a', 'c'], 'idle eviction keeps the most recently used conversations');
    const warmingOptions = options('warming');
    warmingOptions.sessionManager = SessionManager.inMemory(directory);
    warmingOptions.settingsManager = SettingsManager.inMemory({cacheWarming:'idle'});
    const warmUsage = [], warmRequests = [];
    const warming = await pool.acquire('warming',{owner:'owner'},warmingOptions,undefined,undefined,async entry=>{warmUsage.push(entry);});
    const model = {...warming.session.model,cost:{input:10,output:20,cacheRead:0.1,cacheWrite:12},promptCache:{short:11}};
    const usage = {input:100000,output:1,cacheRead:0,cacheWrite:0,totalTokens:100001,cost:{input:1,output:0.00002,cacheRead:0,cacheWrite:0,total:1.00002}};
    warming.sessionManager.appendMessage({role:'assistant',content:[{type:'text',text:'cacheable'}],api:model.api,provider:'zelos',model:'fixture',stopReason:'stop',timestamp:Date.now(),usage});
    const originalStream = modelRuntime.streamSimple;
    modelRuntime.streamSimple = (_model,_context,options)=>({result:async()=>{warmRequests.push(options);return {provider:'zelos',model:'fixture',stopReason:'stop',usage:{...usage,input:0,cacheRead:100000}};}});
    try {
      const warmer = warming.session._cacheWarmer;
      warmer.start({model,context:{messages:[]},options:{}},()=>true); warmer.onAgentSettled();
      await warming.release();
      for(let n=0;n<40&&!warmUsage.length;n++)await new Promise(done=>setTimeout(done,50));
      assert.equal(warmUsage.length,1,'native usage remains subscribed after the run releases its UI binding');
      assert.equal(warmRequests.length,1);assert.equal(warmRequests[0].maxTokens,1);
      assert.equal(warmUsage[0].kind,'cache_warm');
      const diagnostic=pool.diagnostics('warming');assert.equal(diagnostic.state,'idle');assert.equal(diagnostic.cache.mode,'idle');assert.ok(diagnostic.cache.decision.economicsAvailable);assert.ok(diagnostic.cache.decision.expectedSavings>0);
      pool.stopWarming('different-owner');assert.notEqual(warming.session.cacheWarmingStatus.state,'inactive');
      pool.stopWarming('owner');assert.equal(warming.session.cacheWarmingStatus.state,'inactive');
      await pool.drop('warming');
    } finally {modelRuntime.streamSimple=originalStream;}
    await pool.close();
    await assert.rejects(pool.acquire('conversation', {}, options('closed')), /正在关闭/);
  } finally {
    await pool.close();
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-session-pool-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true });
  }
});
