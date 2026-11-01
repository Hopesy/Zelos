import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { SessionManager, SettingsManager, createAgentSession, createExtensionRuntime } from '@earendil-works/pi-coding-agent';
import { piBoundaryViolations, verifyPiBoundary } from '../scripts/verify-pi-boundary.mjs';
import { assertPiVersion, assertPiShape, assertPiMembers, piInternalContracts } from '../src/pi/contracts.mjs';
import { loadPiInternal } from '../dist/pi/compatibility.mjs';
import { appendPluginEntry, discardPendingNextTurnMessages, rebindSessionManager, installPluginPreparation } from '../dist/pi/session-compat.js';
import { createModelRuntime } from '../dist/model-runtime.js';
import { fileURLToPath } from 'node:url';

test('architecture gate accepts public APIs and rejects distributed SDK internals', async () => {
  const accepted = `
    import {createAgentSession} from '@earendil-works/pi-coding-agent';
    export {getCurrentTools} from '@earendil-works/pi-ai';
    export {estimateTextTokens} from '@earendil-works/pi-ai/utils/estimate';
    const {_meta, ...result} = response;
    // session._executeNestedToolCall and internal paths in comments are documentation.
    const {prepareCompaction} = await loadPiInternal('compaction');
  `;
  assert.deepEqual(piBoundaryViolations(accepted, 'feature.ts'), []);
  for (const source of [
    `import {x} from '@earendil-works/pi-coding-agent/dist/core/sdk.js';`,
    `export {x} from '@earendil-works/pi-coding-agent/dist/core/sdk.js';`,
    `await import('@earendil-works/pi-ai/dist/utils/transcript.js');`,
    `import.meta.resolve('@earendil-works/pi-coding-agent');`,
    `require.resolve('@earendil-works/pi-coding-agent');`,
    `findPackageJSON('@earendil-works/pi-ai', entry);`,
    `const file = 'core/tools/bash.js';`,
    `session._executeNestedToolCall();`,
    `session['_pendingNextTurnMessages'] = [];`,
    `session?._refreshFinalizedContext();`,
    `const {_appendEntry: append} = session;`,
    `await loadPiInternal('unknown');`,
    `await loadPiInternal(input);`,
  ]) assert.ok(piBoundaryViolations(source, 'feature.ts').length, source);
  // A similarly named directory does not grant an exemption.
  assert.ok(piBoundaryViolations('s._appendEntry()', 'feature/pi/session-compat.ts').length);
  assert.ok((await verifyPiBoundary(fileURLToPath(new URL('../', import.meta.url)))).files > 100);
});

test('compatibility contracts detect version, missing export, constant and instance shape drift', async () => {
  assert.throws(() => assertPiVersion('1.3.1'), /重新验证/);
  assert.throws(() => assertPiShape('shell', {}, piInternalContracts.shell.exports), /createLocalShellOperations/);
  assert.throws(() => assertPiShape('cache', { CACHE_TTL_MS: NaN }, { CACHE_TTL_MS: 'number' }), /CACHE_TTL_MS/);
  assert.throws(() => assertPiMembers('pendingInputs', { _pendingNextTurnMessages: null }), /pendingNextTurn/);
  assert.throws(() => assertPiMembers('unknown', {}), /未知/);
  await assert.rejects(loadPiInternal('../core/tools/bash.js'), /未知/);
  const first = await loadPiInternal('toolPaths');
  assert.equal(await loadPiInternal('toolPaths'), first);
  assert.deepEqual(Object.keys(first), ['resolveToCwd']);
});

test('importing the compatibility loader is lazy and leaves worker stdout untouched', () => {
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import {registerHooks} from 'node:module';
    const loaded=[];
    registerHooks({load(url,ctx,next){loaded.push(url);return next(url,ctx);}});
    const write=process.stdout.write;
    const {loadPiInternal}=await import(${JSON.stringify(new URL('../dist/pi/compatibility.mjs', import.meta.url).href)});
    const eager=loaded.filter(url=>url.includes('/pi-coding-agent/'));
    await loadPiInternal('toolPaths');
    const llama=loaded.filter(url=>url.includes('/extensions/llama/'));
    console.log(JSON.stringify({eager,llama,stdoutPreserved:write===process.stdout.write}));
  `], { encoding: 'utf8', timeout: 15000 });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout), { eager: [], llama: [], stdoutPreserved: true });
});

test('plugin entry IDs, parents and labels survive the native session projection', () => {
  const manager = SessionManager.inMemory(process.cwd());
  const id = randomUUID(), labelId = randomUUID();
  assert.equal(appendPluginEntry(manager, 'appendCustomEntry', ['plugin-state', { value: 7 }], id), id);
  appendPluginEntry(manager, 'appendLabelChange', [id, 'Plugin checkpoint'], labelId);
  assert.equal(manager.getEntry(labelId).parentId, id);
  assert.equal(manager.getLabel(id), 'Plugin checkpoint');
  assert.equal(manager.getLeafId(), labelId);
  assert.throws(() => appendPluginEntry(manager, 'appendCustomEntry', ['duplicate', {}], id), /冲突/);
  assert.throws(() => appendPluginEntry(manager, 'branch', [id]), /无效/);
  assert.equal(manager.getLeafId(), labelId);
  const restored = SessionManager.inMemory(manager.getCwd(), undefined, [manager.getHeader(), ...manager.getEntries()]);
  assert.equal(restored.getLabel(id), 'Plugin checkpoint');
  assert.deepEqual(restored.getEntry(id).data, { value: 7 });
});

test('native session adapters preserve unrelated next-turn input and rebind both maintenance readers', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zelos-pi-contract-'));
  let session, preparedValue;
  const calls = [];
  try {
    const modelRuntime = await createModelRuntime({ provider: 'openai-completions', model: 'fixture', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'fixture' }, root, 4096);
    const manager = SessionManager.inMemory(root);
    const resourceLoader = {
      getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
      getSkills: () => ({ skills: [], diagnostics: [] }), getPrompts: () => ({ prompts: [], diagnostics: [] }),
      getThemes: () => ({ themes: [], diagnostics: [] }), getAgentsFiles: () => ({ agentsFiles: [] }),
      getSystemPrompt: () => '', getAppendSystemPrompt: () => [], extendResources() {}, async reload() {},
    };
    ({ session } = await createAgentSession({ cwd: root, agentDir: root, modelRuntime, model: modelRuntime.getModel('zelos', 'fixture'),
      sessionManager: manager, settingsManager: SettingsManager.inMemory({ cacheWarming: 'off' }), resourceLoader, noTools: 'builtin',
      customTools: [{ name: 'prepared', label: 'Prepared', description: 'Preparation fixture',
        parameters: { type: 'object', properties: { value: { type: 'number' } }, required: ['value'] },
        prepareArguments: () => { calls.push('validate'); return { value: preparedValue }; },
        execute: async (_id, args) => { calls.push('execute'); return { content: [{ type: 'text', text: String(args.value) }], details: {} }; },
      }],
    }));
    await session.sendCustomMessage({ customType: 'outbox', content: 'owned', display: false, details: { zelosInput: { key: 'owned' } } }, { deliverAs: 'nextTurn' });
    await session.sendCustomMessage({ customType: 'plugin', content: 'retained', display: false }, { deliverAs: 'nextTurn' });
    discardPendingNextTurnMessages(session, message => !!message.details?.zelosInput?.key);
    assert.deepEqual(session._pendingNextTurnMessages.map(message => message.content), ['retained']);
    const snapshot = SessionManager.inMemory(root);
    snapshot.appendMessage({ role: 'user', content: 'maintenance snapshot', timestamp: 1 });
    rebindSessionManager(session, snapshot);
    assert.equal(session.sessionManager, snapshot);
    assert.equal(session.extensionRunner.createContext().sessionManager.getSessionId(), snapshot.getSessionId());
    assert.deepEqual(session.messages, snapshot.buildSessionProjection().messages);
    rebindSessionManager(session, manager);
    assert.deepEqual(session.messages, manager.buildSessionProjection().messages);
    // Native nested execution validates arguments after the awaited worker
    // preparation. Reinstalling a plugin updates the callback exactly once.
    manager.appendMessage({ role: 'assistant', content: [{ type: 'toolCall', id: 'parent', name: 'outer', arguments: {} }],
      api: 'openai-completions', provider: 'zelos', model: 'fixture', stopReason: 'toolUse', timestamp: 1,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    });
    rebindSessionManager(session, manager);
    installPluginPreparation(session, { arguments: async () => { throw Error('obsolete callback'); }, loadout: async () => {} });
    installPluginPreparation(session, { arguments: async (_name, _args, signal) => {
      signal?.throwIfAborted(); await Promise.resolve(); calls.push('prepare'); preparedValue = 7;
    }, loadout: async () => {} });
    const result = await session._executeNestedToolCall('parent', 'prepared', { value: 'requires preparation' }, {});
    assert.equal(result.isError, false);
    assert.equal(result.result.content[0].text, '7');
    assert.deepEqual(calls, ['prepare', 'validate', 'execute']);
    await assert.rejects(session._executeNestedToolCall('parent', 'prepared', {}, { signal: AbortSignal.abort() }), /abort/i);
    assert.equal(calls.length, 3);
  } finally {
    session?.dispose();
    await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});
