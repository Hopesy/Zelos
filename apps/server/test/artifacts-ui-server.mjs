// Isolated UI fixture; no production credentials or user data are loaded.
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { artifactTurn } from './artifact-model.mjs';
import { electronRenderer } from './preview-electron.mjs';
const dataDir = await mkdtemp(join(tmpdir(), 'zelos-artifact-ui-'));
const localMode = process.argv.includes('--local');
const previewMode = process.argv.includes('--preview');
const officeMode = process.argv.includes('--office');
const model = createServer(async (request, response) => {
  let raw = ''; for await (const chunk of request) raw += chunk;
  const input = JSON.parse(raw); await delay(1400);
  const called = input.messages.flatMap(message => message.tool_calls || []).map(call => call.function.name);
  const steps = [
    ['write', { path: '验收报告.md', content: '# 本机成果\n\n第一版内容。\n' }],
    ['read', { path: '验收报告.md' }],
    ['edit', { path: '验收报告.md', oldText: '第一版内容。', newText: '第二版内容：已完成本机验收。' }],
    ['finish_task', { outcome: 'completed', summary: '本机成果已完成，可切换版本查看。', checks: [{ label: '回读与编辑', passed: true, evidence: 'read 和 edit 真实回执' }] }],
  ];
  const previewSteps = [
    ['write', { path: 'site/index.html', content: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Zelos 本机网页</title><style>body{margin:0;background:#f5f4ee;color:#252a23;font:18px Arial}main{padding:48px}h1{font-size:48px}button{background:#526942;color:white;border:0;border-radius:12px;padding:16px 24px;font-size:16px}@media(max-width:600px){main{padding:24px}h1{font-size:32px}}</style><main><p>ZELOS / LOCAL PREVIEW</p><h1>网页交付已就绪</h1><p>文件保存在本机，预览和截图也在本机执行。</p><button onclick="this.textContent=\'交互验证成功\'">验证交互</button></main>' }],
    ['start_preview', { path: 'site' }], ['inspect_preview', {}],
    ['finish_task', { outcome: 'completed', summary: '本机网页已启动预览，并生成桌面和手机截图。', checks: [{ label: '页面诊断', passed: true, evidence: '真实 Chromium 生成两个视口截图，无资源错误和横向溢出。当前模型为纯文本，未检查视觉质量。' }] }],
  ];
  const next = (previewMode ? previewSteps : steps)[called.length];
  const native = localMode && input.tools?.some(tool => tool.function.name === 'write');
  const delta = native ? next ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function', function: { name: next[0], arguments: JSON.stringify(next[1]) } }] } : { role: 'assistant', content: '本机成果已完成。' } : artifactTurn(input);
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  response.end('data: ' + JSON.stringify({ id: 'artifact-fixture', object: 'chat.completion.chunk', created: 1, model: 'artifact-fixture', choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } }) + '\n\ndata: [DONE]\n\n');
});
await new Promise(resolve => model.listen(0, '127.0.0.1', resolve));
Object.assign(process.env, { DATA_DIR: dataDir, DATABASE_URL: '', NODE_ENV: 'test', PUBLIC_APP_URL: '', WEB_DIST: resolve('apps/web/dist'), ALLOW_REGISTRATION: 'false', AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'artifact-fixture', AGENT_API_KEY: 'local-fixture', AGENT_BASE_URL: `http://127.0.0.1:${model.address().port}/v1` });
if (officeMode) process.env.ZELOS_OFFICE_ROOT = process.env.ZELOS_TEST_OFFICE_ROOT || '';
const { createApp } = await import('../dist/app.js');
const app = await createApp(true), server = app.getHttpAdapter().getInstance();
const registration = await server.inject({ method: 'POST', url: '/api/auth/register', payload: { email: 'artifact@zelos.test', password: 'Artifact-local-test-2026', name: '成果验收' } });
if (registration.statusCode !== 201) throw Error(registration.body);
const cookie = registration.headers['set-cookie'].split(';')[0];
await app.listen(3055, '127.0.0.1');
let worker, workspaceId, renderer;
if (localMode) {
  const { DeviceExecution } = await import('../dist/device-execution.js');
  const devices = app.get(DeviceExecution), owner = registration.json().id;
  const device = await devices.register(owner, { name: '隔离验收设备', platform: process.platform });
  workspaceId = randomUUID();
  await devices.bind(owner, device.id, { id: workspaceId, name: '本机验收目录' });
  const root = join(dataDir, 'local-workspace'); await mkdir(root);
  if (previewMode) renderer = await electronRenderer(join(dataDir, 'electron-profile'));
  worker = spawn(process.execPath, [resolve('apps/server/dist/executor/worker.js')], { cwd: resolve('apps/server'), windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  // This fixture grants only its fresh temporary directory. Real desktop prompts are unchanged.
  const renders = new Map();
  worker.on('message', async message => {
    if (message.type === 'approval') worker.send({ type: 'approval', id: message.id, allowed: true });
    if (message.type === 'preview-cancel') renders.get(message.id)?.abort();
    if (message.type === 'preview-render') {
      const controller = new AbortController(); renders.set(message.id, controller);
      try { const result = await renderer.render(message.request, controller.signal); worker.send({ type: 'preview-result', id: message.id, result }); }
      catch (error) { worker.send({ type: 'preview-result', id: message.id, error: error.message }); }
      finally { renders.delete(message.id); }
    }
  });
  worker.send({ type: 'start', settings: { origin: 'http://127.0.0.1:3055', token: device.token, stateDir: join(dataDir, 'executor'), grants: [{ id: workspaceId, name: '本机验收目录', root }], officeRoot: process.env.ZELOS_TEST_OFFICE_ROOT } });
  for (let i = 0; !devices.online(device.id); i++) { if (i > 100) throw Error('Fixture worker failed to connect'); await delay(100); }
}
if (process.argv.includes('--workspaces')) {
  const { WorkspaceCatalog } = await import('../dist/workspace-catalog.js');
  const { SchedulesService } = await import('../dist/schedules.js');
  const catalog = app.get(WorkspaceCatalog), owner = registration.json().id;
  const active = await catalog.create(owner, '品牌网站 · 云端资料');
  const archived = await catalog.create(owner, '已完成的季度报告');
  const trashed = await catalog.create(owner, '临时方案');
  await catalog.change(owner, archived.id, archived.version, 'archive');
  await catalog.change(owner, trashed.id, trashed.version, 'trash');
  await app.get(SchedulesService).save(owner, { name: '每周整理品牌资料', prompt: '整理资料', enabled: true, frequency: '每周', weekdays: [1], time: '09:00', timezone: 'Asia/Shanghai', workspaceId: active.id });
}
if (officeMode) {
  const { FilesService } = await import('../dist/files.js'), { OfficeService } = await import('../dist/office.js'), { Database } = await import('../dist/database.js'), { DeviceExecution } = await import('../dist/device-execution.js');
  const { officeInputs } = await import('./office-model.mjs');
  const owner = registration.json().id, files = app.get(FilesService), task = {id:randomUUID(), owner_id:owner, workspace_id:workspaceId};
  await app.get(Database).query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status) VALUES($1,$2,$3,'Office 成果版式验收','查看文档、预算表与演示文稿','completed')",[task.id,owner,workspaceId || null]);
  await app.get(Database).query("INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,'assistant','三份 Office 成果已生成，可在右侧查看实际版式、翻页或切换文本。')",[randomUUID(),task.id]);
  for (const [kind, tool] of [['docx','create_document'],['xlsx','create_spreadsheet'],['pptx','create_presentation']]) {
    if (localMode) {
      const output = await app.get(DeviceExecution).call(owner,{id:randomUUID(),taskId:task.id,runId:'office-fixture',workspaceId,tool,args:officeInputs[kind]});
      await files.registerLocal(task,output.localFile);
    } else await files.put(owner,officeInputs[kind].path,await app.get(OfficeService).generate(kind,officeInputs[kind]),{taskId:task.id,kind:'artifact',relativePath:officeInputs[kind].path});
  }
  await files.put(owner,'损坏文档.docx',Buffer.from('invalid fixture'),{kind:'upload'});
}
await writeFile('apps/desktop/.qa/artifacts-runtime.json', JSON.stringify({ origin: 'http://127.0.0.1:3055', dataDir, cookie, workspaceId }));
console.log('Artifact UI fixture ready: http://127.0.0.1:3055');
const stop = async () => { worker?.kill(); await renderer?.stop(); model.closeAllConnections(); model.close(); await app.close(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
