import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { DefaultResourceLoader, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent';
import { AgentSessions } from '../dist/agent-sessions.js';
import { nativeExtensionOptions } from '../dist/agent-native-extensions.js';
import { createModelRuntime } from '../dist/model-runtime.js';
import { desktopMcpResources } from '../dist/agent-mcp-resources.js';
import { permissionScope } from '../dist/tool-permissions.js';

test('native MCP names avoid collisions, tools load on search, and cached callbacks use the new lease', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-native-extensions-')), pool = new AgentSessions(), calls = [];
  const modelRuntime = await createModelRuntime({ provider: 'openai-completions', model: 'fixture', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'test-only' }, directory, 4096);
  const servers = [{ id: 'collision', name: 'Collision service', target: 'cloud', version: 1, timeout_ms: 5000,
    catalog: ['echo.item', 'echo_item'].map(name => ({ name, title: name, description: 'echo a value', inputSchema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] } })),
  }, { id: 'resources', name: 'Resource-only service', target: 'cloud', version: 1, timeout_ms: 5000, catalog: [], capabilities: { resources: {} } }];
  let refreshCount = 0;
  const native = run => nativeExtensionOptions(directory, directory, servers, {
    refreshMcp: async () => { refreshCount++; return structuredClone(servers); },
    execute: (definition, ...args) => desktopMcpResources(definition, { servers, request: async () => ({ resources: [{ uri: 'doc://current', name: run }] }) }).execute(...args),
    executeMcp: async (metadata, id, args) => { calls.push({ run, name: metadata.toolName, id, args }); return { content: [{ type: 'text', text: args.value }], details: {} }; },
  });
  const resourceLoader = new DefaultResourceLoader({ cwd: directory, agentDir: directory, settingsManager: SettingsManager.inMemory(),
    noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, systemPrompt: 'Fixture' });
  await resourceLoader.reload();
  const options = file => ({ cwd: directory, agentDir: directory, modelRuntime, model: modelRuntime.getModel('zelos', 'fixture'), settingsManager: SettingsManager.inMemory(),
    sessionManager: file ? SessionManager.open(file, directory, directory) : SessionManager.create(directory, directory), noTools: 'builtin', customTools: [], resourceLoader });
  const invoke = async (session, name, args, id = 'call') => {
    await session.extensionRunner.emitToolCall({ type: 'tool_call', toolName: name, toolCallId: id, input: args });
    return session.getToolDefinition(name).execute(id, args, new AbortController().signal, () => {}, session.extensionRunner.createContext());
  };
  try {
    const first = await pool.acquire('task', {}, options(), undefined, native('first')); await first.bind({ mode: 'json' });
    assert.ok(first.session.getActiveToolNames().includes('tool_search'));
    assert.ok(!first.session.getActiveToolNames().some(name => name.startsWith('mcp__')));
    await invoke(first.session, 'tool_search', { query: 'echo', limit: 8 });
    const names = first.session.getActiveToolNames().filter(name => name.startsWith('mcp__'));
    assert.equal(names.length, 2); assert.equal(new Set(names).size, 2);
    assert.deepEqual(names.map(name => first.toolMetadata(name).toolName).sort(), ['echo.item', 'echo_item']);
    for (const name of names) {
      assert.equal(first.session.getToolDefinition(name).parameters.properties.value.type, 'string');
      await invoke(first.session, name, { value: 'first' });
    }
    await invoke(first.session, 'tool_search', { query: 'list_mcp_resources', limit: 8 });
    assert.ok(first.session.getActiveToolNames().includes('list_mcp_resources'));
    assert.equal((await invoke(first.session, 'list_mcp_resources', {})).structuredContent.resources[0].name, 'first');
    first.sessionManager.appendMessage({ role: 'user', content: 'Fixture persistence', timestamp: Date.now() });
    const file = first.session.sessionFile;
    await first.release();
    await assert.rejects(invoke(first.session, names[0], { value: 'idle' }), /没有正在执行/);
    const extensionErrors = [];
    const second = await pool.acquire('task', {}, options(file), undefined, native('second')); await second.bind({ mode: 'json', onError: error => extensionErrors.push(error) });
    assert.equal(second.session, first.session);
    assert.ok(names.every(name => second.session.getActiveToolNames().includes(name)));
    await invoke(second.session, names[0], { value: 'second' }, 'second-call');
    assert.equal((await invoke(second.session, 'list_mcp_resources', {})).structuredContent.resources[0].name, 'second');
    assert.deepEqual(calls.map(call => call.run), ['first', 'first', 'second']);
    assert.equal(calls.at(-1).id, 'second-call');
    const oldMetadata = second.toolMetadata(names[0]);
    const refresh = () => second.session.extensionRunner.emitBoundary({ type: 'turn_end', turnIndex: 0,
      message: { role: 'assistant', content: [], stopReason: 'toolUse' }, toolResults: [], messageEntryId: 'fixture', toolResultEntryIds: [], outcome: 'completed' }, () => ({ canContinue: false }));
    const removed = names[1], retainedTool = oldMetadata.toolName;
    servers[0].catalog = [{ name: retainedTool, description: 'changed schema', inputSchema: { type: 'object', properties: { value: { type: 'number' } }, required: ['value'] } },
      { name: 'added', description: 'new dynamic tool', inputSchema: { type: 'object', properties: {} } }];
    await refresh();
    assert.deepEqual(extensionErrors, []);
    assert.ok(refreshCount > 0, 'boundary refresh reached current host');
    const changedName = second.session.getActiveToolNames().find(name => second.toolMetadata(name)?.toolName === retainedTool);
    assert.ok(changedName, 'already discovered tools remain active even if collision naming changes');
    assert.equal(second.session.getToolDefinition(changedName).parameters.properties.value.type, 'number');
    assert.ok(!second.session.getActiveToolNames().includes(removed));
    assert.equal(second.session.getToolDefinition(removed).exposure, 'hidden');
    assert.equal(second.toolMetadata(removed), undefined);
    assert.notEqual(second.toolMetadata(changedName).definitionKey, oldMetadata.definitionKey);
    assert.notEqual(permissionScope('mcp_call', { ...oldMetadata, tool: retainedTool }), permissionScope('mcp_call', { ...second.toolMetadata(changedName), tool: retainedTool }));
    await invoke(second.session, 'tool_search', { query: 'added', limit: 8 });
    assert.ok(second.session.getActiveToolNames().some(name => second.toolMetadata(name)?.toolName === 'added'));
    const late = { ...servers[0], id: 'late', name: 'Late service', catalog: [{ name: 'late_tool', inputSchema: { type: 'object', properties: {} } }] };
    servers.push(late); await refresh();
    await invoke(second.session, 'tool_search', { query: 'late_tool', limit: 8 });
    assert.ok(second.session.getActiveToolNames().some(name => second.toolMetadata(name)?.serverId === 'late'));
    servers.splice(servers.indexOf(late), 1); await refresh();
    assert.ok(!second.session.getActiveToolNames().some(name => second.toolMetadata(name)?.serverId === 'late'));
    servers[0].tool_exposure = { [retainedTool]:'hidden', added:'direct' }; servers[0].version++; await refresh();
    assert.equal(second.session.getToolDefinition(changedName).exposure,'hidden');
    assert.ok(!second.session.getActiveToolNames().includes(changedName));
    assert.equal(second.toolMetadata(changedName),undefined);
    await assert.rejects(invoke(second.session,changedName,{value:1}),/移除|停用|hidden|not available/i);
    const direct = second.session.getActiveToolNames().find(name=>second.toolMetadata(name)?.toolName==='added'); assert.ok(direct);
    servers[0].tool_exposure = { [retainedTool]:'codemode', added:'deferred' }; servers[0].version++; await refresh();
    assert.equal(second.session.getToolDefinition(changedName).exposure,'deferred');
    assert.ok(second.toolMetadata(changedName));
    const loadout = second.session.getActiveToolNames();
    const restoredMcp = loadout.filter(name => name.startsWith('mcp__'));
    assert.ok(restoredMcp.length);
    // Pi persists the declared loadout in system messages at provider-turn
    // boundaries. Reopen that native transcript with an entirely new runtime.
    second.sessionManager.appendMessage({role:'system', content:'Fixture', timestamp:Date.now(), toolsAdded:[...loadout.map(name => {
      const tool=second.session.getToolDefinition(name);
      return {name, description:tool.description, parameters:tool.parameters};
    }),{name:removed,description:'Previously available tool, since withdrawn',parameters:{type:'object',properties:{}}}]});
    second.sessionManager.appendMessage({role:'user',content:'Resume fixture',timestamp:Date.now()});
    await second.release();
    await pool.drop('task');
    const third = await pool.acquire('task', {}, options(file), undefined, native('cold'));
    await third.bind({mode:'json'});
    await third.session.extensionRunner.emitBeforeAgentStart({messageType:'user',prompt:'Resume fixture'}, {cwd:directory,selectedTools:third.session.getActiveToolNames(),sections:{}});
    assert.ok(restoredMcp.every(name => third.session.getActiveToolNames().includes(name)), JSON.stringify({expected:restoredMcp,active:third.session.getActiveToolNames(),registered:third.session.getAllTools().map(t=>t.name)}));
    assert.ok(!third.session.getActiveToolNames().includes(removed), 'withdrawn tools stay unavailable');
    await invoke(third.session, restoredMcp[0], { value: 'cold' }, 'cold-call');
    assert.equal(calls.at(-1).run, 'cold');
    assert.equal(calls.at(-1).id, 'cold-call');
    assert.equal((await invoke(third.session, 'list_mcp_resources', {})).structuredContent.resources[0].name, 'cold');
    await third.release();
  } finally {
    await pool.close();
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-native-extensions-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true });
  }
});
