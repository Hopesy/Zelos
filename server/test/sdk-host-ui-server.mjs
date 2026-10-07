// Isolated UI fixture: real application, SDK loop and SSE; only the model and
// external MCP effect are simulated. No user configuration or external API.
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Type } from 'typebox';
const directory = await mkdtemp(join(tmpdir(), 'zelos-sdk-host-ui-'));
let release = () => {}, requests = [], effects = 0;
let beginRetry; const retryGate = new Promise(done => beginRetry = done);
const remote = createServer(async (req, res) => {
  let raw = ''; for await (const part of req) raw += part;
  const body = JSON.parse(raw); requests.push(body);
  if (process.env.RECOVERY_FIXTURE === '1' && requests.length === 1) {
    await retryGate;
    res.writeHead(503, {'Content-Type':'application/json'}); res.end(JSON.stringify({error:{message:'temporarily overloaded ui-fixture-only'}})); return;
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const chunk = (delta, finish_reason = null) => res.write(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason }], usage: { prompt_tokens: 80, completion_tokens: 10, total_tokens: 90 } })}\n\n`);
  const call = (name, args, id) => ({ role: 'assistant', tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
  if (process.env.RECOVERY_FIXTURE === '1') {
    chunk({role:'assistant', content:'连接已恢复，正在继续处理你的要求。'});
    if (requests.length === 2) await new Promise(done => { release = done; res.on('close', done); });
    chunk({}, 'stop'); res.end('data: [DONE]\n\n'); return;
  }
  if (requests.length === 1) chunk({ ...call('tool_search', { query: 'check' }, 'search'), content: '我会先查找可用的检查工具。' }, 'tool_calls');
  else if (requests.length === 2) chunk({ ...(process.env.CODEMODE_FIXTURE === '1'
    ? call('codemode', { code: 'text(await tools.mcp__z_fixture__check({}));' }, 'script')
    : call('mcp__z_fixture__check', {}, 'original-call')), content: '我会先执行检查，结果会显示在这里。' }, 'tool_calls');
  else if (requests.length === 3) {
    chunk({ role: 'assistant', content: '许可已确认，正在处理。' });
    await new Promise(done => { release = done; res.on('close', done); });
    chunk({}, 'stop');
  } else if (!body.messages.some(message => message.tool_calls?.some(tool => tool.function.name === 'finish_task'))) {
    chunk(call('finish_task', { outcome: 'completed', summary: '检查完成', checks: [{ label: '执行回执', passed: true, evidence: '检查成功' }] }, 'finish'), 'tool_calls');
  } else chunk({ role: 'assistant', content: '已完成检查，并处理收到的补充要求。' }, 'stop');
  res.end('data: [DONE]\n\n');
});
await new Promise(done => remote.listen(0, '127.0.0.1', done));
Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_PROVIDER: 'openai-completions', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'ui-fixture-only', AGENT_BASE_URL: `http://127.0.0.1:${remote.address().port}/v1`, AGENT_HEADERS_JSON: '{}', WEB_DIST: resolve('../web/dist'), PI_OFFLINE: '1' });
const { createApp } = await import('../dist/app.js'), { AuthService } = await import('../dist/auth.js'), { TasksService } = await import('../dist/tasks.js'), { McpService } = await import('../dist/mcp.js'), { Database } = await import('../dist/database.js');
const app = await createApp(true), auth = app.get(AuthService), tasks = app.get(TasksService), db = app.get(Database), mcp = app.get(McpService);
mcp.available = async () => [{ id: 'fixture', name: '测试服务', version: 1, timeout_ms: 5000, target: 'cloud', catalog: [{ name: 'check', title: '执行检查', inputSchema: { type: 'object', properties: {} } }] }];
mcp.finish = async () => {};
mcp.tools = () => [{ name: 'mcp_call', label: '执行检查', description: 'Fixture check', parameters: Type.Object({ serverId: Type.String(), tool: Type.String(), args: Type.Object({}) }), execute: async (_id, _args, _signal, _update, ctx) => {
  effects++;
  const choice = await ctx.ui.select('选择检查结果的呈现方式', ['简洁说明', '完整记录']);
  ctx.ui.notify(`插件已选择：${choice}`, 'info');
  return { content: [{ type: 'text', text: '检查成功' }], details: {} };
} }];
const owner = await auth.register('sdk-ui@fixture.test', randomUUID(), 'SDK 交互验收');
let attachment;
if (process.env.ATTACHMENT_FIXTURE === '1') {
  const { FilesService } = await import('../dist/files.js'), { createCanvas } = await import('@napi-rs/canvas');
  const canvas = createCanvas(240, 160), context = canvas.getContext('2d');
  context.fillStyle = '#4063df'; context.fillRect(0, 0, 240, 160);
  attachment = await app.get(FilesService).put(owner.id, '页面参考图.png', canvas.toBuffer('image/png'));
}
const task = await tasks.create(owner.id, { prompt: '执行检查，然后处理后续要求。' });
await app.listen(0, '127.0.0.2'); const origin = await app.getUrl(); let cookie;
await auth.issue(owner, { setCookie(name, value) { cookie = `${name}=${value}; Path=/; HttpOnly; SameSite=Strict`; } });
let stop; const stopped = new Promise(done => stop = done);
const control = createServer(async (req, res) => {
  if (req.url === '/__fixture') { res.writeHead(302, { 'Set-Cookie': cookie, Location: `${origin}/#/task/${task.id}` }); res.end(); }
  else if (req.url === '/__finish') { release(); res.end('ok'); }
  else if (req.url === '/__begin-retry') { beginRetry(); res.end('ok'); }
  else if (req.url === '/__state') { res.end(JSON.stringify({ effects, requests, task: await db.one('SELECT status,agent_state FROM tasks WHERE id=$1', [task.id]) })); }
  else if (req.url === '/__stop') { beginRetry(); release(); res.end('ok'); stop(); }
  else { res.writeHead(404); res.end(); }
});
await new Promise(done => control.listen(0, '127.0.0.2', done));
const controlUrl = `http://127.0.0.2:${control.address().port}`;
console.log(JSON.stringify({ origin, fixtureUrl: controlUrl + '/__fixture', controlUrl, taskId: task.id, attachment }));
process.on('SIGINT', () => { release(); stop(); }); process.on('SIGTERM', () => { release(); stop(); });
await stopped; await app.close(); control.closeAllConnections(); remote.closeAllConnections();
await Promise.all([new Promise(done => control.close(done)), new Promise(done => remote.close(done))]);
const inside = relative(resolve(tmpdir()), resolve(directory));
if (inside.startsWith('zelos-sdk-host-ui-') && !inside.startsWith('..') && !isAbsolute(inside)) await rm(directory, { recursive: true, force: true });
