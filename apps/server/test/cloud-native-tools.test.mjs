import test from 'node:test';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

process.env.PI_OFFLINE = '1';
const toolsDir = fileURLToPath(new URL('../../desktop/.stage/service/executor-tools', import.meta.url));
if (process.platform === 'win32' && await access(join(toolsDir, 'bin/fd.exe')).then(() => true, () => false)) process.env.PI_CODING_AGENT_DIR = toolsDir;
const { CloudFileTools } = await import('../dist/cloud-file-tools.js');
const { cloudShellTool } = await import('../dist/cloud-shell-tool.js');
const text = result => result.content.filter(part => part.type === 'text').map(part => part.text).join('\n');
async function cleanup(directory) {
  const inside = relative(resolve(tmpdir()), resolve(directory));
  assert.ok(inside.startsWith('zelos-cloud-native-') && !inside.startsWith('..') && !isAbsolute(inside));
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

test('cloud search uses real fd/rg and matches local Pi globs, ignores, context and limits', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-cloud-native-'));
  const root = join(directory, 'workspace'); await mkdir(join(root, 'src/nested'), { recursive: true }); await mkdir(join(root, '.git'));
  await writeFile(join(root, '.gitignore'), 'ignored.ts\n');
  await writeFile(join(root, 'ignored.ts'), 'needle');
  await writeFile(join(root, 'src/中文.spec.ts'), 'before\nneedle\nafter\nneedle second');
  await writeFile(join(root, 'src/nested/child.spec.ts'), 'needle nested');
  await mkdir(join(directory, 'outside')); await writeFile(join(directory, 'outside/private.spec.ts'), 'needle private');
  await symlink(join(directory, 'outside'), join(root, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
  const service = new CloudFileTools(), taskId = randomUUID();
  const host = { root, taskId, runId: 'search', save: async () => { throw Error('search must not create artifacts'); }, emit: async () => {} };
  const cloud = (name, args) => service.create(host).find(tool => tool.name === name).execute(randomUUID(), args, undefined, undefined, { cwd: root });
  const { LocalExecutor } = await import('../dist/executor/local.js');
  const grant = { id: randomUUID(), root, name: 'Search' }, local = new LocalExecutor(join(directory, 'state'), [grant], async () => false);
  t.after(async () => { await local.close(); await cleanup(directory); });
  for (const [tool, args] of [
    ['find', { pattern: 'src/**/*.spec.ts' }], ['find', { pattern: '*.spec.ts', limit: 1 }],
    ['grep', { path:'src/中文.spec.ts',pattern: 'needle', context: 1 }], ['grep', { path:'src/中文.spec.ts',pattern: 'NEEDLE', ignoreCase: true, glob: '*.spec.ts', limit: 1 }],
  ]) {
    const native = await local.execute({ version: 1, id: randomUUID(), taskId, runId: 'search', workspaceId: grant.id, tool, args, deadline: Date.now() + 20000 });
    assert.equal(native.error, undefined, native.error?.message);
    const result = await cloud(tool, args); assert.deepEqual(result, native.result);
    assert.doesNotMatch(text(result), /ignored\.ts|private\.spec/);
  }
  assert.match(text(await cloud('grep', { path: '/work/src', pattern: 'needle', context: 1 })), /中文\.spec\.ts:2: needle/);
  for (const name of ['find', 'grep']) for (const path of ['../outside', '/work/../outside', 'escape', join(directory, 'outside')])
    await assert.rejects(cloud(name, { path, pattern: 'needle' }));
  // Search context is not a full-file read and cannot authorize a later overwrite.
  await assert.rejects(cloud('edit', { path: 'src/中文.spec.ts', oldText: 'needle', newText: 'changed' }), /尚未读取/);
});

test('real Pi and Docker share files, Bash, search, preview inputs and task-private full logs', { skip: !process.env.CLOUD_NATIVE_DOCKER, timeout: 240000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-cloud-native-'));
  Object.assign(process.env, { DATA_DIR: join(directory, 'data'), DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'fixture-provider-secret', AGENT_HEADERS_JSON: '{}', AGENT_CONCURRENCY: '1', SANDBOX_IMAGE: process.env.CLOUD_NATIVE_DOCKER, ENCRYPTION_KEY: Buffer.alloc(32, 8).toString('base64') });
  let step = 0, mode = 'normal'; const requests = [];
  const script = [
    ['write', { path: '/work/src/proof.txt', content: 'native file 中文🙂' }],
    ['find', { pattern: 'src/**/*.txt' }], ['grep', { pattern: 'native file', path: '/work/src' }],
    ['bash', { command: 'values=("native" "Bash"); [[ "$(cat src/proof.txt)" == "native file 中文🙂" ]] && printf "%s %s 中文🙂" "${values[@]}" > result.txt && pwd' }],
    ['read', { path: '/work/result.txt' }], ['publish_file', { path: 'result.txt' }],
    ['finish_task', { outcome: 'completed', summary: '原生工具已核对', checks: [{ label: 'read', passed: true, evidence: 'Bash 生成的文件由 read 回读并登记' }] }], null,
  ];
  const model = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk; const payload=JSON.parse(raw);if(answerTitleRequest(payload,res))return;requests.push(payload);
    const [name, args] = mode === 'publish-failure' ? ['publish_file', { path: 'result.txt' }] : mode === 'failure' ? ['bash', { command: 'echo effect >> only-once.txt; printf "failure-output-%.0s" {1..2000}; sleep 60' }] : script[step] || []; step++;
    const delta = name ? { role: 'assistant', tool_calls: [{ index: 0, id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }] } : { role: 'assistant', content: '已完成文件操作与核验。' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: name ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => model.listen(0, '127.0.0.1', done)); process.env.AGENT_BASE_URL = `http://127.0.0.1:${model.address().port}/v1`;
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { CommandLogs } = await import('../dist/command-logs.js'),
    { WorkspacesService } = await import('../dist/workspaces.js'), { AgentExecution } = await import('../dist/agent-execution.js'), { FilesService } = await import('../dist/files.js'), { taskWorkspaceRoot } = await import('../dist/workspace-catalog.js');
  let app;
  try {
    app = await createApp(true); const server = app.getHttpAdapter().getInstance(), db = app.get(Database); let cookie = '';
    const api = async (method, path, payload) => { const response = await server.inject({ method, url: '/api' + path, payload, headers: cookie ? { cookie } : {} }); assert.ok(response.statusCode < 300, response.body.slice(0, 1000)); if (response.cookies.length) cookie = response.cookies.map(c => c.name + '=' + c.value).join('; '); return response; };
    const owner = (await api('POST', '/auth/register', { email: 'native-tools@test.example', password: randomUUID(), name: '原生工具' })).json();
    const wait = async id => { for (let i = 0; i < 2000; i++) { const value = (await api('GET', '/tasks/' + id)).json(); if (!['queued', 'running'].includes(value.status)) return value; await delay(30); } throw Error('task timeout'); };
    const task = (await api('POST', '/tasks', { prompt: '测试搜索、Bash 和统一文件目录', permissionMode: 'full' })).json(), done = await wait(task.id);
    assert.equal(done.status, 'completed', done.error); assert.equal(step, 8);
    const scope = { ...done, owner_id: owner.id }, root = taskWorkspaceRoot(process.env.DATA_DIR, scope);
    assert.equal(await readFile(join(root, 'result.txt'), 'utf8'), 'native Bash 中文🙂');
    const failures = done.events.filter(e => e.type === 'tool_end' && e.data.error); assert.deepEqual(failures, []);
    assert.match(JSON.stringify(requests[5].messages.filter(message => message.role === 'tool').at(-1)), /native Bash 中文🙂/);
    assert.ok(done.events.some(e => e.type === 'artifact_present'));
    assert.ok(done.files.some(file => file.name === 'result.txt'));
    const workspaces = app.get(WorkspacesService), logs = app.get(CommandLogs), logRoot = join(process.env.DATA_DIR, 'runtime', owner.id, task.id, 'command-output');
    const shell = (command, options = {}) => cloudShellTool(scope, options.runId || 'direct', logRoot, logs, workspaces, ['fixture-provider-secret']).execute(options.id || randomUUID(), { command, ...(options.timeout ? { timeout: options.timeout } : {}) }, options.signal, options.update, { cwd: root });
    const fileService = new CloudFileTools(), host = { root, logRoot, taskId: task.id, runId: 'direct', save: async () => ({ id: randomUUID() }), emit: async () => {} };
    const file = (name, args, using = host) => fileService.create(using).find(tool => tool.name === name).execute(randomUUID(), args, undefined, undefined, { cwd: root });

    await t.test('same root, read-only inputs, retained legacy folders and no host filesystem mount', async () => {
      await workspaces.withFrozenFiles(scope, async () => { await writeFile(join(root, 'input/proof.txt'), 'input data'); await mkdir(join(root, 'environment'), { recursive: true }); await writeFile(join(root, 'environment/legacy.txt'), 'old project'); });
      const result = await shell('[[ "$(cat input/proof.txt)" == "input data" ]] && [[ ! -e /app/server ]] && (cd environment && cat legacy.txt)');
      assert.equal(result.structuredContent.exit_code, 0); assert.match(text(result), /old project/);
      const blocked = await shell('echo forbidden > input/proof.txt'); assert.equal(blocked.isError, true); assert.notEqual(blocked.structuredContent.exit_code, 0);
      assert.equal(await readFile(join(root, 'input/proof.txt'), 'utf8'), 'input data');
      await workspaces.stopTask(scope); assert.match(text(await shell('cat result.txt')), /native Bash 中文🙂/);
    });

    await t.test('official Bash tail truncation preserves a complete task-private continuation file and redacted download', async () => {
      const id = randomUUID(), updates = [];
      const result = await shell("for ((i=1;i<=3100;i++)); do printf 'line-%s 中文🙂\\n' \"$i\"; done; printf 'fixture-provider-secret\\n' >&2", { id, update: value => updates.push(value) });
      assert.equal(result.structuredContent.exit_code, 0); assert.equal(result.structuredContent.truncated, false); assert.ok(result.details.truncation.truncated);
      assert.ok(updates.length); assert.doesNotMatch(text(result), /^line-1 /); assert.match(text(result), /line-3100/);
      const path = result.details.fullOutputPath; assert.match(path, /^\/logs\/[a-f0-9]{64}\/pi-bash-[\w.-]+\.log$/);
      const first = await file('read', { path, offset: 1, limit: 2 }); assert.match(text(first), /^line-1 中文🙂\nline-2 中文🙂/);
      const tail = await file('read', { path, offset: 3100, limit: 2 }); assert.match(text(tail), /line-3100/);
      const otherRoot = join(directory, 'other'); await mkdir(otherRoot); await mkdir(join(otherRoot, 'logs'));
      await assert.rejects(file('read', { path }, { ...host, root: otherRoot, taskId: randomUUID(), logRoot: join(otherRoot, 'logs') }));
      await assert.rejects(file('write', { path, content: 'tamper' }));
      const ref = await logs.reference(task.id, 'direct', id); assert.equal(ref.status, 'completed');
      const err = (await api('GET', ref.url + '/download?channel=stderr')).body; assert.equal(err, '[REDACTED]\n');
      const out = (await api('GET', ref.url + '/download')).body; assert.ok(out.startsWith('line-1 中文🙂\n')); assert.ok(out.endsWith('line-3100 中文🙂\n'));
    });

    await t.test('nonzero exit, timeout and user cancellation retain SDK semantics and partial logs', async () => {
      const failed = await shell('echo deliberate >&2; exit 17'); assert.equal(failed.isError, true); assert.equal(failed.structuredContent.exit_code, 17); assert.match(text(failed), /deliberate/);
      const timeoutId = randomUUID(); await assert.rejects(shell('echo before-timeout; sleep 60', { timeout: 1, id: timeoutId }), /timed out/i);
      const timed = await logs.reference(task.id, 'direct', timeoutId); assert.equal(timed.status, 'interrupted'); assert.match((await api('GET', timed.url + '/download')).body, /before-timeout/);
      const controller = new AbortController(), id = randomUUID();
      await assert.rejects(shell('echo before-cancel; sleep 60', { id, signal: controller.signal, update: value => { if (text(value).includes('before-cancel')) controller.abort(); } }), /abort/i);
      const cancelled = await logs.reference(task.id, 'direct', id); assert.equal(cancelled.status, 'interrupted'); assert.match((await api('GET', cancelled.url + '/download')).body, /before-cancel/);
      assert.equal((await workspaces.status(scope)).running, false);
      const pre = new AbortController(); pre.abort(); await assert.rejects(shell('echo never > never.txt', { signal: pre.signal })); await assert.rejects(readFile(join(root, 'never.txt')));
      const startup = new AbortController(), work = shell('echo never > startup.txt', { signal: startup.signal });
      startup.abort(); await assert.rejects(work, /abort/i); await assert.rejects(readFile(join(root, 'startup.txt')));
    });

    await t.test('native Bash wrapper preserves an omitted timeout and an explicit value above the old cloud cap', async t => {
      const realTimeout = globalThis.setTimeout;
      for (const explicit of [undefined, 1800]) {
        const controller = new AbortController(); let ready = false, settled = false, work;
        t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
        try {
          work = shell('echo LONG_BASH_READY; sleep 3600', { timeout: explicit, signal: controller.signal, update: value => { if (text(value).includes('LONG_BASH_READY')) ready = true; } });
          void work.then(() => { settled = true; }, () => { settled = true; });
          for (let i = 0; !ready && i < 500; i++) await new Promise(resolve => realTimeout(resolve, 20));
          assert.equal(ready, true);
          t.mock.timers.tick(explicit ? 901000 : 86400000); await new Promise(resolve => realTimeout(resolve, 80)); assert.equal(settled, false);
          t.mock.timers.reset(); controller.abort(); await assert.rejects(work, /abort/i);
        } finally { t.mock.timers.reset(); controller.abort(); await work?.catch(() => {}); }
      }
    });

    await t.test('formatter update failure preserves uncertainty and stops the dispatched command', async () => {
      await assert.rejects(shell('echo never > formatter-before.txt', { update: () => { throw Error('fixture before dispatch'); } }), /fixture before dispatch/);
      await assert.rejects(readFile(join(root, 'formatter-before.txt')));
      await assert.rejects(shell('echo formatter > formatter.txt; echo FORMATTER_READY; sleep 60', { update: value => { if (text(value).includes('FORMATTER_READY')) throw Error('fixture formatter failed'); } }), error => error.code === 'EXECUTION_UNCERTAIN');
      assert.equal(await readFile(join(root, 'formatter.txt'), 'utf8'), 'formatter\n');
      assert.equal((await workspaces.status(scope)).running, false);
    });

    await t.test('artifact registration failure keeps a durable receipt and cannot register again automatically', async () => {
      mode = 'publish-failure'; step = 0;
      const files = app.get(FilesService), put = files.put.bind(files); let persisted = 0, failed;
      files.put = async (...args) => { await put(...args); persisted++; throw Error('fixture failure after artifact registration'); };
      try { failed = await wait((await api('POST', '/tasks', { prompt: '测试成果登记故障', permissionMode: 'full' })).json().id); } finally { files.put = put; }
      assert.equal(failed.status, 'failed'); assert.equal(step, 1); assert.equal(persisted, 1); assert.equal(failed.files.length, 1);
      const execution = new AgentExecution(db, { ...failed, owner_id: owner.id, permission_mode: 'full' }, { autoCompact: true, retries: 0 }, async () => {}, () => {});
      let repeated = 0;
      await assert.rejects(execution.wrap({ name: 'publish_file', execute: async () => { repeated++; } }).execute(randomUUID(), { path: 'result.txt' }), /未确认回执/);
      assert.equal(repeated, 0);
    });

    await t.test('raw log persistence failure stops the real container and prevents automatic effect replay', async () => {
      mode = 'failure'; step = 0; const query = db.query.bind(db);
      db.query = async (sql, params) => { if (sql.startsWith('INSERT INTO command_log_chunks')) throw Error('fixture log persistence failure'); return query(sql, params); };
      let failed;
      try { failed = await wait((await api('POST', '/tasks', { prompt: '测试日志保存故障', permissionMode: 'full' })).json().id); } finally { db.query = query; }
      assert.equal(failed.status, 'failed'); assert.equal(step, 1); assert.equal(await readFile(join(root, 'only-once.txt'), 'utf8'), 'effect\n');
      assert.ok(failed.events.some(e => e.type === 'tool_receipt' && e.data.name === 'bash' && e.data.status === 'started'));
      const execution = new AgentExecution(db, { ...failed, owner_id: owner.id, permission_mode: 'full' }, { autoCompact: true, retries: 0 }, async () => {}, () => {});
      let repeated = 0;
      await assert.rejects(execution.wrap({ name: 'bash', execute: async () => { repeated++; } }).execute(randomUUID(), { command: 'echo effect >> only-once.txt; printf "failure-output-%.0s" {1..2000}; sleep 60' }), /未确认回执/);
      assert.equal(repeated, 0); assert.equal((await workspaces.status(scope)).running, false);
    });
  } finally { if (app) await app.close(); model.closeAllConnections(); await new Promise(done => model.close(done)); await cleanup(directory); }
});
