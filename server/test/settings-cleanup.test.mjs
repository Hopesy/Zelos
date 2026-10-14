import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { replyStyleInstruction } from '../dist/reply-style.js';
import { createGeneralPreferences, validate } from '../../desktop/main/general-preferences.cjs';

test('desktop settings apply actual power, login and proxy APIs and roll back failed saves', async () => {
  let stored, openAtLogin = false, proxyValue, blocker = 0;
  const stopped = [];
  const dependencies = {
    app: { isPackaged: true, getLoginItemSettings: () => ({ openAtLogin }), setLoginItemSettings: value => { openAtLogin = value.openAtLogin; } },
    session: { setProxy: async value => { proxyValue = value; }, closeAllConnections: async () => {} },
    powerSaveBlocker: { start: kind => { assert.ok(['prevent-app-suspension','prevent-display-sleep'].includes(kind)); return ++blocker; }, stop: id => stopped.push(id) },
    read: () => ({}), write: value => { stored = value; },
  };
  const service = createGeneralPreferences(dependencies); await service.initialize();
  assert.equal(proxyValue.mode, 'system');
  await service.save({ lockRun: 'background', proxyMode: 'manual', proxyUrl: 'http://127.0.0.1:7890' });
  assert.equal(stored.lockRun, 'background'); assert.equal(proxyValue.proxyRules, 'http://127.0.0.1:7890');
  if (service.status().supportsAutoStart) { await service.save({ autoStart: true }); assert.equal(openAtLogin, true); }
  assert.throws(() => validate({ proxyMode:'manual', proxyUrl:'http://user:password@proxy.test' }));
  assert.throws(() => validate({ arbitrary: true }));
  assert.throws(() => validate({ autoStart: 'yes' }));
  dependencies.write = () => { throw Error('disk failed'); };
  const failed = createGeneralPreferences({ ...dependencies, read: () => stored });
  await assert.rejects(failed.save({ lockRun:'off', proxyMode:'direct' }), /disk failed/);
  assert.equal(failed.status().lockRun, 'background'); assert.equal(proxyValue.mode, 'fixed_servers');
  failed.stop(); service.stop(); assert.ok(stopped.length);
});

test('removed collaboration/export APIs are unavailable; preferences persist and ownership is isolated', {timeout:60000}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zelos-settings-'));
  Object.assign(process.env, { DATA_DIR:dir, DATABASE_URL:'', NODE_ENV:'test', ALLOW_REGISTRATION:'true', AGENT_MODEL:'', AGENT_API_KEY:'' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js');
  const app = await createApp(true), server = app.getHttpAdapter().getInstance();
  t.after(async () => { await app.close(); await rm(dir,{recursive:true,force:true}); });
  const api = async (method,path,payload,cookie) => {
    const r = await server.inject({method,url:'/api'+path,payload,headers:cookie?{cookie}:{}});
    return {status:r.statusCode,data:r.json(),cookie:r.cookies.map(c=>c.name+'='+c.value).join('; ')};
  };
  const owner = await api('POST','/auth/register',{email:'owner@settings.test',password:'Settings-test-2026',name:'Owner'});
  const other = await api('POST','/auth/register',{email:'other@settings.test',password:'Settings-test-2026',name:'Other'});
  for (const [method,path] of [['GET','/teams'],['POST','/teams'],['POST','/teams/accept'],['GET','/account/export'],['GET','/account/configuration/export'],['GET','/runtime/configuration']]) {
    assert.equal((await api(method,path,undefined,owner.cookie)).status,404,path);
  }
  const project = (await api('POST','/projects',{title:'Private project'},owner.cookie)).data;
  assert.equal((await api('GET','/projects/'+project.id,undefined,other.cookie)).status,404);
  assert.equal((await api('PATCH','/projects/'+project.id,{title:'Intruder'},other.cookie)).status,404);
  assert.deepEqual((await api('GET','/projects',undefined,other.cookie)).data,[]);
  const id = randomUUID();
  await app.get(Database).query("INSERT INTO tasks(id,owner_id,project_id,title,prompt,status) VALUES($1,$2,$3,'Private','Secret','completed')",[id,owner.data.id,project.id]);
  assert.equal((await api('GET','/tasks/'+id,undefined,other.cookie)).status,404);
  for (const replyStyle of ['default','concise','professional','friendly','detailed','creative']) {
    assert.equal((await api('PATCH','/settings',{replyStyle,theme:'dark',customInstructions:'Keep this instruction'},owner.cookie)).status,200);
    assert.equal((await api('GET','/auth/me',undefined,owner.cookie)).data.settings.replyStyle,replyStyle);
    if (replyStyle !== 'default') assert.match(replyStyleInstruction(replyStyle), /自定义指令优先/);
  }
  assert.equal((await api('PATCH','/settings',{theme:'forest'},owner.cookie)).status,400);
  assert.equal((await api('PATCH','/settings',{replyStyle:'invalid'},owner.cookie)).status,400);
  for (const processDisplay of ['concise','detailed']) {
    assert.equal((await api('PATCH','/settings',{processDisplay},owner.cookie)).status,200);
    assert.equal((await api('GET','/auth/me',undefined,owner.cookie)).data.settings.processDisplay,processDisplay);
  }
  assert.equal((await api('PATCH','/settings',{processDisplay:'invalid'},owner.cookie)).status,400);
  assert.equal((await api('GET','/auth/me',undefined,other.cookie)).data.settings.processDisplay,undefined);
  assert.equal((await api('PATCH','/settings',{clientNotifications:false,notificationSound:'calm'},owner.cookie)).status,200);
  const preferences=(await api('GET','/auth/me',undefined,owner.cookie)).data.settings;
  assert.equal(preferences.clientNotifications,false); assert.equal(preferences.notificationSound,'calm');
  assert.equal((await api('PATCH','/settings',{notificationSound:'invalid'},owner.cookie)).status,400);
  assert.equal((await api('GET','/auth/me',undefined,other.cookie)).data.settings.replyStyle,undefined);
  assert.equal((await api('GET','/usage',undefined,owner.cookie)).status,200);
  assert.equal((await api('GET','/audit',undefined,owner.cookie)).status,404);
});
