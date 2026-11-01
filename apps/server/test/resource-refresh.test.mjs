import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { dialogueMessages } from './model-context.mjs';
import { builtinSkillNames } from '../dist/builtin-skills.js';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';
import { storage } from '../dist/storage.js';

test('resource refresh waits for responses, preserves queues, reloads actual resources, and recovers durably', { timeout: process.env.RESOURCE_REFRESH_UI ? 300000 : 180000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-resource-refresh-')), requests = [], holds = [];
  let holdNext = false, control, worker;
  const model = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw); if (answerTitleRequest(body, res)) return; requests.push(body);
    if (holdNext) { holdNext = false; const gate = Promise.withResolvers(); holds.push(gate); res.once('close', gate.resolve); await gate.promise; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta: { role: 'assistant', content: '已根据当前资源完成回答。' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => model.listen(0, '127.0.0.1', done));
  Object.assign(process.env, { DATA_DIR: join(directory, 'data'), DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true',
    AGENT_MODEL: 'fixture', AGENT_API_KEY: 'resource-refresh-fixture', AGENT_BASE_URL: `http://127.0.0.1:${model.address().port}/v1`, PI_OFFLINE: '1' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { FilesService } = await import('../dist/files.js'),
    { AgentResources } = await import('../dist/agent-resources.js'), { AgentResourceRefresh } = await import('../dist/agent-resource-refresh.js'), { TasksService } = await import('../dist/tasks.js'), { DeviceExecution } = await import('../dist/device-execution.js');
  let app = await createApp(true), server = app.getHttpAdapter().getInstance(), db = app.get(Database), cookie;
  const api = async (method, path, payload, expected = 200, auth = cookie) => {
    const response = await server.inject({ method, url: '/api' + path, payload, headers: auth ? { cookie: auth } : {} });
    assert.equal(response.statusCode, expected, response.body); return { data: response.json(), cookie: response.headers['set-cookie']?.split(';')[0] };
  };
  const wait = async predicate => { for (let i = 0; i < 1000; i++) { const value = await predicate(); if (value) return value; await delay(20); } throw Error('Timed out'); };
  const finished = id => wait(async () => { const row = (await api('GET', '/tasks/' + id)).data; return !['running', 'queued'].includes(row.status) && row; });
  const status = async id => (await api('GET', `/tasks/${id}/resources/status`)).data;
  const refreshed = id => wait(async () => { const row = await status(id); return !['pending', 'running', 'cancelling'].includes(row.operation?.status) && row; });
  const refresh = async (id, key = randomUUID()) => (await api('POST', `/tasks/${id}/resources/refresh`, { idempotencyKey: key }, 201)).data;
  const follow = async (id, prompt = '继续检查') => { await api('POST', `/tasks/${id}/messages`, { prompt }, 201); return finished(id); };
  let owner, other, workspace, root, task, skill;
  const install = async version => (await api('POST', '/skill-packages', { name: 'refresh-skill', files: [{ path: 'SKILL.md', data: Buffer.from(`---\nname: refresh-skill\ndescription: RESOURCE_SKILL_${version}\n---\nRESOURCE_SKILL_BODY_${version}`).toString('base64') }] }, 201)).data;
  const writeResources = async (path, version) => {
    await mkdir(join(path, '.pi', 'prompts'), { recursive: true });
    await writeFile(join(path, 'AGENTS.md'), 'RESOURCE_RULE_' + version);
    await writeFile(join(path, '.pi', 'SYSTEM.md'), 'RESOURCE_SYSTEM_' + version);
    await writeFile(join(path, '.pi', 'APPEND_SYSTEM.md'), 'RESOURCE_APPEND_' + version);
    await writeFile(join(path, '.pi', 'prompts', 'review.md'), `---\ndescription: 资源检查 ${version}\n---\nRESOURCE_TEMPLATE_${version} $1`);
    await mkdir(join(path, '.agents', 'skills', 'auto-refresh'), { recursive: true });
    await writeFile(join(path, '.agents', 'skills', 'auto-refresh', 'SKILL.md'), `---\nname: auto-refresh\ndescription: AUTO_DISCOVERY_${version}\n---\nAUTO_SKILL_BODY_${version}\nRead reference.txt relative to this skill.`);
    await writeFile(join(path, '.agents', 'skills', 'auto-refresh', 'reference.txt'), `AUTO_REFERENCE_${version}`);
    await mkdir(join(path, '.zelos-resources', 'skills', 'configured-refresh'), { recursive: true });
    await writeFile(join(path, '.zelos-resources', 'skills', 'configured-refresh', 'SKILL.md'), `---\nname: configured-refresh\ndescription: CONFIGURED_SKILL_${version}\n---\nCONFIGURED_BODY_${version}`);
    await mkdir(join(path, '.zelos-resources', 'prompts', 'deep'), { recursive: true });
    await writeFile(join(path, '.zelos-resources', 'prompts', 'deep', 'configured.md'), `CONFIGURED_PROMPT_${version} $1`);
    await mkdir(join(path, '.pi', 'skills', 'disabled-refresh'), { recursive: true });
    await writeFile(join(path, '.pi', 'skills', 'disabled-refresh', 'SKILL.md'), '---\nname: disabled-refresh\ndescription: DISABLED_RESOURCE\n---\nDISABLED_BODY');
    await writeFile(join(path, '.pi', 'settings.json'), JSON.stringify({ skills: ['../.zelos-resources/skills', '!disabled-refresh'], prompts: ['../.zelos-resources/prompts'] }));
  };
  const disableConfigured = async path => {
    const file = join(path, '.pi', 'settings.json'), value = JSON.parse(await readFile(file, 'utf8'));
    value.skills.push('-../.zelos-resources/skills/configured-refresh'); value.prompts.push('-../.zelos-resources/prompts/deep/configured.md');
    await writeFile(file, JSON.stringify(value));
  };
  try {
    const registered = await api('POST', '/auth/register', { email: 'refresh@test.example', password: 'Refresh-test-2026', name: '资源刷新' }, 201); owner = registered.data; cookie = registered.cookie;
    other = await api('POST', '/auth/register', { email: 'refresh-other@test.example', password: 'Refresh-test-2026', name: '其他账号' }, 201, '');
    workspace = (await api('POST', '/workspaces', { name: '资源刷新测试' }, 201)).data;
    root = storage.workspace(process.env.DATA_DIR, owner.id, workspace.id); await writeResources(root, 'ONE'); skill = await install('ONE');
    task = (await api('POST', '/tasks', { prompt: '/review initial', workspaceId: workspace.id }, 201)).data; await finished(task.id);
    await t.test('idle refresh is owner-only, idempotent, replaces metadata without calling the model or altering the transcript', async () => {
      const before = await status(task.id), count = requests.length, row = await db.one('SELECT session_path FROM tasks WHERE id=$1', [task.id]), transcript = await readFile(row.session_path, 'utf8');
      await writeResources(root, 'TWO'); skill = await install('TWO'); const key = randomUUID();
      await api('POST', `/tasks/${task.id}/resources/refresh`, { idempotencyKey: key }, 404, other.cookie);
      await api('GET', `/tasks/${task.id}/resources/status`, undefined, 404, other.cookie);
      const accepted = await refresh(task.id, key); assert.equal(accepted.operation.status, 'pending');
      assert.equal((await refresh(task.id, key)).duplicate, true);
      const next = await refreshed(task.id); assert.equal(next.operation.status, 'completed'); assert.equal(next.operation.changed, true);
      assert.notEqual(next.resources.version, before.resources.version); assert.notEqual(next.resources.skillVersion, before.resources.skillVersion);
      assert.ok(next.resources.skills.some(item => item.name === 'refresh-skill')); assert.equal(requests.length, count); assert.equal(await readFile(row.session_path, 'utf8'), transcript);
      assert.equal(next.resources.skills.find(item => item.name === 'auto-refresh').source, 'project');
      const discovered = (await api('GET', `/workspaces/${workspace.id}/resources`)).data;
      assert.ok(discovered.skills.some(item => item.name === 'auto-refresh'));
      assert.ok(discovered.skills.some(item => item.name === 'configured-refresh'));
      assert.ok(!discovered.skills.some(item => item.name === 'disabled-refresh'));
      assert.equal((await refresh(task.id, key)).operation.status, 'completed');
      await follow(task.id, '/review new'); const messages = JSON.stringify(requests.at(-1).messages);
      assert.match(messages, /RESOURCE_RULE_TWO/); assert.match(messages, /RESOURCE_TEMPLATE_TWO new/); assert.match(messages, /RESOURCE_SKILL_TWO/);
      assert.match(messages, /RESOURCE_SYSTEM_TWO/); assert.match(messages, /RESOURCE_APPEND_TWO/); assert.match(messages, /finish_task/);
      assert.doesNotMatch(messages, /你是 Zelos，帮助用户完成工作/);
      assert.equal(next.resources.systemFiles.length, 2); assert.doesNotMatch(JSON.stringify(next.resources), /RESOURCE_SYSTEM_TWO|RESOURCE_APPEND_TWO/);
      await follow(task.id, '/skill:auto-refresh explicit invocation');
      assert.match(JSON.stringify(requests.at(-1).messages), /AUTO_SKILL_BODY_TWO/);
      const expanded = dialogueMessages(requests.at(-1).messages).filter(message => message.role === 'user').at(-1);
      assert.match(JSON.stringify(expanded), /<skill name=/); assert.ok(!JSON.stringify(expanded).includes('/skill:auto-refresh explicit invocation'));
    });
    await t.test('an active response keeps its snapshot; refresh and supplemental attachments survive together', async () => {
      const count = requests.length; holdNext = true; await api('POST', `/tasks/${task.id}/messages`, { prompt: 'wait for refresh' }, 201); await wait(() => holds.length);
      await writeResources(root, 'THREE'); skill = await install('THREE');
      const accepted = await refresh(task.id), again = await refresh(task.id); assert.equal(again.operation.id, accepted.operation.id);
      await app.get(AgentResourceRefresh).tick(); assert.equal((await status(task.id)).operation.status, 'pending');
      const file = await app.get(FilesService).put(owner.id, 'supplement.txt', Buffer.from('REFRESH_ATTACHED_DOCUMENT'));
      const key = randomUUID(); await api('POST', `/tasks/${task.id}/steer`, { idempotencyKey: key, prompt: 'REFRESH_SUPPLEMENT', mode: 'followUp', fileIds: [file.id] }, 201);
      holds.shift().resolve(); const done = await finished(task.id); assert.equal(done.status, 'completed');
      assert.equal((await refreshed(task.id)).operation.status, 'completed');
      assert.ok(requests.length >= count + 2);
      assert.doesNotMatch(JSON.stringify(requests.slice(count).map(value => value.messages)), /RESOURCE_RULE_THREE/);
      assert.doesNotMatch(JSON.stringify(requests.slice(count).map(value => value.messages)), /RESOURCE_SYSTEM_THREE|RESOURCE_APPEND_THREE/);
      const supplements = requests.at(-1).messages.filter(message => message.role === 'user')
        .map(message => typeof message.content === 'string' ? message.content : message.content.filter(part => part.type === 'text').map(part => part.text).join('\n'))
        .filter(text => text.startsWith('REFRESH_SUPPLEMENT'));
      assert.equal(supplements.length, 1, 'The queued message is delivered once with its document path');
      const attachments = supplements[0].split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
      assert.equal(attachments.length, 1, 'The model receives one structured attachment');
      const attachment = attachments[0];
      assert.deepEqual(attachment, { path: `input/${file.id.slice(0, 8)}-supplement.txt`, fileId: file.id, name: 'supplement.txt', bytes: Buffer.byteLength('REFRESH_ATTACHED_DOCUMENT') });
      assert.equal(await readFile(join(root, attachment.path), 'utf8'), 'REFRESH_ATTACHED_DOCUMENT');
      assert.equal(done.events.filter(event => event.type === 'input_delivered' && event.data.key === key).length, 1);
      await follow(task.id, '/review after-refresh'); assert.match(JSON.stringify(requests.at(-1).messages), /RESOURCE_RULE_THREE/);
      assert.match(JSON.stringify(requests.at(-1).messages), /RESOURCE_SYSTEM_THREE/); assert.match(JSON.stringify(requests.at(-1).messages), /RESOURCE_APPEND_THREE/);
    });
    await t.test('pending maintenance runs before another queued conversation in the same workspace', async () => {
      const tasks = app.get(TasksService), maintenance = app.get(AgentResourceRefresh);
      clearInterval(tasks.timer); clearInterval(maintenance.timer); await tasks.tick(); await maintenance.tick();
      try {
        const count = requests.length; await refresh(task.id);
        const peer = (await api('POST', '/tasks', { prompt: 'queued workspace peer', workspaceId: workspace.id }, 201)).data;
        await tasks.tick();
        assert.equal((await api('GET', '/tasks/' + peer.id)).data.status, 'queued'); assert.equal(requests.length, count);
        await maintenance.tick(); assert.equal((await status(task.id)).operation.status, 'completed');
        await tasks.tick(); assert.equal((await finished(peer.id)).status, 'completed');
      } finally {
        tasks.timer = setInterval(() => void tasks.tick(), 300); tasks.timer.unref();
        maintenance.timer = setInterval(() => void maintenance.tick(), 300); maintenance.timer.unref();
      }
    });
    await t.test('pending refresh can be cancelled; malformed files fail without replacing the last snapshot and can be retried', async () => {
      holdNext = true; await api('POST', `/tasks/${task.id}/messages`, { prompt: 'cancel refresh fixture' }, 201); await wait(() => holds.length);
      const request = await refresh(task.id); await api('POST', `/tasks/${task.id}/resources/cancel`, { id: request.operation.id }, 201);
      assert.equal((await status(task.id)).operation.status, 'cancelled'); holds.shift().resolve(); await finished(task.id);
      const previous = (await status(task.id)).resources.version;
      await writeFile(join(root, 'AGENTS.md'), Buffer.from([0xff, 0xfe, 0x00])); await refresh(task.id);
      const failed = await refreshed(task.id); assert.equal(failed.operation.status, 'failed'); assert.match(failed.operation.error, /UTF-8/); assert.equal(failed.resources.version, previous);
      assert.equal(failed.operation.error.match(/UTF-8/g).length, 1, 'Case aliases do not repeat a single file error');
      await writeResources(root, 'FOUR'); await refresh(task.id); assert.equal((await refreshed(task.id)).operation.status, 'completed');
    });
    await t.test('an applying refresh serializes session changes and supports cancellation without overwriting metadata', async () => {
      const resources = app.get(AgentResources), prepare = resources.prepare.bind(resources), gate = Promise.withResolvers(); let reached = false;
      resources.prepare = async (...args) => { reached = true; await Promise.race([gate.promise, new Promise(done => args[2].addEventListener('abort', done, { once: true }))]); args[2].throwIfAborted(); return prepare(...args); };
      try {
        const before = (await status(task.id)).resources.version, request = await refresh(task.id); await wait(() => reached);
        await api('POST', `/tasks/${task.id}/messages`, { prompt: 'must wait for refresh' }, 409);
        await api('PATCH', `/tasks/${task.id}/thinking`, { thinkingLevel: 'low' }, 409);
        await api('POST', `/tasks/${task.id}/resources/cancel`, { id: request.operation.id }, 201);
        const cancelled = await refreshed(task.id); assert.equal(cancelled.operation.status, 'cancelled'); assert.equal(cancelled.resources.version, before);
      } finally { gate.resolve(); resources.prepare = prepare; }
    });
    await t.test('a refresh requested during a response survives an application restart', async () => {
      holdNext = true; await api('POST', `/tasks/${task.id}/messages`, { prompt: 'restart pending refresh' }, 201); await wait(() => holds.length);
      await writeResources(root, 'RESTART'); const accepted = await refresh(task.id);
      await app.close(); holds.splice(0).forEach(gate => gate.resolve());
      app = await createApp(true); server = app.getHttpAdapter().getInstance(); db = app.get(Database);
      const next = await refreshed(task.id); assert.equal(next.operation.id, accepted.operation.id); assert.equal(next.operation.status, 'completed');
      await follow(task.id, '/review restarted'); assert.match(JSON.stringify(requests.at(-1).messages), /RESOURCE_RULE_RESTART/);
      const previous = (await status(task.id)).resources.version;
      await app.close();
      // Persist the point at which a process could be killed, then exercise
      // startup recovery without rerunning a partially applied operation.
      app = await createApp(true); server = app.getHttpAdapter().getInstance(); db = app.get(Database);
      await db.query('UPDATE tasks SET resource_refresh=$2 WHERE id=$1', [task.id, JSON.stringify({ id: randomUUID(), status: 'running', requestedAt: new Date().toISOString() })]);
      await app.close(); app = await createApp(true); server = app.getHttpAdapter().getInstance(); db = app.get(Database);
      assert.equal((await status(task.id)).operation.status, 'interrupted'); assert.equal((await status(task.id)).resources.version, previous);
      await refresh(task.id); assert.equal((await refreshed(task.id)).operation.status, 'completed');
    });
    await t.test('settings refresh removes and restores configured commands, rejects malformed settings, and changes actual Pi input', async () => {
      const file = join(root, '.pi', 'settings.json'), original = await readFile(file, 'utf8');
      const before = (await status(task.id)).resources.version;
      await disableConfigured(root); await refresh(task.id);
      let next = await refreshed(task.id); assert.equal(next.operation.status, 'completed'); assert.notEqual(next.resources.version, before);
      assert.ok(!next.resources.skills.some(item => item.name === 'configured-refresh')); assert.ok(!next.resources.prompts.some(item => item.name === 'configured'));
      const preview = (await api('GET', `/workspaces/${workspace.id}/resources`)).data;
      assert.ok(!preview.skills.some(item => item.name === 'configured-refresh'));
      await follow(task.id, 'check disabled configured skill');
      assert.doesNotMatch(JSON.stringify(requests.at(-1).messages.filter(item => ['system', 'developer'].includes(item.role))), /configured-refresh|DISABLED_RESOURCE/);
      const disabledVersion = next.resources.version;
      await writeFile(file, '{"skills": false}'); await refresh(task.id); next = await refreshed(task.id);
      assert.equal(next.operation.status, 'failed'); assert.equal(next.resources.version, disabledVersion); assert.match(next.operation.error, /settings\.json/);
      await writeFile(file, original); await refresh(task.id); next = await refreshed(task.id); assert.equal(next.operation.status, 'completed');
      assert.ok(next.resources.skills.some(item => item.name === 'configured-refresh'));
      await follow(task.id, '/configured "two words"'); assert.match(JSON.stringify(dialogueMessages(requests.at(-1).messages).at(-1)), /CONFIGURED_PROMPT_RESTART two words/);
      await follow(task.id, '/skill:configured-refresh'); assert.match(JSON.stringify(dialogueMessages(requests.at(-1).messages).at(-1)), /CONFIGURED_BODY_RESTART/);
    });
    await t.test('unchanged refresh is reported accurately; removed skills disappear from the next model context', async () => {
      await refresh(task.id); assert.equal((await refreshed(task.id)).operation.changed, false);
      await api('DELETE', '/skills/' + skill.id, undefined, 200);
      const autoRoot = join(root, '.agents', 'skills', 'auto-refresh');
      assert.ok(resolve(autoRoot).startsWith(resolve(directory) + '\\') || resolve(autoRoot).startsWith(resolve(directory) + '/'));
      await rm(autoRoot, { recursive: true });
      await writeFile(join(root, '.pi', 'settings.json'), JSON.stringify({ skills: ['!*'], prompts: ['../.zelos-resources/prompts'] })); await refresh(task.id);
      const next = await refreshed(task.id); assert.equal(next.operation.changed, true);
      assert.deepEqual(next.resources.skills.map(item => item.name).sort(), [...builtinSkillNames].sort());
      assert.ok(next.resources.skills.every(item => item.source === 'builtin' && item.native === true));
      await follow(task.id, 'check removed skill');
      assert.doesNotMatch(JSON.stringify(requests.at(-1).messages.filter(message => ['system', 'developer'].includes(message.role))), /refresh-skill/);
      skill = await install('RESTORED');
    });
    await t.test('desktop refresh reads the granted directory, installs a new immutable skill snapshot, and resumes with its new body', async () => {
      await app.listen(0, '127.0.0.1'); const devices = app.get(DeviceExecution), device = await devices.register(owner.id, { name: 'Refresh desktop', platform: process.platform });
      const local = await devices.bind(owner.id, device.id, { id: randomUUID(), name: '本地资源' }), localRoot = join(directory, 'desktop-workspace'); await writeResources(localRoot, 'LOCAL_ONE');
      const userHome = join(directory, 'desktop-home'); await mkdir(join(userHome, 'prompts'), { recursive: true });
      await writeFile(join(userHome, 'prompts', 'review.md'), 'PERSONAL_TEMPLATE $1');
      await writeFile(join(userHome, 'prompts', 'personal.md'), 'PERSONAL_ONLY_TEMPLATE $1');
      await writeFile(join(userHome, 'SYSTEM.md'), 'PERSONAL_SYSTEM'); await writeFile(join(userHome, 'APPEND_SYSTEM.md'), 'PERSONAL_APPEND');
      worker = spawn(process.execPath, [fileURLToPath(new URL('../dist/executor/worker.js', import.meta.url))], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      worker.send({ type: 'start', settings: { origin: await app.getUrl(), token: device.token, stateDir: join(directory, 'desktop-state'), userHome, userAgentsHome: join(directory, '.agents'), grants: [{ id: local.id, name: 'Refresh', root: localRoot }] } }); await wait(() => devices.online(device.id));
      const localTask = (await api('POST', '/tasks', { prompt: '/skill:refresh-skill', workspaceId: local.id }, 201)).data; await finished(localTask.id);
      await writeResources(localRoot, 'LOCAL_TWO'); skill = await install('LOCAL_TWO'); await refresh(localTask.id);
      const next = await refreshed(localTask.id); assert.equal(next.operation.status, 'completed', next.operation.error); assert.equal(next.resources.target, 'desktop');
      assert.ok(next.resources.diagnostics.some(item => item.severity === 'warning' && item.path === '.pi/prompts/review.md'), 'A template collision must not fail strict refresh');
      await follow(localTask.id, '/skill:refresh-skill'); const messages = JSON.stringify(requests.at(-1).messages);
      assert.match(messages, /RESOURCE_RULE_LOCAL_TWO/); assert.match(messages, /RESOURCE_SKILL_BODY_LOCAL_TWO/);
      assert.match(messages, /RESOURCE_SYSTEM_LOCAL_TWO/); assert.match(messages, /RESOURCE_APPEND_LOCAL_TWO/); assert.match(messages, /本机工作空间/);
      assert.doesNotMatch(messages, /PERSONAL_SYSTEM|PERSONAL_APPEND/);
      assert.doesNotMatch(messages, /RESOURCE_RULE_RESTART/);
      await follow(localTask.id, '/skill:auto-refresh local invocation');
      assert.match(JSON.stringify(requests.at(-1).messages), /AUTO_SKILL_BODY_LOCAL_TWO/);
      assert.match(JSON.stringify(requests.at(-1).messages).replaceAll('\\\\', '/'), /desktop-state\/projects\/[a-f0-9]{64}\/skills\//);
      await follow(localTask.id, '/review project'); assert.match(JSON.stringify(requests.at(-1).messages), /PERSONAL_TEMPLATE project/);
      await follow(localTask.id, '/personal personal'); assert.match(JSON.stringify(requests.at(-1).messages), /PERSONAL_ONLY_TEMPLATE personal/);
      await follow(localTask.id, '/configured "local words"'); assert.match(JSON.stringify(dialogueMessages(requests.at(-1).messages).at(-1)), /CONFIGURED_PROMPT_LOCAL_TWO local words/);
      await follow(localTask.id, '/skill:configured-refresh'); assert.match(JSON.stringify(dialogueMessages(requests.at(-1).messages).at(-1)), /CONFIGURED_BODY_LOCAL_TWO/);
      const prior = (await status(localTask.id)).resources.version;
      await writeFile(join(localRoot, '.pi', 'SYSTEM.md'), Buffer.from([0xff, 0xfe])); await refresh(localTask.id);
      const invalid = await refreshed(localTask.id); assert.equal(invalid.operation.status, 'failed'); assert.equal(invalid.resources.version, prior);
      assert.match(invalid.operation.error, /SYSTEM.md/);
      await writeResources(localRoot, 'LOCAL_THREE'); await refresh(localTask.id); assert.equal((await refreshed(localTask.id)).operation.status, 'completed');
      await devices.revokeWorkspace(owner.id, device.id, local.id); await refresh(localTask.id);
      assert.equal((await refreshed(localTask.id)).operation.status, 'failed');
    });
    if (process.env.RESOURCE_REFRESH_UI === '1') {
      const origin = await app.getUrl(); let stop; const stopped = new Promise(done => stop = done);
      control = createServer(async (req, res) => {
        if (req.url === '/__fixture') { res.writeHead(302, { 'Set-Cookie': cookie + '; Path=/; HttpOnly; SameSite=Strict', location: origin + '/#/task/' + task.id }); res.end(); }
        else if (req.url === '/__hold') { holdNext = true; res.end('ok'); }
        else if (req.url === '/__held') { res.end(String(holds.length > 0 && !holdNext)); }
        else if (req.url === '/__release') { holds.splice(0).forEach(gate => gate.resolve()); res.end('ok'); }
        else if (req.url === '/__change') { await writeResources(root, 'UI'); await writeFile(join(root, '.pi', 'prompts', 'latest.md'), 'Latest template'); res.end('ok'); }
        else if (req.url === '/__break') { await writeFile(join(root, 'AGENTS.md'), Buffer.from([0xff, 0xfe])); res.end('ok'); }
        else if (req.url === '/__disable-configured') { await disableConfigured(root); res.end('ok'); }
        else if (req.url === '/__break-settings') { await writeFile(join(root, '.pi', 'settings.json'), '{"skills": false}'); res.end('ok'); }
        else if (req.url === '/__stop') { res.end('ok'); stop(); }
        else { res.writeHead(404); res.end(); }
      });
      await new Promise(done => control.listen(0, '127.0.0.1', done)); const controlUrl = `http://127.0.0.1:${control.address().port}`;
      console.log(JSON.stringify({ origin, fixtureUrl: controlUrl + '/__fixture', controlUrl, taskId: task.id })); await stopped;
    }
  } finally {
    holds.splice(0).forEach(gate => gate.resolve());
    if (worker?.connected) { const exited = new Promise(done => worker.once('exit', done)); worker.send({ type: 'shutdown' }); await exited; }
    if (control) { control.closeAllConnections(); await new Promise(done => control.close(done)); }
    await app.close(); model.closeAllConnections(); await new Promise(done => model.close(done));
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-resource-refresh-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});
