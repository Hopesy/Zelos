// Isolated browser acceptance fixture. Never uses the user's database or model.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
const directory = await mkdtemp(join(tmpdir(), 'zelos-receipts-ui-'));
Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_MODEL: '', AGENT_API_KEY: '', AGENT_HEADERS_JSON: '{}', WEB_DIST: resolve('../web/dist'), PI_OFFLINE: '1' });
const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { AuthService } = await import('../dist/auth.js'), { FilesService } = await import('../dist/files.js');
const app = await createApp(true), db = app.get(Database), auth = app.get(AuthService), files = app.get(FilesService);
const owner = await auth.register('receipts@zelos.test', randomUUID(), '回执验收');
const id = randomUUID(), runId = randomUUID(), otherId = randomUUID();
const state = { runId, phase: 'halted', startedAt: Date.now(), tools: 1, turns: 2, tokens: 920, retryCount: 0, compactions: 0, policy: { maxTurns: 30, maxTools: 60, maxTokens: 200000 }, steps: [{ id: 'write', title: '整理项目周报', status: 'completed', evidence: '已生成周报文件' }, { id: 'verify', title: '回读并核对内容', status: 'pending' }], summary: '完成回执未能保存，需要核对实际结果' };
await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,error,agent_state) VALUES($1,$2,'项目周报整理','整理本周项目进展，生成一份 Markdown 周报。','failed','文件已生成，但完成回执保存失败；请核对已有成果后继续。',$3)", [id, owner.id, JSON.stringify(state)]);
await db.query("INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,'user','整理本周项目进展，生成一份 Markdown 周报。'),($3,$2,'assistant','周报文件已保存。完成确认时出现中断，请先核对已有文件，避免重复写入。')", [randomUUID(), id, randomUUID()]);
const file = await files.put(owner.id, '项目周报.md', Buffer.from('# 项目周报\n\n- 完成 Agent 工具执行与恢复改造。\n- 已补充操作核对和任务检查点。\n- 下一步继续核验成果。\n'), { taskId: id, kind: 'artifact' });
for (const [type, data] of [
  ['execution', state], ['tool_start', { id: 'fixture-write', name: 'write_file', runId, executionTarget: 'cloud', input: { text: JSON.stringify({ path: '项目周报.md', content: '# 项目周报\n...' }, null, 2) } }],
  ['tool_receipt', { key: 'write_file:fixture-write', name: 'write_file', runId, status: 'started', digest: 'fixture-only' }],
  ['tool_end', { id: 'fixture-write', name: 'write_file', runId, durationMs: 430, error: true, output: { text: '完成回执未能保存，需要核对已有文件' } }],
  ['artifact', file], ['artifact_present', { fileIds: [file.id], runId }], ['state', { status: 'failed' }],
]) await db.query('INSERT INTO events(task_id,type,data) VALUES($1,$2,$3)', [id, type, JSON.stringify(data)]);
await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES($1,$2,'另一条对话','查看项目进展','completed')", [otherId, owner.id]);
await db.query("INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,'assistant','这条对话没有需要核对的操作。')", [randomUUID(), otherId]);
await app.listen(0, '127.0.0.2');
const origin = await app.getUrl();
let cookie;
await auth.issue(owner, { setCookie(name, value) { cookie = `${name}=${value}; Path=/; HttpOnly; SameSite=Strict`; } });
const entry = createServer((req, res) => {
  if (req.url !== '/__receipt_fixture') { res.writeHead(404); res.end(); return; }
  res.writeHead(302, { 'Set-Cookie': cookie, Location: `${origin}/#/task/${id}` }); res.end();
});
await new Promise(done => entry.listen(0, '127.0.0.2', done));
console.log(JSON.stringify({ origin, fixtureUrl: `http://127.0.0.2:${entry.address().port}/__receipt_fixture`, taskId: id, otherId, directory, pid: process.pid }));
let closing = false;
async function stop() {
  if (closing) return; closing = true; await app.close(); entry.closeAllConnections(); await new Promise(done => entry.close(done));
  const inside = relative(resolve(tmpdir()), resolve(directory));
  if (inside.startsWith('zelos-receipts-ui-') && !inside.startsWith('..') && !isAbsolute(inside)) await rm(directory, { recursive: true, force: true });
  process.exit();
}
process.on('SIGINT', stop); process.on('SIGTERM', stop);
