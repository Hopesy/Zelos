// Opt-in acceptance of the real Zelos harness against user-selected drawings.
// Business source files are read only. Credentials and generated evidence stay
// in an ignored report directory; the application runs with an isolated home.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, join, relative, basename, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Config } from '../apps/server/dist/config.js';
import { Database } from '../apps/server/dist/database.js';
import { ModelsService } from '../apps/server/dist/models.js';
import { modelSecrets, redactModelSecrets } from '../apps/server/dist/model-headers.js';

const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const reportDir = resolve(arg('report-dir') || 'logs/terminal-recognition-2026-10-10');
const sourceHome = resolve(arg('model-source-home') || join(process.env.USERPROFILE, '.zelos'));
Object.assign(process.env, { ZELOS_HOME: sourceHome, DATA_DIR: join(sourceHome, 'data'), DATABASE_URL: '' });
await mkdir(reportDir, { recursive: true });
const sourceConfig = new Config();
const connectionPath = join(reportDir, 'connection.encrypted');
if (process.argv.includes('--capture-model')) {
  const db = new Database(sourceConfig); await db.onModuleInit();
  try {
    const row = await db.one('SELECT user_id FROM models ORDER BY updated DESC LIMIT 1');
    assert.ok(row, 'No saved model');
    const models = new ModelsService(db, sourceConfig);
    let model;
    try { model = await models.require(row.user_id); } finally { models.onModuleDestroy(); }
    const preferences = (await db.one('SELECT settings FROM users WHERE id=$1', [row.user_id])).settings;
    assert.ok(!model.accountProvider, 'Custom saved model required by this probe');
    await writeFile(connectionPath, sourceConfig.encrypt(JSON.stringify({ model, preferences })), { mode: 0o600 });
    console.log(JSON.stringify({ captured: true, model: model.model, provider: model.provider, thinkingLevel: model.options.thinkingLevel }));
  } finally { await db.onApplicationShutdown(); }
  process.exit(0);
}
assert.ok(process.argv.includes('--live-current-model'), 'Explicit live model opt-in required');
const { model, preferences } = JSON.parse(sourceConfig.decrypt(await readFile(connectionPath, 'utf8')));
const clean = value => redactModelSecrets(String(value), modelSecrets(model));
const mode = arg('mode') || 'pdf';
assert.ok(['pdf', 'cad', 'project'].includes(mode), 'mode must be pdf, cad or project');
const home = await mkdtemp(join(tmpdir(), 'zelos-terminal-'));
const runDir = join(reportDir, `${mode}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
await mkdir(runDir);
Object.assign(process.env, { ZELOS_HOME: home, DATA_DIR: join(home, 'data'), DATABASE_URL: '', NODE_ENV: 'test',
  ALLOW_REGISTRATION: 'true', PI_OFFLINE: '1', AGENT_CONCURRENCY: '2', SANDBOX_IMAGE: arg('runtime-image') || 'zelos-runtime:0.1.0',
  AGENT_MODEL: model.model, AGENT_PROVIDER: model.provider, AGENT_BASE_URL: model.baseUrl, AGENT_API_KEY: model.apiKey,
  AGENT_HEADERS_JSON: JSON.stringify(model.headers || {}) });
delete process.env.ENCRYPTION_KEY;
const report = { started: new Date().toISOString(), home, runDir, mode, runtime: process.env.SANDBOX_IMAGE,
  model: { id: model.model, provider: model.provider, options: model.options }, inputs: [], phases: [], requests: [] };
const save = () => writeFile(join(runDir, 'report.json'), clean(JSON.stringify(report, null, 2)));
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.startsWith(model.baseUrl)) return originalFetch(input, init);
  let payload = {}; try { payload = JSON.parse(init?.body || '{}'); } catch {}
  const serialized = JSON.stringify(payload.input || payload.messages || []);
  const record = { at: new Date().toISOString(), model: payload.model, tools: payload.tools?.length || 0,
    images: (serialized.match(/data:image\//g) || []).length, inputCharacters: serialized.length };
  report.requests.push(record);
  try { const res = await originalFetch(input, init); record.status = res.status; return res; }
  catch (e) { record.error = clean(e.message); throw e; }
};
const { createApp } = await import('../apps/server/dist/app.js');
const { FilesService } = await import('../apps/server/dist/files.js');
const { TasksService } = await import('../apps/server/dist/tasks.js');
const { WorkspacesService } = await import('../apps/server/dist/workspaces.js');
const { taskWorkspaceRoot } = await import('../apps/server/dist/workspace-catalog.js');
let app, db, http, cookie = '', owner;
async function api(method, path, payload) {
  const res = await http.inject({ method, url: '/api' + path, payload, headers: cookie ? { cookie } : {} });
  if (res.statusCode >= 400) throw Error(clean(`${method} ${path}: ${res.body}`));
  if (res.cookies.length) cookie = res.cookies.map(c => `${c.name}=${c.value}`).join('; ');
  return res.json();
}
async function walk(root) {
  const entries = await readdir(root, { withFileTypes: true }), paths = [];
  for (const e of entries) {
    if (e.isSymbolicLink() || e.name === '__pycache__') continue;
    const p = join(root, e.name); if (e.isDirectory()) paths.push(...await walk(p)); else if (e.isFile()) paths.push(p);
  }
  return paths.sort();
}
async function snapshot(id, phase) {
  const task = await db.one('SELECT * FROM tasks WHERE id=$1', [id]);
  const rows = task.session_path ? (await readFile(task.session_path, 'utf8').catch(() => '')).trim().split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } }) : [];
  const calls = rows.filter(e => e.message?.role === 'assistant').flatMap(e => (e.message.content || []).filter(p => p.type === 'toolCall'));
  const results = rows.filter(e => e.message?.role === 'toolResult').map(e => ({ name: e.message.toolName, id: e.message.toolCallId, error: e.message.isError,
    text: (e.message.content || []).filter(p => p.type === 'text').map(p => p.text).join('\n'), images: (e.message.content || []).filter(p => p.type === 'image').length }));
  Object.assign(phase, { taskId: id, status: task.status, error: task.error, output: task.output, workspace: taskWorkspaceRoot(join(home, 'data'), task),
    tools: calls.length, turns: rows.filter(e => e.message?.role === 'assistant').length, imageReads: results.reduce((n, r) => n + r.images, 0),
    compactions: rows.filter(e => e.type === 'compaction').length, tokens: rows.reduce((n, e) => n + (e.message?.usage?.totalTokens || 0), 0) });
  await writeFile(join(runDir, `${phase.name}-trace.json`), clean(JSON.stringify({ calls, results }, null, 2)));
  await save(); return { task, calls, results };
}
async function waitTask(id, phase) {
  const end = Date.now() + 90 * 60_000;
  while (Date.now() < end) {
    const data = await snapshot(id, phase);
    console.log(JSON.stringify({ phase: phase.name, status: phase.status, turns: phase.turns, tools: phase.tools, images: phase.imageReads, lastTool: data.calls.at(-1)?.name }));
    if (!['queued', 'running'].includes(phase.status)) return data;
    await delay(10_000);
  }
  throw Error('Acceptance observation deadline exceeded');
}
try {
  app = await createApp(true); db = app.get(Database); http = app.getHttpAdapter().getInstance();
  owner = await api('POST', '/auth/register', { email: 'terminal@acceptance.test', password: randomUUID(), name: '端子排实测' });
  await app.get(ModelsService).save(owner.id, model);
  if (model.modelSpecifications) await db.query('UPDATE models SET specifications=$2 WHERE user_id=$1', [owner.id, JSON.stringify({ connection: (await import('../apps/server/dist/model-specifications.js')).modelConnectionKey(model), models: model.modelSpecifications })]);
  await api('PATCH', '/settings', { agent: preferences.agent || { autoCompact: true }, memorySuggestions: false });
  const skillRoot = resolve(arg('skill-root') || 'skills/terminal-strip');
  const skillFiles = await Promise.all((await walk(skillRoot)).map(async path => ({ path: relative(skillRoot, path).replaceAll('\\', '/'), data: (await readFile(path)).toString('base64') })));
  report.skill = await api('POST', '/skill-packages', { name: 'terminal-strip', files: skillFiles });
  const sampleRoot = resolve(arg('sample-dir'));
  const inputs = (await walk(sampleRoot)).filter(path => mode === 'pdf' ? extname(path).toLowerCase() === '.pdf' : mode === 'project' ? /\.(pdf|dwg|dxf)$/i.test(path) : /\.(dwg|dxf)$/i.test(path))
    .filter(path => !arg('input-match') || relative(sampleRoot, path).includes(arg('input-match')));
  assert.ok(inputs.length, 'No selected input files');
  const selected = mode === 'pdf' ? inputs.slice(Number(arg('pdf-index') || 0), Number(arg('pdf-index') || 0) + 1) : inputs;
  const ids = [], sourceMap = [];
  for (const path of selected) {
    const bytes = await readFile(path), file = await app.get(FilesService).put(owner.id, basename(path), bytes);
    report.inputs.push({ path: relative(sampleRoot, path), bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), id: file.id }); ids.push(file.id);
    sourceMap.push({ relative: relative(sampleRoot, path).replaceAll('\\', '/'), stored: file.id.slice(0, 8) + '-' + file.name.replace(/[<>:"|?*\\/]/g, '_') });
  }
  if (mode !== 'pdf') ids.push((await app.get(FilesService).put(owner.id, 'source-map.json', Buffer.from(JSON.stringify(sourceMap, null, 2)))).id);
  const customPrompt = arg('prompt-file') ? await readFile(resolve(arg('prompt-file')), 'utf8') : '';
  assert.ok(mode === 'pdf' || customPrompt, 'Project/CAD acceptance requires an explicit scope prompt');
  const prompt = (customPrompt || `/skill:terminal-strip 完整处理这份真实端子排 PDF，识别全部图页、全部端子区域和每条端子的左右连接线、端子编号、连接片及可见功能文字。\n` +
    `你必须亲自读取 SKILL.md、要求的参考文档及 JSON Schema，实际使用 bash 调用技能随附脚本，实际用 view_image/read 查看概览和每个裁剪图。禁止调用外部 Codex/Claude/其他 Agent；识别推理由当前模型完成。Python 只负责确定性渲染裁剪和校验，可读取原生文字辅助核对但不能只靠正则伪造视觉结果。\n` +
    `环境：普通 Zelos Linux 执行环境，先按技能运行 runtime.py doctor（有 CAD 加 --cad）核实依赖，使用 runtime.py run 调用随附脚本。技能路径使用发现到的实际路径。300DPI 原图可能超过图片输入尺寸；概览用于定位，按技能裁剪成细节小图识别，不把整张密集图缩小后猜字。\n` +
    `输出到新建 recognition/ 目录，按技能逐步产生 manifest/layout/crop-manifest/raw/model-responses/terminal-result.json/terminal-result.xlsx/证据图。不要遗漏空白端子，不要把另一条端子数据复制到当前行。所有图页和 tile 必须覆盖，模糊项保留 null 与 needs_review。\n` +
    `阅读技能中的 adaptive-inspection.md，遇到标题太小、边界不清、难辨文字或关联不明时主动选择补读：调用 inspect_drawing.py 做局部高分辨率渲染、旋转、原生文字索引与坐标检索。补读后要实际看图片，不要凭命令完成就声称识别。不要假定首次预览就是全部输入。\n` +
    `识别过程中及时把已完成图块和未完成项写入 checkpoint.md，避免长上下文丢失结果。校验失败要保留原始输出并按技能纠错，不能修改校验器或编造校验通过。完成后使用原有 merge/export/draw 脚本，回读输出，查看标注图，登记主要成果，finish_task 汇报端子数、区域数、待复核数和实际限制。无需安装软件或联网。`) +
    `\n测试成果使用 XDTerminal 的同一套文件形式。每份图纸须交付规范 JSON、Excel、完整页图、总览/裁剪图、证据图、复核清单和识别/校验报告，执行 verify_delivery 并登记 delivery-manifest.json。不能以文字总结或项目汇总表替代单图文件包。` +
    (process.argv.includes('--require-connectivity') ? `本轮同时要求接线网络、电缆清单及连接拓扑，verify_delivery 必须加 --require-connectivity。` : '');
  const phase = { name: mode, started: new Date().toISOString() }; report.phases.push(phase);
  const task = await api('POST', '/tasks', { prompt, fileIds: ids, permissionMode: 'full', idempotencyKey: randomUUID() });
  console.log(JSON.stringify({ started: true, runDir, home, taskId: task.id, model: model.model }));
  const data = await waitTask(task.id, phase);
  report.harnessCompleted = phase.status === 'completed';
  report.skillLoaded = data.calls.some(c => c.name === 'read' && /SKILL\.md$/.test(c.arguments?.path || ''));
  report.visualInputDelivered = phase.imageReads > 0 && report.requests.some(r => r.images > 0 && r.status === 200);
  report.artifactFiles = (await walk(phase.workspace)).map(p => relative(phase.workspace, p).replaceAll('\\', '/'))
    .filter(p => !p.startsWith('input/') && /\.(json|xlsx|png|md)$/.test(p));
  report.deliveries = [];
  for (const resultFile of report.artifactFiles.filter(p => /(^|\/)terminal-result\.json$/.test(p))) {
    const taskDir = resolve(phase.workspace, resultFile, '..');
    let failure;
    try {
      await promisify(execFile)(arg('python') || 'python', [join(skillRoot, 'scripts/runtime.py'), 'run', 'verify_delivery', '--task-dir', taskDir,
        ...(process.argv.includes('--require-connectivity') ? ['--require-connectivity'] : [])],
      { windowsHide: true, timeout: 120_000, env: { ...process.env, PYTHONUTF8: '1' } });
    } catch (error) { failure = clean(error.message); }
    const delivery = await readFile(join(taskDir, 'delivery-manifest.json'), 'utf8').then(JSON.parse).catch(() => null);
    report.deliveries.push({ resultFile, valid: !failure && delivery?.delivery_valid === true,
      errors: delivery?.errors || [failure || 'Missing delivery report'], warnings: delivery?.warnings || [],
      fileCount: delivery?.files?.length || 0 });
  }
  report.deliveryValid = report.deliveries.length > 0 && report.deliveries.every(item => item.valid);
  if (!report.deliveryValid) process.exitCode = 1;
  // Completion and valid JSON alone do not establish business accuracy.
  report.recognitionAccepted = false; report.reviewRequired = 'Independent coverage and source-image review required';
} catch (e) { report.error = clean(e.stack || e.message); process.exitCode = 1; console.error(report.error); }
finally {
  if (app) {
    if (owner) {
      for (const task of await db.rows('SELECT * FROM tasks WHERE owner_id=$1', [owner.id])) {
        if (['queued', 'running'].includes(task.status)) await app.get(TasksService).cancel(owner.id, task.id).catch(() => {});
        await app.get(WorkspacesService).stopTask(task).catch(() => {});
      }
      await db.query('DELETE FROM models WHERE user_id=$1', [owner.id]);
    }
    await app.close();
  }
  globalThis.fetch = originalFetch; delete process.env.AGENT_API_KEY; delete process.env.AGENT_HEADERS_JSON;
  report.finished = new Date().toISOString(); await save();
  console.log(JSON.stringify({ finished: true, runDir, harnessCompleted: report.harnessCompleted, visualInputDelivered: report.visualInputDelivered, deliveryValid: report.deliveryValid }));
}
