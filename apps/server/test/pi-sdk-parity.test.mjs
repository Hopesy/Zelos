// Native-versus-host regression for the audit findings. Uses isolated fixture
// sessions, plugins and stdio MCP; never calls an external model or user DB.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
import { createAgentSession, createExtensionRuntime, DefaultResourceLoader, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent';
import { createModelRuntime } from '../dist/model-runtime.js';
import { nativeModelCatalog } from '../dist/model-capabilities.js';
import { resolveModelPricing, usageCost } from '../dist/model-pricing.js';
import { PluginProcess } from '../dist/plugin-process.js';
import { LocalPlugins } from '../dist/executor/plugins.js';
import { pluginExtensions } from '../dist/plugin-bridge.js';
import { runUserCommand } from '../dist/agent-user-command.js';
import { McpService } from '../dist/mcp.js';
import { McpRuntime } from '../dist/mcp-runtime.js';

const base = await mkdtemp(join(tmpdir(), 'zelos-sdk-deep-audit-'));
const observations = [], sessions = [];
let worker, local, mcpRuntime;
const sdkDir = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
const { calculateCost } = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-ai'))),'models.js')).href);
const { createMcpToolDefinition, convertMcpResult } = await import(pathToFileURL(join(sdkDir, 'extensions/mcp/tools.js')).href);
const loader = extensions => {
  const runtime = createExtensionRuntime();
  return {
    getExtensions: () => ({ extensions, errors: [], runtime }),
    getSkills: () => ({ skills: [], diagnostics: [] }), getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }), getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => 'Isolated audit', getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [],
    extendResources: () => {}, reload: async () => {},
  };
};
const captureError = async action => { try { await action(); } catch (error) { return error.message; } };
try {
  const fixtureSource = `export default function(pi) {
    let delayed;
    pi.registerCommand('audit-state', {handler:async(_args,ctx)=>{
      pi.setThinkingLevel('low'); pi.setSessionName('changed'); pi.appendEntry('audit-marker',{});
      return {thinking:pi.getThinkingLevel(),name:pi.getSessionName(),
        markerSeen:ctx.sessionManager.getEntries().some(e=>e.type==='custom'&&e.customType==='audit-marker')};
    }});
    pi.registerCommand('audit-setup', {handler:async(_args,ctx)=>ctx.newSession({setup:async manager=>{
      const id=manager.appendMessage({role:'user',content:'seed',timestamp:1});
      const entriesAfterAppend=manager.getEntries().length;
      manager.appendCustomEntry('setup-observation',{entriesAfterAppend,returnedId:id});
      manager.appendLabelChange(id,'seed-label');
    }})});
    pi.registerCommand('audit-fail', {handler:async()=>{throw Error('ordinary plugin error');}});
    pi.registerCommand('audit-ok', {handler:async()=>({ok:true})});
    pi.registerCommand('audit-commands',{handler:async()=>pi.getCommands()});
    pi.registerCommand('audit-models',{handler:async(_,ctx)=>({
      available:ctx.modelRegistry.getAvailable().some(m=>m.provider==='zelos'&&m.id==='audit-B'),
      added:!!ctx.modelRegistry.find('catalog-update','extra')
    })});
    pi.registerCommand('audit-shutdown',{handler:async(_args,ctx)=>ctx.shutdown()});
    pi.registerCommand('audit-background', {handler:async(_args,ctx)=>{
      delayed=new Promise(resolve=>setTimeout(()=>{try{ctx.ui.notify('background fixture');resolve({notified:true});}
        catch(error){resolve({error:error.message});}},20));
    }});
    pi.registerCommand('audit-background-result', {handler:async()=>delayed});
    pi.registerCommand('audit-theme', {handler:async(_args,ctx)=>({fg:ctx.ui.theme.fg('text','kept'),bold:ctx.ui.theme.bold('kept')})});
  }`;
  const createPackage = async directory => {
    const fixture = join(directory, 'fixture'); await mkdir(fixture, {recursive:true});
    await writeFile(join(fixture, 'package.json'), JSON.stringify({name:'zelos-deep-audit-fixture',version:'1.0.0',type:'module',pi:{extensions:['index.mjs']}}));
    await writeFile(join(fixture, 'index.mjs'), fixtureSource);
    await writeFile(join(directory, 'settings.json'), JSON.stringify({packages:[fixture]}));
    return fixture;
  };
  const directory = join(base, 'packages'), fixture = await createPackage(directory);
  const config = {provider:'openai-completions', model:'audit-A', modelIds:['audit-A','audit-B'],
    baseUrl:'http://127.0.0.1:1/v1', apiKey:'fixture-only', options:{reasoning:true,thinkingLevel:'high'}};
  const modelRuntime = await createModelRuntime(config, join(base,'model'), 4096);
  const makeSession = async (resourceLoader, manager=SessionManager.inMemory(base)) => {
    const {session} = await createAgentSession({cwd:base,agentDir:base,modelRuntime,
      model:modelRuntime.getModel('zelos','audit-A'),thinkingLevel:'high',noTools:'builtin',sessionManager:manager,
      settingsManager:SettingsManager.inMemory({cacheWarming:'off',compaction:{enabled:false}}),resourceLoader});
    sessions.push(session); return session;
  };
  const factory = (await import(pathToFileURL(join(fixture,'index.mjs')).href)).default;
  const nativeResources = new DefaultResourceLoader({cwd:base,agentDir:base,settingsManager:SettingsManager.inMemory(),
    noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,noContextFiles:true,
    systemPrompt:'Audit',extensionFactories:[{name:'audit',factory}]});
  await nativeResources.reload();
  const native = await makeSession(nativeResources);
  await native.bindExtensions({mode:'rpc'});
  const command = (session,name,ctx=session.extensionRunner.createContext()) =>
    session.extensionRunner.getRegisteredCommands().find(c=>c.invocationName===name).handler('',ctx);

  worker = PluginProcess.local(base);
  const catalog = await worker.request({type:'load',cwd:base,packages:[{directory}]});
  assert.equal(catalog.errors.length,0);
  let activeSession, largestMessageBytes=0,historyMessages=0,largestSyncBytes=0;
  const request = (message,...args) => {
    const bytes=Buffer.byteLength(JSON.stringify(message));
    if(message.type==='history'){historyMessages++;largestSyncBytes=Math.max(largestSyncBytes,bytes);}
    else largestMessageBytes=Math.max(largestMessageBytes,bytes);
    return worker.request(message,...args);
  };
  const extensions = pluginExtensions(catalog, request, {session:()=>activeSession,signal:new AbortController().signal,
    wrap:value=>value,sanitize:value=>JSON.parse(JSON.stringify(value)),refresh:()=>{}});
  const portableLoader=loader(extensions);portableLoader.getPrompts=()=>({prompts:[{name:'audit-template',description:'Template',content:'Test',filePath:join(base,'audit-template.md'),source:'user'}],diagnostics:[]});portableLoader.getSkills=()=>({skills:[{name:'audit-skill',description:'Skill',filePath:join(base,'SKILL.md'),baseDir:base,source:'user',disableModelInvocation:false}],diagnostics:[]});
  const bridged = await makeSession(portableLoader); activeSession=bridged;
  let shutdowns=0;await bridged.bindExtensions({mode:'rpc',shutdownHandler:()=>{shutdowns++;}});
  const commands=await command(bridged,'audit-commands');for(const [name,source] of [['audit-ok','extension'],['audit-template','prompt'],['skill:audit-skill','skill']])assert.ok(commands.some(command=>command.name===name&&command.source===source));
  await command(bridged,'audit-shutdown');assert.equal(shutdowns,1);observations.push({check:'portable-command-discovery-and-shutdown',sources:[...new Set(commands.map(command=>command.source))],shutdowns});
  const nativeState = await command(native,'audit-state'), bridgedState = await command(bridged,'audit-state');
  assert.deepEqual(bridgedState,nativeState);
  observations.push({check:'synchronous-api-read-after-write',native:nativeState,bridged:bridgedState,
    hostAfterReturn:{thinking:bridged.thinkingLevel,name:bridged.sessionManager.getSessionName()}});

  const setup = async session => {
    const manager=SessionManager.inMemory(base);
    const error=await captureError(()=>command(session,'audit-setup',{...session.extensionRunner.createContext(),newSession:async options=>{
      await options.setup(manager);return {cancelled:false};
    }}));
    const entries=manager.getEntries(), message=entries.find(e=>e.type==='message');
    const note=entries.find(e=>e.type==='custom'&&e.customType==='setup-observation').data;
    return {entriesAfterAppend:note.entriesAfterAppend,returnedIdMatches:message.id===note.returnedId,
      labelOnSeed:manager.getLabel(message.id)??null,error:error?.replace(/[a-f0-9-]{36}/g,'<temporary-id>')??null};
  };
  const nativeSetup=await setup(native), bridgedSetup=await setup(bridged);
  assert.deepEqual(bridgedSetup,nativeSetup);
  observations.push({check:'new-session-setup-identities',native:nativeSetup,bridged:bridgedSetup});

  await command(native,'audit-background');await command(bridged,'audit-background');
  const nativeBackground=await command(native,'audit-background-result');
  const bridgedBackground=await command(bridged,'audit-background-result');
  assert.deepEqual(bridgedBackground,nativeBackground);
  observations.push({check:'background-context-lifetime',native:nativeBackground,bridged:bridgedBackground});
  const theme = await command(bridged,'audit-theme');
  assert.equal(theme.fg,'kept');assert.equal(theme.bold,'kept');
  observations.push({check:'portable-theme-text',foreground:theme.fg,bold:theme.bold??null});

  const directFailure=await captureError(()=>worker.request({type:'command',extension:0,name:'audit-fail',snapshot:{}}));
  const directRecovered=await worker.request({type:'command',extension:0,name:'audit-ok',snapshot:{}});
  const localDir=join(base,'executor'), workspaceId=randomUUID(), taskId=randomUUID(), sessionId=randomUUID();
  const packageId=randomUUID(),revision=randomUUID();
  const installed=join(localDir,'plugins',createHash('sha256').update(workspaceId+'\0'+base).digest('hex'),packageId,revision);
  await createPackage(installed); local=new LocalPlugins(localDir);
  const localCall=message=>local.execute({id:randomUUID(),runId:randomUUID(),workspaceId,taskId,authorized:true,
    tool:'plugin_rpc',args:{sessionId,message}},base,new AbortController().signal,()=>{});
  await localCall({type:'load',packages:[{id:packageId,revision}]});
  const localFailure=await captureError(()=>localCall({type:'command',extension:0,name:'audit-fail',snapshot:{}}));
  const localSecondFailure=await captureError(()=>localCall({type:'command',extension:0,name:'audit-ok',snapshot:{}}));
  assert.equal(directRecovered.ok,true);assert.equal(localSecondFailure,undefined);
  observations.push({check:'ordinary-plugin-error-recovery',directFailure,directRecovered,localFailure,localSecondFailure});

  const history=SessionManager.inMemory(base), blob='x'.repeat(1024*1024);
  for(let index=0;index<11;index++)history.appendMessage({role:'user',content:blob,timestamp:index});
  const keep=history.appendMessage({role:'user',content:'kept',timestamp:12});
  history.appendCompaction('small summary',keep,3000000);
  const large=await makeSession(loader(extensions),history);activeSession=large;
  const lifecycleErrors=[];await large.bindExtensions({mode:'rpc',onError:error=>lifecycleErrors.push(error.error)});
  largestMessageBytes=0;
  const historyError=await captureError(()=>command(large,'audit-ok'));
  assert.equal(historyError,undefined);assert.ok(largestMessageBytes<1024*1024);
  const transferred=historyMessages;
  assert.deepEqual(await command(large,'audit-models'),{available:true,added:false});
  assert.equal(historyMessages,transferred,'unchanged history and catalog should not be resent');
  modelRuntime.registerProvider('catalog-update',{baseUrl:config.baseUrl,api:'openai-completions',models:[{id:'extra',name:'Extra'}]});
  assert.deepEqual(await command(large,'audit-models'),{available:true,added:true});
  modelRuntime.unregisterProvider('catalog-update');
  assert.deepEqual(await command(large,'audit-models'),{available:true,added:false});
  assert.ok(largestSyncBytes<1024*1024,'including the first transfer and catalog refreshes');
  observations.push({check:'compacted-history-rpc-size',historyTextMiB:11,
    compactedContextBytes:Buffer.byteLength(JSON.stringify(history.buildSessionContext())),
    snapshotBytes:largestMessageBytes,largestSyncBytes,transportLimitBytes:32*1024*1024,error:historyError});
  activeSession=bridged;

  observations.push({check:'configured-multi-model-registry',configuredIds:config.modelIds,
    selectedAvailable:!!modelRuntime.getModel('zelos','audit-A'),otherAvailable:!!modelRuntime.getModel('zelos','audit-B')});
  assert.ok(modelRuntime.getModel('zelos','audit-B'));
  const catalogRuntime=await nativeModelCatalog();
  const known=catalogRuntime.getModel('anthropic','claude-haiku-4-5');
  assert.ok(known);
  const adaptedRuntime=await createModelRuntime({provider:known.api,model:known.id,baseUrl:'http://127.0.0.1:1',apiKey:'fixture-only'},join(base,'known-model'),4096);
  const adapted=adaptedRuntime.getModel('zelos',known.id);
  assert.deepEqual(adapted.inputLimits,known.inputLimits);
  observations.push({check:'native-image-limits-dropped',model:known.id,nativeLimits:known.inputLimits,adaptedLimits:adapted.inputLimits??null});
  const tiered=catalogRuntime.getModels().find(m=>m.provider==='openai'&&m.cost.tiers?.length);
  assert.ok(tiered);
  const tierUsage={input:tiered.cost.tiers[0].inputTokensAbove+1000,output:1000,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
  const nativeCost=calculateCost(tiered,structuredClone(tierUsage)).total;
  const hostPrice=resolveModelPricing({model:tiered.id},tiered), hostCost=Number(usageCost(tierUsage,hostPrice));
  assert.ok(Math.abs(nativeCost-hostCost)<1e-9);
  const cacheUsage={...tierUsage,input:0,output:0,cacheWrite:1000,cacheWrite1h:1000};
  const nativeCacheCost=calculateCost(known,structuredClone(cacheUsage)).total;
  const hostCacheCost=Number(usageCost(cacheUsage,resolveModelPricing({model:known.id},known)));
  assert.ok(Math.abs(nativeCacheCost-hostCacheCost)<1e-9);
  observations.push({check:'pricing-rules-dropped',tiered:{model:tiered.id,input:tierUsage.input,nativeCost,hostCost},
    longCache:{model:known.id,cacheWrite1h:1000,nativeCost:nativeCacheCost,hostCost:hostCacheCost}});

  let bashHooks=0,bashExecutions=0;
  const bashExtension={path:'<audit-bash>',resolvedPath:'<audit-bash>',handlers:new Map([['user_bash',[()=>{
    bashHooks++;return {result:{output:'intercepted',exitCode:0,cancelled:false,truncated:false}};
  }]]]),tools:new Map(),commands:new Map(),flags:new Map(),shortcuts:new Map(),messageRenderers:new Map()};
  const bashSession=await makeSession(loader([bashExtension]));await bashSession.bindExtensions({mode:'rpc'});
  const intercepted=await bashSession.extensionRunner.emitUserBash({type:'user_bash',command:'fixture',excludeFromContext:false,cwd:base});
  assert.equal(intercepted.result.output,'intercepted');bashHooks=0;
  await runUserCommand({command:'fixture',excludeFromContext:false},{session:bashSession,signal:new AbortController().signal,
    observe:()=>{},clean:value=>value,tool:{name:'fixture-bash',label:'Fixture',description:'No real execution',parameters:{type:'object'},
      execute:async()=>{bashExecutions++;return {content:[{type:'text',text:'host fixture'}],details:{},structuredContent:{exit_code:0}};}}});
  assert.equal(bashHooks,1);assert.equal(bashExecutions,0);
  observations.push({check:'user-bash-hook-bypassed',officialDispatchResult:intercepted.result.output,hostHookCalls:bashHooks,hostToolCalls:bashExecutions});

  const mcpResult={content:[{type:'text',text:'expected domain error'}],isError:true,structuredContent:{code:'INVALID_ITEM'}};
  const mcpTool={name:'fixture',description:'Fixture',inputSchema:{type:'object'}};
  const officialTool=createMcpToolDefinition({server:'audit',name:'mcp__audit__fixture',tool:mcpTool,
    exposure:'direct',getClient:async()=>({callTool:async()=>mcpResult})});
  const officialResult=await officialTool.execute('fixture',{},new AbortController().signal);
  const service=Object.create(McpService.prototype), serverId=randomUUID();
  service.available=async()=>[{id:serverId,version:1,catalog:[mcpTool]}];
  service.invoke=async()=>({...mcpResult,details:{}});
  const hostTool=service.tools({owner_id:'fixture',workspace_id:'fixture',id:'fixture'},'fixture').find(t=>t.name==='mcp_call');
  const hostError=await captureError(()=>hostTool.execute('fixture',{serverId,tool:'fixture',args:{}},new AbortController().signal));
  assert.equal(officialResult.structuredContent.isError,true);assert.equal(hostError,undefined);
  observations.push({check:'mcp-domain-error-envelope',nativeReturnsErrorResult:officialResult.structuredContent.isError,
    nativeStructuredError:officialResult.structuredContent.structuredContent,hostThrows:hostError});

  // Codemode needs the raw tool result even when model-facing text is bounded.
  const rawLarge={content:[{type:'text',text:'x'.repeat(100020)}],structuredContent:{value:'y'.repeat(100020)}};
  const nativeLarge=await convertMcpResult('audit','large',rawLarge,{saveOutput:async(data,extension)=>{
    const path=join(base,'native-full-output'+extension);await writeFile(path,data);return path;
  }});
  const mcpFixture=join(base,'mcp-fixture.mjs');
  await writeFile(mcpFixture,`import {createInterface} from 'node:readline';
    createInterface({input:process.stdin}).on('line',line=>{
      const {id,method}=JSON.parse(line);if(id===undefined)return;
      const result=method==='initialize'?{protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'audit',version:'1'}}:
        method==='tools/list'?{tools:[{name:'large',inputSchema:{type:'object'}}]}:
        method==='tools/call'?${JSON.stringify(rawLarge)}:{};
      process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\\n');
    });`);
  mcpRuntime=new McpRuntime();
  const hostLarge=await mcpRuntime.request({connection:{transport:'stdio',command:process.execPath,args:[mcpFixture]},
    operation:{action:'call',tool:'large',args:{}},cwd:base,stateDir:join(base,'mcp-state'),cloud:false,timeoutMs:5000,sessionKey:'audit'});
  assert.equal(nativeLarge.structuredContent.content[0].text.length,100020);
  assert.equal(hostLarge.content[0].text.length,100000);assert.deepEqual(hostLarge.details.mcpResult,rawLarge);assert.deepEqual(hostLarge.structuredContent,rawLarge.structuredContent);
  observations.push({check:'mcp-codemode-raw-result-loss',native:{scriptTextLength:nativeLarge.structuredContent.content[0].text.length,
    structuredLength:nativeLarge.structuredContent.structuredContent.value.length,fullOutputSaved:!!nativeLarge.details.fullOutputPath},
    host:{modelTextLength:hostLarge.content[0].text.length,scriptTextLength:hostLarge.details.mcpResult.content[0].text.length,
      structuredLength:hostLarge.structuredContent.value.length,truncationNotice:hostLarge.content.some(part=>part.type==='text'&&part.text.includes('100,000'))}});

  const report=JSON.stringify({sdk:(await import('../package.json',{with:{type:'json'}})).default.dependencies['@earendil-works/pi-coding-agent'],scope:'isolated real SDK, worker and host methods with fake transports; no user database or network',observations},null,2);
  console.log(report);
} finally {
  for(const session of sessions)session.dispose();
  await mcpRuntime?.close();
  await local?.close();await worker?.close();
  const checked=relative(resolve(tmpdir()),resolve(base));
  assert.ok(checked.startsWith('zelos-sdk-deep-audit-')&&!checked.startsWith('..')&&!isAbsolute(checked));
  await rm(base,{recursive:true,force:true,maxRetries:3,retryDelay:100});
}
