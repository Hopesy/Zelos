import test from 'node:test';
import assert from 'node:assert/strict';
import { compact, generateSummaryWithUsage, createAgentSession, createExtensionRuntime, SessionManager, SettingsManager, ModelRuntime } from '@earendil-works/pi-coding-agent';
import { streamSummary, runtimeSummaryOptions } from '../dist/model-summary.js';
import { createAssistantMessageEventStream, InMemoryCredentialStore } from '@earendil-works/pi-ai';
import { enterpriseStream } from '../dist/model-enterprise.js';
import { observeModelRequest } from '../dist/model-observation.js';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentSessions } from '../dist/agent-sessions.js';
import { createModelRuntime } from '../dist/model-runtime.js';

const model = { id: 'fixture', provider: 'zelos', api: 'openai-completions', contextWindow: 8192, maxTokens: 2048, reasoning: false };
const usage = { input: 100, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 120, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const answer = () => ({ role: 'assistant', api: model.api, provider: model.provider, model: model.id, content: [{ type: 'text', text: 'Complete concise summary' }], stopReason: 'stop', timestamp: 1, usage });

test('native summary output follows the model limit independently of the compaction trigger reserve', async () => {
  const requests = [];
  const stream = (selected, context, options) => streamSummary(async (_model, _input, request) => {
    requests.push(request);
    return { result: async () => answer() };
  }, selected, context, options);
  const result = await generateSummaryWithUsage([{ role: 'user', content: 'Preserve this decision', timestamp: 1 }],
    model, 64, undefined, undefined, undefined, 'Keep exact file paths', undefined, undefined, stream);
  assert.equal(result.text, 'Complete concise summary');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].maxTokens, undefined, 'Pi selects the model output limit without a host reserve-based cap');
  assert.equal(requests[0].cacheRetention, 'none');
});

test('oversized native split-turn compaction preserves the original instructions after host input reduction', async () => {
  const requests = [];
  const preparation = {
    firstKeptEntryId: 'kept', messagesToSummarize: [],
    turnPrefixMessages: [{ role: 'user', content: 'ordered source '.repeat(6000), timestamp: 1 }],
    isSplitTurn: true, tokensBefore: 20000,
    fileOps: { read: new Set(), written: new Set(), edited: new Set() },
    settings: { enabled: true, reserveTokens: 64, keepRecentTokens: 128 },
  };
  const stream = (selected, context, options) => streamSummary(async (_model, input, request) => {
    requests.push({ text: input.messages.at(-1).content[0].text, options: request });
    return { result: async () => answer() };
  }, selected, context, options);
  const result = await compact(preparation, model, undefined, undefined, 'RETAIN_DRAWING_IDS_AND_UNRESOLVED_ROWS',
    undefined, undefined, stream);
  assert.ok(requests.length > 2, 'the large turn is reduced in ordered excerpts');
  const final = requests.at(-1);
  assert.match(final.text, /^# Conversation\n/);
  assert.match(final.text, /# Instructions\n/);
  assert.match(final.text, /## Original Request/);
  assert.match(final.text, /Additional focus: RETAIN_DRAWING_IDS_AND_UNRESOLVED_ROWS/);
  assert.equal(final.options.maxTokens, undefined);
  assert.match(result.summary, /Complete concise summary/);
  assert.equal(preparation.turnPrefixMessages[0].content, 'ordered source '.repeat(6000));
});

test('enterprise transport keeps process-local Pi telemetry handles out of its JSON wire', { timeout: 15000 }, async () => {
  let requests = 0;
  const remote = createServer(async (req, res) => {
    for await (const _chunk of req) { /* Drain the request before returning the fixture. */ }
    requests++;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('data: ' + JSON.stringify({ id: 'reply', object: 'chat.completion.chunk', created: 1, model: 'fixture',
      choices: [{ index: 0, delta: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n');
  });
  await new Promise(resolve => remote.listen(0, '127.0.0.1', resolve));
  try {
    const telemetry = { toJSON() { throw Error('a live telemetry adapter was serialized'); } };
    const observations=[];
    const result = await observeModelRequest((...args)=>enterpriseStream('streamSimple',...args), {
      ...model, name: 'Fixture', input: ['text'], cost: usage.cost,
      baseUrl: `http://127.0.0.1:${remote.address().port}/v1`,
    }, { messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] }, { apiKey: 'fixture', maxRetries: 0, telemetry },
      {runId:'worker',purpose:'conversation'},value=>observations.push(value)).result();
    assert.equal(result.stopReason, 'stop', result.errorMessage);
    assert.equal(result.content[0].text, 'OK');
    assert.equal(requests, 1);
    assert.equal(observations.length,1);assert.equal(observations[0].native.source,'pi.ai.request');assert.ok(observations[0].timing.firstTextMs>=0);
  } finally {
    remote.closeAllConnections();
    await new Promise(resolve => remote.close(resolve));
  }
});

test('cold host sessions replay native tool removals through compaction while keeping newly installed tools', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zelos-pi14-loadout-')), pool = new AgentSessions();
  let native;
  const loader = () => ({
    getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
    getSkills: () => ({ skills: [], diagnostics: [] }), getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }), getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => '', getAppendSystemPrompt: () => [], extendResources() {}, async reload() {},
  });
  const tools = names => names.map(name => ({ name, label: name, description: name, parameters: { type: 'object', properties: {} }, execute() { throw Error('unexpected tool execution'); } }));
  try {
    const runtime = await createModelRuntime({ provider: model.api, model: model.id, baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'fixture' }, root, 2048);
    const manager = SessionManager.inMemory(root);
    const settings = () => SettingsManager.inMemory({ defaultTools: ['read', 'write'], cacheWarming: 'off', compaction: { enabled: false } });
    const options = { cwd: root, agentDir: root, modelRuntime: runtime, model: runtime.getModel('zelos', 'fixture'), sessionManager: manager, resourceLoader: loader(), settingsManager: settings(), customTools: tools(['read', 'write']) };
    ({ session: native } = await createAgentSession(options));
    native.agent.streamFunction = () => {
      const message = answer();
      return { async *[Symbol.asyncIterator]() { yield { type: 'done', reason: 'stop', message }; }, result: async () => message };
    };
    await native.prompt('record initial tools');
    native.setActiveToolsByName(['write']);
    await native.prompt('persist disabled read');
    const kept = manager.appendMessage({ role: 'user', content: 'continue after compaction', timestamp: 2 });
    manager.appendCompaction('compacted history', kept, 100);
    const restored = () => SessionManager.inMemory(root, undefined, [manager.getHeader(), ...manager.getEntries()]);
    const lease = await pool.acquire('restored', {}, { ...options, noTools: 'builtin', sessionManager: restored(),
      resourceLoader: loader(), settingsManager: settings(), customTools: tools(['read', 'write', 'new_tool']) });
    assert.deepEqual(lease.session.getActiveToolNames().sort(), ['new_tool', 'write']);
    await lease.session.reload();
    assert.ok(!lease.session.getActiveToolNames().includes('read'), 'reload retains the branch removal');
    await lease.release();
    const restricted = await pool.acquire('restricted', {}, { ...options, noTools: 'builtin', sessionManager: restored(),
      resourceLoader: loader(), settingsManager: settings(), excludeTools: ['write'], customTools: tools(['read', 'write', 'new_tool']) });
    assert.deepEqual(restricted.session.getActiveToolNames(), ['new_tool'], 'current exclusions also apply to recorded tools');
    await restricted.release();
  } finally {
    await pool.close(); native?.dispose(); await rm(root, { recursive: true, force: true });
  }
});

test('SDK branch summaries preserve stored OAuth resolution through the host stream wrapper', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zelos-pi14-oauth-'));
  let session;
  try {
    const credentials = new InMemoryCredentialStore();
    await credentials.modify('oauth-fixture', async () => ({ type: 'oauth', access: 'stored-oauth', refresh: 'refresh', expires: Date.now() + 3600000 }));
    const runtime = await ModelRuntime.create({ credentials, modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
    const selected = { ...model, provider: 'oauth-fixture', name: 'OAuth fixture', input: ['text'], baseUrl: 'http://127.0.0.1:1/v1', cost: usage.cost };
    const requests = [];
    runtime.registerProvider(selected.provider, {
      api: selected.api, baseUrl: selected.baseUrl, apiKey: 'UNUSED_FIXTURE_ENV', models: [selected],
      oauth: { name: 'Fixture OAuth', login: async () => { throw Error('unexpected login'); }, refreshToken: async value => value, getApiKey: value => value.access },
      streamSimple(requestModel, _context, options) {
        requests.push(options);
        const stream = createAssistantMessageEventStream();
        stream.end({ ...answer(), provider: requestModel.provider }); return stream;
      },
    });
    const overrides = [], getAuth = runtime.getAuth.bind(runtime);
    runtime.getAuth = (...args) => { overrides.push(args[1]?.apiKey); return getAuth(...args); };
    const manager = SessionManager.inMemory(root);
    const resources = { getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
      getSkills: () => ({ skills: [], diagnostics: [] }), getPrompts: () => ({ prompts: [], diagnostics: [] }),
      getThemes: () => ({ themes: [], diagnostics: [] }), getAgentsFiles: () => ({ agentsFiles: [] }),
      getSystemPrompt: () => '', getAppendSystemPrompt: () => [], extendResources() {}, async reload() {} };
    ({ session } = await createAgentSession({ cwd: root, agentDir: root, model: selected, modelRuntime: runtime,
      sessionManager: manager, settingsManager: SettingsManager.inMemory({ cacheWarming: 'off' }), resourceLoader: resources }));
    const original = session.agent.streamFunction;
    session.agent.streamFunction = (target, context, options) => streamSummary(original, target, context, runtimeSummaryOptions(options));
    const targetId = manager.appendMessage({ role: 'user', content: 'first branch', timestamp: 1 });
    manager.appendMessage({ ...answer(), provider: selected.provider });
    manager.appendMessage({ role: 'user', content: 'work on another branch', timestamp: 2 });
    manager.appendMessage({ ...answer(), provider: selected.provider });
    const result = await session.navigateTree(targetId, { summarize: true });
    assert.match(result.summaryEntry.summary, /Complete concise summary/);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].apiKey, 'stored-oauth');
    assert.ok(overrides.length > 0);
    assert.ok(overrides.every(value => value === undefined), 'resolved OAuth is never fed back as an API-key override');
  } finally { session?.dispose(); await rm(root, { recursive: true, force: true }); }
});
