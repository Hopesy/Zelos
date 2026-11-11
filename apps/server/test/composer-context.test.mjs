import test from 'node:test';
import storage from '../storage-layout.cjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, readdir } from 'node:fs/promises';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { readWorkspaceContext, searchWorkspaceContext } from '../dist/workspace-context.js';
import { workspacePath } from '../dist/workspace.js';
import { LocalExecutor } from '../dist/executor/local.js';
import { SessionManager } from '@earendil-works/pi-coding-agent';

test('context selection reads a stable version, skips links and dependencies, and reports partial results', async t => {
  const base = await mkdtemp(join(tmpdir(), 'zelos-context-unit-')), root = join(base, 'workspace'); await mkdir(root);
  let executor;
  t.after(async () => { await executor?.close(); const path = relative(tmpdir(), base); assert.ok(path.startsWith('zelos-context-unit-') && !isAbsolute(path)); await rm(base, { recursive: true, force: true }); });
  const guard = path => path === '.' ? Promise.resolve(root) : workspacePath(root, path), signal = new AbortController().signal;
  await mkdir(join(root, 'node_modules')); await writeFile(join(root, 'node_modules', 'secret.txt'), 'IGNORED');
  await mkdir(join(base, 'outside')); await writeFile(join(base, 'outside', 'secret.txt'), 'OUTSIDE');
  await symlink(join(base, 'outside'), join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  await writeFile(join(root, '说明 文档.txt'), 'SELECTED_BYTES');
  assert.deepEqual((await searchWorkspaceContext(guard, '文档', signal)).entries.map(entry => entry.path), ['说明 文档.txt']);
  assert.deepEqual((await searchWorkspaceContext(guard, 'secret', signal)).entries, []);
  assert.equal((await readWorkspaceContext(guard, '说明 文档.txt', signal)).bytes.toString(), 'SELECTED_BYTES');
  await assert.rejects(readWorkspaceContext(guard, '../outside/secret.txt', signal), /路径/);
  await assert.rejects(readWorkspaceContext(guard, 'linked/secret.txt', signal), /链接/);
  let count = 0;
  await assert.rejects(readWorkspaceContext(async path => { if (++count === 2) await writeFile(join(root, '说明 文档.txt'), 'CHANGED'); return guard(path); }, '说明 文档.txt', signal), /变化/);
  for (let index = 0; index < 42; index++) await writeFile(join(root, `match-${index}.txt`), 'x');
  const many = await searchWorkspaceContext(guard, 'match-', signal); assert.equal(many.entries.length, 40); assert.equal(many.truncated, true);
  await assert.rejects(searchWorkspaceContext(guard, '', AbortSignal.abort()), /abort/i);
  const grant = { id: randomUUID(), root, name: 'Unit' }; executor = new LocalExecutor(join(base, 'state'), [grant], async () => true);
  // Hold a real process to prove metadata selection does not queue behind shell execution.
  const call = (tool, args, id = randomUUID()) => ({ version: 2, id, taskId: randomUUID(), runId: randomUUID(), workspaceId: grant.id, tool, args, deadline: Date.now() + 15000 });
  const command = call(process.platform === 'win32' ? 'powershell' : 'bash', { command: process.platform === 'win32' ? 'Write-Output READY; Start-Sleep -Seconds 10' : 'echo READY; sleep 10' });
  let ready = false; const pending = executor.execute(command, () => { ready = true; });
  while (!ready) await delay(15);
  const search = call('workspace_context', { action: 'search', query: '文档' });
  const result = await Promise.race([executor.execute(search), delay(2000).then(() => { throw Error('Context lookup waited for the shell'); })]);
  assert.equal(result.status, 'completed'); assert.equal(result.result.entries[0].path, '说明 文档.txt'); executor.cancel(command.id); await pending;
  assert.ok(!(await readdir(join(base, 'state', 'receipts'))).includes(search.id + '.json'));
});

test('cloud and local context files use existing durable message attachments and account boundaries', { timeout: process.env.COMPOSER_CONTEXT_UI ? 300000 : 90000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-composer-context-')), requests = [], holds = []; let hold = false, worker, control;
  const model = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const payload=JSON.parse(raw), naming=JSON.stringify(payload.messages).includes('[ZELOS_SESSION_TITLE]');
    if(naming){res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(`data: ${JSON.stringify({id:randomUUID(),object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta:{role:'assistant',content:'资料识别与核对'},finish_reason:'stop'}],usage:{prompt_tokens:20,completion_tokens:8,total_tokens:28}})}\n\ndata: [DONE]\n\n`);return;}
    requests.push(payload);
    if (hold) { hold = false; const gate = Promise.withResolvers(); holds.push(gate); res.once('close', gate.resolve); await gate.promise; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta: { role: 'assistant', content: '已根据当前上下文完成回答。' }, finish_reason: 'stop' }], usage: { prompt_tokens: 70, completion_tokens: 20, total_tokens: 90 } })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => model.listen(0, '127.0.0.1', done));
  Object.assign(process.env, { DATA_DIR: join(directory, 'data'), DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'composer-context-fixture', AGENT_BASE_URL: `http://127.0.0.1:${model.address().port}/v1`, AGENT_HEADERS_JSON: '{}', PI_OFFLINE: '1' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { DeviceExecution } = await import('../dist/device-execution.js');
  const app = await createApp(true), server = app.getHttpAdapter().getInstance(), db = app.get(Database); let cookie;
  const api = async (method, path, payload, status = 200, auth = cookie) => {
    const response = await server.inject({ method, url: '/api' + path, payload, headers: auth ? { cookie: auth } : {} });
    assert.equal(response.statusCode, status, response.body); return { data: response.json(), cookie: response.headers['set-cookie']?.split(';')[0] };
  };
  const wait = async predicate => { for (let i = 0; i < 900; i++) { const result = await predicate(); if (result) return result; await delay(20); } throw Error('Timed out'); };
  const finished = id => wait(async () => { const row = await db.one('SELECT status FROM tasks WHERE id=$1', [id]); return !['running', 'queued'].includes(row.status); });
  try {
    const owner = await api('POST', '/auth/register', { email: 'composer@test.example', name: 'Composer', password: 'Composer-test-2026' }, 201); cookie = owner.cookie;
    const other = await api('POST', '/auth/register', { email: 'other-composer@test.example', name: 'Other', password: 'Composer-test-2026' }, 201, '');
    const workspace = (await api('POST', '/workspaces', { name: '输入区测试' }, 201)).data, root = storage.workspace(process.env.DATA_DIR, owner.data.id, workspace.id);
    await mkdir(join(root, 'docs'), { recursive: true }); await writeFile(join(root, 'docs', '说明 文档.txt'), 'CLOUD_SELECTED_VERSION');
    await mkdir(join(root, '.pi', 'prompts'), { recursive: true }); await writeFile(join(root, '.pi', 'prompts', 'review.md'), '---\ndescription: 检查指定文件\nargument-hint: <文件>\n---\nReview $1');
    await api('POST', '/skill-packages', { name: 'composer-skill', files: [{ path: 'SKILL.md', data: Buffer.from('---\nname: composer-skill\ndescription: 检查上下文技能\n---\nRead the selected context.').toString('base64') }] }, 201);
    const search = await api('GET', `/workspaces/${workspace.id}/context-files?q=${encodeURIComponent('文档')}`); assert.equal(search.data.entries[0].path, 'docs/说明 文档.txt');
    assert.doesNotMatch(JSON.stringify(search.data), /CLOUD_SELECTED_VERSION/);
    await api('GET', `/workspaces/${workspace.id}/context-files?q=`, undefined, 404, other.cookie);
    await api('POST', `/workspaces/${workspace.id}/context-files`, { path: '../outside' }, 400);
    const selected = (await api('POST', `/workspaces/${workspace.id}/context-files`, { path: 'docs/说明 文档.txt' }, 201)).data;
    await writeFile(join(root, 'docs', '说明 文档.txt'), 'CLOUD_NEW_VERSION');
    assert.equal(await readFile((await db.one('SELECT path FROM files WHERE id=$1', [selected.id])).path, 'utf8'), 'CLOUD_SELECTED_VERSION');
    const resourceChoices = [{ kind: 'skill', id: 'composer-skill', name: 'composer-skill' }];
    const task = (await api('POST', '/tasks', { prompt: 'Use the selected file', workspaceId: workspace.id, fileIds: [selected.id], resourceChoices }, 201)).data; await finished(task.id);
    const named=(await api('GET',`/tasks/${task.id}`)).data;
    assert.equal(named.title,'资料识别与核对');
    assert.ok(named.events.some(event=>event.type==='title'&&event.data.title===named.title));
    const nativeTitle=await db.one('SELECT session_path,title_source FROM tasks WHERE id=$1',[task.id]);
    assert.equal(nativeTitle.title_source,'generated');
    assert.equal(SessionManager.open(nativeTitle.session_path).getSessionName(),'资料识别与核对');
    assert.match(JSON.stringify(requests.at(-1).messages), /说明 文档.txt/);
    const requested = requests.at(-1).messages.filter(item => item.role === 'user' && !JSON.stringify(item.content).includes('[ZELOS_TASK_CHECKPOINT]') && JSON.stringify(item.content).includes('Use the selected file')).at(-1);
    assert.match(JSON.stringify(requested), /本次使用技能：composer-skill/);
    assert.equal((await db.one("SELECT content FROM messages WHERE task_id=$1 AND role='user' ORDER BY created LIMIT 1", [task.id])).content, 'Use the selected file');
    assert.ok((await api('GET', `/tasks/${task.id}`)).data.events.some(event => event.type === 'message_attachments' && event.data.files.some(file => file.id === selected.id)));
    await api('GET', `/tasks/${task.id}/context-files?q=`, undefined, 404, other.cookie);
    const resources = (await api('GET', `/workspaces/${workspace.id}/resources`)).data; assert.equal(resources.skills[0].name, 'composer-skill'); assert.equal(resources.skills[0].description, '检查上下文技能');
    assert.equal((await api('GET', `/tasks/${task.id}/resources`)).data.skills[0].description, '检查上下文技能');
    await app.listen(0, '127.0.0.1'); const devices = app.get(DeviceExecution), device = await devices.register(owner.data.id, { name: 'Composer desktop', platform: process.platform });
    const local = await devices.bind(owner.data.id, device.id, { id: randomUUID(), name: '本地输入区测试' }), localRoot = join(directory, 'local'); await mkdir(localRoot); await writeFile(join(localRoot, '本地资料.txt'), 'LOCAL_CONTENT_STAYS_LOCAL');
    worker = spawn(process.execPath, [fileURLToPath(new URL('../dist/executor/worker.js', import.meta.url))], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    worker.send({ type: 'start', settings: { origin: await app.getUrl(), token: device.token, stateDir: join(directory, 'state'), grants: [{ id: local.id, name: 'Local', root: localRoot }] } }); await wait(() => devices.online(device.id));
    assert.equal((await api('GET', `/workspaces/${local.id}/context-files?q=`)).data.entries[0].path, '本地资料.txt');
    const localFile = (await api('POST', `/workspaces/${local.id}/context-files`, { path: '本地资料.txt' }, 201)).data;
    assert.equal(localFile.device_id, device.id); assert.equal(localFile.task_id, null); assert.doesNotMatch(JSON.stringify(localFile), /LOCAL_CONTENT_STAYS_LOCAL/);
    const localTask = (await api('POST', '/tasks', { prompt: 'Use local context', workspaceId: local.id, fileIds: [localFile.id] }, 201)).data; await finished(localTask.id);
    assert.match(JSON.stringify(requests.at(-1).messages), /本地资料.txt/);
    const before = requests.length; hold = true; await api('POST', `/tasks/${localTask.id}/messages`, { prompt: 'Hold while attaching another file' }, 201); await wait(() => holds.length);
    const again = (await api('POST', `/tasks/${localTask.id}/context-files`, { path: '本地资料.txt' }, 201)).data;
    await api('POST', `/tasks/${localTask.id}/steer`, { prompt: 'QUEUED_CONTEXT', fileIds: [again.id], mode: 'followUp', idempotencyKey: randomUUID(), resourceChoices }, 201);
    holds.splice(0).forEach(gate => gate.resolve()); await finished(localTask.id);
    assert.ok(requests.length >= before + 2); assert.match(JSON.stringify(requests.at(-1).messages), /QUEUED_CONTEXT[\s\S]*本地资料.txt/);
    const queued = requests.at(-1).messages.filter(item => item.role === 'user' && !JSON.stringify(item.content).includes('[ZELOS_TASK_CHECKPOINT]') && JSON.stringify(item.content).includes('QUEUED_CONTEXT')).at(-1);
    assert.match(JSON.stringify(queued), /本次使用技能：composer-skill/);
    assert.ok(await db.one("SELECT id FROM messages WHERE task_id=$1 AND role='user' AND content=$2", [localTask.id, 'QUEUED_CONTEXT']));
    assert.equal(Number((await db.one("SELECT count(*) AS count FROM execution_calls WHERE digest IN (SELECT digest FROM execution_calls) AND task_id NOT IN (SELECT id FROM tasks)")).count), 0);
    await devices.revokeWorkspace(owner.data.id, device.id, local.id);
    const revoked = await server.inject({ method: 'GET', url: `/api/workspaces/${local.id}/context-files?q=`, headers: { cookie } }); assert.notEqual(revoked.statusCode, 200);
    if (process.env.COMPOSER_CONTEXT_UI === '1') {
      const origin = await app.getUrl(); let stop; const stopped = new Promise(done => stop = done);
      control = createServer(async (req, res) => {
        if (req.url === '/__fixture') { res.writeHead(302, { 'Set-Cookie': cookie + '; Path=/; HttpOnly; SameSite=Strict', location: origin + '/#/task/' + task.id }); res.end(); }
        else if (req.url === '/__stats') { const row = await db.one('SELECT thinking_level,status,agent_state FROM tasks WHERE id=$1', [task.id]); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ requests: requests.length, task: row, lastRequest: requests.at(-1), messages: (await db.rows('SELECT role,content FROM messages WHERE task_id=$1 ORDER BY created', [task.id])) })); }
        else if (req.url === '/__hold') { hold = true; res.end('ok'); }
        else if (req.url === '/__long') {
          const row = await db.one('SELECT session_path FROM tasks WHERE id=$1', [task.id]);
          const manager = SessionManager.open(row.session_path);
          for (let i = 0; i < 9; i++) {
            manager.appendMessage({ role: 'user', content: `HISTORY_${i} ` + 'u'.repeat(8000), timestamp: Date.now() });
            manager.appendMessage({ role: 'assistant', content: [{ type: 'text', text: `ANSWER_${i} ` + 'a'.repeat(8000) }], api: 'openai-completions', provider: 'zelos', model: 'fixture', stopReason: 'stop', timestamp: Date.now(), usage: { input: 28000, output: 100, cacheRead: 0, cacheWrite: 0, totalTokens: 28100, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
          }
          res.end('ok');
        }
        else if (req.url === '/__held') res.end(String(holds.length > 0));
        else if (req.url === '/__release') { holds.splice(0).forEach(gate => gate.resolve()); res.end('ok'); }
        else if (req.url === '/__stop') { res.end('ok'); stop(); }
        else { res.writeHead(404); res.end(); }
      });
      await new Promise(done => control.listen(0, '127.0.0.1', done)); const controlUrl = `http://127.0.0.1:${control.address().port}`;
      console.log(JSON.stringify({ origin, fixtureUrl: controlUrl + '/__fixture', controlUrl, taskId: task.id, workspaceId: workspace.id })); await stopped;
    }
  } finally {
    holds.splice(0).forEach(gate => gate.resolve());
    if (worker?.connected) { const exited = new Promise(done => worker.once('exit', done)); worker.send({ type: 'shutdown' }); await exited; }
    if (control) { control.closeAllConnections(); await new Promise(done => control.close(done)); }
    await app.close(); model.closeAllConnections(); await new Promise(done => model.close(done));
    const path = relative(resolve(tmpdir()), resolve(directory)); assert.ok(path.startsWith('zelos-composer-context-') && !isAbsolute(path) && !path.startsWith('..')); await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});
