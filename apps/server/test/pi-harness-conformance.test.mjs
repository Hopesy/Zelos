// Same-fixture regression coverage for the harness implementation. Remaining
// unsupported surfaces are recorded separately from the repaired contracts.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createAgentSession, createExtensionRuntime, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent';
import { createModelRuntime } from '../dist/model-runtime.js';
import { PluginProcess } from '../dist/plugin-process.js';
import { pluginExtensions } from '../dist/plugin-bridge.js';
import { AgentSessions } from '../dist/agent-sessions.js';
import { AgentExecution } from '../dist/agent-execution.js';
import { agentPolicy } from '../dist/agent-policy.js';
import { nativeExtensionOptions } from '../dist/agent-native-extensions.js';
import { setTimeout as delay } from 'node:timers/promises';

const sdk = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
const { loadExtensions } = await import(pathToFileURL(join(sdk, 'core/extensions/loader.js')).href);
const base = await mkdtemp(join(tmpdir(), 'zelos-harness-audit-'));
const sessions = [];
let worker, pool;
const source = `export default function(pi) {
  pi.registerFlag('audit-feature', {type:'boolean', default:false});
  for (const event of ['before_provider_headers','before_provider_request','after_provider_response','provider_stream_event']) pi.on(event,()=>{});
  pi.registerMarkdownTransformer(text=>text+' [audit]');
  pi.registerEntryRenderer('audit',()=>({render:()=>['audit'],invalidate(){}}));
  pi.registerTool({name:'audit_parallel',label:'Audit',description:'Audit',parameters:{type:'object',properties:{}},executionMode:'parallel',execute:async()=>({content:[{type:'text',text:'audit'}],details:{}})});
  pi.registerTool({name:'audit_context',label:'Context',description:'Audit tool context',parameters:{type:'object',properties:{}},execute:async(_id,_args,_signal,_update,ctx)=>({content:[{type:'text',text:JSON.stringify({hasTools:Array.isArray(ctx.tools)})}],details:{}})});
  pi.registerTool({name:'audit_finish',label:'Finish',description:'Structured final',parameters:{type:'object',properties:{}},execute:async()=>({content:[{type:'text',text:'Structured final'}],details:{answer:42},terminate:true})});
  pi.on('agent_before_settle',event=>{event.entries.push({type:'custom',customType:'harness-boundary',data:{ok:true}});});
  pi.registerCommand('audit-background',{handler:async()=>{setTimeout(()=>{void pi.sendUserMessage('Background audit').catch(error=>pi.appendEntry('background-error',{message:error.message}));},100);}});
  pi.registerCommand('audit-select',{handler:async(_args,ctx)=>pi.setModel(ctx.modelRegistry.find('harness-audit-provider','audit'))});
  pi.registerCommand('harness-audit',{description:'Audit host surface',handler:async(_args,ctx)=>{
    const methods=['getAvailable','find','getAll','refresh','findOfType','getModelsOfType','getAvailableOfType','complete','stream','streamSimple','classify','generateImages'];
    const result={modelMethods:Object.fromEntries(methods.map(name=>[name,typeof ctx.modelRegistry[name]==='function'])),flag:pi.getFlag('audit-feature'),operations:{}};
    const attempt=(name,fn)=>{try{fn();result.operations[name]={ok:true};}catch(error){result.operations[name]={ok:false,error:error.message};}};
    attempt('autocomplete',()=>ctx.ui.addAutocompleteProvider(()=>({getSuggestions:()=>null,applyCompletion:()=>({lines:[],cursorLine:0,cursorCol:0})})));
    attempt('provider',()=>pi.registerProvider('harness-audit-provider',{baseUrl:'http://127.0.0.1:1/v1',apiKey:'isolated-fixture',api:'openai-completions',models:[{id:'audit',name:'Audit',reasoning:false,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:8192,maxTokens:1024}]}));
    attempt('virtualModel',()=>pi.registerVirtualModel({provider:'harness-audit-router',id:'audit-route',name:'Audit route',route:()=>({model:ctx.model,thinkingLevel:'high'})}));
    attempt('mcpRegistration',()=>pi.registerMcpServer('harness-audit',{url:'http://127.0.0.1:1/mcp'}));
    return result;
  }});
}`;
const loader = result => ({
  getExtensions: () => result,
  getSkills: () => ({ skills: [], diagnostics: [] }), getPrompts: () => ({ prompts: [], diagnostics: [] }),
  getThemes: () => ({ themes: [], diagnostics: [] }), getAgentsFiles: () => ({ agentsFiles: [] }),
  getSystemPrompt: () => 'Isolated harness audit', getSystemPromptSource: () => undefined,
  getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [],
  extendResources() {}, async reload() {},
});
try {
  const directory = join(base, 'packages'), fixture = join(directory, 'fixture');
  await mkdir(fixture, { recursive: true });
  await writeFile(join(fixture, 'package.json'), JSON.stringify({ name: 'harness-audit', version: '1.0.0', type: 'module', pi: { extensions: ['index.ts'] } }));
  await writeFile(join(directory, 'settings.json'), JSON.stringify({ packages: [fixture] }));
  await writeFile(join(fixture, 'index.ts'), source);
  const runtime = await createModelRuntime({ provider: 'openai-completions', model: 'audit-fixture',
    baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'isolated-fixture',
    options: { reasoning: true, thinkingLevel: 'high' } }, join(base, 'model'), 8192);
  const make = async (result,modelRuntime=runtime) => {
    const { session } = await createAgentSession({ cwd: base, agentDir: base, modelRuntime,
      model: modelRuntime.getModel('zelos', 'audit-fixture'), thinkingLevel: 'high', noTools: 'builtin',
      sessionManager: SessionManager.inMemory(base), resourceLoader: loader(result),
      settingsManager: SettingsManager.inMemory({ cacheWarming: 'off', compaction: { enabled: false } }),
    });
    sessions.push(session);
    return session;
  };
  const nativeExtensions = await loadExtensions([join(fixture, 'index.ts')], base, undefined, createExtensionRuntime());
  assert.deepEqual(nativeExtensions.errors, []);
  const native = await make(nativeExtensions);
  let nativeProviders = 0;
  await native.bindExtensions({ mode: 'tui', uiContext: { ...native.extensionRunner.getUIContext(), addAutocompleteProvider: () => { nativeProviders++; } } });
  native.extensionRunner.setFlagValue('audit-feature', true);
  const nativeResult = await native.extensionRunner.getCommand('harness-audit').handler('', native.extensionRunner.createContext());

  worker = PluginProcess.local(base);
  const catalog = await worker.request({ type: 'load', cwd: base, packages: [{ directory }] });
  assert.deepEqual(catalog.errors, []);
  let bridged, rejectSelection=false;
  const extensions = pluginExtensions(catalog, worker.request, {
    session: () => bridged, signal: new AbortController().signal, wrap: tool => tool,
    sanitize: value => JSON.parse(JSON.stringify(value)), refresh() {},
    selectionChanged:async()=>{if(rejectSelection)throw Error('audit: model not in configured modelIds');},
  });
  const bridgeRuntime=await createModelRuntime({provider:'openai-completions',model:'audit-fixture',baseUrl:'http://127.0.0.1:1/v1',apiKey:'isolated-fixture',options:{reasoning:true,thinkingLevel:'high'}},join(base,'bridge-model'),8192);
  bridged = await make({ extensions, errors: [], runtime: createExtensionRuntime() },bridgeRuntime);
  await bridged.bindExtensions({ mode: 'rpc', uiContext: { ...bridged.extensionRunner.getUIContext(), addAutocompleteProvider() {} } });
  bridged.extensionRunner.setFlagValue('audit-feature', true);
  const bridgedResult = await bridged.extensionRunner.getCommand('harness-audit').handler('', bridged.extensionRunner.createContext());
  const shape = session => ({
    hooks: Object.fromEntries(['before_provider_headers','before_provider_request','after_provider_response','provider_stream_event'].map(name=>[name,session.hasExtensionHandlers(name)])),
    markdownTransformers: session.extensionRunner.getMarkdownTransformers().length,
    parallelToolMode: session.getToolDefinition('audit_parallel').executionMode,
  });
  const report = { basis: JSON.parse(await readFile(join(sdk, '../package.json'), 'utf8')).version,
    native: { ...nativeResult, ...shape(native), autocompleteRegistered: nativeProviders },
    zelosBridge: { ...bridgedResult, ...shape(bridged), diagnostics: catalog.diagnostics },
  };
  assert.equal(report.native.flag, true); assert.equal(report.zelosBridge.flag, true);
  assert.equal(report.native.operations.autocomplete.ok, true); assert.equal(report.zelosBridge.operations.autocomplete.ok, true);
  assert.equal(report.native.operations.provider.ok, true); assert.equal(report.zelosBridge.operations.provider.ok, true);
  assert.equal(report.native.operations.virtualModel.ok, true); assert.equal(report.zelosBridge.operations.virtualModel.ok, true);
  assert.equal(report.native.operations.mcpRegistration.ok, true); assert.equal(report.zelosBridge.operations.mcpRegistration.ok, true);
  assert.equal(report.native.modelMethods.complete, true); assert.equal(report.zelosBridge.modelMethods.complete, true);
  assert.equal(report.native.hooks.before_provider_request, true); assert.equal(report.zelosBridge.hooks.before_provider_request, true);
  assert.equal(report.native.markdownTransformers, 1); assert.equal(report.zelosBridge.markdownTransformers, 0);
  assert.equal(report.native.parallelToolMode, 'parallel'); assert.equal(report.zelosBridge.parallelToolMode, 'parallel');
  await bridgeRuntime.refresh({allowNetwork:false});
  const previousModel=bridged.model;rejectSelection=true;
  await assert.rejects(bridged.extensionRunner.getCommand('audit-select').handler('',bridged.extensionRunner.createContext()),/not in configured/);
  report.failedModelSelection={before:previousModel.id,after:bridged.model.id,hostRejected:true};
  assert.equal(bridged.model.id,previousModel.id);rejectSelection=false;

  // Check mutable boundary drafts and the tool-specific context, not just API names.
  for (const [name,session] of [['native',native],['zelosBridge',bridged]]) {
    const result=await session.getToolDefinition('audit_context').execute('context',{},undefined,undefined,session.extensionRunner.createToolContext('context'));
    report[name].toolContext=JSON.parse(result.content[0].text);
    const boundary=await session.extensionRunner.emitBoundary({type:'agent_before_settle',outcome:'completed'},()=>({contextEntries:[],contextMessages:[],llmMessages:[],pendingMessages:[],canContinue:true}));
    report[name].mutableBoundaryEntries=boundary.entries.length;
  }
  assert.equal(report.native.toolContext.hasTools,true);assert.equal(report.zelosBridge.toolContext.hasTools,true);
  assert.equal(report.native.mutableBoundaryEntries,1);assert.equal(report.zelosBridge.mutableBoundaryEntries,1);

  // Native termination on a structured tool result, followed by the current
  // host completion contract. No actual provider, DB or file side effects.
  const usage={input:1,output:1,cacheRead:0,cacheWrite:0,totalTokens:2,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
  let requests=0;
  const eventStream=message=>({async *[Symbol.asyncIterator](){yield{type:'done',reason:message.stopReason,message};},result:async()=>message});
  bridged.agent.streamFunction=()=>{requests++;return eventStream({role:'assistant',content:[{type:'toolCall',id:'structured',name:'audit_finish',arguments:{}}],api:'openai-completions',provider:'zelos',model:'audit-fixture',stopReason:'toolUse',timestamp:Date.now(),usage});};
  await bridged.prompt('Return the final result through a tool');
  const execution=new AgentExecution({rows:async()=>[],one:async()=>undefined,query:async()=>({rows:[]})},{id:'audit',owner_id:'audit',permission_mode:'full'},agentPolicy({}),async()=>{},()=>{});
  const finalTool=execution.wrap(bridged.getToolDefinition('audit_finish'),false,true,false);
  await finalTool.execute('structured',{},undefined,undefined,bridged.extensionRunner.createToolContext('structured'));
  const completion=await execution.finish(false);
  report.structuredTermination={nativeRequests:requests,nativeIdle:bridged.isIdle,hostOutcome:completion.outcome};
  assert.equal(requests,1);assert.equal(completion.outcome,'completed');

  // Reproduce an extension timer firing after the host lease has ended. The
  // production caller also unsubscribes its per-run event projection then.
  let idleSession,backgroundRequests=0,projectedAfterRelease=0,released=false;const enqueued=[];
  const idleCatalog=await worker.request({type:'load',cwd:base,packages:[{directory}]});
  const idleExtensions=pluginExtensions(idleCatalog,worker.request,{session:()=>idleSession,signal:new AbortController().signal,wrap:tool=>tool,sanitize:value=>JSON.parse(JSON.stringify(value)),refresh(){}});
  pool=new AgentSessions(60000,2);
  const lease=await pool.acquire('audit-idle',{}, {cwd:base,agentDir:base,modelRuntime:runtime,model:runtime.getModel('zelos','audit-fixture'),sessionManager:SessionManager.inMemory(base),noTools:'builtin',resourceLoader:loader({extensions:idleExtensions,errors:[],runtime:createExtensionRuntime()}),settingsManager:SettingsManager.inMemory({cacheWarming:'off',compaction:{enabled:false}})},()=>{},undefined,undefined,async input=>{enqueued.push(input);});
  idleSession=lease.session;await lease.bind({mode:'rpc'});
  idleSession.agent.streamFunction=()=>{backgroundRequests++;return eventStream({role:'assistant',content:[{type:'text',text:'Background answer'}],api:'openai-completions',provider:'zelos',model:'audit-fixture',stopReason:'stop',timestamp:Date.now(),usage});};
  const unsubscribe=idleSession.subscribe(()=>{if(released)projectedAfterRelease++;});
  await idleSession.extensionRunner.getCommand('audit-background').handler('',idleSession.extensionRunner.createContext());
  unsubscribe();await lease.release();released=true;
  for(let i=0;i<100&&!enqueued.length;i++)await delay(20);
  await idleSession.waitForIdle();
  report.idleBackground={providerRequestsAfterRelease:backgroundRequests,projectedAfterRelease,nativeAssistantRecorded:idleSession.messages.some(message=>message.role==='assistant')};
  assert.equal(backgroundRequests,0);assert.equal(projectedAfterRelease,0);assert.equal(enqueued.length,1);assert.equal(enqueued[0].content,'Background audit');

  // The real native adapter's model help still names a business-host path.
  const nativeAdapter=await nativeExtensionOptions(base,base,[],{execute:()=>{throw Error('not executed');},executeMcp:()=>{throw Error('not executed');}}).load(()=>({execute:()=>{throw Error('not executed');},executeMcp:()=>{throw Error('not executed');}}));
  const docsSession=await make(nativeAdapter.result);await docsSession.bindExtensions({mode:'rpc'});
  const docsLine=docsSession.agent.state.tools.find(tool=>tool.name==='codemode').description.split('\n').find(line=>line.includes('read_harness_docs'));
  const docsPath=docsLine?.match(/Read (.+codemode\.md) first/)?.[1];
  report.codemodeHelp={line:docsLine,insideTaskWorkspace:docsPath?!relative(base,docsPath).startsWith('..')&&!isAbsolute(relative(base,docsPath)):null};
  assert.ok(docsLine);assert.ok(docsSession.getToolDefinition('read_harness_docs'));
  const docs=await docsSession.getToolDefinition('read_harness_docs').execute('docs',{topic:'codemode'},undefined,undefined,docsSession.extensionRunner.createToolContext('docs'));
  assert.match(docs.content[0].text,/models/);report.codemodeHelp.availableThroughHostTool=true;
  const output=resolve(fileURLToPath(new URL('../../web/qa/pi-harness-full-2026-10-06',import.meta.url)),'conformance.json');
  await mkdir(dirname(output),{recursive:true});await writeFile(output,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report, null, 2));
} finally {
  await pool?.close();
  for (const session of sessions) session.dispose();
  await worker?.close();
  const inside = relative(resolve(tmpdir()), resolve(base));
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) throw Error('Audit cleanup escaped temporary directory');
  await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
