import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, rm, statfs } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

// Real source desktop + service; native container startup is excluded by the
// established local fixture. Capacity pressure uses thresholds, not disk filling.
test('source desktop displays actual HTTP capacity waiting, refresh recovery and narrow layout', { timeout: 90000 }, async t => {
  assert.ok(process.env.ZELOS_TEST_TEMP);
  const base = await mkdtemp(join(process.env.ZELOS_TEST_TEMP, 'ui-')), home = join(base, 'server');
  await mkdir(join(home, 'state'), { recursive: true });
  await writeFile(join(home, 'state/layout.json'), JSON.stringify({ version: 3, scope: 'accounts' }));
  const normal = { storage: { cleanup: { enabled: false }, budget: { volume: { reserveMiB: 1, warningMiB: 2, resumeMiB: 3 }, limits: { accountMiB: 2 } } } };
  await writeFile(join(home, 'settings.json'), JSON.stringify(normal));
  const changes = { DATA_DIR: home, ZELOS_HOME: home, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', PI_OFFLINE: '1', AGENT_MODEL: 'fixture', AGENT_API_KEY: 'fixture', AGENT_BASE_URL: 'http://127.0.0.1:9/v1', ZELOS_STORAGE_SCOPE: 'accounts', ZELOS_STORAGE_CONTROL_DIR: '' };
  const previous = Object.fromEntries(Object.keys(changes).map(key => [key, process.env[key]])); Object.assign(process.env, changes);
  let app, vite, child, timer, finished, executor;
  t.after(async () => {
    clearTimeout(timer);
    if (child && child.exitCode === null && child.signalCode === null) { child.kill(); await finished; }
    await vite?.close(); await app?.close(); await executor?.close();
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  await import('./helpers/no-container-bootstrap.mjs');
  const { createApp } = await import('../dist/app.js');
  app = await createApp(true, { headless: true }); await app.listen(0, '127.0.0.1'); const backend = await app.getUrl();
  const registered = await fetch(backend + '/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'pressure-ui@fixture.test', password: 'Pressure-ui-2026', name: '容量验收' }) });
  assert.equal(registered.status, 201, await registered.clone().text());
  const cookie = registered.headers.get('set-cookie').split(';')[0];
  const model = await fetch(backend + '/api/models', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'openai-completions', baseUrl: 'http://127.0.0.1:9/v1', model: 'fixture', apiKey: 'fixture' }) });
  assert.equal(model.status, 201, await model.clone().text());
  const body = new FormData(); body.append('file', new Blob([Buffer.alloc(1000, 3)]), 'fixture.bin');
  const uploaded = await fetch(backend + '/api/files', { method: 'POST', headers: { cookie }, body }); assert.equal(uploaded.status, 201, await uploaded.clone().text());
  const file = await uploaded.json();
  const { Database } = await import('../dist/database.js'), { TasksService } = await import('../dist/tasks.js');
  const db = app.get(Database), tasks = app.get(TasksService), owner = (await db.one('SELECT owner_id FROM files WHERE id=$1', [file.id])).owner_id;
  tasks.deferQueueStart();
  const { DeviceExecution } = await import('../dist/device-execution.js'), { LocalExecutor } = await import('../dist/executor/local.js');
  const devices = app.get(DeviceExecution), device = await devices.register(owner, { name: '验收执行器', platform: process.platform });
  const workspace = randomUUID(), deviceHome = join(base, 'device-home'), deviceState = join(deviceHome, 'executor'), project = join(base, 'project');
  await mkdir(join(deviceHome, 'state'), { recursive: true }); await mkdir(deviceState); await mkdir(project);
  await writeFile(join(deviceHome, 'state/layout.json'), JSON.stringify({ version: 3, scope: 'local' }));
  await writeFile(join(deviceHome, 'settings.json'), JSON.stringify(normal));
  await devices.bind(owner, device.id, { id: workspace, name: '设备容量项目' });
  executor = new LocalExecutor(deviceState, [{ id: workspace, root: project, name: '设备容量项目' }], async () => true, { storage: { home: deviceHome, ownerId: owner } });
  await executor.initialize(); await executor.maintenance.close(); await devices.attachEmbedded(owner, device.id, executor);
  const devicePath = `/api/devices/${device.id}/workspaces/${workspace}/storage`;
  assert.equal((await fetch(backend + devicePath)).status, 401);
  const deviceResponse = await fetch(backend + devicePath, { headers: { cookie } }); assert.equal(deviceResponse.status, 200, await deviceResponse.clone().text());
  const deviceStatus = await deviceResponse.json(); assert.equal(deviceStatus.source, 'executor-read-only'); assert.ok(!JSON.stringify(deviceStatus).includes(project));
  const executionPath=`/api/devices/${device.id}/workspaces/${workspace}/execution`;
  assert.equal((await fetch(backend+executionPath)).status,401);
  const executionResponse=await fetch(backend+executionPath,{headers:{cookie}});assert.equal(executionResponse.status,200);
  const executionStatus=await executionResponse.json();assert.equal(executionStatus.contractVersion,1);
  assert.equal(executionStatus.shell.status,process.platform==='win32'?'available':'unsupported');assert.ok(!JSON.stringify(executionStatus).includes(project));
  const other = await fetch(backend + '/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'other-device@fixture.test', password: 'Pressure-ui-2026', name: 'Other' }) });
  assert.equal(other.status, 201); assert.equal((await fetch(backend + devicePath, { headers: { cookie: other.headers.get('set-cookie').split(';')[0] } })).status, 404);
  assert.equal((await fetch(backend+executionPath,{headers:{cookie:other.headers.get('set-cookie').split(';')[0]}})).status,404);
  const task = await tasks.create(owner, { prompt: '容量等待验收', fileIds: [file.id] }, true);
  const disk = await statfs(home, { bigint: true }), free = Number(disk.bavail * disk.bsize / 1048576n);
  await writeFile(join(home, 'settings.json'), JSON.stringify({ storage: { ...normal.storage, budget: { ...normal.storage.budget, volume: { reserveMiB: free + 1024, warningMiB: free + 2048, resumeMiB: free + 3072 } } } }));
  await db.query("UPDATE tasks SET status='queued' WHERE id=$1", [task.id]); await tasks.tick();
  assert.equal((await db.one('SELECT agent_state FROM tasks WHERE id=$1', [task.id])).agent_state.storageWait.status, 'waiting');
  const { createServer } = await import('../../web/node_modules/vite/dist/node/index.js');
  const repo = fileURLToPath(new URL('../../../', import.meta.url));
  vite = await createServer({ configFile: join(repo, 'apps/web/vite.config.ts'), root: join(repo, 'apps/web'), cacheDir: join(base, 'vite'), server: { host: '127.0.0.1', port: 0, proxy: { '/api': { target: backend, changeOrigin: false, ws: true } }, watch: { ignored: ['**/.Zelos-temp/**'] } } });
  await vite.listen(); const frontend = vite.resolvedUrls.local[0].replace(/\/$/, '');
  if (process.env.ZELOS_UI_EVIDENCE) await mkdir(resolve(process.env.ZELOS_UI_EVIDENCE), { recursive: true });
  const require = createRequire(new URL('../../desktop/package.json', import.meta.url));
  const env = { ...process.env, ZELOS_HOME: join(base, 'desktop'), ZELOS_USER_DATA: join(base, 'desktop'), ZELOS_SERVER_URL: frontend, ZELOS_SMOKE_TEST: '1', ZELOS_SMOKE_KEEP_OPEN: '1', ZELOS_DEV_NODE: process.execPath };
  delete env.ELECTRON_RUN_AS_NODE; delete env.NODE_OPTIONS;
  child = spawn(require('electron'), [fileURLToPath(new URL('./helpers/storage-pressure-electron.cjs', import.meta.url))], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  finished = once(child, 'exit'); let log = '', result, handlerError;
  for (const stream of [child.stdout, child.stderr]) stream.on('data', value => { log = (log + value).slice(-16000); });
  child.on('message', async message => {
    if (message.type === 'result') result = message.result;
    if (message.type === 'recover') try {
      await tasks.cancel(owner, task.id);
      await writeFile(join(home, 'settings.json'), JSON.stringify(normal));
      const { taskStorageAdmission } = await import('../dist/task-storage-admission.js');
      assert.equal(await taskStorageAdmission(home, owner), null);
      child.send({ type: 'recovered' });
    } catch (error) { handlerError = error; child.kill(); }
  });
  timer = setTimeout(() => child.kill(), 65000);
  const [code] = await finished; clearTimeout(timer);
  if (handlerError) throw handlerError;
  assert.equal(code, 0, log); assert.ok(result?.nativeBridge); assert.equal(result.deviceStorageVerified, true); assert.equal(result.narrowWidth, 520);
  assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1', [task.id])).status, 'cancelled');
  if (process.env.ZELOS_UI_EVIDENCE) await writeFile(join(process.env.ZELOS_UI_EVIDENCE, 'result.json'), JSON.stringify(result, null, 2));
});
