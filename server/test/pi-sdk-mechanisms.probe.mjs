// Diagnostic probes, deliberately outside *.test.mjs: observations are not acceptance tests.
// Run after `npm --prefix server run build`: node server/test/pi-sdk-mechanisms.probe.mjs
// Uses an isolated temporary database and a loopback model. No real model credentials.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const observations = [];
const record = (id, evidence) => {
  observations.push({ id, ...evidence });
  console.log(JSON.stringify(observations.at(-1)));
};
const directory = await mkdtemp(join(tmpdir(), 'zelos-pi-audit-'));
Object.assign(process.env, {
  DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true',
  AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'audit-fixture', AGENT_API_KEY: 'audit-fixture-key',
  AGENT_HEADERS_JSON: '{}', AGENT_VISION: 'false', AGENT_CONCURRENCY: '1', AGENT_TIMEOUT_SECONDS: '30',
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
});
let mode = '', requests = 0;
const tool = (name, args) => ({ id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } });
const finish = () => tool('finish_task', { outcome: 'completed', summary: 'Fixture verification', checks: [{ label: 'fixture', passed: true, evidence: 'fixture tool returned' }] });
const remote = createServer(async (req, res) => {
  for await (const ignored of req) { /* drain */ }
  const n = ++requests;
  let delta = { role: 'assistant', content: 'Fixture response.' }, reason = 'stop';
  if (mode === 'length-text') { delta.content = 'The answer is incomplete because'; reason = 'length'; }
  if (n === 1 && mode === 'length-tool') {
    delta = { role: 'assistant', tool_calls: [tool('write_file', { path: 'must-not-exist.txt', content: 'truncated request' })] }; reason = 'length';
  }
  if (n === 1 && mode === 'ask-write') delta = { role: 'assistant', tool_calls: [tool('ask_user', { title: 'May I write this file?', options: ['Yes', 'No'] }), tool('write_file', { path: 'after-question.txt', content: 'side effect from sibling tool' })] };
  if (n === 1 && mode === 'finish-write') delta = { role: 'assistant', tool_calls: [finish(), tool('write_file', { path: 'after-verification.txt', content: 'late artifact' })] };
  if (delta.tool_calls) {
    delta.tool_calls = delta.tool_calls.map((call, index) => ({ ...call, index }));
    if (reason !== 'length') reason = 'tool_calls';
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'audit-fixture', choices: [{ index: 0, delta, finish_reason: reason }], usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 } })}\n\ndata: [DONE]\n\n`);
});
await new Promise(done => remote.listen(0, '127.0.0.1', done));
process.env.AGENT_BASE_URL = `http://127.0.0.1:${remote.address().port}/v1`;
let app;
try {
  const { createApp } = await import('../dist/app.js');
  const { FilesService } = await import('../dist/files.js');
  const { AgentExecution } = await import('../dist/agent-execution.js');
  const { TasksService } = await import('../dist/tasks.js');
  const { SessionManager } = await import('@earendil-works/pi-coding-agent');
  app = await createApp(true);
  const http = app.getHttpAdapter().getInstance();
  let cookie = '';
  const api = async (method, path, payload) => {
    const response = await http.inject({ method, url: '/api' + path, payload, headers: cookie ? { cookie } : {} });
    return { status: response.statusCode, data: response.json(), cookie: response.cookies.map(c => `${c.name}=${c.value}`).join('; ') };
  };
  const owner = await api('POST', '/auth/register', { email: 'pi-audit@example.test', password: 'Fixture-password-2026', name: 'Audit fixture' });
  assert.equal(owner.status, 201);
  cookie = owner.cookie;
  const start = async value => {
    mode = value; requests = 0;
    const response = await api('POST', '/tasks', { prompt: 'Mechanism audit fixture: ' + value, idempotencyKey: randomUUID() });
    assert.equal(response.status, 201, JSON.stringify(response.data));
    for (let attempt = 0; attempt < 700; attempt++) {
      const task = (await api('GET', '/tasks/' + response.data.id)).data;
      if (!['queued', 'running'].includes(task.status)) return task;
      await delay(30);
    }
    throw Error('Audit task timed out');
  };
  const length = await start('length-text');
  record('output-length', { scope: 'real app + Pi + loopback model', taskStatus: length.status, outcome: length.agent_state.outcome, assistantMessages: length.messages.filter(m => m.role === 'assistant').map(m => m.content), requests });
  const truncated = await start('length-tool');
  record('truncated-tool-guard', { scope: 'real app + Pi + loopback model', taskStatus: truncated.status, files: truncated.files.map(f => f.name), writeReceipts: truncated.events.filter(e => e.type === 'tool_receipt').length, toolErrors: truncated.events.filter(e => e.type === 'tool_end').map(e => e.data.error) });
  const asking = await start('ask-write');
  const questionEvent = asking.events.find(e => e.type === 'question');
  const writeEvent = asking.events.find(e => e.type === 'file_change');
  record('cloud-ask-write-batch', { scope: 'real app + Pi; no fault injection', taskStatus: asking.status, outcome: asking.agent_state.outcome, question: !!asking.agent_state.question, files: asking.files.map(f => f.name), questionBeforeWrite: !!questionEvent && !!writeEvent && Number(questionEvent.id) < Number(writeEvent.id), requests });
  const files = app.get(FilesService), originalPut = files.put;
  files.put = async function (...args) { await delay(180); return originalPut.apply(this, args); };
  try {
    const verified = await start('finish-write');
    record('cloud-finish-write-batch', { scope: 'real app + Pi; injected 180ms artifact registration latency', taskStatus: verified.status, outcome: verified.agent_state.outcome, files: verified.files.map(f => f.name), verifiedFiles: verified.agent_state.verifiedFiles, requests });
  } finally { files.put = originalPut; }

  const policy = { maxTools: 60, maxTurns: 30, maxTokens: 200000, retries: 2, autoCompact: true };
  const task = { id: 'fixture-task', owner_id: 'fixture-owner', permission_mode: 'full' };
  // Actual wrapper, minimal receipt DB; inject failure after side effect and before completed receipt persistence.
  let effectCount = 0, failCompletedOnce = true;
  const receipts = [];
  const db = { query: async () => ({}), one: async () => receipts.length ? { data: receipts.at(-1) } : null };
  const execution = new AgentExecution(db, task, policy, async (type, data) => {
    if (type !== 'tool_receipt') return;
    if (data.status === 'completed' && failCompletedOnce) { failCompletedOnce = false; throw Error('Injected receipt persistence failure'); }
    receipts.push(data);
  }, () => {});
  const wrapped = execution.wrap({ name: 'write_file', execute: async () => { effectCount++; return { content: [{ type: 'text', text: 'effect applied' }], details: {} }; } });
  let firstError = '';
  try { await wrapped.execute('same-call-id', { path: 'fixture' }); } catch (error) { firstError = error.message; }
  const receiptAfterFailure = receipts.at(-1)?.status;
  let retryError = '';
  try { await wrapped.execute('same-call-id', { path: 'fixture' }); } catch (error) { retryError = error.message; }
  record('receipt-persistence-window', { scope: 'real AgentExecution wrapper + injected persistence failure', firstError, retryError, receiptAfterFailure, effectCount, receipts: receipts.map(r => r.status) });

  // Actual service method; emulate a rollback after successful Pi enqueue.
  const queued = [];
  let rolledBack = false;
  const queueDb = { transaction: async operation => {
    try { return await operation({ query: async sql => {
      if (sql.includes('INSERT INTO messages')) throw Error('Injected transaction failure');
      if (sql.includes('count(*)')) return { rows: [{ n: 0 }] };
      if (sql.includes('SELECT status FROM tasks')) return { rows: [{ status: 'running' }] };
      return { rows: [] };
    } }); } catch (error) { rolledBack = true; throw error; }
  } };
  const tasks = new TasksService(queueDb, {}, { dispatchInputs: async (...args) => { queued.push(args); } }, {}, {}, {}, { reserve: async () => {} }, {}, {}, {});
  tasks.get = async () => ({ ...task, project_id: null });
  tasks.active.set(task.id, {});
  let queueError = '';
  try { await tasks.steer(task.owner_id, task.id, 'Instruction invisible after rollback', 'steer', randomUUID()); } catch (error) { queueError = error.message; }
  record('steer-persistence-window', { scope: 'real TasksService.steer + fake queue/transaction rollback', queueError, rolledBack, queuedInstructions: queued.length });

  // A single failed state save must not silently prevent all later state saves.
  let attempts = 0;
  const saveExecution = new AgentExecution({ query: async () => { if (++attempts === 1) throw Error('Transient state write failure'); } }, task, policy, async () => {}, () => {});
  await saveExecution.save().catch(() => {});
  await saveExecution.save().catch(() => {});
  record('state-save-chain', { scope: 'real AgentExecution.save + one injected failure', requestedSaves: 2, databaseAttempts: attempts });

  const native = SessionManager.create(directory, join(directory, 'native-only'));
  native.appendMessage({ role: 'user', content: 'First prompt before any model response', timestamp: Date.now() });
  record('first-user-native-persistence', { scope: 'installed Pi SessionManager; business database not involved', inMemoryEntries: native.getEntries().length, sessionFileExistsAfterUserMessage: existsSync(native.getSessionFile()) });
} finally {
  if (app) await app.close();
  remote.closeAllConnections();
  await new Promise(done => remote.close(done));
  const insideTemp = relative(resolve(tmpdir()), resolve(directory));
  assert.ok(insideTemp && !insideTemp.startsWith('..') && !isAbsolute(insideTemp) && insideTemp.startsWith('zelos-pi-audit-'));
  await rm(directory, { recursive: true, force: true });
}
// Preserve the original pre-fix audit evidence when rerunning against new code.
const output = fileURLToPath(new URL('../../web/qa/pi-sdk-audit-2026-09-29/observations-current.json', import.meta.url));
await mkdir(resolve(output, '..'), { recursive: true });
await writeFile(output, JSON.stringify({ recordedAt: new Date().toISOString(), piVersion: JSON.parse(await readFile(new URL('../package.json', import.meta.resolve('@earendil-works/pi-coding-agent')), 'utf8')).version, observations }, null, 2) + '\n');
