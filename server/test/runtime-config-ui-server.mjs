// Isolated browser QA for desktop-only discovery UI. No real credentials, tools or user profiles.
import { mkdtemp, mkdir, writeFile, readFile, cp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import runtime from '../runtime-home.cjs';
import resources from '../local-resources.cjs';
import { createStorage } from '../../desktop/main/storage.cjs';
const directory = await mkdtemp(join(tmpdir(), 'zelos-runtime-ui-')), home = join(directory, 'home'), personal = join(directory, 'personal');
Object.assign(process.env, { ZELOS_HOME: home, DATA_DIR: join(home, 'data'), DATABASE_URL: '', NODE_ENV: 'desktop', ALLOW_REGISTRATION: 'true', AGENT_MODEL: '', AGENT_API_KEY: '', WEB_DIST: join(directory, 'web'), PI_OFFLINE: '1' });
runtime.initializeHome();
const skill = join(personal, '.claude', 'skills', 'report-review'); await mkdir(skill, { recursive: true });
await writeFile(join(skill, 'SKILL.md'), '---\nname: report-review\ndescription: Review reports and preserve source references\n---\nCheck sources and structure before delivering a report.');
await writeFile(join(personal, '.claude.json'), JSON.stringify({ mcpServers: { 'docs-search': { url: 'https://example.test/mcp', headers: { Authorization: 'fixture-hidden' } } } }));
const local = resources.createLocalResources({ home, userHome: personal });
let storagePreferences = {};
const storage = createStorage({ home, userHome:personal, read:()=>storagePreferences, write:value=>storagePreferences=value, win:()=>undefined, shell:{openPath:async()=>''}, dialog:{showOpenDialog:async()=>{const path=join(personal,'Chosen');await mkdir(path,{recursive:true});return {canceled:false,filePaths:[path]};}} });
let origin, cookie, stop; const stopped = new Promise(done => stop = done);
const control = createServer(async (req, res) => {
  try {
    if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') { res.end(); return; }
    if (req.url === '/__fixture') { res.writeHead(302, { 'Set-Cookie': cookie, Location: origin + '/#/settings/general' }); res.end(); return; }
    if (req.url === '/__stop' && req.method === 'POST') { res.end('closing'); stop(); return; }
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/list') { res.end(JSON.stringify(await local.list())); return; }
    if (req.url === '/storage') { res.end(JSON.stringify(await storage.status())); return; }
    if (req.url === '/storage/choose' && req.method === 'POST') { res.end(JSON.stringify(await storage.chooseDirectory())); return; }
    if (req.url === '/notify' && req.method === 'POST') {
      await app.get(Database).query("INSERT INTO notifications(id,owner_id,event_key,title,status) VALUES($1,$2,$3,$4,'completed')",[randomUUID(),owner.id,randomUUID(),'存储与通知验收任务已完成']);
      res.end('{}'); return;
    }
    let body = ''; for await (const part of req) body += part;
    if (req.url === '/prepare') { res.end(JSON.stringify(await local.prepare(JSON.parse(body).id))); return; }
    if (req.url === '/install') {
      const item = await local.prepare(JSON.parse(body).id);
      const result = await fetch(origin + '/api/skill-packages', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: req.headers.cookie || '' }, body: JSON.stringify({ name: item.name, files: item.files }) });
      res.statusCode = result.status; res.end(await result.text()); return;
    }
    res.statusCode = 404; res.end('{}');
  } catch (error) { res.statusCode = 500; res.end(JSON.stringify({ message: error.message })); }
});
await new Promise(done => control.listen(0, '127.0.0.2', done));
const controlUrl = `http://127.0.0.2:${control.address().port}`;
await cp(resolve('../web/dist'), process.env.WEB_DIST, { recursive: true });
const bridge = `const request=async(path,id)=>{const r=await fetch(${JSON.stringify(controlUrl)}+path,{method:id?'POST':'GET',credentials:'include',headers:id?{'Content-Type':'application/json'}:{},body:id?JSON.stringify({id}):undefined});const data=await r.json();if(!r.ok)throw Error(data.message);return data;};window.zelosDesktop={platform:'win32',local:true,general:{status:async()=>({lockRun:'off',proxyMode:'system',proxyUrl:'',autoStart:false,supportsAutoStart:false})},storage:{status:()=>request('/storage'),open:async()=>{},chooseDirectory:()=>request('/storage/choose',true)},resources:{list:()=>request('/list'),prepare:id=>request('/prepare',id),installSkill:id=>request('/install',id)}};`;
const index = join(process.env.WEB_DIST, 'index.html'); await writeFile(index, (await readFile(index, 'utf8')).replace('</head>', '<script>' + bridge + '</script></head>'));
const { createApp } = await import('../dist/app.js'), { AuthService } = await import('../dist/auth.js'), { Database } = await import('../dist/database.js');
const app = await createApp(true), auth = app.get(AuthService);
const owner = await auth.register('runtime-ui@zelos.test', randomUUID(), '设置验收');
if (process.env.ZELOS_QA_USAGE === '1') {
  const db=app.get(Database),now=new Date();
  for(let i=0;i<27;i++) {
    const task=randomUUID(),date=new Date(now);date.setDate(date.getDate()-(i%3));date.setHours(10,i,0,0);
    await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES($1,$2,$3,'Usage fixture','completed')",[task,owner.id,['季度报告整理','前端页面设计','项目资料检索'][i%3]]);
    await db.query("INSERT INTO usage_entries(id,owner_id,resource_id,kind,model,provider,input_tokens,output_tokens,cache_tokens,created) VALUES($1,$2,$3,'tokens',$4,$5,$6,$7,$8,$9)",[randomUUID(),owner.id,task,i===26?'':['deepseek-flash','gpt-5','claude-sonnet-4'][i%3],i%3===2?'anthropic':'openai-completions',1200+i*430,240+i*13,800+i*20,date.toISOString()]);
    if(i!==26) await db.query("UPDATE usage_entries SET cache_read_tokens=cache_tokens-$2,cache_write_tokens=$2 WHERE resource_id=$1",[task,i%3===2?200:0]);
  }
}
await auth.issue(owner, { setCookie(name, value) { cookie = `${name}=${value}; Path=/; HttpOnly; SameSite=Strict`; } });
await app.listen(0, '127.0.0.2'); origin = await app.getUrl();
console.log(JSON.stringify({ origin, fixtureUrl: controlUrl + '/__fixture', controlUrl, home }));
process.on('SIGINT', stop); process.on('SIGTERM', stop); await stopped;
await app.close(); control.closeAllConnections(); await new Promise(done => control.close(done));
await rm(directory, { recursive: true, force: true });
