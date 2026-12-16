import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { client, ndJsonStream } from '@agentclientprotocol/sdk';
import { createCanvas } from '@napi-rs/canvas';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';

const entry = process.env.ZELOS_TEST_CLI_ENTRY || fileURLToPath(new URL('../../cli/cli-entry.mjs', import.meta.url));
const text = text => ({type:'text', text});

test('ACP v1 client drives the local CLI over stdio', {timeout:120000}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'zelos-acp-'));
  const cwd = join(root, '本机 项目');
  await mkdir(cwd);
  await writeFile(join(cwd, 'input.txt'), 'evidence-from-cwd');
  const held = Promise.withResolvers(), deciding = Promise.withResolvers(), calls = [];
  const model = createServer(async (req, res) => {
    let raw = '';
    for await (const bytes of req) raw += bytes;
    const body = JSON.parse(raw);
    if (answerTitleRequest(body, res)) return;
    calls.push(body.messages);
    const last = JSON.stringify(body.messages.filter(m => m.role === 'user').at(-1));
    const tools = body.messages.flatMap(m => m.tool_calls || []).map(call => call.function.name);
    const respond = (content, name, args) => {
      const delta = {role:'assistant', content};
      if (name) delta.tool_calls = [{index:0, id:randomUUID(), type:'function', function:{name, arguments:JSON.stringify(args)}}];
      res.writeHead(200, {'content-type':'text/event-stream'});
      res.end('data: ' + JSON.stringify({id:randomUUID(), object:'chat.completion.chunk', created:1, model:body.model,
        choices:[{index:0, delta, finish_reason:name ? 'tool_calls' : 'stop'}]}) + '\n\ndata: [DONE]\n\n');
    };
    const finish = evidence => respond('', 'finish_task', {outcome:'completed', summary:'verified',
      checks:[{label:'tool result', passed:true, evidence}]});
    if (last.includes('ACP_HOLD')) { held.resolve(); return; }
    if (last.includes('ACP_READ')) {
      if (!tools.includes('read')) return respond('正在读取。', 'read', {path:'input.txt'});
      if (!tools.includes('finish_task')) return finish('evidence-from-cwd');
      return respond('读取完成。');
    }
    if (last.includes('ACP_PERMISSION')) {
      const name = process.platform === 'win32' ? 'powershell' : 'bash';
      if (!tools.includes(name)) return respond('', name, {command:process.platform === 'win32'
        ? 'Set-Content -LiteralPath approved.txt -Value approved' : 'echo approved > approved.txt'});
      if (tools.lastIndexOf('finish_task') < tools.lastIndexOf(name)) return finish('approved.txt');
      return respond('已处理授权。');
    }
    respond('收到。');
  });
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  const child = spawn(process.env.ZELOS_TEST_CLI_NODE || process.execPath, [entry, 'acp', '--stdio', '--no-user-resources'], {
    windowsHide:true, cwd:root, stdio:['pipe','pipe','pipe'],
    env:{...process.env, ZELOS_HOME:join(root,'home'), ZELOS_CLI_HOME:join(root,'home'), PI_OFFLINE:'1',
      AGENT_PROVIDER:'openai-completions', AGENT_MODEL:'fixture', AGENT_API_KEY:'acp-test-only',
      AGENT_BASE_URL:'http://127.0.0.1:' + model.address().port + '/v1', AGENT_HEADERS_JSON:'{}'},
  });
  const exited = once(child, 'close');
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => stderr += chunk);
  const updates = [], permissions = [];
  const connection = client()
    .onNotification('session/update', ({params}) => updates.push(params))
    .onRequest('session/request_permission', async ({params,signal}) => {
      permissions.push(params);
      if (params.sessionId !== sessionId) {
        deciding.resolve();
        await once(signal, 'abort');
        return {outcome:{outcome:'cancelled'}};
      }
      return {outcome:{outcome:'selected', optionId:params.options.find(o => o.kind === 'allow_once').optionId}};
    })
    .connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)));
  t.after(async () => {
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 10000);
    await exited;
    clearTimeout(timer);
    model.closeAllConnections();
    model.close();
    if (stderr) t.diagnostic(stderr.slice(-1600));
    await rm(root, {recursive:true, force:true, maxRetries:3});
  });
  const agent = connection.agent;
  const init = await agent.request('initialize', {protocolVersion:1, clientCapabilities:{}});
  assert.equal(init.protocolVersion, 1);
  assert.equal(init.agentCapabilities.promptCapabilities.image, true);
  await assert.rejects(agent.request('session/new', {cwd:'.', mcpServers:[]}), {code:-32602});
  const {sessionId} = await agent.request('session/new', {cwd, mcpServers:[]});
  const prompt = (...blocks) => agent.request('session/prompt', {sessionId, prompt:blocks});
  await t.test('image, real project tool, ordered chunks and multi-turn context', async () => {
    const data = createCanvas(48,48).toBuffer('image/png').toString('base64');
    assert.equal((await prompt(text('ACP_READ'), {type:'image', mimeType:'image/png', data})).stopReason, 'end_turn');
    assert.match(JSON.stringify(calls[0]), /image_url/);
    assert.match(JSON.stringify(calls.at(-1).filter(m => m.role === 'tool')), /evidence-from-cwd/);
    const events = updates.map(item => item.update);
    const read = events.find(e => e.sessionUpdate === 'tool_call' && e.kind === 'read');
    assert.ok(events.some(e => e.toolCallId === read.toolCallId && e.status === 'completed'));
    assert.equal(events.filter(e => e.sessionUpdate === 'agent_message_chunk').map(e => e.content.text).join(''), '正在读取。读取完成。');
    assert.equal((await prompt(text('ACP_CONTINUE'))).stopReason, 'end_turn');
    assert.match(JSON.stringify(calls.at(-1)), /evidence-from-cwd/);
    assert.ok(updates.every(update => update.sessionId === sessionId));
  });
  await t.test('host approval runs the requested tool in the bound directory', async () => {
    assert.equal((await prompt(text('ACP_PERMISSION'))).stopReason, 'end_turn');
    assert.equal(permissions.length, 1);
    assert.equal(permissions[0].sessionId, sessionId);
    assert.ok(updates.some(u => u.update.toolCallId === permissions[0].toolCall.toolCallId));
    assert.equal((await readFile(join(cwd,'approved.txt'),'utf8')).trim(), 'approved');
  });
  await t.test('a separate session stays isolated and cancels a pending approval', async () => {
    const other = join(root, 'other');
    await mkdir(other);
    const next = await agent.request('session/new', {cwd:other, mcpServers:[]});
    const pending = agent.request('session/prompt', {sessionId:next.sessionId, prompt:[text('ACP_PERMISSION')]});
    await Promise.race([deciding.promise, pending.then(() => assert.fail('approval was skipped'))]);
    assert.doesNotMatch(JSON.stringify(calls.at(-1)), /evidence-from-cwd/);
    assert.equal((await prompt(text('ACP_PARALLEL'))).stopReason, 'end_turn');
    await agent.notify('session/cancel', {sessionId:next.sessionId});
    assert.equal((await pending).stopReason, 'cancelled');
    await agent.request('session/close', {sessionId:next.sessionId});
    await assert.rejects(readFile(join(other, 'approved.txt')), {code:'ENOENT'});
  });
  await t.test('busy rejection, cancellation and follow-up keep the same session usable', async () => {
    const pending = prompt(text('ACP_HOLD'));
    await Promise.race([held.promise, pending.then(() => assert.fail('expected a pending request'))]);
    await assert.rejects(prompt(text('overlap')), {code:-32600});
    await agent.notify('session/cancel', {sessionId});
    assert.equal((await pending).stopReason, 'cancelled');
    assert.equal((await prompt(text('ACP_AFTER_CANCEL'))).stopReason, 'end_turn');
    await agent.request('session/close', {sessionId});
    await assert.rejects(prompt(text('closed')), {code:-32002});
  });
  child.stdin.end();
  assert.deepEqual(await exited, [0,null], stderr);
});
