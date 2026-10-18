import test from 'node:test';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

test('native extension prompts persist, resume, expire and bind to the current run', { timeout: 90000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-extension-ui-'));
  let requests = [], handler = async () => {}, commandHandler = async () => {}, commandEnabled = true, completionSuffix = 'one';
  const remote = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const payload = JSON.parse(raw); if (answerTitleRequest(payload, res)) return;
    requests.push(payload);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta: { role: 'assistant', content: '插件交互完成' }, finish_reason: 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 } })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(done => remote.listen(0, '127.0.0.1', done));
  Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'fixture-secret-key', AGENT_BASE_URL: `http://127.0.0.1:${remote.address().port}/v1`, AGENT_HEADERS_JSON: '{}', AGENT_CONCURRENCY: '1', PI_OFFLINE: '1' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { AgentService } = await import('../dist/agent.js');
  const app = await createApp(true), http = app.getHttpAdapter().getInstance(), db = app.get(Database), agent = app.get(AgentService);
  const acquire = agent.runtimes.acquire.bind(agent.runtimes);
  agent.runtimes.acquire = (key, configuration, options, ...rest) => {
    const loader = options.resourceLoader, original = loader.getExtensions.bind(loader), callback = handler, execute = commandHandler, suffix = completionSuffix;
    const extension = { path: '<fixture-ui>', resolvedPath: '<fixture-ui>', handlers: new Map([
      ['before_agent_start', [async (_event, ctx) => { await callback(ctx.ui); }]],
      ['session_start', [async (_event, ctx) => ctx.ui.addAutocompleteProvider(base => ({
        triggerCharacters: ['#'],
        getSuggestions: (lines, row, col, opts) => lines[row].slice(0, col).endsWith('#draft')
          ? { items: [{ value: ctx.ui.getEditorText(), label: ctx.ui.getEditorText() }], prefix: '#draft' }
          : base.getSuggestions(lines, row, col, opts),
        applyCompletion: (...args) => base.applyCompletion(...args),
      }))]],
    ]), tools: new Map(), messageRenderers: new Map(), commands: new Map(commandEnabled ? [['draft', {
      name: 'draft', description: '草稿测试', handler: (args, ctx) => execute(args, ctx),
      getArgumentCompletions: prefix => [{ value: prefix + suffix, label: suffix }],
    }]] : []), flags: new Map(), shortcuts: new Map() };
    loader.getExtensions = () => { const result = original(); return { ...result, extensions: [...result.extensions, extension] }; };
    return acquire(key, configuration, options, ...rest);
  };
  const api = async (method, path, body, cookie) => {
    const result = await http.inject({ method, url: '/api' + path, payload: body, headers: cookie ? { cookie } : {} });
    return { status: result.statusCode, data: result.json(), cookie: result.cookies.map(c => `${c.name}=${c.value}`).join('; ') };
  };
  const wait = async (id, predicate = row => !['running', 'queued'].includes(row.status)) => {
    for (let n = 0; n < 500; n++) { const row = await db.one('SELECT * FROM tasks WHERE id=$1', [id]); if (predicate(row)) return row; await delay(20); }
    throw Error('Unexpected task state: ' + JSON.stringify(await db.one('SELECT status,agent_state,error FROM tasks WHERE id=$1', [id])));
  };
  const events = id => db.rows('SELECT type,data FROM events WHERE task_id=$1 ORDER BY id', [id]);
  try {
    const owner = await api('POST', '/auth/register', { email: 'extension@test.example', name: 'Owner', password: randomUUID() });
    const other = await api('POST', '/auth/register', { email: 'extension-other@test.example', name: 'Other', password: randomUUID() });
    // This fixture specifically exercises an empty MCP catalog. Default PDF/CAD
    // connectors have their own integration tests.
    await db.query("UPDATE users SET settings=jsonb_set(COALESCE(settings,'{}'::jsonb),'{documentConnectors}','1'::jsonb) WHERE id=$1",[owner.data.id]);
    await db.query('UPDATE mcp_servers SET enabled=false WHERE owner_id=$1',[owner.data.id]);
    const start = async (callback, prompt = '检查插件交互') => {
      handler = callback; requests = [];
      const created = await api('POST', '/tasks', { prompt }, owner.cookie); assert.equal(created.status, 201); return created.data.id;
    };
    const question = (id, input, previous) => wait(id, row => row.agent_state?.question?.input === input && row.agent_state.question.id !== previous);
    const answer = (task, value, cookie = owner.cookie) => api('POST', `/tasks/${task.id}/answer`, { questionId: task.agent_state.question.id, answer: value }, cookie);
    await t.test('selection, confirmation and editor preserve original values and durable decisions', async () => {
      const returned = [];
      const id = await start(async ui => {
        ui.setStatus('phase', '选择中');
        returned.push(await ui.select('选择样式', ['  简洁  ', '完整']));
        returned.push(await ui.confirm('确认选择', '是否继续？'));
        returned.push(await ui.editor('编辑说明', '  保留缩进\n'));
        ui.notify('\u001b[31m已保存 fixture-secret-key\u001b[0m', 'info');
        ui.setStatus('phase'); ui.setEditorText('用户点击后才加入草稿');
      });
      const selected = await question(id, 'select');
      assert.equal(selected.status, 'running'); assert.equal(requests.length, 0);
      assert.equal((await answer(selected, '简洁', other.cookie)).status, 404);
      assert.equal((await answer(selected, '任意值')).status, 400);
      const transaction = db.transaction.bind(db);
      db.transaction = operation => transaction(async tx => { await operation(tx); throw Error('injected commit failure'); });
      try { assert.equal((await answer(selected, '简洁')).status, 500); } finally { db.transaction = transaction; }
      assert.equal(agent.hasPendingPermission(id, selected.agent_state.question.id), true);
      assert.equal((await answer(selected, '简洁')).status, 201);
      assert.equal((await answer(selected, '简洁')).status, 201);
      const confirmed = await question(id, 'confirm'); assert.equal((await answer(confirmed, '取消')).status, 201);
      const edited = await question(id, 'editor'); assert.equal(edited.agent_state.question.prefill, '  保留缩进\n');
      assert.equal((await answer(edited, '  修改后\n')).status, 201);
      const done = await wait(id); assert.equal(done.status, 'completed', done.error);
      assert.deepEqual(returned, ['  简洁  ', false, '  修改后\n']);
      const history = await events(id);
      assert.equal(history.filter(e => e.type === 'question_answer').length, 3);
      assert.equal((await db.rows("SELECT id FROM messages WHERE task_id=$1 AND role='user'", [id])).length, 1);
      assert.ok(history.some(e => e.type === 'extension_notice' && e.data.message.includes('已保存')));
      assert.ok(history.some(e => e.type === 'extension_draft'));
      assert.ok(!JSON.stringify(history).includes('fixture-secret-key'));
      assert.ok(!JSON.stringify(history).includes('\\u001b'));
      assert.equal(requests.length, 1);
      assert.ok(requests[0].tools.some(tool => tool.function.name === 'read'), 'cloud file tools use the native definitions');
      assert.ok(!requests[0].tools.some(tool => ['mcp_call', 'mcp_list', 'mcp_describe', 'tool_search'].includes(tool.function.name)), 'empty MCP catalogs stay inactive: '+JSON.stringify(requests[0].tools.map(tool=>tool.function.name)));

      const session = agent.runtimes.entries.get(id)?.session, firstRun = done.agent_state.runId;
      handler = async ui => { returned.push(await ui.input('继续输入', '新一轮提示')); ui.notify('新一轮已收到'); };
      assert.equal((await api('POST', `/tasks/${id}/messages`, { prompt: '继续检查', idempotencyKey: randomUUID() }, owner.cookie)).status, 201);
      const next = await question(id, 'text'); assert.notEqual(next.agent_state.runId, firstRun);
      assert.equal(next.agent_state.question.placeholder, '新一轮提示');
      assert.equal(agent.runtimes.entries.get(id)?.session, session);
      assert.equal((await answer(next, '下一轮')).status, 201);
      assert.equal((await wait(id)).status, 'completed');
      assert.equal(returned.at(-1), '下一轮');
      const notices = (await events(id)).filter(e => e.type === 'extension_notice');
      assert.ok(notices.some(e => e.data.message === '新一轮已收到' && e.data.runId === next.agent_state.runId), JSON.stringify({ runId: next.agent_state.runId, notices }));
    });
    await t.test('dialog expiry clears its question and continues without an answer', async () => {
      let value = 'pending';
      const id = await start(async ui => { value = await ui.input('超时问题', undefined, { timeout: 200 }); });
      const pending = await question(id, 'text'); assert.ok(pending.agent_state.question.expiresAt);
      const done = await wait(id); assert.equal(done.status, 'completed', done.error); assert.equal(value, undefined);
      assert.equal(done.agent_state.question, undefined);
      assert.ok((await events(id)).some(e => e.type === 'question_dismissed'));
      assert.equal((await answer(pending, '迟到的回复')).status, 409);
      assert.equal(agent.hasPendingPermission(id, pending.agent_state.question.id), false);
    });
    await t.test('stopping releases an extension prompt without a late model call', async () => {
      const id = await start(async ui => { await ui.select('等待选择', ['继续', '跳过']); });
      const pending = await question(id, 'select');
      assert.equal((await api('POST', `/tasks/${id}/cancel`, {}, owner.cookie)).status, 201);
      assert.equal((await wait(id)).status, 'cancelled');
      assert.equal((await answer(pending, '继续')).status, 409);
      assert.equal(agent.hasPendingPermission(id, pending.agent_state.question.id), false);
      assert.equal(requests.length, 0);
    });
    await t.test('native MCP command displays a persistent message without a model turn', async () => {
      const id = await start(async () => {}, '/mcp');
      const done = await wait(id); assert.equal(done.status, 'completed', done.error); assert.equal(requests.length, 0);
      const frames=(await events(id)).filter(e=>e.type==='message_frame');
      assert.ok(frames.some(e => e.data.role === 'custom' && e.data.customType === 'zelos-plugins' && e.data.final && e.data.blocks.some(block=>block.type==='text'&&block.text.includes('还没有启用'))),JSON.stringify(frames));
    });
    await t.test('dynamic commands, idle provider/editor and fresh warm bindings use native dispatch without model calls', async () => {
      const id = await start(async () => {}); await wait(id); requests = [];
      const { ExtensionEditorState } = await import('../../web/src/lib/extension-editor.ts');
      const editor = new ExtensionEditorState(randomUUID()); editor.update('原始草稿', 0, 2);
      const sync = () => api('POST', `/tasks/${id}/extension-editor`, { ...editor.snapshot(), active: true }, owner.cookie);
      assert.equal((await sync()).status, 201);
      const catalog = await api('GET', `/tasks/${id}/extension-commands`, undefined, owner.cookie);
      assert.ok(catalog.data.commands.some(command => command.name === 'draft' && command.arguments));
      for (const path of ['extension-commands', 'extension-completions', 'extension-editor']) {
        const result = await api(path === 'extension-commands' ? 'GET' : 'POST', `/tasks/${id}/${path}`, path === 'extension-commands' ? undefined : {}, other.cookie);
        assert.equal(result.status, 404, path);
      }
      const complete = text => api('POST', `/tasks/${id}/extension-completions`, { text, caret: text.length }, owner.cookie);
      assert.equal((await complete('#draft')).data.items[0].label, '原始草稿', 'idle provider reads current editor through retained read-only binding');
      assert.equal((await complete('/draft ')).data.items[0].text, '/draft one');
      let observed;
      commandHandler = async (args, ctx) => {
        assert.equal(ctx.ui.getEditorText(), '原始草稿');
        ctx.ui.pasteToEditor('替换'); assert.equal(ctx.ui.getEditorText(), '替换草稿');
        ctx.ui.setEditorText('生成的草稿'); ctx.ui.pasteToEditor(' + ' + args);
        observed = ctx.ui.getEditorText(); ctx.ui.notify('命令完成');
        assert.equal(typeof ctx.newSession, 'function');
      };
      completionSuffix = 'two';
      const session = agent.runtimes.entries.get(id)?.session;
      assert.equal((await api('POST', `/tasks/${id}/messages`, { prompt: '/draft 参数', extensionCommand: 'draft' }, owner.cookie)).status, 201);
      const commandResult=await wait(id);assert.equal(commandResult.status, 'completed',JSON.stringify(commandResult));
      assert.equal(agent.runtimes.entries.get(id)?.session, session);
      assert.equal(observed, '生成的草稿 + 参数');
      assert.equal(requests.length, 0);
      for (const edit of (await sync()).data.edits) assert.equal(editor.apply(edit), 'applied');
      assert.equal(editor.text, observed); assert.deepEqual((await sync()).data.edits, []);
      assert.equal((await complete('/draft ')).data.items[0].text, '/draft two', 'argument callback comes from current lease');
      const history = await events(id);
      assert.ok(!JSON.stringify(history).includes('原始草稿'), 'unsubmitted text never persists in events');
      commandEnabled = false;
      assert.equal((await api('POST', `/tasks/${id}/messages`, { prompt: '/draft 参数', extensionCommand: 'draft' }, owner.cookie)).status, 201);
      const failed = await wait(id); assert.equal(failed.status, 'failed'); assert.match(failed.error, /已停用/);
      assert.equal(requests.length, 0, 'removed extension command cannot become a model prompt');
      assert.equal((await api('POST', `/tasks/${id}/messages`, { prompt: '普通消息', extensionCommand: 'draft' }, owner.cookie)).status, 400);
      commandEnabled = true;
    });
  } finally {
    await app.close(); remote.closeAllConnections(); await new Promise(done => remote.close(done));
    const inside = relative(resolve(tmpdir()), resolve(directory)); assert.ok(inside.startsWith('zelos-extension-ui-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, { recursive: true, force: true });
  }
});
