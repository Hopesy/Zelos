import { localDatabase } from '../dist/local-database.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';
import { createCanvas } from '@napi-rs/canvas';
import localModels from '../model-configuration.cjs';
import {openStorageLedger} from '../dist/storage-ledger.mjs';

const entry = process.env.ZELOS_TEST_CLI_ENTRY || fileURLToPath(new URL('../../../scripts/zelos.mjs', import.meta.url));
const node = process.env.ZELOS_TEST_CLI_NODE || process.execPath;
test('CLI validates the per-session output capacity override', async () => {
  const { parseOptions } = await import('../dist/cli/options.js');
  assert.equal(parseOptions(['exec', '--max-output-tokens', '32768', 'prompt']).maxOutputTokens, 32768);
  for (const value of ['0', '65537', '1.5', 'invalid'])
    assert.throws(() => parseOptions(['exec', '--max-output-tokens', value, 'prompt']));
});
test('standalone CLI uses existing project resources, durable sessions and native task runtime', { timeout: 600000 }, async t => {
  const base = await mkdtemp(join(tmpdir(), 'zelos-cli-')), cwd = join(base, '项目 空格'), home = join(base, 'cli'), external = join(base, 'original-skill');
  const requests = [], errors = []; let titleRequests = 0;
  const sharedOwner = randomUUID(); let sharedModel = 'shared-main', sharedReads = 0;
  await mkdir(cwd); await mkdir(external);
  await writeFile(join(cwd, 'AGENTS.md'), 'CLI_PROJECT_INSTRUCTIONS: use the existing project.');
  await writeFile(join(cwd, 'input.txt'), '原始项目输入');
  await writeFile(join(external, 'SKILL.md'), '---\nname: cli-existing-skill\ndescription: CLI_EXTERNAL_SKILL existing business instructions\n---\nUse input.txt.');
  const originalSkill = await readFile(join(external, 'SKILL.md'), 'utf8');
  const remote = createServer(async (req, res) => {
    try {
      if (req.url === '/api/models/cli-configuration') {
        assert.equal(req.headers.cookie, 'zelos_session=desktop-login-fixture');
        sharedReads++;
        res.setHeader('content-type', 'application/json');
        return res.end(JSON.stringify({ ownerId: sharedOwner, model: { provider: 'openai-completions', baseUrl: `http://127.0.0.1:${remote.address().port}/v1`, apiKey: 'cli-fixture-private', model: sharedModel, modelIds: [sharedModel, 'cli-worker'], headers: { 'X-Shared-Configuration': 'live' }, options: { vision: false, contextWindow: 131072, contextWindowMode: 'custom', outputLimit: 'custom', maxOutputTokens: 8192 } }, subtaskModel: { provider: 'zelos', model: 'cli-worker' } }));
      }
      let raw = ''; for await (const part of req) raw += part;
      const body = JSON.parse(raw); if (answerTitleRequest(body, res)) {titleRequests++; return;}
      requests.push(body);
      assert.equal(req.headers.authorization, 'Bearer cli-fixture-private');
      const messages = JSON.stringify(body.messages), users = JSON.stringify(body.messages.filter(item => item.role === 'user')), tools = body.messages.filter(item => item.role === 'tool');
      if (users.includes('CLI_SHARED')) { assert.equal(body.model, sharedModel); assert.equal(req.headers['x-shared-configuration'], 'live'); }
      if (users.includes('CLI_PROFILE_DESKTOP')) assert.equal(req.headers['x-desktop-profile'], 'fixture');
      const respond = (name, args, text) => {
        const delta = name ? { role: 'assistant', ...(text ? { content: text } : {}), tool_calls: [{ index: 0, id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }] } : { role: 'assistant', content: text };
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end('data: ' + JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: body.model,
          choices: [{ index: 0, delta, finish_reason: name ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 10, total_tokens: 40 } }) + '\n\ndata: [DONE]\n\n');
      };
      const finish = () => respond('finish_task', { outcome: 'completed', summary: 'Verified', checks: [{ label: 'actual tool result', passed: true, evidence: 'The preceding operation succeeded' }] });
      if (users.includes('CLI_BATCH_ASK') || users.includes('CLI_BATCH_PERMISSION')) {
        const async = users.includes('CLI_BATCH_PERMISSION');
        const calls = body.messages.flatMap(item => item.tool_calls || []).map(call => call.function.name);
        if (!calls.length) return respond(async ? 'spawn_agents' : 'delegate_tasks', {
          mode:'parallel', tasks:(async ? ['CLI_PERMISSION'] : ['ASK_FIRST','ASK_SECOND']).map(prompt=>({title:prompt,prompt,workspace:'isolated'})),
        });
        if (async && !messages.includes('授权执行完成')) return respond(null,null,'等待授权');
        if (!calls.includes('finish_task')) return finish();
        return respond(null,null,'委派完成');
      }
      if (/ASK_FIRST|ASK_SECOND/.test(users)) {
        const title = users.includes('ASK_FIRST') ? 'First' : 'Second';
        if (!tools.length) return respond('ask_user',{title,options:['A','B']});
        return respond(null,null,title+' received');
      }
      if (users.includes('CLI_RESUME')) { assert.ok(messages.includes('原始项目输入')); return respond(null, null, '已接续原会话'); }
      if (users.includes('CLI_PROFILE')) {
        assert.equal(body.model, 'profile-override');
        if (users.includes('CLI_PROFILE_CAPACITY')) assert.equal(body.max_completion_tokens ?? body.max_tokens, 32768);
        return respond(null, null, '配置已使用');
      }
      if (users.includes('CLI_PERMISSION')) {
        const called = body.messages.flatMap(item => item.tool_calls || []).map(call => call.function.name);
        const commands = called.filter(name => ['powershell', 'bash'].includes(name)).length;
        if (!commands || commands === 1 && users.includes('允许本次操作')) return respond(process.platform === 'win32' ? 'powershell' : 'bash', { command: process.platform === 'win32' ? 'Set-Content permission.txt approved' : 'echo approved > permission.txt' });
        if (!called.includes('finish_task')) return finish();
        return respond(null, null, '授权执行完成');
      }
      if (users.includes('继续核对状态')) return respond(null, null, '已接续并保留中断记录');
      if (messages.includes('CLI_FILES')) {
        assert.ok(messages.includes('CLI_PROJECT_INSTRUCTIONS')); assert.ok(messages.includes('CLI_EXTERNAL_SKILL'));
        if (!tools.length) return respond('read', { path: 'input.txt' }, '正在读取原项目输入。');
        if (tools.length === 1) { assert.ok(JSON.stringify(tools).includes('原始项目输入')); return respond('write', { path: 'result.txt', content: '原始项目输入：处理完成' }); }
        if (tools.length === 2) return finish();
        return respond(null, null, '文件处理完成');
      }
      if (messages.includes('CLI_QUESTION')) {
        if (messages.includes('蓝色')) return respond(null, null, '已收到蓝色');
        if (!tools.length) return respond('ask_user', { title: '选择颜色', options: ['红色', '绿色'] });
        return respond(null, null, '等待选择');
      }
      if (users.includes('CLI_CHILD') && !users.includes('CLI_DELEGATE')) { assert.equal(body.model, 'cli-worker'); return respond(null, null, '子任务完成'); }
      if (messages.includes('CLI_DELEGATE')) {
        assert.equal(body.model, 'cli-main');
        if (!tools.length) return respond('delegate_tasks', { mode: 'parallel', tasks: [{ title: 'CLI worker', prompt: 'CLI_CHILD', workspace: 'isolated' }] });
        if (tools.length === 1) { assert.ok(JSON.stringify(tools).includes('completed')); return finish(); }
        return respond(null, null, '主子任务完成');
      }
      if (messages.includes('CLI_TIMEOUT')) {
        if (!tools.length) return respond(process.platform === 'win32' ? 'powershell' : 'bash', { command: process.platform === 'win32' ? 'Start-Sleep -Seconds 60; Set-Content late.txt late' : 'sleep 60; echo late > late.txt' });
        return respond(null, null, 'unexpected');
      }
      if (messages.includes('CLI_IMAGE')) { assert.ok(messages.includes('image_url'), users.slice(0, 1800)); return respond(null, null, '图片已接收'); }
      return respond(null, null, '并行会话完成');
    } catch (error) { errors.push(error); res.writeHead(500); res.end('Fixture assertion failed'); }
  });
  await new Promise(done => remote.listen(0, '127.0.0.1', done));
  const env = { ...process.env, ZELOS_HOME: join(base, 'shared-home'), DATABASE_URL: 'postgresql://must-not-connect', AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'cli-main',
    AGENT_API_KEY: 'cli-fixture-private', AGENT_BASE_URL: `http://127.0.0.1:${remote.address().port}/v1`, AGENT_HEADERS_JSON: '{}', PI_OFFLINE: '1' };
  const start = (args, stdin = '', environment = env) => {
    const child = spawn(node, [entry, ...args, '--home', home, '--no-user-resources'], { cwd, env: environment, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => stdout += chunk); child.stderr.setEncoding('utf8').on('data', chunk => stderr += chunk);
    child.stdin.on('error', () => {}); child.stdin.end(stdin);
    const timer = setTimeout(() => child.kill(), 55000);
    const done = new Promise((accept, reject) => { child.on('error', reject); child.on('close', (code, signal) => { clearTimeout(timer); accept({ code, signal, stdout, stderr }); }); });
    return { child, done };
  };
  const events = result => {
    assert.notEqual(result.signal, 'SIGTERM', result.stderr); assert.ok(result.stdout.trim(), result.stderr);
    const rows = result.stdout.trim().split('\n').map(JSON.parse);
    assert.ok(rows.every(row => row.version === 1)); assert.doesNotMatch(result.stdout, /cli-fixture-private/); return rows;
  };
  t.after(async () => {
    remote.closeAllConnections(); await new Promise(done => remote.close(done));
    const rel = relative(resolve(tmpdir()), resolve(base)); assert.ok(rel.startsWith('zelos-cli-') && !rel.startsWith('..') && !isAbsolute(rel));
    await rm(base, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
  });
  const sessionFile=async id=>join(home,JSON.parse(await readFile(join(home,'state','cli-sessions',id+'.json'),'utf8')).directory,'session.json');
  let session;
  await t.test('shared local configuration is read on exec and resume without contacting the desktop service', async () => {
    const sharedHome = env.ZELOS_HOME, origin = `http://127.0.0.1:${remote.address().port}`;
    await mkdir(join(sharedHome, 'runtime'), { recursive: true });
    await writeFile(join(sharedHome, 'settings.json'), JSON.stringify({ version: 1, desktop: { serverUrl: origin }, server: {} }));
    await writeFile(join(sharedHome, '.env'), 'AGENT_MODEL=stale-startup-model\nAGENT_API_KEY=stale-startup-key\n');
    await writeFile(join(sharedHome, 'runtime', 'desktop-session.json'), JSON.stringify({ version: 1, origin, ownerId: sharedOwner, token: 'desktop-login-fixture' }));
    const sharedEnv = { ...env }; for (const key of Object.keys(sharedEnv)) if (key.startsWith('AGENT_')) delete sharedEnv[key];
    const syncModels = () => localModels.write(sharedHome, { model: { provider: 'openai-completions', baseUrl: origin + '/v1', apiKey: 'cli-fixture-private', model: sharedModel, modelIds: [sharedModel, 'cli-worker'], headers: { 'X-Shared-Configuration': 'live' }, options: { vision: false, contextWindow: 131072, contextWindowMode: 'custom', outputLimit: 'custom', maxOutputTokens: 8192 } }, subtaskModel: { provider: 'zelos', model: 'cli-worker' } }, { source: 'desktop', origin, ownerId: sharedOwner });
    syncModels();
    const first = await start(['exec', '--json', 'CLI_SHARED'], '', sharedEnv).done;
    assert.equal(first.code, 0, first.stderr + first.stdout.slice(-3000));
    const id = events(first)[0].session_id;
    assert.equal(JSON.parse(await readFile(await sessionFile(id), 'utf8')).config, undefined);
    sharedModel = 'shared-updated';
    syncModels();
    const resumed = await start(['resume', id, '--json', 'CLI_SHARED AGAIN'], '', sharedEnv).done;
    assert.equal(resumed.code, 0, resumed.stderr + resumed.stdout.slice(-3000));
    assert.equal(sharedReads, 0);
    const { PGlite } = await import('@electric-sql/pglite');
    const db = await localDatabase(home,'cli_'+id.replaceAll('-',''));
    try {
      const row = (await db.query('SELECT model,options FROM models')).rows[0];
      assert.equal(row.model, 'shared-updated'); assert.equal(row.options.vision, false); assert.equal(row.options.maxOutputTokens, 8192);
      assert.equal((await db.query('SELECT settings FROM users')).rows[0].settings.subtaskModel.model, 'cli-worker');
    } finally { await db.close(); }
    const waiting = await start(['exec', '--json', 'CLI_SHARED CLI_QUESTION'], '', sharedEnv).done;
    assert.equal(waiting.code, 3, waiting.stderr);
    sharedModel = 'shared-after-question';
    syncModels();
    const answered = await start(['resume', events(waiting)[0].session_id, '--json', '--answer', '蓝色'], '', sharedEnv).done;
    assert.equal(answered.code, 0, answered.stderr + answered.stdout.slice(-3000));
    assert.equal(sharedReads, 0);
  });
  await t.test('stdin, cwd, existing external skill, file tools and JSONL', async () => {
    const output = join(base, 'last.txt');
    const result = await start(['exec', '--json', '--cwd', cwd, '--permission-mode', 'full', '--skill', external, '-o', output, '-'], 'CLI_FILES 中文任务').done;
    const rows = events(result); assert.equal(result.code, 0, result.stderr + result.stdout.slice(-7000));
    session = rows[0].session_id;
    assert.equal(rows[0].type, 'session.started'); assert.equal(rows.at(-1).type, 'result');
    assert.equal(titleRequests, 0, 'CLI task naming must not incur a separate model request');
    assert.ok(rows.at(-1).usage.calls > 0);
    assert.equal(rows.at(-1).usage.scope, 'session_total');
    assert.equal(rows.at(-1).usage.output_tokens, rows.at(-1).usage.calls * 10);
    assert.equal(rows.at(-1).usage.input_total_tokens, rows.at(-1).usage.calls * 30);
    assert.equal(rows.at(-1).usage.estimated_cost_usd, null);
    assert.equal(rows.at(-1).usage.unpriced_calls, rows.at(-1).usage.calls);
    assert.ok(rows.some(row => row.event === 'tool_end'));
    assert.equal(await readFile(join(cwd, 'result.txt'), 'utf8'), '原始项目输入：处理完成');
    assert.equal(await readFile(output, 'utf8'), '文件处理完成');
    assert.equal(await readFile(join(external, 'SKILL.md'), 'utf8'), originalSkill);
    assert.doesNotMatch(await readFile(await sessionFile(session), 'utf8'), /cli-fixture-private/);
  });
  await t.test('resume preserves transcript and supports clean text output', async () => {
    assert.ok(session);
    const result = await start(['resume', session, 'CLI_RESUME']).done;
    assert.equal(result.code, 0, result.stderr); assert.equal(result.stdout.trim(), '已接续原会话');
  });
  await t.test('question exits and can be answered in a subsequent process', async () => {
    const result = await start(['exec', '--json', 'CLI_QUESTION']).done, rows = events(result);
    assert.equal(result.code, 3, result.stderr + result.stdout.slice(-4000)); assert.ok(rows.some(row => row.type === 'input.required'));
    const resumed = await start(['resume', rows[0].session_id, '--json', '--answer', '蓝色', '--model', 'cli-new']).done;
    assert.equal(resumed.code, 0, resumed.stderr + resumed.stdout.slice(-4000)); assert.equal(events(resumed).at(-1).output, '已收到蓝色');
    assert.equal(requests.at(-1).model, 'cli-new');
    const last=events(resumed).at(-1);
    assert.equal(last.turn_usage.scope,'turn');
    assert.equal(last.turn_usage.input_tokens+rows.at(-1).usage.input_tokens,last.usage.input_tokens);
    const failedExport=await start(['resume',rows[0].session_id,'--json','-o',join(base,'missing','out.txt')]).done;
    const done=events(failedExport).at(-1);
    assert.equal(done.type,'result');
    assert.equal(done.status,'completed');
    assert.equal(done.error_code,'output_write_failed');
    assert.equal(done.turn_usage.calls,0);
    assert.equal(done.output,'已收到蓝色');
  });
  await t.test('synchronous sibling questions survive exit and resume by question ID without redispatch',async()=>{
    const result=await start(['exec','--json','--permission-mode','full','CLI_BATCH_ASK']).done;
    const rows=events(result),id=rows[0].session_id;
    assert.equal(result.code,3,result.stderr+result.stdout.slice(-1400));
    const pending=rows.filter(row=>row.type==='input.required');
    assert.equal(pending.length,2);
    assert.equal(new Set(pending.map(q=>q.task_id)).size,2);
    for(const q of pending)assert.ok(rows.some(r=>r.task_id===q.task_id && r.root_task_id===id && r.parent_task_id===id && r.depth===1));
    const ambiguous=await start(['resume',id,'--json','--answer','A']).done;
    assert.equal(ambiguous.code,2);
    assert.match(ambiguous.stderr,/question-id/);
    const middle=await start(['resume',id,'--json','--question-id',pending[1].question_id,'--answer','B']).done;
    assert.equal(middle.code,3,middle.stderr+middle.stdout.slice(-1400));
    assert.equal(events(middle).at(-1).questions[0].id,pending[0].question_id);
    const end=await start(['resume',id,'--json','--answer','A']).done;
    assert.equal(end.code,0,end.stderr+end.stdout.slice(-1700));
    const all=[...rows,...events(middle),...events(end)];
    assert.equal(all.filter(r=>r.event==='subtask_dispatch').length,1);
    assert.equal(all.filter(r=>r.event==='question_answer').length,2);
    assert.equal(events(end).at(-1).output,'委派完成');
  });
  await t.test('background child permission can be approved after a CLI restart',async()=>{
    const result=await start(['exec','--json','--permission-mode','default','CLI_BATCH_PERMISSION']).done;
    const rows=events(result),id=rows[0].session_id;
    assert.equal(result.code,3,result.stderr+result.stdout.slice(-1600));
    const pending=rows.find(row=>row.type==='input.required');
    assert.equal(pending.question.kind,'permission');
    assert.notEqual(pending.task_id,rows[0].task_id);
    const state=events(await start(['status',id,'--json']).done)[0];
    assert.equal(state.question.id,pending.question_id);
    const resumed=await start(['resume',id,'--json','--answer','允许本次操作']).done;
    assert.equal(resumed.code,0,resumed.stderr+resumed.stdout.slice(-1600));
    assert.ok(events(resumed).some(e=>e.task_id===pending.task_id && e.event==='state' && e.data.status==='completed'));
  });
  await t.test('child runs with its configured model through the same scheduler', async () => {
    const result = await start(['exec', '--json', '--permission-mode', 'full', '--child-model', 'cli-worker', 'CLI_DELEGATE']).done, rows = events(result);
    assert.equal(result.code, 0, result.stderr + result.stdout.slice(-7000));
    assert.ok(rows.some(row => row.task_id && row.task_id !== rows[0].task_id));
  });
  await t.test('concurrent sessions share storage with isolated schema leases', async () => {
    const results = await Promise.all([start(['exec', '--json', 'CLI_PARALLEL_1']).done, start(['exec', '--json', 'CLI_PARALLEL_2']).done]);
    for (const result of results) assert.equal(result.code, 0, result.stderr);
    assert.notEqual(events(results[0])[0].session_id, events(results[1])[0].session_id);
    const ledger=await openStorageLedger(join(home,'state','storage-control'));
    try{
      const rows=ledger.db.prepare('SELECT DISTINCT scope FROM scope_paths WHERE exclusive=1').all();
      assert.equal(rows.length,1);assert.match(JSON.parse(rows[0].scope)[1],/^cli-[a-f0-9]{64}$/);
    }finally{ledger.close();}
  });
  await t.test('timeout cancels local command and leaves a resumable session', async () => {
    // Allow the first packaged extension load to finish before testing cancellation
    // of a running command; cold Windows disks can spend several seconds loading it.
    const result = await start(['exec', '--json', '--permission-mode', 'full', '--timeout', '30', 'CLI_TIMEOUT']).done;
    const rows = events(result); assert.equal(result.code, 124, result.stderr + result.stdout.slice(-4000));
    assert.equal(rows.at(-1).exit_code, 124); assert.ok(rows.some(row => row.event === 'tool_start' && ['powershell', 'bash'].includes(row.data.name)));
    await assert.rejects(access(join(cwd, 'late.txt')));
    const pending = rows.at(-1).pending_receipts; assert.ok(pending.length);
    const status = await start(['status', rows[0].session_id, '--json']).done;
    assert.equal(status.code, 0, status.stderr); assert.ok(events(status)[0].pending_receipts.length);
    const recovered = await start(['resume', rows[0].session_id, '--json', '--resolve-receipt', pending[0].eventId, '--outcome', 'not_applied', '--note', 'Test checked that late.txt was not created after command cancellation.', '继续核对状态']).done;
    assert.equal(recovered.code, 0, recovered.stderr + recovered.stdout.slice(-4000));
  });
  await t.test('image input reaches the model as image content', async () => {
    const image = join(base, 'drawing.png'), canvas = createCanvas(64, 64); canvas.getContext('2d').fillRect(0, 0, 64, 64); await writeFile(image, canvas.toBuffer('image/png'));
    const result = await start(['exec', '--json', '--image', image, 'CLI_IMAGE']).done;
    assert.equal(result.code, 0, result.stderr + result.stdout.slice(-4000)); events(result);
  });
  await t.test('profile selection retains an explicit model override on resume', async () => {
    const config = join(base, 'profiles.json');
    await writeFile(config, JSON.stringify({ defaultProfile: 'fixture', profiles: { fixture: { provider: env.AGENT_PROVIDER, baseUrl: env.AGENT_BASE_URL, apiKeyEnv: 'AGENT_API_KEY', model: 'profile-default' } } }));
    const result = await start(['exec', '--json', '--config', config, '--model', 'profile-override', '--max-output-tokens', '32768', 'CLI_PROFILE_CAPACITY']).done;
    assert.equal(result.code, 0, result.stderr);
    const id = events(result).find(row => row.type === 'session.started').session_id;
    const resumed = await start(['resume', id, '--json', 'CLI_PROFILE_CAPACITY AGAIN']).done;
    assert.equal(resumed.code, 0, resumed.stderr + resumed.stdout.slice(-2000));
  });
  await t.test('desktop profile preserves model options and headers in the isolated CLI database', async () => {
    const config = join(base, 'desktop-profile.json');
    await writeFile(config, JSON.stringify({ defaultProfile: 'desktop', profiles: { desktop: { provider: env.AGENT_PROVIDER, baseUrl: env.AGENT_BASE_URL, apiKeyEnv: 'AGENT_API_KEY', model: 'profile-override', childModel: 'cli-worker', headers: { 'X-Desktop-Profile': 'fixture' }, options: { contextWindow: 131072, contextWindowMode: 'custom', outputLimit: 'custom', maxOutputTokens: 8192, thinkingLevel: 'high', vision: false } } } }));
    const result = await start(['exec', '--json', '--config', config, 'CLI_PROFILE_DESKTOP']).done;
    assert.equal(result.code, 0, result.stderr + result.stdout.slice(-3000));
    const id = events(result).find(row => row.type === 'session.started').session_id;
    const { PGlite } = await import('@electric-sql/pglite');
    const saved = await localDatabase(home,'cli_'+id.replaceAll('-',''));
    try {
      const row = (await saved.query('SELECT model,options FROM models')).rows[0];
      assert.equal(row.model, 'profile-override');
      assert.equal(row.options.maxOutputTokens, 8192); assert.equal(row.options.contextWindow, 131072);
      assert.equal(row.options.thinkingLevel, 'high'); assert.equal(row.options.vision, false);
      const user = (await saved.query('SELECT settings FROM users')).rows[0];
      assert.deepEqual(user.settings.subtaskModel, { provider: 'zelos', model: 'cli-worker' });
    } finally { await saved.close(); }
  });
  await t.test('permission question survives exit and grants the requested command only after answer', async () => {
    const result = await start(['exec', '--json', '--permission-mode', 'default', 'CLI_PERMISSION']).done, rows = events(result);
    assert.equal(result.code, 3, result.stderr + result.stdout.slice(-2000));
    assert.equal(rows.find(row => row.type === 'input.required').question.kind, 'permission');
    await assert.rejects(access(join(cwd, 'permission.txt')));
    const resumed = await start(['resume', rows[0].session_id, '--json', '--answer', '允许本次操作']).done;
    assert.equal(resumed.code, 0, resumed.stderr + resumed.stdout.slice(-3000));
    assert.equal((await readFile(join(cwd, 'permission.txt'), 'utf8')).trim(), 'approved');
  });
  assert.deepEqual(errors, []); assert.ok(requests.length > 10);
});
