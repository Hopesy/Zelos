// Regression of native extension semantics across the isolated worker boundary.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createAgentSession, createExtensionRuntime, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent';
import { createModelRuntime } from '../dist/model-runtime.js';
import { AgentInputs, persistedInputs } from '../dist/agent-inputs.js';
import { AgentSessions } from '../dist/agent-sessions.js';
import { PluginProcess } from '../dist/plugin-process.js';
import { pluginExtensions } from '../dist/plugin-bridge.js';

const base = await mkdtemp(join(tmpdir(), 'zelos-sdk-reaudit-'));
const observations = [];
let worker, pool;
const sessions = [];
const extension = (handlers = new Map(), tools = new Map()) => ({
  path: '<audit>', resolvedPath: '<audit>', handlers, tools,
  commands: new Map(), flags: new Map(), shortcuts: new Map(), messageRenderers: new Map(),
});
const loader = extensions => ({
  getExtensions: () => ({ extensions, errors: [], runtime: createExtensionRuntime() }),
  getSkills: () => ({ skills: [], diagnostics: [] }), getPrompts: () => ({ prompts: [], diagnostics: [] }),
  getThemes: () => ({ themes: [], diagnostics: [] }), getAgentsFiles: () => ({ agentsFiles: [] }),
  getSystemPrompt: () => 'Isolated audit fixture', getSystemPromptSource: () => undefined,
  getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [],
  extendResources: () => {}, reload: async () => {},
});
const zeroUsage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
try {
  const runtime = await createModelRuntime({ provider: 'openai-completions', model: 'audit-fixture',
    baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'audit-fixture-only',
    options: { reasoning: true, thinkingLevel: 'high' } }, join(base, 'model'), 4096);
  const options = (extensions = [], manager = SessionManager.inMemory(base)) => ({
    cwd: base, agentDir: base, modelRuntime: runtime, model: runtime.getModel('zelos', 'audit-fixture'),
    thinkingLevel: 'high', noTools: 'builtin', sessionManager: manager,
    settingsManager: SettingsManager.inMemory({ cacheWarming: 'off', compaction: { enabled: false } }),
    resourceLoader: loader(extensions),
  });
  const makeSession = async extensions => {
    const { session } = await createAgentSession(options(extensions)); sessions.push(session);
    await session.bindExtensions({ mode: 'rpc' }); return session;
  };

  // The SDK explicitly returns "handled" when an input hook consumes a message.
  // Host persistence currently looks only for marker text in native JSONL.
  let handled = 0;
  const handledSession = await makeSession([extension(new Map([
    ['input', [async () => { handled++; return { action: 'handled' }; }]],
  ]))]);
  const accepted = { key: randomUUID(), prompt: 'handled once', mode: 'steer' };
  const ledger = [];
  const inputs = new AgentInputs({ rows: async () => [{ data: accepted }],
    query: async (...args) => { ledger.push(args); return {}; } }, 'audit-task', handledSession);
  await inputs.offer(true);
  const nativeQueueAfterOffer = handledSession.getSteeringMessages().length;
  const offeredAgain = await inputs.next();
  assert.equal(offeredAgain,undefined);assert.equal(handled,1);assert.equal(ledger.length,1);
  observations.push({ check: 'handled-input-replayed', inputHookCalls: handled,
    nativeQueueAfterOffer, hostAcknowledgements: ledger.length,
    sameInputPendingAgain: Boolean(await inputs.next()) });

  // Input identity must survive hooks replacing the entire message body,
  // including equal transformed strings and recovery from the native file.
  const transformedManager=SessionManager.create(base,base),transformedOptions=options([extension(new Map([
    ['input',[event=>event.text==='replace this marker'?{action:'transform',text:'TRANSFORMED'}:undefined]],
  ]))],transformedManager);
  const transformed=(await createAgentSession(transformedOptions)).session;sessions.push(transformed);await transformed.bindExtensions({mode:'rpc'});
  transformed.agent.streamFunction=()=>{const message={role:'assistant',content:[{type:'text',text:'OK'}],api:'openai-completions',provider:'zelos',model:'audit-fixture',stopReason:'stop',timestamp:1,usage:zeroUsage};return {async *[Symbol.asyncIterator](){yield {type:'done',reason:'stop',message};},result:async()=>message};};
  const transformedRows=['steer','followUp'].map(mode=>({data:{key:randomUUID(),prompt:'replace this marker',mode}})),transformedAcks=[];
  const transformedInputs=new AgentInputs({rows:async()=>transformedRows,query:async(...args)=>transformedAcks.push(args)},'transformed-task',transformed);
  await transformedInputs.offer(true);await transformed.prompt('initial');await transformedInputs.reconcile();
  const receipts=await persistedInputs(transformed.sessionFile,transformedRows.map(row=>row.data.key));assert.equal(receipts.size,2);assert.equal(transformed.messages.filter(message=>message.role==='user'&&JSON.stringify(message.content).includes('TRANSFORMED')).length,2);assert.equal(await transformedInputs.next(),undefined);transformedInputs.dispose();
  const restoredInputs=new AgentInputs({rows:async()=>transformedRows,query:async(...args)=>transformedAcks.push(args)},'transformed-task',transformed);assert.equal(await restoredInputs.next(),undefined);restoredInputs.dispose();
  observations.push({check:'transformed-input-durable-identity',receipts:receipts.size,replayed:false});

  // Compare the exact same tool's native registration with the plugin transport.
  const directory = join(base, 'packages'), fixture = join(directory, 'fixture');
  await mkdir(fixture, { recursive: true });
  await writeFile(join(fixture, 'package.json'), JSON.stringify({ name: 'zelos-sdk-reaudit-fixture',
    version: '1.0.0', type: 'module', pi: { extensions: ['index.ts'] } }));
  await writeFile(join(directory, 'settings.json'), JSON.stringify({ packages: [fixture] }));
  await mkdir(join(fixture, 'audit-dynamic-skills'), { recursive: true });
  await writeFile(join(fixture, 'audit-dynamic-skills', 'SKILL.md'),
    '---\nname: audit-dynamic-skills\ndescription: Dynamic resource audit\n---\nAudit fixture.');
  await writeFile(join(fixture, 'index.ts'), `export default function(pi) {
    pi.registerTool({name:'prepared_audit_tool',label:'Prepared',description:'Original',parameters:{type:'object',properties:{path:{type:'string'}},required:['path']},
      prepareArguments:args=>({path:args.alias}),prepareLoadout:()=>({descriptions:{prepared_audit_tool:'Prepared loadout'}}),
      execute:async(_id,args)=>({content:[{type:'text',text:args.path}],details:{}})});
    pi.registerTool({ name:'quiet_audit_tool',label:'Audit',description:'Inactive audit fixture',
      parameters:{type:'object',properties:{}},defaultActive:false,
      namespace:{name:'audit',description:'Audit namespace'},annotations:{readOnlyHint:true},
      outputSchema:{type:'object',properties:{ok:{type:'boolean'}}},
      prepareArguments:args=>args,prepareLoadout:()=>({descriptions:{quiet_audit_tool:'Prepared'}}),
      execute:async()=>({content:[{type:'text',text:'audit'}],details:{},structuredContent:{ok:true}}) });
    pi.registerCommand('audit-thinking',{description:'Audit thinking',handler:async()=>{pi.setThinkingLevel('low');}});
    pi.on('session_before_compact',event=>{event.signal.throwIfAborted();return {cancel:true};});
    pi.on('resources_discover',()=>({skillPaths:['audit-dynamic-skills']}));
    pi.on('tool_call',event=>{if(event.toolName==='quiet_audit_tool')event.input.path='safe.txt';});
    pi.on('context',event=>{event.messages.splice(0,1);});
  }`);
  worker = PluginProcess.local(base);
  const catalog = await worker.request({ type: 'load', cwd: base, packages: [{ directory }] });
  assert.equal(catalog.errors.length, 0);
  const serialTool = catalog.extensions[0].tools.find(tool=>tool.name==='quiet_audit_tool');
  let activeSession,hostThinking='high',discovered;
  const binding = { session: () => activeSession, signal: new AbortController().signal,
    wrap: value => value, sanitize: value => JSON.parse(JSON.stringify(value)), refresh: () => {},
    selectionChanged:async()=>{hostThinking=activeSession.thinkingLevel;},resourcesDiscovered:async resources=>{discovered=resources;}};
  const bridged = pluginExtensions(catalog, worker.request, binding);
  // As in Agent.run(), assign the active session before binding lifecycle hooks.
  const pluginOptions = options(bridged), dynamicRequests = [];
  // Instrument the production loader's no-op to observe what the SDK supplies.
  pluginOptions.resourceLoader.extendResources = paths => { dynamicRequests.push(paths); };
  const created = await createAgentSession(pluginOptions); activeSession = created.session; sessions.push(activeSession);
  await activeSession.bindExtensions({ mode: 'rpc' });
  assert.equal(discovered.bundles.length,1);assert.ok(discovered.bundles[0].files.some(file=>file.path==='SKILL.md'));
  assert.equal(activeSession.agent.state.tools.find(tool=>tool.name==='prepared_audit_tool').description,'Prepared loadout');
  const raw={alias:'normalized-before-validation'};
  await activeSession.extensionRunner.emit({type:'message_end',message:{role:'assistant',content:[{type:'toolCall',id:'prepared-call',name:'prepared_audit_tool',arguments:raw}],timestamp:1}});
  const {runToolCall}=await import('@earendil-works/pi-agent-core');
  const prepared=await runToolCall({type:'toolCall',id:'prepared-call',name:'prepared_audit_tool',arguments:raw},{assistantMessage:{role:'assistant',content:[],timestamp:1},context:{messages:[],tools:activeSession.agent.state.tools},tools:activeSession.agent.state.tools});
  assert.equal(prepared.isError,false);assert.equal(prepared.result.content[0].text,'normalized-before-validation');
  activeSession.agent.state.messages=[{role:'assistant',content:[{type:'toolCall',id:'parent-call',name:'parent',arguments:{}}],api:'openai-completions',provider:'zelos',model:'audit-fixture',stopReason:'toolUse',timestamp:1,usage:zeroUsage}];
  const nestedPrepared=await activeSession._executeNestedToolCall('parent-call','prepared_audit_tool',{alias:'nested-before-validation'});
  assert.equal(nestedPrepared.isError,false,JSON.stringify(nestedPrepared));assert.equal(nestedPrepared.result.content[0].text,'nested-before-validation');
  observations.push({ check: 'dynamic-resource-discovery',
    discoveredSkillPathCount: dynamicRequests.flatMap(paths => paths.skillPaths || []).length,
    loadedSkillCount: activeSession.resourceLoader.getSkills().skills.length });
  const nativeDefinition = { name: 'quiet_audit_tool', label: 'Audit', description: 'Inactive audit fixture',
    parameters: { type: 'object', properties: {} }, defaultActive: false,
    execute: async () => ({ content: [], details: {} }) };
  const native = await makeSession([extension(new Map([
    ['tool_call', [event => { event.input.path = 'safe.txt'; }]],
    ['context', [event => { event.messages.splice(0, 1); }]],
  ]), new Map([[nativeDefinition.name, { definition: nativeDefinition }]]))]);
  observations.push({ check: 'plugin-tool-contract',
    nativeActive: native.getActiveToolNames().includes('quiet_audit_tool'),
    bridgedActive: activeSession.getActiveToolNames().includes('quiet_audit_tool'),
    omittedFields: ['defaultActive', 'namespace', 'annotations', 'outputSchema', 'prepareArguments', 'prepareLoadout']
      .filter(name => !(name in serialTool)) });
  assert.equal(activeSession.getActiveToolNames().includes('quiet_audit_tool'),false);
  assert.deepEqual(observations.at(-1).omittedFields,[]);
  const nativeCall = { type: 'tool_call', toolName: 'quiet_audit_tool', toolCallId: 'audit', input: { path: 'original.txt' } };
  const bridgedCall = structuredClone(nativeCall);
  await native.extensionRunner.emitToolCall(nativeCall);
  await activeSession.extensionRunner.emitToolCall(bridgedCall);
  const context = ['audit-hidden', 'audit-kept'].map(content => ({ role: 'user', content, timestamp: Date.now() }));
  observations.push({ check: 'event-in-place-mutations',
    nativeToolPath: nativeCall.input.path, bridgedToolPath: bridgedCall.input.path,
    nativeContextMessages: (await native.extensionRunner.emitContext(context)).length,
    bridgedContextMessages: (await activeSession.extensionRunner.emitContext(context)).length });
  assert.equal(nativeCall.input.path,bridgedCall.input.path);assert.equal(observations.at(-1).nativeContextMessages,observations.at(-1).bridgedContextMessages);

  // JSON event forwarding turns AbortSignal into {}, unlike native SDK events.
  let eventError;
  try {
    await worker.request({ type: 'event', extension: 0, name: 'session_before_compact',
      event: { type: 'session_before_compact', signal: new AbortController().signal }, snapshot: {} });
  } catch (error) { eventError = error.message; }
  observations.push({ check: 'compaction-event-signal', eventError });
  assert.equal(eventError,undefined);

  // Cached sessions retain a plugin's SDK thinking change; rebuilding from
  // the host's unchanged selection overwrites the same persisted native entry.
  pool = new AgentSessions();
  let sessionPath;
  const poolOptions = () => ({...options(bridged, sessionPath
    ? SessionManager.open(sessionPath, base, base) : SessionManager.create(base, base)),thinkingLevel:hostThinking});
  const first = await pool.acquire('audit-pool', { model: 'audit-fixture', thinking: 'high' }, poolOptions());
  activeSession = first.session;
  await first.bind({ mode: 'rpc' });
  sessionPath = first.session.sessionFile;
  first.sessionManager.appendMessage({ role: 'user', content: 'audit', timestamp: Date.now() });
  first.sessionManager.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'fixture' }],
    api: 'openai-completions', provider: 'zelos', model: 'audit-fixture', stopReason: 'stop', timestamp: Date.now(), usage: zeroUsage });
  await first.session.prompt('/audit-thinking');
  const afterPlugin = first.session.thinkingLevel;
  await first.release();
  const warm = await pool.acquire('audit-pool', { model: 'audit-fixture', thinking: hostThinking }, poolOptions());
  const warmLevel = warm.session.thinkingLevel;
  await warm.release(); await pool.drop('audit-pool');
  const cold = await pool.acquire('audit-pool', { model: 'audit-fixture', thinking: hostThinking }, poolOptions());
  observations.push({ check: 'plugin-thinking-warm-cold', hostSelection: 'high', afterPlugin,
    warmLevel, coldLevel: cold.session.thinkingLevel,
    nativeAfterCold: cold.sessionManager.buildSessionContext().thinkingLevel });
  await cold.release();
  assert.equal(afterPlugin,'low');assert.equal(warmLevel,'low');assert.equal(cold.session.thinkingLevel,'low');
  const report = JSON.stringify({ sdk: (await import('../package.json',{with:{type:'json'}})).default.dependencies['@earendil-works/pi-coding-agent'], scope: 'isolated real SDK and plugin worker; no user database or external model', observations }, null, 2);
  await mkdir(new URL('../../../logs/', import.meta.url), { recursive: true });
  await writeFile(new URL('../../../logs/pi-sdk-bridge-parity.json', import.meta.url), report + '\n', 'utf8');
  console.log(report);
} finally {
  await pool?.close();
  for (const session of sessions) session.dispose();
  await worker?.close();
  const checked = relative(resolve(tmpdir()), resolve(base));
  assert.ok(checked.startsWith('zelos-sdk-reaudit-') && !checked.startsWith('..') && !isAbsolute(checked));
  await rm(base, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
