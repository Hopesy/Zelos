import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { officeInputs } from './office-model.mjs';
import { pdfFixture } from './document-fixtures.mjs';
import { createCanvas } from '@napi-rs/canvas';

test('cloud Pi loop routes complete tools over authenticated WebSocket to a separate desktop process', { timeout: 150000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zelos-device-e2e-')), root = join(dir, 'desktop-files'); await mkdir(root);
  let modelCalls = 0, toolNames = [], skillRequests = [], renderRequests = [], skillGate, releaseSkill;
  const model = createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const body = JSON.parse(raw); modelCalls++; toolNames = body.tools.map(t => t.function.name);
    const called = body.messages.flatMap(m => m.tool_calls || []).map(c => c.function.name);
    const allText = JSON.stringify(body.messages);
    const renderTask = allText.includes('本机排版验收'); if (renderTask) renderRequests.push(body);
    const renderSteps = [
      ...(process.env.ZELOS_TEST_OFFICE_ROOT ? [['convert_document', { path: officeInputs.docx.path, format: 'pdf', outputPath: 'review-export.pdf' }]] : []),
      ['render_artifact', { path: process.env.ZELOS_TEST_OFFICE_ROOT ? officeInputs.docx.path : 'render-source.pdf', pages: [1], includeImages: true }],
      ['finish_task', { outcome: 'completed', summary: '本机页面已渲染', checks: [{ label: '页面文件', passed: true, evidence: 'render_artifact 返回页面图片及实际页码，渲染成功不代表视觉质量自动通过' }] }],
    ];
    const skillTask = allText.includes('本机技能验收');
    if (skillTask) skillRequests.push(body);
    if (skillTask && !called.length && skillGate) await skillGate;
    const userText = body.messages.filter(message => message.role === 'user').map(message => typeof message.content === 'string' ? message.content : JSON.stringify(message.content)).join('\n');
    const systemText = body.messages.filter(message => message.role === 'system' || message.role === 'developer').map(message => typeof message.content === 'string' ? message.content : JSON.stringify(message.content)).join('\n');
    const skillPath = userText.match(/name="local-review" location="([^"\n]+SKILL.md)"/)?.[1] || systemText.match(/<location>([^<]+SKILL.md)<\/location>/)?.[1];
    const scriptPath = skillPath?.replace(/SKILL.md$/, process.platform === 'win32' ? 'scripts/check.ps1' : 'scripts/check.sh');
    const shellQuote = value => "'" + (value || '').replaceAll("'", process.platform === 'win32' ? "''" : "'\\''") + "'";
    const skillSteps = [
      ['read', { path: skillPath }], ['read', { path: skillPath?.replace(/SKILL.md$/, 'references/checks.md') }],
      [process.platform === 'win32' ? 'powershell' : 'bash', { command: process.platform === 'win32' ? '& ' + shellQuote(scriptPath) : 'bash ' + shellQuote(scriptPath) }],
      ['finish_task', { outcome: 'completed', summary: '本机技能验收完成', checks: [{ label: '参考文件及脚本', passed: true, evidence: '工具返回 local-skill-reference-73 和 local-skill-script-73' }] }],
    ];
    const documentTask = body.messages.some(message => message.role === 'user' && JSON.stringify(message.content).includes('本机文档验收'));
    const documentSteps = [
      ['create_document', officeInputs.docx], ['read_file', { path: officeInputs.docx.path }],
      ['search_file', { path: officeInputs.docx.path, query: '12800' }],
      ['create_spreadsheet', officeInputs.xlsx], ['read_file', { path: officeInputs.xlsx.path }],
      ['create_presentation', officeInputs.pptx], ['read_file', { path: officeInputs.pptx.path }],
      ...(process.platform === 'win32' ? [['create_pdf', { path: '本机验收.pdf', title: '本机文档验收', content: '预算 12800 元。' }], ['read_file', { path: '本机验收.pdf' }]] : []),
      ['finish_task', { outcome: 'completed', summary: '本机文档生成与回读完成', checks: [{ label: '原生文档回读', passed: true, evidence: 'read_file 返回 DOCX/XLSX/PPTX 正文及预算 12800，search_file 返回来源位置' }] }],
    ];
    const next = renderTask ? renderSteps[called.length] || null : skillTask ? skillSteps[called.length] || (body.messages.at(-1).role === 'user' ? skillSteps.at(-1) : null) : documentTask ? documentSteps[called.length] || null : !called.includes('write') ? ['write', { path: 'proof.txt', content: 'desktop-first\n' }]
      : !called.includes('read') ? ['read', { path: 'proof.txt' }]
      : !called.includes('edit') ? ['edit', { path: 'proof.txt', edits: [{ oldText: 'desktop-first', newText: 'desktop-final' }] }]
      : !called.includes('finish_task') ? ['finish_task', { outcome: 'completed', summary: '本机文件已核验', checks: [{ label: '本机写入与编辑', passed: true, evidence: 'read 和 edit 的真实工具回执' }] }] : null;
    const delta = next ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function', function: { name: next[0], arguments: JSON.stringify(next[1]) } }] } : { role: 'assistant', content: '本机文件处理完成。' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: next ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 } })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(r => model.listen(0, '127.0.0.1', r));
  Object.assign(process.env, { DATA_DIR: join(dir, 'cloud-data'), DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'fixture-secret-never-sent-to-worker', AGENT_BASE_URL: `http://127.0.0.1:${model.address().port}/v1`, PUBLIC_APP_URL: 'https://zelos.example.test', PI_OFFLINE: '1' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { DeviceExecution } = await import('../dist/device-execution.js'), { FilesService } = await import('../dist/files.js');
  const app = await createApp(true); await app.listen(0, '127.0.0.1');
  const server = app.getHttpAdapter().getInstance(), db = app.get(Database), devices = app.get(DeviceExecution), origin = `http://127.0.0.1:${server.server.address().port}`;
  let cookie = '', worker;
  const api = async (method, path, payload, auth = cookie) => { const response = await server.inject({ method, url: '/api' + path, payload, headers: auth ? { cookie: auth } : {} }); return { status: response.statusCode, data: (() => { try { return response.json(); } catch { return response.body; } })(), headers: response.headers }; };
  const wait = async predicate => { for (let n = 0; n < 1600; n++) { const result = await predicate(); if (result) return result; await delay(25); } throw Error('Timed out'); };
  try {
    const user = await api('POST', '/auth/register', { email: 'desktop@fixture.test', name: 'Desktop', password: randomUUID() }); cookie = user.headers['set-cookie'].split(';')[0];
    const device = (await api('POST', '/devices/register', { name: 'separate-process', platform: process.platform })).data;
    const workspaceId = randomUUID();
    assert.equal((await api('POST', `/devices/${device.id}/workspaces`, { id: workspaceId, name: 'local' })).status, 201);
    const workerEnv = { ...process.env, AGENT_API_KEY: '', AGENT_BASE_URL: '', AGENT_MODEL: '', PI_OFFLINE: '1' };
    worker = spawn(process.execPath, [resolve('dist/executor/worker.js')], { cwd: resolve('.'), env: workerEnv, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    let workerErrors = ''; worker.stderr.on('data', b => { workerErrors += b; });
    worker.on('message', message => { if (message.type === 'approval') worker.send({ type: 'approval', id: message.id, allowed: true }); });
    worker.send({ type: 'start', settings: { origin, token: device.token, stateDir: join(dir, 'desktop-state'), grants: [{ id: workspaceId, name: 'local', root }], officeRoot: process.env.ZELOS_TEST_OFFICE_ROOT } });
    await wait(() => devices.online(device.id));
    await t.test('invalid credentials and browser Origin cannot attach as an executor', async () => {
      for (const headers of [{ Authorization: 'Bearer ' + 'x'.repeat(43) }, { Authorization: 'Bearer ' + device.token, Origin: origin }]) {
        const ws = new WebSocket(origin.replace('http:', 'ws:') + '/api/devices/connect', { headers });
        await new Promise(done => { ws.on('error', () => {}); ws.on('close', done); ws.on('open', () => { ws.terminate(); assert.fail('unauthorized socket accepted'); }); });
      }
    });
    let task;
    await t.test('actual SDK loop mutates local files and stores only artifact metadata', async () => {
      const created = await api('POST', '/tasks', { prompt: '在本机生成并修改 proof.txt', workspaceId }); assert.equal(created.status, 201, JSON.stringify(created.data));
      task = await wait(async () => { const value = (await api('GET', '/tasks/' + created.data.id)).data; return !['queued', 'running'].includes(value.status) && value; });
      assert.equal(task.status, 'completed', JSON.stringify({ error: task.error, tools: task.events?.filter(e => e.type === 'tool_end'), workerErrors }));
      assert.equal(await readFile(join(root, 'proof.txt'), 'utf8'), 'desktop-final\n');
      assert.ok(modelCalls >= 5); assert.ok(toolNames.includes('read') && toolNames.includes('edit')); assert.ok(!toolNames.includes('write_file') && !toolNames.includes('workspace_exec'));
      const files = await db.rows('SELECT * FROM files WHERE task_id=$1 ORDER BY version', [task.id]);
      assert.equal(files.length, 2); assert.ok(files.every(file => file.device_id === device.id && file.path === ''));
      assert.ok(task.events.some(event => event.type === 'artifact_present'));
      const changes = task.events.filter(event => event.type === 'file_change');
      assert.equal(changes.length, 2);
      assert.equal(changes[0].data.change.kind, 'created');
      assert.ok(changes[1].data.change.lines.some(line => line.kind === 'remove' && line.text === 'desktop-first'));
      assert.ok(changes[1].data.change.lines.some(line => line.kind === 'add' && line.text === 'desktop-final'));
      assert.ok(task.events.some(event => event.type === 'tool_start' && event.data.id === changes[1].data.id));
      assert.ok(!(await readdir(join(dir, 'cloud-data/workspaces', user.data.id, workspaceId))).includes('proof.txt'));
    });
    await t.test('local tree, explicit download and immutable share use the execution device', async () => {
      const tree = await api('GET', `/tasks/${task.id}/workspace-files`); assert.ok(tree.data.entries.some(f => f.path === 'proof.txt'));
      const file = task.files.sort((a, b) => b.version - a.version)[0];
      assert.equal((await api('GET', `/files/${file.id}/download`)).data, 'desktop-final\n');
      const oldest = task.files.find(f => f.version === 1);
      assert.equal((await api('GET', `/files/${oldest.id}/download`)).data, 'desktop-first\n');
      const oldShare = await api('POST', `/files/${oldest.id}/shares`, { days: 1, publish: true });
      assert.equal(oldShare.status, 201, JSON.stringify(oldShare.data));
      assert.equal((await api('GET', `/shared/${oldShare.data.url.split('/').pop()}/download`, undefined, '')).data, 'desktop-first\n');
      const shared = await api('POST', `/files/${file.id}/shares`, { days: 1, publish: true }); assert.equal(shared.status, 201, JSON.stringify(shared.data));
      const token = shared.data.url.split('/').pop();
      assert.equal((await api('GET', `/shared/${token}/download`, undefined, '')).data, 'desktop-final\n');
    });
    await t.test('reconnect replays a completed call receipt without rerunning command effects', async () => {
      const call = { id: randomUUID(), taskId: task.id, runId: 'replay', workspaceId, tool: process.platform === 'win32' ? 'powershell' : 'bash', args: { command: process.platform === 'win32' ? "Add-Content -Path once.txt -Value once; Start-Sleep -Milliseconds 700; Write-Output finished" : 'echo once >> once.txt; sleep 1; echo finished' } };
      const pending = devices.call(user.data.id, call);
      await wait(() => readFile(join(root, 'once.txt'), 'utf8').catch(() => false));
      devices.sockets.get(device.id).terminate();
      const result = await pending; assert.match(JSON.stringify(result), /finished/);
      assert.equal((await readFile(join(root, 'once.txt'), 'utf8')).trim(), 'once');
      assert.deepEqual(await devices.call(user.data.id, call), result);
    });
    await t.test('conversation branches retain the same device workspace instead of copying into cloud storage', async () => {
      const tree = (await api('GET', `/tasks/${task.id}/conversation`)).data;
      const node = tree.nodes.filter(node => node.role === 'assistant').at(-1);
      assert.ok(node, JSON.stringify(tree));
      const fork = await api('POST', `/tasks/${task.id}/conversation/fork`, { entryId: node.id, prompt: '继续核对结果，不重复修改', idempotencyKey: randomUUID() });
      assert.equal(fork.status, 201, JSON.stringify(fork.data));
      assert.equal(fork.data.workspace_id, workspaceId);
      await wait(async () => !['queued', 'running'].includes((await api('GET', '/tasks/' + fork.data.id)).data.status));
      assert.equal(await readFile(join(root, 'proof.txt'), 'utf8'), 'desktop-final\n');
    });
    await t.test('cloud Pi requests local binary document generation, readback and search without uploading source files', async () => {
      const created = await api('POST', '/tasks', { prompt: '本机文档验收：生成 Word、Excel、PowerPoint 和 PDF，并回读预算金额。', workspaceId });
      assert.equal(created.status, 201, JSON.stringify(created.data));
      const result = await wait(async () => { const value = (await api('GET', '/tasks/' + created.data.id)).data; return !['queued', 'running'].includes(value.status) && value; });
      assert.equal(result.status, 'completed', JSON.stringify({ error: result.error, tools: result.events?.filter(event => event.type === 'tool_end') }));
      const ends = result.events.filter(event => event.type === 'tool_end');
      for (const name of ['create_document', 'create_spreadsheet', 'create_presentation', 'read_file', 'search_file']) {
        const event = ends.find(event => event.data.name === name);
        assert.ok(event && !event.data.error, name); assert.equal(event.data.executionTarget, 'desktop');
      }
      assert.ok(ends.some(event => event.data.name === 'search_file' && JSON.stringify(event.data.output).includes('12800')));
      const files = await db.rows('SELECT * FROM files WHERE task_id=$1', [result.id]);
      assert.equal(files.length, process.platform === 'win32' ? 4 : 3);
      assert.ok(files.every(file => file.path === '' && file.device_id === device.id));
      for (const file of files) assert.equal((await readFile(join(root, file.relative_path))).length, Number(file.size));
      assert.ok(!(await readdir(join(dir, 'cloud-data/workspaces', user.data.id, workspaceId))).some(name => /\.(docx|xlsx|pptx|pdf)$/.test(name)));
      const file = files.find(file => file.name.endsWith('.docx'));
      const preview = await api('GET', `/files/${file.id}/content`);
      assert.equal(preview.status, 200); assert.match(preview.data.content, /12800/);
    });
    await t.test('cloud Agent renders local pages, persists review metadata and sends images only to vision models', async () => {
      await writeFile(join(root, 'render-source.pdf'), pdfFixture('Real local rendering'));
      for (const vision of [false, true]) {
        renderRequests = [];
        assert.equal((await api('POST', '/models', { provider: 'openai-completions', model: 'fixture', baseUrl: process.env.AGENT_BASE_URL, apiKey: 'render-fixture-only', options: { vision } })).status, 201);
        // A prior run's output is deliberately removed only in this isolated test directory.
        await rm(join(root, 'review-export.pdf'), { force: true });
        const created = await api('POST', '/tasks', { prompt: '本机排版验收，渲染文档并返回实际页面', workspaceId });
        const result = await wait(async () => { const value = (await api('GET', '/tasks/' + created.data.id)).data; return !['queued', 'running'].includes(value.status) && value; });
        assert.equal(result.status, 'completed', JSON.stringify({ error: result.error, tools: result.events?.filter(e => e.type === 'tool_end') }));
        const review = result.events.find(e => e.type === 'artifact_review' && e.data.passed);
        assert.equal(review.data.executionTarget, 'desktop'); assert.equal(review.data.visualInput, vision); assert.deepEqual(review.data.renderedPages, [1]);
        assert.ok(review.data.files[0].id); assert.ok(!JSON.stringify(review.data).includes('base64'));
        assert.equal(renderRequests.some(body => JSON.stringify(body.messages).includes('data:image/')), vision);
        const files = await db.rows('SELECT * FROM files WHERE task_id=$1', [result.id]);
        assert.ok(files.every(file => file.device_id === device.id && file.path === ''));
        const png = files.find(file => file.name.endsWith('.png'));
        assert.equal((await readFile(join(root, png.relative_path))).subarray(1, 4).toString(), 'PNG');
      }
      await api('POST', '/models', { provider: 'openai-completions', model: 'fixture', baseUrl: process.env.AGENT_BASE_URL, apiKey: 'fixture-secret-never-sent-to-worker', options: { vision: false } });
    });
    await t.test('workbench runs code, OCR and document jobs locally; resumes receipts without rerunning effects', async () => {
      const capability = await api('GET', `/workspaces/${workspaceId}/capabilities`);
      assert.equal(capability.status, 200); assert.equal(capability.data.online, true);
      assert.equal(capability.data.office, !!process.env.ZELOS_TEST_OFFICE_ROOT);
      const filesService = app.get(FilesService), originalRegister = filesService.registerLocal;
      let failOnce = true;
      filesService.registerLocal = async function (context, info, ...rest) {
        if (info.name === '执行日志.txt' && failOnce) { failOnce = false; throw Error('fixture registration interruption'); }
        return originalRegister.call(this, context, info, ...rest);
      };
      const code = `require('fs').appendFileSync('job-once.txt', 'once\\n'); console.log('local-workbench-success');`;
      const created = await api('POST', '/jobs', { kind: 'code', request: { workspaceId, language: 'javascript', prompt: code, idempotencyKey: randomUUID() } });
      assert.equal(created.status, 201, JSON.stringify(created.data));
      const jobState = async id => (await api('GET', '/jobs')).data.find(job => job.id === id);
      try {
        const failed = await wait(async () => { const job = await jobState(created.data.id); return job?.status === 'failed' && job; });
        assert.equal(failed.retryMode, 'resume');
        assert.equal((await api('POST', `/jobs/${created.data.id}/retry`, {})).status, 201);
        const finished = await wait(async () => { const job = await jobState(created.data.id); return job?.status === 'completed' && job; });
        assert.match(finished.result.text, /local-workbench-success/);
        assert.equal(await readFile(join(root, 'job-once.txt'), 'utf8'), 'once\n');
        assert.ok(finished.result.files.every(file => file.device_id === device.id));
      } finally { filesService.registerLocal = originalRegister; }
      const canvas = createCanvas(1200, 220), ctx = canvas.getContext('2d');
      ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 1200, 220); ctx.fillStyle = 'black'; ctx.font = '60px Arial'; ctx.fillText('LOCAL WORKBENCH 7284', 35, 130);
      await writeFile(join(root, 'workbench-scan.png'), canvas.toBuffer('image/png'));
      const requests = [
        { kind: 'ocr', request: { workspaceId, inputPath: 'workbench-scan.png', language: 'eng' } },
        ...(process.platform === 'win32' ? [{ kind: 'pdf', request: { workspaceId, title: '本机工作台', prompt: '预算 7284' } }] : []),
        ...(process.env.ZELOS_TEST_OFFICE_ROOT ? [{ kind: 'convert', request: { workspaceId, inputPath: officeInputs.docx.path, format: 'pdf' } }] : []),
      ];
      for (const request of requests) {
        const response = await api('POST', '/jobs', request); assert.equal(response.status, 201, JSON.stringify(response.data));
        const job = await wait(async () => { const value = await jobState(response.data.id); return !['queued', 'running'].includes(value?.status) && value; });
        assert.equal(job.status, 'completed', JSON.stringify(job));
        if (request.kind === 'ocr') assert.match(job.result.text, /7284/);
        for (const file of job.result.files) {
          assert.equal(file.device_id, device.id); assert.equal(file.task_id, null);
          const stored = await db.one('SELECT path FROM files WHERE id=$1', [file.id]); assert.equal(stored.path, '');
          assert.equal((await readFile(join(root, file.relative_path))).length, Number(file.size));
        }
      }
      const wrongSpace = await api('POST', '/jobs', { kind: 'convert', request: { fileId: task.files[0].id, format: 'pdf' } });
      assert.equal(wrongSpace.status, 400);
      assert.equal((await api('POST', '/jobs', { kind: 'browser', request: { workspaceId, url: 'https://example.com' } })).status, 400);
      const badCode = await api('POST', '/jobs', { kind: 'code', request: { workspaceId, language: 'javascript', prompt: "process.exit(7)" } });
      const failedCode = await wait(async () => { const value = await jobState(badCode.data.id); return value?.status === 'failed' && value; });
      assert.equal(failedCode.retryMode, null);
      assert.equal((await api('POST', `/jobs/${failedCode.id}/retry`, {})).status, 409);
    });
    const skillFile = (path, text) => ({ path, data: Buffer.from(text).toString('base64') });
    const skillFiles = [skillFile('SKILL.md', '---\nname: local-review\ndescription: 本机技能验收\n---\nRead references/checks.md then run scripts/check.ps1 on Windows or scripts/check.sh on Unix. Local-skill-body-73.'), skillFile('references/checks.md', 'local-skill-reference-73'), skillFile('scripts/check.ps1', 'Write-Output local-skill-script-73'), skillFile('scripts/check.sh', 'echo local-skill-script-73')];
    let installed;
    await t.test('native skill slash command uses desktop locations and invokes actual local resources and script', async () => {
      installed = await api('POST', '/skill-packages', { name: 'local-review', files: skillFiles });
      assert.equal(installed.status, 201);
      const created = await api('POST', '/tasks', { prompt: '/skill:local-review 本机技能验收', workspaceId });
      const result = await wait(async () => { const value = (await api('GET', '/tasks/' + created.data.id)).data; return !['queued', 'running'].includes(value.status) && value; });
      assert.equal(result.status, 'completed', JSON.stringify({ error: result.error, events: result.events?.filter(e => e.type === 'tool_end') }));
      assert.match(JSON.stringify(skillRequests[0].messages), /Local-skill-body-73/);
      assert.ok(!JSON.stringify(skillRequests[0].messages).includes('cloud-data'), JSON.stringify(skillRequests[0].messages));
      const ready = result.events.find(event => event.type === 'skills_ready');
      assert.equal(ready.data.skills[0].checksum, installed.data.checksum);
      assert.match(await readFile(join(root, ready.data.skills[0].path), 'utf8'), /Local-skill-body-73/);
      for (const marker of ['local-skill-reference-73', 'local-skill-script-73']) assert.ok(result.events.some(event => event.type === 'tool_end' && !event.data.error && JSON.stringify(event.data.output).includes(marker)), marker);
    });
    await t.test('automatic catalog loading and streaming manual skill input keep the current version after update and disable', async () => {
      const manualFiles = [skillFile('SKILL.md', '---\nname: manual-review\ndescription: MANUAL_CATALOG_SECRET\ndisable-model-invocation: true\n---\nManual-original-84.')];
      const manual = await api('POST', '/skill-packages', { name: 'manual-review', files: manualFiles }); assert.equal(manual.status, 201);
      skillRequests = []; skillGate = new Promise(resolve => { releaseSkill = resolve; });
      const created = await api('POST', '/tasks', { prompt: '本机技能验收：根据可用技能检查资料', workspaceId });
      try {
        await wait(() => skillRequests.length);
        assert.ok(!JSON.stringify(skillRequests[0].messages.filter(m => m.role !== 'user')).includes('MANUAL_CATALOG_SECRET'));
        await api('POST', '/skill-packages', { name: 'manual-review', files: [skillFile('SKILL.md', Buffer.from(manualFiles[0].data, 'base64').toString().replace('Manual-original-84', 'Manual-updated-84'))] });
        await api('PATCH', '/skill-packages/' + manual.data.id, { enabled: false });
        for (const mode of ['steer', 'followUp']) {
          const queued = await api('POST', `/tasks/${created.data.id}/steer`, { prompt: '/skill:manual-review\n补充检查 ' + mode, mode, idempotencyKey: randomUUID() });
          assert.equal(queued.status, 201, JSON.stringify(queued.data));
        }
      } finally { releaseSkill(); skillGate = undefined; }
      const result = await wait(async () => { const value = (await api('GET', '/tasks/' + created.data.id)).data; return !['queued', 'running'].includes(value.status) && value; });
      assert.equal(result.status, 'completed', JSON.stringify({ error: result.error, tools: result.events?.filter(e => e.type === 'tool_end') }));
      const inputs = skillRequests.flatMap(body => body.messages.filter(m => m.role === 'user')).map(m => JSON.stringify(m.content));
      for (const mode of ['steer', 'followUp']) assert.ok(inputs.some(text => text.includes('Manual-original-84') && text.includes(mode)), mode);
      assert.ok(!inputs.some(text => text.includes('Manual-updated-84')));
      await api('PATCH', '/skill-packages/' + installed.data.id, { enabled: false });
      const { SkillPackagesService } = await import('../dist/skill-packages.js');
      assert.equal((await app.get(SkillPackagesService).forTask(user.data.id, join(dir, 'disabled-snapshot'), randomUUID())).skills.length, 0);
    });
    await t.test('revoked directory grants do not fall back to a cloud path', async () => {
      assert.equal((await api('POST', `/devices/${device.id}/workspaces/${workspaceId}/revoke`, {})).status, 201);
      await assert.rejects(devices.call(user.data.id, { id: randomUUID(), taskId: task.id, runId: 'revoked', workspaceId, tool: 'read', args: { path: 'proof.txt' } }), /撤销/);
      assert.equal(await readFile(join(root, 'proof.txt'), 'utf8'), 'desktop-final\n');
    });
  } finally {
    releaseSkill?.();
    if (worker) { const exit = new Promise(r => worker.once('exit', r)); if (worker.connected) worker.send({ type: 'shutdown' }); else worker.kill(); await exit; }
    await app.close(); await new Promise(r => model.close(r)); await rm(dir, { recursive: true, force: true });
  }
});
