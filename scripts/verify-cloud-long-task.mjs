// Opt-in, billable acceptance with the saved model. Stop the normal backend
// before starting; ready.json signals that its database has been released.
// All tasks and generated files live in a separate home. Production retention
// settings are preserved; automatic boundary coverage uses labeled fixture data.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Config } from '../apps/server/dist/config.js';
import { Database } from '../apps/server/dist/database.js';
import { ModelsService } from '../apps/server/dist/models.js';
import { modelSecrets, redactModelSecrets } from '../apps/server/dist/model-headers.js';

assert.ok(process.argv.includes('--live-current-model'), 'Explicit --live-current-model is required');
const reportDir = resolve('logs', 'cloud-long-task-' + new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(reportDir, { recursive: true });
const toolResumePath = process.argv.find(arg => arg.startsWith('--resume-tool-report='))?.slice('--resume-tool-report='.length);
const resumePath = toolResumePath || process.argv.find(arg => arg.startsWith('--resume-report='))?.slice('--resume-report='.length);
const priorReport = resumePath ? JSON.parse((await readFile(resolve(resumePath), 'utf8')).replace(/^\uFEFF/, '')) : undefined;
const sourceHome = process.argv.find(arg => arg.startsWith('--model-source-home='))?.slice('--model-source-home='.length);
if (sourceHome) Object.assign(process.env, { ZELOS_HOME: resolve(sourceHome), DATA_DIR: join(resolve(sourceHome), 'data'), DATABASE_URL: '' });
const source = new Database(new Config());
await source.onModuleInit();
let model, preferences;
try {
  const owner = await source.one('SELECT user_id FROM models ORDER BY updated DESC LIMIT 1');
  assert.ok(owner, 'No saved model configuration');
  const models = new ModelsService(source, source.config);
  try { model = await models.require(owner.user_id); } finally { models.onModuleDestroy(); }
  preferences = (await source.one('SELECT settings FROM users WHERE id=$1', [owner.user_id])).settings;
  assert.ok(!model.accountProvider, 'This probe currently supports saved custom model connections');
} finally { await source.onApplicationShutdown(); }
const clean = value => redactModelSecrets(String(value), modelSecrets(model));
const home = priorReport ? resolve(priorReport.home) : await mkdtemp(join(tmpdir(), 'zelos-cloud-long-'));
if (priorReport) assert.ok(home.startsWith(join(tmpdir(), 'zelos-cloud-long-')), 'Only an isolated acceptance home can be resumed');
const report = { started: new Date().toISOString(), reportDir, home,
  model: { id: model.model, provider: model.provider, thinkingLevel: model.options.thinkingLevel,
    contextWindow: model.options.contextWindow, maxOutputTokens: model.options.maxOutputTokens,
    outputLimit: model.options.outputLimit, specifications: model.modelSpecifications?.[model.model] },
  phases: [], requests: [], checks: [] };
if (priorReport) {
  report.sourceReport = resolve(resumePath);
  report.phases = priorReport.phases.map(phase => phase.name === 'automatic-boundary'
    ? { ...phase, name: 'large-estimated-context', note: 'Completed revision 3, but provider usage remained below the normal threshold. This phase is not automatic-compaction evidence.' }
    : phase);
  report.checks = priorReport.checks;
  report.coordinator = priorReport.coordinator;
  report.toolTaskId = priorReport.toolTaskId;
}
const save = () => writeFile(join(reportDir, 'report.json'), clean(JSON.stringify(report, null, 2)));
await writeFile(join(reportDir, 'ready.json'), JSON.stringify({ databaseClosed: true, home, model: report.model }));
console.log(JSON.stringify({ phase: 'ready', reportDir, home, model: report.model }));
Object.assign(process.env, { ZELOS_HOME: home, DATA_DIR: join(home, 'data'), DATABASE_URL: '',
  NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', PI_OFFLINE: '1', AGENT_CONCURRENCY: '2',
  AGENT_PROVIDER: model.provider, AGENT_MODEL: model.model, AGENT_BASE_URL: model.baseUrl,
  AGENT_API_KEY: model.apiKey, AGENT_HEADERS_JSON: JSON.stringify(model.headers || {}) });
delete process.env.ENCRYPTION_KEY;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.startsWith(model.baseUrl)) return originalFetch(input, init);
  let payload = {};
  try { payload = JSON.parse(typeof init?.body === 'string' ? init.body : input instanceof Request ? await input.clone().text() : '{}'); } catch {}
  const messages = payload.messages || payload.input || [];
  const record = { at: new Date().toISOString(), phase: report.phases.at(-1)?.name,
    model: payload.model, messages: messages.length, inputCharacters: JSON.stringify(messages).length,
    tools: payload.tools?.length || 0, maxTokens: payload.max_tokens ?? payload.max_completion_tokens ?? payload.max_output_tokens };
  report.requests.push(record);
  try { const response = await originalFetch(input, init); record.status = response.status; return response; }
  catch (error) { record.error = clean(error.message); throw error; }
};
const { createApp } = await import('../apps/server/dist/app.js');
const { FilesService } = await import('../apps/server/dist/files.js');
const { TasksService } = await import('../apps/server/dist/tasks.js');
const { SessionManager } = await import('../apps/server/node_modules/@earendil-works/pi-coding-agent/dist/index.js');
const { estimateProjectedContextTokens } = await import('../apps/server/node_modules/@earendil-works/pi-coding-agent/dist/core/compaction/compaction.js');
const { conversationRuntimeSettings, agentPolicy } = await import('../apps/server/dist/agent-policy.js');
const { readNativeContext } = await import('../apps/server/dist/agent-context-native.js');
let app, db, http, cookie = '', owner, assistant;
async function open() { app = await createApp(true); db = app.get(Database); http = app.getHttpAdapter().getInstance(); }
async function api(method, path, payload) {
  const response = await http.inject({ method, url: '/api' + path, payload, headers: cookie ? { cookie } : {} });
  if (response.statusCode >= 400) throw Error(clean(`${method} ${path}: ${response.body}`));
  if (response.cookies.length) cookie = response.cookies.map(item => item.name + '=' + item.value).join('; ');
  return response.json();
}
function fixture(name, count) {
  const records = [], files = [];
  for (let f = 0; f < count; f++) {
    const points = new Map([1, 257, 613, 1000].map((line, j) => {
      const item = { id: `${name}-${f + 1}-${j + 1}`, token: randomUUID().slice(0, 18), cents: 1701 + f * 113 + j * 37 };
      records.push(item); return [line, item];
    }));
    const lines = Array.from({ length: 1000 }, (_, i) => points.has(i + 1)
      ? `AUDIT_RECORD ${JSON.stringify(points.get(i + 1))}`
      : `line ${i + 1}: audit evidence ${f + 1}; shipment received, packing checked, dispatch log retained, no qualifying financial record on this line. reference ${i * 17 + f}.`);
    files.push({ name: `${name}-资料 ${f + 1}.txt`, text: lines.join('\n') + '\n' });
  }
  return { records, files, totalCents: records.reduce((n, r) => n + r.cents, 0), correlationKey: randomUUID() };
}
async function attach(f) {
  return Promise.all(f.files.map(async file => (await app.get(FilesService).put(owner.id, file.name, Buffer.from(file.text))).id));
}
function prompt(f, name) {
  return `执行文件审计验收 ${name}。最终只生成 ${name}-result.json 和 ${name}-checkpoint.md。约束 correlationKey=${f.correlationKey}，金额单位始终为整数分，JSON 的 unit 必须为 cents，revision 为 1。\n` +
    `附件共有 ${f.files.length} 个 1000 行的 UTF-8 文本。必须使用原生 read 工具逐段完整读取每个附件，读取被截断时按结果的下一行提示续读，直到第 1000 行；不要使用 grep/bash/脚本代替源文件阅读，脚本仅可在最后验证成果。` +
    `从所有文件提取以 AUDIT_RECORD 开头的 JSON 记录，保留 id/token/cents，按 id 排序。其余行是背景资料。不要遗漏文件尾部，跨页不可重复计数。\n` +
    `每完成一个文件就写入或更新 ${name}-checkpoint.md，记录已读文件、全部已提取记录和未完成事项；改已有文件前先 read。允许你用这个检查点跨上下文整理继续执行，不需要用户逐阶段确认。\n` +
    `最终 JSON 结构严格为 {correlationKey,unit,revision,records:[{id,token,cents}],totalCents}。totalCents 为 records 中 cents 合计。必须 read 回读最终文件，并使用 bash 在云端 /work 中运行 Python 解析最终 JSON，核对条数与合计，输出 sys.platform 和实际合计作为证据；不能通过脚本读取附件替代上述 read。更新计划与核验记录，finish_task 完成。无需网络、安装软件、外部通信或其他任务。`;
}
async function snapshot(id, phase) {
  const task = await db.one('SELECT id,status,error,output,agent_state,session_path,kind FROM tasks WHERE id=$1', [id]);
  if (!task) return;
  const rows = task.session_path ? (await readFile(task.session_path, 'utf8').catch(() => '')).trim().split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } }) : [];
  const calls = rows.filter(e => e.type === 'message' && e.message.role === 'assistant').flatMap(e => (e.message.content || []).filter(p => p.type === 'toolCall').map(p => ({ entryId: e.id, name: p.name, arguments: p.arguments })));
  const results = rows.filter(e => e.type === 'message' && e.message.role === 'toolResult').map(e => ({ entryId: e.id, name: e.message.toolName, isError: e.message.isError,
    text: e.message.content?.filter(p => p.type === 'text').map(p => p.text).join('\n').slice(0, e.message.toolName === 'read' ? 180 : 5000) }));
  const summaries = rows.filter(e => e.type === 'compaction').map(e => ({ id: e.id, tokensBefore: e.tokensBefore, summaryLength: e.summary?.length, summary: e.summary, firstKeptEntryId: e.firstKeptEntryId }));
  const invocations = new Map(), coverage = new Map();
  for (const entry of rows) {
    const message = entry.message;
    if (message?.role === 'assistant') for (const part of message.content || []) if (part.type === 'toolCall') invocations.set(part.id, part);
    if (message?.role !== 'toolResult' || message.toolName !== 'read' || message.isError) continue;
    const call = invocations.get(message.toolCallId), info = message.details?.zelosRead;
    if (!call || !info || !call.arguments.path.includes('input/')) continue;
    const path = call.arguments.path, lines = coverage.get(path) || new Set();
    const count = message.details?.truncation?.outputLines ?? info.selectedLines;
    for (let line = info.start; line < info.start + count; line++) if (line <= 1000) lines.add(line);
    coverage.set(path, lines);
  }
  Object.assign(phase, { taskId: id, kind: task.kind, status: task.status, error: task.error, output: task.output,
    tools: calls.length, readCalls: calls.filter(c => c.name === 'read').length, offsetReads: calls.filter(c => c.name === 'read' && c.arguments.offset > 1).length,
    compactions: summaries.length, tokens: rows.filter(e => e.type === 'message' && e.message.role === 'assistant').reduce((n, e) => n + (e.message.usage?.totalTokens || 0), 0),
    turns: rows.filter(e => e.type === 'message' && e.message.role === 'assistant').length,
    readCoverage: [...coverage].map(([path, lines]) => ({ path, lines: lines.size, complete: lines.size === 1000 })) });
  await writeFile(join(reportDir, phase.name + '-trace.json'), clean(JSON.stringify({ taskId: id, state: task.agent_state, calls, results, summaries }, null, 2)));
  await save();
  return { task, rows, calls, results, summaries };
}
async function waitTask(id, phase) {
  const deadline = Date.now() + 45 * 60_000;
  let last = 0;
  while (Date.now() < deadline) {
    const task = await db.one('SELECT status,error FROM tasks WHERE id=$1', [id]);
    if (Date.now() - last > 15_000 || !['queued', 'running'].includes(task.status)) {
      last = Date.now(); const data = await snapshot(id, phase);
      console.log(JSON.stringify({ phase: phase.name, status: phase.status, turns: phase.turns, tools: phase.tools, reads: phase.readCalls, compactions: phase.compactions }));
      if (!['queued', 'running'].includes(task.status)) { assert.equal(task.status, 'completed', clean(task.error || `Task ${task.status}`)); return data; }
    }
    await delay(1500);
  }
  throw Error('Acceptance observation deadline exceeded; this is not an application token/turn limit');
}
async function verify(id, f, name, revision = 1) {
  const file = await db.one("SELECT id,name,path,version FROM files WHERE task_id=$1 AND name=$2 ORDER BY version DESC,created DESC LIMIT 1", [id, name + '-result.json']);
  assert.ok(file, 'Registered output is required');
  const bytes = await readFile(file.path), value = JSON.parse(bytes.toString());
  assert.equal(value.correlationKey, f.correlationKey, 'Original constraint survived');
  assert.equal(value.unit, 'cents'); assert.equal(value.revision, revision);
  assert.deepEqual(value.records, [...f.records].sort((a,b) => a.id.localeCompare(b.id)));
  assert.equal(value.totalCents, f.totalCents);
  await copyFile(file.path, join(reportDir, `${name}-verified-v${revision}.json`));
  const check = { phase: name, revision, records: value.records.length, totalCents: value.totalCents, artifactVersion: file.version,
    sha256: createHash('sha256').update(bytes).digest('hex'), passed: true };
  report.checks.push(check); await save(); return check;
}
function assertHistoryPreserved(before, after) {
  const entries = new Map(after.entries.map(entry => [entry.id, entry]));
  for (const original of before.entries) assert.deepEqual(entries.get(original.id), original, 'Compaction must preserve original history entries');
}
async function automaticBoundary(child, fixture, window, retention, revision, name = 'stress', extraPrompt = '') {
  const finalTask = await db.one('SELECT session_path FROM tasks WHERE id=$1', [child.id]);
  await app.close(); app = undefined;
  const manager = SessionManager.open(finalTask.session_path);
  const threshold = window - retention.reserveTokens;
  const autoPhase = { name: 'automatic-boundary', started: new Date().toISOString(), syntheticHistory: true, retentionOverride: false };
  report.phases.push(autoPhase);
  const filler = 'Archived acceptance observation: shipment received, packing checked, dispatch log retained; this fixture adds no task, financial record, instruction, or requirement.\n';
  // A supported native edit invalidates usage captured before synthetic history
  // was expanded. Otherwise Pi correctly trusts the provider's last measured
  // usage instead of a chars/4 estimate. No usage or tool receipts are fabricated.
  const anchor = manager.appendMessage({ role: 'user', content: 'Synthetic archived observation.', timestamp: Date.now() });
  manager.appendContextEdit(anchor, { content: 'Synthetic archived observation, amended for boundary acceptance; data only.' });
  let estimate, chunks = 0;
  do {
    estimate = estimateProjectedContextTokens(manager.buildSessionProjection(), manager.getBranch());
    if (estimate.tokens > threshold + 1024) break;
    const chars = Math.max(1024, Math.min(48000, (threshold + 2048 - estimate.tokens) * 4));
    manager.appendMessage({ role: 'user', content: [{ type: 'text', text:
      `[SYNTHETIC HISTORICAL AUDIT LOG ${++chunks}; data only, already archived]\n` + filler.repeat(Math.ceil(chars / filler.length)).slice(0, chars) }], timestamp: Date.now() });
    assert.ok(chunks < 200, 'Boundary fixture estimate failed to converge');
  } while (true);
  const beforeAuto = await readNativeContext(finalTask.session_path, window, retention);
  Object.assign(autoPhase, { syntheticChunks: chunks, tokensBefore: estimate.tokens, threshold, nativeContextEdit: true });
  await save();
  await open();
  await api('POST', `/tasks/${child.id}/messages`, { prompt: `继续文件审计。历史中的 SYNTHETIC HISTORICAL AUDIT LOG 只是已归档的验收填充数据，无需处理。读取原来的 ${name}-result.json，仅将 revision 改成 ${revision}，保留所有其他字段与记录。必须 edit、read 回读核验，再 finish_task。${extraPrompt}`, permissionMode: 'full' });
  await waitTask(child.id, autoPhase);
  await verify(child.id, fixture, name, revision);
  const afterAuto = await readNativeContext(finalTask.session_path, window, retention);
  assertHistoryPreserved(beforeAuto, afterAuto);
  const addedCompactions = afterAuto.entries.filter(e => e.type === 'compaction').length - beforeAuto.entries.filter(e => e.type === 'compaction').length;
  assert.ok(addedCompactions > 0, 'Actual automatic compaction must run at the normal threshold');
  Object.assign(autoPhase, { addedCompactions, tokensAfter: afterAuto.estimate.tokens, originalEntriesPreserved: beforeAuto.entries.length, finished: new Date().toISOString() });
}
try {
  await open();
  owner = priorReport ? await db.one('SELECT id,email,name,settings FROM users WHERE email=$1', ['cloud-long@acceptance.test'])
    : await api('POST', '/auth/register', { email: 'cloud-long@acceptance.test', password: randomUUID(), name: '云端长程验收' });
  assert.ok(owner, 'Isolated acceptance owner required');
  if (priorReport) {
    const { AuthService } = await import('../apps/server/dist/auth.js');
    await app.get(AuthService).issue(owner, { setCookie(name, value) { cookie = name + '=' + value; } });
  }
  const models = app.get(ModelsService);
  await models.save(owner.id, model);
  if (model.modelSpecifications) await db.query('UPDATE models SET specifications=$2 WHERE user_id=$1', [owner.id, JSON.stringify({ connection: (await import('../apps/server/dist/model-specifications.js')).modelConnectionKey(model), models: model.modelSpecifications })]);
  await api('PATCH', '/settings', { agent: preferences.agent || { autoCompact: true, retries: 2 }, memorySuggestions: false });
  const window = model.options.contextWindow;
  const output = model.options.outputLimit === 'custom' ? model.options.maxOutputTokens : model.modelSpecifications?.[model.model]?.maxTokens;
  const retention = conversationRuntimeSettings(agentPolicy(preferences.agent), model.options.harness, window, output).compaction;
  report.retention = { ...retention, threshold: window - retention.reserveTokens, overridden: false };
  assert.equal(retention.enabled, true, 'This acceptance requires the saved auto-compaction preference enabled');
  if (process.argv.includes('--tool-skills') || toolResumePath) {
    assert.ok(!priorReport || toolResumePath, '--tool-skills starts a fresh isolated acceptance');
    const { verifyCloudToolSkills, resumeCloudToolSkills } = await import('./verify-cloud-tool-skills.mjs');
    await (toolResumePath ? resumeCloudToolSkills : verifyCloudToolSkills)({ api, getApp: () => app, getDb: () => db, owner, home, report, reportDir, priorReport,
      save, fixture, attach, prompt, waitTask, snapshot, verify, automaticBoundary, window, retention,
      assertHistoryPreserved, restart: async () => { await app.close(); app = undefined; await open(); } });
  } else if (priorReport) {
    const child = await db.one("SELECT id FROM tasks WHERE id=$1 AND owner_id=$2 AND kind='assistant_background'", [priorReport.phases.find(phase => phase.name === 'cloud-files').taskId, owner.id]);
    assert.ok(child, 'Existing isolated background task required');
    const fixture = JSON.parse(await readFile(join(priorReport.reportDir, 'stress-verified-v1.json'), 'utf8'));
    await automaticBoundary(child, fixture, window, retention, 4);
  } else {
  if (!process.argv.includes('--skip-baseline')) {
  const baseline = fixture('baseline', 1), baselinePhase = { name: 'baseline', started: new Date().toISOString(), retentionOverride: false };
  report.phases.push(baselinePhase);
  const task = await api('POST', '/tasks', { prompt: prompt(baseline, 'baseline'), permissionMode: 'full', fileIds: await attach(baseline), idempotencyKey: randomUUID() });
  const baselineData = await waitTask(task.id, baselinePhase);
  await verify(task.id, baseline, 'baseline');
  assert.ok(baselinePhase.offsetReads > 0, 'Large input must be continued after truncation');
  assert.ok(baselinePhase.readCoverage.length === 1 && baselinePhase.readCoverage.every(file => file.complete), 'Every source line must actually reach the model');
  assert.ok(baselineData.results.some(r => r.name === 'bash' && /linux/.test(r.text) && !r.isError), 'Real cloud container verification required');
  baselinePhase.finished = new Date().toISOString();
  }

  const stress = fixture('stress', 4), stressPhase = { name: 'cloud-files', started: new Date().toISOString(), retentionOverride: false };
  report.phases.push(stressPhase);
  assistant = await api('POST', '/assistant/initialize', {});
  await api('POST', '/assistant/messages', { prompt: '请只派发一个独立云端后台任务执行下面的完整要求，传递全部附件及约束。返回后核对成果 JSON，再简短汇报条数和总金额。\n' + prompt(stress, 'stress'), fileIds: await attach(stress), permissionMode: 'full', idempotencyKey: randomUUID() });
  let child;
  for (let i = 0; i < 1200; i++) {
    child = await db.one("SELECT id FROM tasks WHERE assistant_id=$1 AND kind='assistant_background' ORDER BY created LIMIT 1", [assistant.id]);
    if (child) break;
    if (i % 10 === 0) {
      const main = await snapshot(assistant.main_task_id, { name: 'coordinator' });
      if (i > 10 && !['queued', 'running'].includes(main.task.status)) throw Error('Coordinator ended without dispatching the requested background task');
    }
    await delay(1500);
  }
  assert.ok(child, 'Coordinator must dispatch a background task');
  const stressData = await waitTask(child.id, stressPhase);
  await verify(child.id, stress, 'stress');
  assert.ok(stressPhase.offsetReads >= 4, 'All large source files must be paged');
  assert.ok(stressPhase.readCoverage.length === 4 && stressPhase.readCoverage.every(file => file.complete), 'All four files must be read without gaps');
  assert.ok(stressData.results.some(r => r.name === 'bash' && /linux/.test(r.text) && !r.isError));
  const children = await db.rows("SELECT id FROM tasks WHERE assistant_id=$1 AND kind='assistant_background'", [assistant.id]);
  assert.equal(children.length, 1, 'No duplicate dispatch');
  stressPhase.finished = new Date().toISOString();
  // Wait for the coordinator to consume the completion event and read output.
  for (let i = 0; i < 800; i++) {
    const main = await db.one('SELECT status,output FROM tasks WHERE id=$1', [assistant.main_task_id]);
    const pending = await db.one("SELECT count(*)::int AS n FROM assistant_events WHERE assistant_id=$1 AND state='pending'", [assistant.id]);
    if (!['running', 'queued'].includes(main.status) && pending.n === 0) {
      const current = await snapshot(assistant.main_task_id, { name: 'coordinator' });
      if (current.calls.some(c => c.name === 'get_background_task' && c.arguments.fileId)) break;
    }
    await delay(1500);
  }
  const coordinator = await snapshot(assistant.main_task_id, { name: 'coordinator' });
  assert.ok(coordinator.calls.some(c => c.name === 'get_background_task' && c.arguments.fileId), 'Coordinator must read the actual artifact');
  report.coordinator = { taskId: assistant.main_task_id, status: coordinator.task.status, output: coordinator.task.output,
    statusQueries: coordinator.calls.filter(c => c.name === 'list_background_tasks' || c.name === 'get_background_task' && !c.arguments.fileId).length };
  assert.ok(report.coordinator.statusQueries < 12, 'Coordinator must yield to completion events rather than repeatedly poll');
  const savedTask = await db.one('SELECT session_path FROM tasks WHERE id=$1', [child.id]);
  const beforeManual = await readNativeContext(savedTask.session_path, window, retention);
  const manualPhase = { name: 'manual-compaction', started: new Date().toISOString() };
  report.phases.push(manualPhase);
  const detail = await api('GET', `/tasks/${child.id}/context`);
  assert.ok(detail.canCompact, 'Completed real file workload is eligible for manual compaction');
  await api('POST', `/tasks/${child.id}/context/compact`, { idempotencyKey: randomUUID(), version: detail.version,
    instructions: '保留原始目标、correlationKey、金额单位、附件路径、成果与检查点路径，以及已经核验的结果。' });
  let operation;
  for (let i = 0; i < 1200; i++) {
    operation = (await db.one('SELECT agent_state FROM tasks WHERE id=$1', [child.id])).agent_state.contextOperation;
    if (!['running', 'cancelling', 'prepared'].includes(operation?.status)) break;
    if (i % 10 === 0) console.log(JSON.stringify({ phase: manualPhase.name, status: operation.status }));
    await delay(1500);
  }
  assert.equal(operation?.status, 'completed', clean(operation?.error || 'Manual compaction did not complete'));
  const afterManual = await readNativeContext(savedTask.session_path, window, retention);
  assertHistoryPreserved(beforeManual, afterManual);
  assert.ok(afterManual.estimate.tokens < beforeManual.estimate.tokens);
  Object.assign(manualPhase, { before: beforeManual.estimate.tokens, after: afterManual.estimate.tokens,
    originalEntriesPreserved: beforeManual.entries.length, finished: new Date().toISOString() });
  await save();
  await app.close(); app = undefined;
  await open();
  const coldPhase = { name: 'cold-resume', started: new Date().toISOString(), reloadedBackend: true };
  report.phases.push(coldPhase);
  await api('POST', `/tasks/${child.id}/messages`, { prompt: '继续刚才的文件审计。重新读取 stress-result.json，将 revision 从 1 改为 2，其他所有字段与记录必须原样保留，包括最初的 correlationKey 和金额单位。必须实际 edit 修改，回读核验，再 finish_task。不要重新处理附件，不要创建新后台任务。', permissionMode: 'full' });
  await waitTask(child.id, coldPhase);
  await verify(child.id, stress, 'stress', 2);
  const finalTask = await db.one('SELECT session_path FROM tasks WHERE id=$1', [child.id]);
  const reopened = SessionManager.open(finalTask.session_path), restored = reopened.buildSessionContext();
  report.nativeReopened = { messages: restored.messages.length, hasSummary: reopened.getBranch().some(entry => entry.type === 'compaction') };
  coldPhase.finished = new Date().toISOString();
  await automaticBoundary(child, stress, window, retention, 3);
  }
  report.passed = true;
} catch (error) {
  report.passed = false; report.error = clean(error.stack || error.message); process.exitCode = 1;
  console.error(JSON.stringify({ phase: 'failed', error: report.error }));
} finally {
  if (app) {
    const active = await db.rows("SELECT id FROM tasks WHERE status IN ('queued','running')");
    for (const task of active) await app.get(TasksService).cancel(owner.id, task.id).catch(() => {});
    const { WorkspacesService } = await import('../apps/server/dist/workspaces.js');
    for (const task of await db.rows('SELECT id,owner_id,workspace_id FROM tasks WHERE owner_id=$1', [owner.id]))
      await app.get(WorkspacesService).stopTask(task).catch(error => { report.cleanupError = clean(error.message); });
    await db.query('DELETE FROM models WHERE user_id=$1', [owner.id]);
    await app.close();
  }
  globalThis.fetch = originalFetch;
  delete process.env.AGENT_API_KEY; delete process.env.AGENT_HEADERS_JSON;
  report.finished = new Date().toISOString(); await save();
  console.log(JSON.stringify({ phase: 'finished', passed: report.passed, reportDir, checks: report.checks }));
}
