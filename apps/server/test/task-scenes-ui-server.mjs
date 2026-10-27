// Isolated fixture: real API/storage, no model requests or user account changes.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
const directory = await mkdtemp(join(tmpdir(), 'zelos-scenes-ui-'));
Object.assign(process.env, { DATA_DIR: directory, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_MODEL: 'scene-fixture', AGENT_API_KEY: 'scene-fixture', AGENT_HEADERS_JSON: '{}', WEB_DIST: resolve('../web/dist'), PI_OFFLINE: '1' });
const { createApp } = await import('../dist/app.js');
const { Database } = await import('../dist/database.js');
const { AuthService } = await import('../dist/auth.js');
const { TasksService } = await import('../dist/tasks.js');
const app = await createApp(true), db = app.get(Database), auth = app.get(AuthService);
await app.get(TasksService).onModuleDestroy();
const owner = await auth.register('scenes-ui@zelos.test', randomUUID(), '场景验收');
await db.query('INSERT INTO skills(id,owner_id,name,instructions,kind,enabled) VALUES($1,$2,$3,$4,$5,true)', [randomUUID(),owner.id,'documents','Fixture document skill','skill']);
await app.listen(0, '127.0.0.2');
const origin = await app.getUrl();
let cookie, stop;
await auth.issue(owner, { setCookie(name,value) { cookie = `${name}=${value}; Path=/; HttpOnly; SameSite=Strict`; } });
const stopping = new Promise(done => { stop=done; });
const entry = createServer(async(req,res) => {
  if(req.url==='/__fixture') { res.writeHead(302,{'Set-Cookie':cookie,Location:origin+'/#/'});res.end();return; }
  if(req.url==='/__state') {res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await db.rows('SELECT id,prompt,scene_context,workspace_id,file_ids,permission_mode,status FROM tasks WHERE owner_id=$1 ORDER BY created',[owner.id])));return;}
  if(req.url==='/__stop'&&req.method==='POST') { res.end('closing');stop();return; }
  res.writeHead(404);res.end();
});
await new Promise(done=>entry.listen(0,'127.0.0.2',done));
const controlUrl=`http://127.0.0.2:${entry.address().port}`;
console.log(JSON.stringify({origin,fixtureUrl:controlUrl+'/__fixture',controlUrl,ownerId:owner.id}));
process.on('SIGINT',stop);process.on('SIGTERM',stop);
await stopping;await app.close();entry.closeAllConnections();await new Promise(done=>entry.close(done));
const inside=relative(resolve(tmpdir()),resolve(directory));
if(inside.startsWith('zelos-scenes-ui-')&&!inside.startsWith('..')&&!isAbsolute(inside))await rm(directory,{recursive:true,force:true});
