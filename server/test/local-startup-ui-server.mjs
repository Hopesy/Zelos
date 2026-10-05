// Isolated data for the cloud/local space UI. Native grant handling is covered by local-space-binding.test.mjs.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
const directory = await mkdtemp(join(tmpdir(), 'zelos-local-ui-'));
Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_MODEL: '', AGENT_API_KEY: '', AGENT_HEADERS_JSON: '{}', WEB_DIST: resolve('../web/dist'), PI_OFFLINE: '1' });
const { createApp } = await import('../dist/app.js');
const { Database } = await import('../dist/database.js');
const { AuthService } = await import('../dist/auth.js');
const { DeviceExecution } = await import('../dist/device-execution.js');
const app = await createApp(true), db = app.get(Database), auth = app.get(AuthService), devices = app.get(DeviceExecution);
const owner = await auth.register('local-ui@zelos.test', randomUUID(), '空间验收');
const device = await devices.register(owner.id, { name:'UI runtime', platform:'win32' });
const ready = await devices.bind(owner.id, device.id, { id: randomUUID(), name:'当前本地空间' });
const missing = await devices.bind(owner.id, device.id, { id: randomUUID(), name:'待选择文件夹的空间' });
await app.listen(0, '127.0.0.2');
const origin = await app.getUrl();
let cookie, stop;
await auth.issue(owner, { setCookie(name,value) { cookie = `${name}=${value}; Path=/; HttpOnly; SameSite=Strict`; } });
const stopping = new Promise(done => { stop=done; });
const entry = createServer((req,res) => {
  if(req.url==='/__fixture') { res.writeHead(302,{'Set-Cookie':cookie,Location:origin+'/#/'});res.end();return; }
  if(req.url==='/__stop'&&req.method==='POST') { res.end('closing');stop();return; }
  res.writeHead(404);res.end();
});
await new Promise(done=>entry.listen(0,'127.0.0.2',done));
const controlUrl=`http://127.0.0.2:${entry.address().port}`;
console.log(JSON.stringify({origin,fixtureUrl:controlUrl+'/__fixture',controlUrl,ownerId:owner.id,deviceId:device.id,ready,missing}));
process.on('SIGINT',stop);process.on('SIGTERM',stop);
await stopping;await app.close();entry.closeAllConnections();await new Promise(done=>entry.close(done));
const inside=relative(resolve(tmpdir()),resolve(directory));
if(inside.startsWith('zelos-local-ui-')&&!inside.startsWith('..')&&!isAbsolute(inside))await rm(directory,{recursive:true,force:true});
