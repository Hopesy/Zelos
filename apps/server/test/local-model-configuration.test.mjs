import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import localModels from '../model-configuration.cjs';
import sharedSession from '../../desktop/runtime/shared-session.cjs';
import { readDesktopConfiguration } from '../dist/cli/configuration.js';
import { answerTitleRequest } from './helpers/model-title-fixture.mjs';

test('an empty service selection stays disabled on disk while retaining encrypted connection credentials',async t=>{
  const home=await mkdtemp(join(tmpdir(),'zelos-model-disabled-'));t.after(()=>rm(home,{recursive:true,force:true}));
  const model={provider:'openai-completions',baseUrl:'https://model.invalid/v1',model:'selected',modelIds:['selected'],apiKey:'retained-fixture-key',headers:{'X-Private':'retained-header'}};
  localModels.write(home,{model});
  const disabled={model:{...model,model:'',modelIds:[]}};
  assert.throws(()=>localModels.write(home,disabled),/模型配置/);
  localModels.write(home,disabled,{source:'service',allowDisabled:true});
  const restored=localModels.read(home);
  assert.equal(localModels.summary(home).configured,false);assert.equal(restored.model.model,'');assert.deepEqual(restored.model.modelIds,[]);
  assert.equal(restored.model.apiKey,model.apiKey);assert.deepEqual(restored.model.headers,model.headers);
  assert.doesNotMatch(await readFile(join(home,'models.json'),'utf8'),/retained-fixture-key|retained-header/);
  localModels.write(home,{model:{...restored.model,model:'selected',modelIds:['selected']}});
  assert.equal(localModels.summary(home).configured,true);
});

test('fresh npm CLI initializes shared home, configures locally and executes with desktop offline', { timeout: 90000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-local-model-')), home = join(directory, '运行 目录');
  const entry = process.env.ZELOS_TEST_CLI_ENTRY || fileURLToPath(new URL('../../../scripts/zelos.mjs', import.meta.url));
  const node = process.env.ZELOS_TEST_CLI_NODE || process.execPath;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:AGENT_|ZELOS_|DOTENV_|DATA_DIR$|DATABASE_URL$)/.test(key)));
  Object.assign(env, { ZELOS_HOME: home, PI_OFFLINE: '1' });
  const errors = [], requests = [];
  const server = createServer(async (req, res) => {
    try {
      assert.match(req.url, /^\/v1\//, 'Only the model fixture is contacted');
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw); if (answerTitleRequest(body, res)) return;
      requests.push(body); assert.equal(req.headers.authorization, 'Bearer local-model-secret');
      assert.equal(body.model, 'standalone-main');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: ' + JSON.stringify({ id: randomUUID(), object: 'chat.completion.chunk', created: 1, model: body.model,
        choices: [{ index: 0, delta: { role: 'assistant', content: 'LOCAL_CONFIG_OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 } }) + '\n\ndata: [DONE]\n\n');
    } catch (error) { errors.push(error); res.writeHead(500); res.end('fixture error'); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(async () => {
    server.closeAllConnections(); await new Promise(done => server.close(done));
    const rel = relative(resolve(tmpdir()), directory); assert.ok(rel.startsWith('zelos-local-model-') && !isAbsolute(rel));
    await rm(directory, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  });
  const run = (args, input = '') => new Promise((done, reject) => {
    const child = spawn(node, [entry, ...args], { cwd: directory, env, windowsHide: true });
    let stdout = '', stderr = ''; child.stdout.on('data', c => stdout += c); child.stderr.on('data', c => stderr += c);
    child.stdin.on('error', () => {}); child.stdin.end(input);
    child.on('error', reject); child.on('close', code => done({ code, stdout, stderr }));
  });
  let result = await run(['init']); assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).configured, false);
  const settings = { version: 1, desktop: { theme: 'dark', serverUrl: 'https://offline.invalid' }, server: { port: 9911 } };
  await writeFile(join(home, 'settings.json'), JSON.stringify(settings));
  result = await run(['configure', '--provider', 'openai-completions', '--base-url', `http://127.0.0.1:${server.address().port}/v1`, '--model', 'standalone-main', '--child-model', 'standalone-child', '--api-key-stdin'], 'local-model-secret\n');
  assert.equal(result.code, 0, result.stderr); assert.doesNotMatch(result.stdout + result.stderr, /local-model-secret/);
  const stored = await readFile(join(home, 'models.json'), 'utf8'); assert.doesNotMatch(stored, /local-model-secret/);
  assert.equal(JSON.parse(stored).providers[0].model, 'standalone-main');
  result = await run(['init']); assert.equal(result.code, 0);
  assert.equal(await readFile(join(home, 'models.json'), 'utf8'), stored);
  assert.deepEqual(JSON.parse(await readFile(join(home, 'settings.json'), 'utf8')), settings);
  result = await run(['exec', '--cwd', directory, '--json', '--no-user-resources', 'use local configuration']);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(JSON.parse(result.stdout.trim().split('\n').at(-1)).output, 'LOCAL_CONFIG_OK');
  assert.ok(requests.length); assert.deepEqual(errors, []);
  const model = localModels.read(home); assert.equal(model.subtaskModel.model, 'standalone-child');
  assert.equal(model.model.apiKey, 'local-model-secret');
  result = await run(['configure', '--base-url', 'https://different-model.invalid/v1', '--model', 'new-main']);
  assert.equal(result.code, 2); assert.equal(await readFile(join(home, 'models.json'), 'utf8'), stored);
  result = await run(['configure', '--base-url', 'https://different-model.invalid/v1', '--model', 'new-main', '--api-key-stdin'], 'new-local-secret\n');
  assert.equal(result.code, 0, result.stderr); assert.doesNotMatch(result.stdout + result.stderr, /new-local-secret/);
  assert.equal(localModels.read(home).subtaskModel, null);
  assert.notEqual(localModels.read(home).revision, model.revision);
});

test('desktop imports CLI configuration and writes the same encrypted local file after model changes', async t => {
  const home = await mkdtemp(join(tmpdir(), 'zelos-model-sync-')), ownerId = randomUUID(), origin = 'https://zelos.invalid';
  t.after(() => rm(home, { recursive: true, force: true }));
  const model = { provider: 'openai-completions', baseUrl: 'https://model.invalid/v1', model: 'local-main', apiKey: 'shared-private-key', headers: { 'X-Private': 'header-secret' } };
  localModels.write(home, { model, subtaskModel: { provider: 'zelos', model: 'local-child' } });
  let remoteModel, remoteChild, interrupted = false;
  const calls = [];
  const session = { fetch: async (url, options) => {
    const path = new URL(url).pathname; calls.push(path);
    if (path === '/api/auth/me') return Response.json({ id: ownerId });
    if (path === '/api/models') { remoteModel = JSON.parse(options.body); return Response.json({ configured: true }); }
    if (path === '/api/settings') { remoteChild = JSON.parse(options.body).subtaskModel; return Response.json({ id: ownerId }); }
    assert.equal(path, '/api/models/cli-configuration');
    if (interrupted) localModels.write(home, { model: { ...model, model: 'concurrent-cli-edit' }, subtaskModel: null });
    return Response.json({ ownerId, model: remoteModel, subtaskModel: remoteChild });
  } };
  await sharedSession.syncDesktopModels(home, session, origin);
  assert.equal(remoteModel.model, 'local-main'); assert.equal(remoteChild.model, 'local-child');
  assert.equal(localModels.read(home).source, 'desktop');
  remoteModel = { ...model, model: 'desktop-updated' };
  await sharedSession.syncDesktopModels(home, session, origin, { preferLocal: false });
  const stored = await readFile(join(home, 'models.json'), 'utf8');
  assert.doesNotMatch(stored, /shared-private-key|header-secret/);
  const configuration = await readDesktopConfiguration({ home, settings: { desktop: { serverUrl: origin } } });
  assert.equal(configuration.model.model, 'desktop-updated'); assert.equal(configuration.model.apiKey, 'shared-private-key');
  interrupted = true;
  const result = await sharedSession.syncDesktopModels(home, session, origin);
  assert.equal(result.changedDuringSync, true); assert.equal(localModels.read(home).model.model, 'concurrent-cli-edit');
});
