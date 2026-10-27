// Isolated plugin UI fixture: temporary account/database and local MCP only.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { respond } from './mcp-fixture.mjs';

const directory = await mkdtemp(join(tmpdir(), 'zelos-plugins-ui-'));
const mock = createServer(async (req, res) => {
  if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
  let raw = ''; for await (const chunk of req) raw += chunk;
  try { const result = await respond(JSON.parse(raw)); res.writeHead(result ? 200 : 202, { 'Content-Type': 'application/json' }); res.end(result ? JSON.stringify(result) : ''); }
  catch { res.writeHead(400); res.end(); }
});
await new Promise(done => mock.listen(0, '127.0.0.1', done));
const mcpUrl = `http://127.0.0.1:${mock.address().port}/mcp`;
Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', ZELOS_TEST_ALLOW_LOOPBACK: 'true', AGENT_MODEL: '', AGENT_API_KEY: '', AGENT_HEADERS_JSON: '{}', WEB_DIST: resolve('../web/dist'), PI_OFFLINE: '1' });
const { createApp } = await import('../dist/app.js');
const { Database } = await import('../dist/database.js');
const { AuthService } = await import('../dist/auth.js');
const app = await createApp(true), db = app.get(Database), auth = app.get(AuthService);
const owner = await auth.register('plugins@zelos.test', randomUUID(), '插件验收');
await db.query("INSERT INTO skills(id,owner_id,name,instructions,enabled) VALUES($1,$2,'已有技能','保留已有账号的自定义指令',true)", [randomUUID(), owner.id]);
await app.listen(0, '127.0.0.2');
const origin = await app.getUrl();
let cookie, stop;
await auth.issue(owner, { setCookie(name, value) { cookie = `${name}=${value}; Path=/; HttpOnly; SameSite=Strict`; } });
const stopping = new Promise(done => { stop = done; });
const entry = createServer((req, res) => {
  if (req.url === '/__fixture') { res.writeHead(302, { 'Set-Cookie': cookie, Location: origin + '/#/market/experts' }); res.end(); return; }
  if (req.url === '/__stop' && req.method === 'POST') { res.end('Fixture closing'); stop(); return; }
  res.writeHead(404); res.end();
});
await new Promise(done => entry.listen(0, '127.0.0.2', done));
const controlUrl = `http://127.0.0.2:${entry.address().port}`;
console.log(JSON.stringify({ origin, fixtureUrl: controlUrl + '/__fixture', controlUrl, mcpUrl, directory, pid: process.pid }));
process.on('SIGINT', stop); process.on('SIGTERM', stop);
await stopping;
await app.close(); mock.closeAllConnections(); entry.closeAllConnections();
await Promise.all([new Promise(done => mock.close(done)), new Promise(done => entry.close(done))]);
const inside = relative(resolve(tmpdir()), resolve(directory));
if (inside.startsWith('zelos-plugins-ui-') && !inside.startsWith('..') && !isAbsolute(inside)) await rm(directory, { recursive: true, force: true });
