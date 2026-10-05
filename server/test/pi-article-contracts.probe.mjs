// Installed-Pi contract observations prompted by the historical architecture article.
// No provider, credentials, application database, or production workspace is used.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { Type } from 'typebox';
import { SessionManager, convertToLlm, loadProjectContextFiles, ExtensionRunner, createExtensionRuntime } from '@earendil-works/pi-coding-agent';

const sdkEntry = fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent'));
const { createFileOps, extractFileOpsFromMessage, computeFileLists, serializeConversation } = await import(pathToFileURL(join(dirname(sdkEntry), 'core/compaction/utils.js')).href);
const corePackage = createRequire(sdkEntry).resolve('@earendil-works/pi-agent-core/package.json');
const { runAgentLoop } = await import(pathToFileURL(join(dirname(corePackage), 'dist/agent-loop.js')).href);
const observations = [];
const record = (id, observed) => { observations.push({ id, ...observed }); console.log(JSON.stringify(observations.at(-1))); };
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const assistant = (content, stopReason = 'stop') => ({ role: 'assistant', content, api: 'openai-completions', provider: 'fixture', model: 'fixture', timestamp: 1, stopReason, usage });
const call = (name, path) => ({ type: 'toolCall', name, id: name, arguments: { path } });
const user = text => ({ role: 'user', content: text, timestamp: 1 });

const fileOps = createFileOps();
extractFileOpsFromMessage(assistant([call('read', 'native-read.txt'), call('write', 'native-write.txt'), call('edit', 'native-edit.txt'), call('read_file', 'document.docx'), call('write_file', 'cloud.txt'), call('create_document', 'output.docx')]), fileOps);
const fileLists = computeFileLists(fileOps);
assert.deepEqual(fileLists, { readFiles: ['native-read.txt'], modifiedFiles: ['native-edit.txt', 'native-write.txt'] });
record('compaction-custom-file-tracking', { ...fileLists, customToolPathsTracked: false });

const failedOps = createFileOps();
extractFileOpsFromMessage(assistant([call('write', 'failed-write.txt')]), failedOps);
extractFileOpsFromMessage({ role: 'toolResult', toolCallId: 'write', toolName: 'write', content: [{ type: 'text', text: 'write failed before execution' }], isError: true, timestamp: 1 }, failedOps);
assert.deepEqual(computeFileLists(failedOps).modifiedFiles, ['failed-write.txt']);
record('compaction-file-list-is-not-a-receipt', { failedCallStillListedAsModified: true, filesystemOperationExecutedByProbe: false });

const serialized = serializeConversation([{ role: 'toolResult', toolCallId: 'read', toolName: 'read', content: [{ type: 'text', text: 'A'.repeat(2500) + 'IMPORTANT_TAIL_EVIDENCE' }], isError: false, timestamp: 1 }]);
assert.ok(serialized.includes('more characters truncated'));
assert.ok(!serialized.includes('IMPORTANT_TAIL_EVIDENCE'));
record('summary-tool-result-limit', { keptTextCharacters: (serialized.match(/A/g) || []).length, tailEvidencePresent: serialized.includes('IMPORTANT_TAIL_EVIDENCE'), truncationNotice: true });

const custom = SessionManager.inMemory();
custom.appendCustomEntry('state-only', { marker: 'STATE_ONLY_MARKER' });
custom.appendCustomMessageEntry('model-context', 'MODEL_CONTEXT_MARKER', false, { marker: 'DETAILS_ONLY_MARKER' });
const customWire = JSON.stringify(convertToLlm(custom.buildSessionContext().messages));
assert.ok(customWire.includes('MODEL_CONTEXT_MARKER'));
assert.ok(!customWire.includes('STATE_ONLY_MARKER') && !customWire.includes('DETAILS_ONLY_MARKER'));
record('custom-state-and-hidden-message', { rawEntries: custom.getEntries().length, modelMessages: custom.buildSessionContext().messages.length, hiddenDisplayMessageSentToModel: true, stateOrDetailsSentToModel: false });

const edited = SessionManager.inMemory();
const originalId = edited.appendMessage(user('ORIGINAL_CONTENT'));
edited.appendContextEdit(originalId, { content: 'EDITED_CONTENT' });
assert.ok(JSON.stringify(edited.buildSessionContext().messages).includes('EDITED_CONTENT'));
assert.ok(JSON.stringify(edited.getEntry(originalId)).includes('ORIGINAL_CONTENT'));
edited.branch(originalId);
assert.ok(JSON.stringify(edited.buildSessionContext().messages).includes('ORIGINAL_CONTENT'));
record('context-edit-branch-scope', { rawOriginalPreserved: true, activeBranchUsesReplacement: true, branchingBeforeEditRestoresOriginal: true });

const compacted = SessionManager.inMemory();
compacted.appendMessage({ role: 'system', content: 'SYSTEM_CHECKPOINT', toolsAdded: [{ name: 'fixture', description: 'fixture', parameters: Type.Object({}) }], timestamp: 1 });
const oldId = compacted.appendMessage(user('OLD_DETAIL_NOT_IN_SUMMARY'));
const keptId = compacted.appendMessage(user('RECENT_DETAIL'));
compacted.appendCompaction('SHORT_SUMMARY', keptId, 4000);
const projected = compacted.buildSessionContext().messages;
assert.ok(JSON.stringify(compacted.getEntry(oldId)).includes('OLD_DETAIL_NOT_IN_SUMMARY'));
assert.ok(!JSON.stringify(projected).includes('OLD_DETAIL_NOT_IN_SUMMARY'));
assert.ok(JSON.stringify(projected).includes('RECENT_DETAIL'));
assert.equal(projected[0].role, 'system');
assert.equal(projected[0].toolsAdded[0].name, 'fixture');
record('compaction-history-versus-context', { rawOldDetailPreserved: true, oldDetailInActiveContext: false, recentDetailKept: true, systemCheckpointPreserved: true, toolDeclarationPreserved: true });

const extension = handlers => ({ path: '<audit>', resolvedPath: '<audit>', handlers: new Map(Object.entries(handlers)), tools: new Map(), messageRenderers: new Map(), commands: new Map(), flags: new Map(), shortcuts: new Map() });
const runner = handlers => new ExtensionRunner([extension(handlers)], createExtensionRuntime(), process.cwd(), SessionManager.inMemory(), {});
const originalContext = [{ role: 'system', content: 'KEEP_SYSTEM', toolsAdded: [], timestamp: 1 }, user('KEEP_RAW')];
let contextSawSystem = false;
const contextRunner = runner({ context: [event => { contextSawSystem = event.messages.some(m => m.role === 'system'); event.messages[0].content = 'REQUEST_ONLY'; return { messages: event.messages }; }] });
const changed = await contextRunner.emitContext(originalContext);
assert.equal(changed[0].role, 'system');
assert.equal(originalContext[1].content, 'KEEP_RAW');
assert.equal(changed[1].content, 'REQUEST_ONLY');
const broadErrors = [];
const broadRunner = runner({ context_with_system: [event => ({ messages: event.messages.filter(m => m.role !== 'system') })] });
broadRunner.onError(error => broadErrors.push(error.event));
const withoutSystem = await broadRunner.emitContext(originalContext);
assert.equal(withoutSystem[0].role, 'user');
assert.deepEqual(broadErrors, ['context_with_system']);
record('request-context-transform-boundaries', { contextSawSystem, ordinaryContextPreservesSystem: true, rawMessagesUnchanged: true, contextWithSystemMayRemoveSystem: true, removalReportsError: true });

const hookErrors = [];
const hookRunner = runner({ tool_call: [() => { throw Error('pre-hook failure'); }], tool_result: [() => { throw Error('post-hook failure'); }] });
hookRunner.onError(error => hookErrors.push(error.event));
await assert.rejects(hookRunner.emitToolCall({ type: 'tool_call', toolName: 'fixture', toolCallId: 'fixture', input: {} }), /pre-hook failure/);
const postHook = await hookRunner.emitToolResult({ type: 'tool_result', toolName: 'fixture', toolCallId: 'fixture', input: {}, content: [{ type: 'text', text: 'already executed' }], details: {}, isError: false });
assert.equal(postHook, undefined);
assert.deepEqual(hookErrors, ['tool_result']);
record('extension-hook-failure-policy', { toolCallErrorPropagates: true, toolResultErrorIsReportedWithoutThrow: true });

const model = { id: 'fixture', name: 'fixture', api: 'openai-completions', provider: 'fixture', baseUrl: 'https://example.invalid', reasoning: false, input: ['text'], contextWindow: 8192, maxTokens: 2048, cost: usage.cost };
const order = [], pendingSteer = [], pendingFollowUp = [user('FOLLOWUP_INPUT')], requests = [];
const tools = ['first', 'second'].map(name => ({ name, description: name, parameters: Type.Object({}), executionMode: 'sequential', execute: async () => { order.push(name); if (name === 'first') pendingSteer.push(user('STEER_INPUT')); return { content: [{ type: 'text', text: name }], details: {} }; } }));
await runAgentLoop([user('INITIAL_INPUT')], { messages: [], tools }, {
  model, convertToLlm: value => value, getSteeringMessages: async () => pendingSteer.splice(0), getFollowUpMessages: async () => pendingFollowUp.splice(0),
}, () => {}, undefined, (_model, context) => {
  requests.push(structuredClone(context)); order.push('request-' + requests.length);
  assert.ok(requests.length <= 3);
  const message = requests.length === 1 ? assistant(tools.map(t => ({ type: 'toolCall', id: t.name, name: t.name, arguments: {} })), 'toolUse') : assistant([{ type: 'text', text: 'done' }]);
  return { async *[Symbol.asyncIterator]() { yield { type: 'done', reason: message.stopReason, message }; }, async result() { return message; } };
});
assert.deepEqual(order, ['request-1', 'first', 'second', 'request-2', 'request-3']);
assert.ok(JSON.stringify(requests[1]).includes('STEER_INPUT'));
assert.ok(!JSON.stringify(requests[1]).includes('FOLLOWUP_INPUT'));
assert.ok(JSON.stringify(requests[2]).includes('FOLLOWUP_INPUT'));
record('steer-and-followup-scheduling', { order, steerReceivedAfterWholeToolBatch: true, followUpReceivedAfterNaturalStop: true });

const directory = await mkdtemp(join(tmpdir(), 'zelos-pi-article-'));
try {
  const global = join(directory, 'global'), parent = join(directory, 'project'), child = join(parent, 'child');
  await mkdir(global); await mkdir(child, { recursive: true });
  for (const [path, text] of [[join(global, 'AGENTS.md'), 'GLOBAL'], [join(parent, 'AGENTS.md'), 'PARENT'], [join(child, 'AGENTS.override.md'), 'OVERRIDE'], [join(child, 'AGENTS.md'), 'NORMAL'], [join(child, 'CLAUDE.md'), 'CLAUDE']]) await writeFile(path, text);
  const scoped = loadProjectContextFiles({ cwd: child, agentDir: global }).filter(file => file.path.startsWith(directory));
  assert.deepEqual(scoped.map(file => file.content), ['GLOBAL', 'PARENT', 'OVERRIDE']);
  record('context-file-precedence', { loaded: scoped.map(file => file.content), sameDirectoryLoadsAllCandidates: false });
} finally {
  const path = relative(resolve(tmpdir()), resolve(directory));
  assert.ok(path.startsWith('zelos-pi-article-') && !path.startsWith('..') && !isAbsolute(path));
  await rm(directory, { recursive: true, force: true });
}
const output = fileURLToPath(new URL('../../web/qa/pi-sdk-audit-2026-09-29/article-contracts.json', import.meta.url));
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify({ recordedAt: new Date().toISOString(), scope: 'installed Pi contract probes; not Zelos end-to-end acceptance', piVersion: JSON.parse(await readFile(new URL('../package.json', import.meta.resolve('@earendil-works/pi-coding-agent')), 'utf8')).version, observations }, null, 2) + '\n');
