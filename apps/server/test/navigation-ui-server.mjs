// Isolated search/notification fixture. No model calls or user data.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const directory = await mkdtemp(join(tmpdir(), 'zelos-navigation-ui-'));
Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_MODEL: '', AGENT_API_KEY: '', AGENT_HEADERS_JSON: '{}', WEB_DIST: resolve('../web/dist'), PI_OFFLINE: '1' });
const { createApp } = await import('../dist/app.js');
const { Database } = await import('../dist/database.js');
const { AuthService } = await import('../dist/auth.js');
const { ActivityService } = await import('../dist/activity.js');
const app = await createApp(true), db = app.get(Database), auth = app.get(AuthService);
const owner = await auth.register('navigation@zelos.test', randomUUID(), '导航验收');
const other = await auth.register('private@zelos.test', randomUUID(), '其他账号');
const taskIds = [], keyword = '灯塔检索验收';
for (let index = 0; index < 26; index++) {
  const id = randomUUID();
  taskIds.push(id);
  await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES($1,$2,$3,'讨论季度工作安排','completed')", [id, owner.id, `季度工作记录 ${index + 1}`]);
  await db.query('INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,$3,$4)', [randomUUID(), id, index % 2 ? 'user' : 'assistant', `这条历史消息包含${keyword}，支持从聊天正文找到对应记录。`]);
}
await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES($1,$2,'其他账号的私密聊天',$3,'completed')", [randomUUID(), other.id, keyword]);
await db.query("INSERT INTO projects(id,owner_id,title,description) VALUES($1,$2,'独立项目匹配',$3)", [randomUUID(), owner.id, keyword]);
await app.get(ActivityService).notify(db, { owner: owner.id, key: 'navigation-fixture', title: '季度工作记录已完成', status: 'completed', taskId: taskIds[0] });

await app.listen(0, '127.0.0.2');
const origin = await app.getUrl();
let cookie, stop;
await auth.issue(owner, { setCookie(name, value) { cookie = `${name}=${value}; Path=/; HttpOnly; SameSite=Strict`; } });
const stopping = new Promise(done => { stop = done; });
const entry = createServer((req, res) => {
  if (req.url === '/__fixture') { res.writeHead(302, { 'Set-Cookie': cookie, Location: origin + '/#/' }); res.end(); return; }
  if (req.url === '/__stop' && req.method === 'POST') { res.end('Fixture closing'); stop(); return; }
  res.writeHead(404); res.end();
});
await new Promise(done => entry.listen(0, '127.0.0.2', done));
const controlUrl = `http://127.0.0.2:${entry.address().port}`;
console.log(JSON.stringify({ origin, fixtureUrl: controlUrl + '/__fixture', controlUrl, taskIds, keyword, directory, pid: process.pid }));
process.on('SIGINT', stop); process.on('SIGTERM', stop);
await stopping;
await app.close(); entry.closeAllConnections(); await new Promise(done => entry.close(done));
const inside = relative(resolve(tmpdir()), resolve(directory));
if (inside.startsWith('zelos-navigation-ui-') && !inside.startsWith('..') && !isAbsolute(inside)) await rm(directory, { recursive: true, force: true });
