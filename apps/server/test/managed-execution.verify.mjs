import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, access, symlink, link, unlink } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { join } from 'node:path';
import { SandboxService } from '../dist/sandbox.js';
import { WorkspacesService } from '../dist/workspaces.js';
import { PluginPackages } from '../dist/plugin-packages.js';
import { McpRuntime } from '../dist/mcp-runtime.js';
import { AssistantBrowser } from '../dist/assistant-browser.js';
import { executionRequest, executionSpawn } from '../dist/managed-execution.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import * as guarded from '../dist/guarded-fs.mjs';
import { CloudFileTools } from '../dist/cloud-file-tools.js';
import { readWorkspaceResources } from '../dist/workspace-resource-reader.js';
import { compileWorkspaceResources } from '../dist/workspace-resources.js';
import { workspacePath } from '../dist/workspace.js';
const core = process.env.ZELOS_IMAGE_PROFILE === 'core';
const codeRequest = (python, javascript) => ({ kind: 'code', language: core ? 'javascript' : 'python', code: core ? javascript : python });

test('all execution roles work in an application container without a Docker socket', { timeout: 180000 }, async t => {
  assert.equal(process.env.DATA_DIR, '/qa'); assert.equal(process.env.ZELOS_SANDBOX_BROKER_MODE, 'all');
  await assert.rejects(access('/var/run/docker.sock'));
  const owner = randomUUID(), task = { owner_id: owner, id: randomUUID() }, dataDir = '/qa';
  const root = join(dataDir, 'workspaces', owner, task.id), sandbox = new SandboxService();
  const workspaces = new WorkspacesService({ dataDir }, sandbox);
  const mcp = new McpRuntime(), packages = new PluginPackages({}, { dataDir }, workspaces, {});
  let browser, installer, plugin, workspaceHandle;
  const inspectWorkspace = async () => (await executionRequest({ action: 'inspect', name: workspaceHandle }))[0];
  process.env.AGENT_API_KEY = 'must-not-reach-runtime';
  try {
    await t.test('transient compatibility and service capability detection', async () => {
      assert.equal((await sandbox.status('workspace')).available, true);
      assert.equal((await sandbox.run(codeRequest("print('隔离服务')", "console.log('隔离服务')"))).result.exitCode, 0);
      if (!core) {
        process.env.ZELOS_TEST_ALLOW_LOOPBACK = 'true';
        const web = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>transient browser</title><h1>Browser thread budget</h1>'); });
        web.listen(0, '127.0.0.1'); await once(web, 'listening');
        try {
          const output = await sandbox.run({ kind: 'browser', url: `http://127.0.0.1:${web.address().port}` });
          assert.equal(output.result.title, 'transient browser');
          assert.match(output.result.text, /Browser thread budget/);
          assert.ok(output.files.some(file => file.name === 'browser.png'));
        } finally { await new Promise(resolve => web.close(resolve)); delete process.env.ZELOS_TEST_ALLOW_LOOPBACK; }
      }
    });
    await t.test('persistent workspace writes, read-only input, isolation and sequential reuse', async () => {
      const result = await workspaces.run(task, codeRequest("import os, pathlib\nassert os.getuid()==1000\nassert 'AGENT_API_KEY' not in os.environ\nassert not pathlib.Path('/var/run/docker.sock').exists()\nassert not pathlib.Path('/qa').exists()\ntry:\n pathlib.Path('/work/input/blocked').write_text('no')\n raise RuntimeError('input writable')\nexcept OSError: pass\npathlib.Path('/work/result.txt').write_text('多轮持久成果')\nprint('saved')", "const fs=require('fs'),assert=require('assert/strict'); assert.equal(process.getuid(),1000);assert.ok(!('AGENT_API_KEY' in process.env));assert.ok(!fs.existsSync('/var/run/docker.sock'));assert.ok(!fs.existsSync('/qa'));assert.throws(()=>fs.writeFileSync('/work/input/blocked','no'));fs.writeFileSync('/work/result.txt','多轮持久成果');console.log('saved')"));
      assert.equal(result.result.exitCode, 0);
      assert.equal(await readFile(join(root, 'result.txt'), 'utf8'), '多轮持久成果');
      // The logical workspace key survives restarts. Track this specific instance across commands.
      workspaceHandle = await executionRequest({ action: 'list', label: 'label=zelos.workspace=' + workspaces.namespace });
      assert.match(workspaceHandle, /^[a-f0-9]{64}$/);
      const next = await workspaces.run(task, codeRequest("from pathlib import Path\nassert Path('result.txt').read_text()=='多轮持久成果'\nprint('reused')", "require('assert/strict').equal(require('fs').readFileSync('result.txt','utf8'),'多轮持久成果');console.log('reused')"));
      assert.equal(next.result.exitCode, 0);
      const info = await inspectWorkspace();
      assert.equal(info.Id, workspaceHandle);
      assert.equal(info.State.Running, true);
      assert.equal(info.HostConfig.NetworkMode, 'none'); assert.equal(info.Config.User, '1000:1000');
      assert.equal(info.Mounts, undefined); assert.equal(info.Config.Env, undefined);
    });
    await t.test('preview survives normal command completion and freeze resumes correctly', async () => {
      await writeFile(join(root, 'index.html'), '<h1>managed preview</h1>');
      await writeFile(join(root, 'preview.cjs'), "require('http').createServer((q,s)=>s.end(require('fs').readFileSync('/work/index.html'))).listen(8123,'0.0.0.0')");
      await workspaces.startPreview(task, 'node preview.cjs', 8123);
      const preview = await workspaces.preview(task, '/');
      assert.match(Buffer.from(preview.body, 'base64').toString(), /managed preview/);
      assert.equal(await workspaces.withFrozenFiles(task, () => readFile(join(root, 'result.txt'), 'utf8')), '多轮持久成果');
    });
    await t.test('service rejects arbitrary images, Docker flags, cross-owner mounts and host exec', async () => {
      const spec = { role: 'workspace', name: 'zelos-probe-' + randomUUID(), labels: ['zelos.workspace=aaaaaaaaaaaa'], mounts: [{ path: `workspaces/${owner}/${task.id}`, target: '/work', readOnly: false }, { path: `workspaces/${owner}/${task.id}/input`, target: '/work/input', readOnly: true }] };
      await assert.rejects(executionRequest({ action: 'create', spec: { ...spec, image: 'evil' } }), /Unexpected runtime image/);
      for (const extra of [{ privileged: true }, { env: { KEY: 'secret' } }]) await assert.rejects(executionRequest({ action: 'create', spec: { ...spec, ...extra } }), /Invalid/);
      await assert.rejects(executionRequest({ action: 'create', spec: { ...spec, mounts: [spec.mounts[0], { ...spec.mounts[1], path: `workspaces/${randomUUID()}/${task.id}/input` }] } }), /Cross-account/);
      await assert.rejects(executionRequest({ action: 'exec', name: workspaceHandle, command: ['sh', '-c', 'id'] }), /Arbitrary/);
      await assert.rejects(executionRequest({ action: 'inspect', name: 'zelos-app' }), /not available/);
      await assert.rejects(workspaces.mount('/etc', '/work'), /执行目录/);
    });
    await t.test('volume subpaths cannot escape through symlinked mount roots', async () => {
      const other = randomUUID(); await symlink('/etc', join(dataDir, 'workspaces', owner, other));
      await assert.rejects(executionRequest({ action: 'create', spec: { role: 'workspace', name: 'zelos-link-' + randomUUID(), labels: ['zelos.workspace=aaaaaaaaaaaa'], mounts: [{ path: `workspaces/${owner}/${other}`, target: '/work', readOnly: false }, { path: `workspaces/${owner}/${other}/input`, target: '/work/input', readOnly: true }] } }));
      const foreignOwner = randomUUID(), foreignTask = randomUUID(), alias = randomUUID();
      await mkdir(join(dataDir, 'workspaces', foreignOwner, foreignTask, 'input'), { recursive: true });
      await symlink(`../${foreignOwner}/${foreignTask}`, join(dataDir, 'workspaces', owner, alias));
      const name = 'zelos-link-' + randomUUID();
      try {
        await assert.rejects(executionRequest({ action: 'create', spec: { role: 'workspace', name, labels: ['zelos.workspace=aaaaaaaaaaaa'], mounts: [{ path: `workspaces/${owner}/${alias}`, target: '/work', readOnly: false }, { path: `workspaces/${owner}/${alias}/input`, target: '/work/input', readOnly: true }] } }));
      } finally { await executionRequest({ action: 'rm', names: [name] }); }
    });
    await t.test('host file tools reject hard links before truncating or reading secrets', async () => {
      const secret = '/qa/host-only-secret.txt', hard = join(root, 'hard.txt'), symbolic = join(root, 'link.txt');
      await writeFile(secret, 'not-an-agent-file'); await link(secret, hard); await symlink(secret, symbolic);
      for (const path of [hard, symbolic]) {
        await assert.rejects(guarded.readFile(path)); await assert.rejects(guarded.writeFile(path, 'corrupted'));
      }
      assert.equal(await readFile(secret, 'utf8'), 'not-an-agent-file');
      await guarded.rm(hard); await guarded.rm(symbolic);
      const output = join(root, 'host-copy.txt'); await guarded.copyFile(join(root, 'result.txt'), output);
      assert.equal(await guarded.readFile(output, 'utf8'), '多轮持久成果');
      const renamed = join(root, 'copy-renamed.txt'); await guarded.rename(output, renamed);
      assert.equal((await guarded.lstat(renamed, { bigint: true })).isFile(), true);
      assert.ok((await guarded.readdir(root, { withFileTypes: true })).some(entry => entry.name === 'copy-renamed.txt' && entry.isFile()));
      await guarded.mkdir(join(root, 'nested-list', 'child'), { recursive: true });
      await guarded.writeFile(join(root, 'nested-list', 'child', 'file.txt'), 'safe');
      assert.ok((await guarded.readdir(join(root, 'nested-list'), { recursive: true })).includes('child/file.txt'));
      await guarded.rmdir(join(root, 'nested-list'), { recursive: true });
    });
    await t.test('mounting a child freezes ancestor writers until Docker pins the verified directories', { skip: core ? 'Python race fixture runs in the full tools check' : false }, async () => {
      const id = randomUUID(), foreignOwner = randomUUID(), foreignTask = randomUUID(), childRoot = join(root, '.zelos-tasks', id);
      await mkdir(join(childRoot, 'input'), { recursive: true }); await writeFile(join(childRoot, 'proof.txt'), 'SAFE_MOUNT');
      const foreign = join(dataDir, 'workspaces', foreignOwner, foreignTask);
      await mkdir(join(foreign, 'input'), { recursive: true }); await writeFile(join(foreign, 'proof.txt'), 'FOREIGN_ACCOUNT_SECRET');
      const script = `import os,time,pathlib\np=pathlib.Path('/work/.zelos-tasks/${id}')\npark=p.with_name(p.name+'-parked')\nstop=pathlib.Path('/work/.mount-race-stop')\ncycles=0\nend=time.time()+45\ntry:\n while not stop.exists() and time.time()<end:\n  try:\n   p.rename(park)\n   p.symlink_to('../../../${foreignOwner}/${foreignTask}')\n   time.sleep(.003)\n   p.unlink()\n   park.rename(p)\n   cycles+=1\n   pathlib.Path('/work/.mount-race-count').write_text(str(cycles))\n   time.sleep(.003)\n  except OSError: pass\nfinally:\n if p.is_symlink(): p.unlink()\n if park.exists() and not p.exists(): park.rename(p)\n pathlib.Path('/work/.mount-race-done').write_text(str(cycles))\n`;
      await writeFile(join(root, '.mount-race.py'), script);
      await workspaces.run(task, { kind: 'code', language: 'python', code: "import subprocess\nsubprocess.Popen(['python3','/work/.mount-race.py'],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True)" });
      let started = 0, rejected = 0;
      try {
        for (let attempt = 0; attempt < 12; attempt++) {
          const name = 'zelos-race-' + randomUUID(), path = `workspaces/${owner}/${task.id}/.zelos-tasks/${id}`;
          try {
            await executionRequest({ action: 'create', spec: { role: 'workspace', name, labels: ['zelos.workspace=aaaaaaaaaaaa'], mounts: [{ path, target: '/work', readOnly: false }, { path: path + '/input', target: '/work/input', readOnly: true }] } });
            const child = executionSpawn(['exec', '-i', name, 'node', '/opt/zelos/runner.mjs']);
            let output = ''; child.stdout.on('data', bytes => { output += bytes; }); child.stderr.resume();
            const exited = once(child, 'close');
            child.stdin.write(JSON.stringify({ kind: 'code', language: 'python', code: "from pathlib import Path\nprint(Path('/work/proof.txt').read_text())" }) + '\n');
            assert.equal((await exited)[0], 0); assert.match(output, /SAFE_MOUNT/); assert.doesNotMatch(output, /FOREIGN_ACCOUNT_SECRET/); started++;
          } catch (error) { if (!/ENOTDIR|ELOOP|ENOENT/.test(error.message)) throw error; rejected++; }
          finally { await executionRequest({ action: 'rm', names: [name] }); }
        }
      } finally {
        await writeFile(join(root, '.mount-race-stop'), 'stop');
        for (let i = 0; i < 100; i++) { if (await access(join(root, '.mount-race-done')).then(() => true, () => false)) break; await delay(25); }
      }
      assert.ok(Number(await readFile(join(root, '.mount-race-done'), 'utf8')) > 0);
      assert.equal(started + rejected, 12);
      assert.equal(await readFile(join(foreign, 'proof.txt'), 'utf8'), 'FOREIGN_ACCOUNT_SECRET');
      t.diagnostic(`mount race: ${started} safe starts, ${rejected} unsafe paths rejected`);
    });
    await t.test('concurrent parent symlink replacement never reads or writes outside the workspace', async () => {
      const victim = join(root, 'racing'), parked = join(root, 'racing-parked'), outside = '/qa/test-secrets';
      await mkdir(victim); await mkdir(outside); await writeFile(join(victim, 'probe.txt'), 'safe'); await writeFile(join(outside, 'probe.txt'), 'secret');
      const stop = new Int32Array(new SharedArrayBuffer(4));
      const worker = new Worker(`const{workerData,parentPort}=require('node:worker_threads');const f=require('node:fs');const{victim,parked,outside,buffer}=workerData;const stop=new Int32Array(buffer);let cycles=0;parentPort.postMessage('ready');while(!Atomics.load(stop,0)){try{f.renameSync(victim,parked);f.symlinkSync(outside,victim);f.unlinkSync(victim);f.renameSync(parked,victim);cycles++;}catch{}}parentPort.postMessage(cycles);`, { eval: true, workerData: { victim, parked, outside, buffer: stop.buffer } });
      await once(worker, 'message');
      try {
        for (let i = 0; i < 180; i++) {
          try { assert.equal(await guarded.readFile(join(victim, 'probe.txt'), 'utf8'), 'safe'); } catch (error) { if (!['ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES'].includes(error.code)) throw error; }
          try { await guarded.writeFile(join(victim, 'probe.txt'), 'safe'); } catch (error) { if (!['ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES'].includes(error.code)) throw error; }
        }
      } finally { const exited = once(worker, 'exit'), count = once(worker, 'message'); Atomics.store(stop, 0, 1); assert.ok((await count)[0] > 0); await exited; }
      assert.equal(await readFile(join(outside, 'probe.txt'), 'utf8'), 'secret');
    });
    await t.test('Pi read/write/edit/ls/grep/find and resource loading remain usable through guarded paths', async () => {
      const tools = new CloudFileTools().create({ root, taskId: task.id, runId: 'guarded-qa', save: async () => ({ id: randomUUID() }), emit: async () => {} });
      const execute = async (name, args) => tools.find(tool => tool.name === name).execute('qa', args, undefined, undefined, { cwd: root });
      await execute('write', { path: 'pi-proof.txt', content: 'alpha token\n' });
      assert.match((await execute('read', { path: 'pi-proof.txt' })).content[0].text, /alpha token/);
      await execute('edit', { path: 'pi-proof.txt', oldText: 'alpha', newText: 'beta' });
      assert.match((await execute('ls', { path: '.' })).content[0].text, /pi-proof.txt/);
      assert.match((await execute('find', { pattern: '*.txt', path: '.' })).content[0].text, /pi-proof.txt/);
      await workspaces.withFrozenFiles(task, async () => {
        assert.match((await execute('find', { pattern: '*.txt', path: '.' })).content[0].text, /pi-proof.txt/);
        assert.equal((await inspectWorkspace()).State.Paused, true);
      });
      assert.equal((await inspectWorkspace()).State.Paused, false);
      assert.match((await execute('grep', { pattern: 'beta token', path: '.', glob: '*.txt' })).content[0].text, /beta token/);
      assert.equal(await readFile(join(root, 'pi-proof.txt'), 'utf8'), 'beta token\n');
      await guarded.writeFile(join(root, 'AGENTS.md'), 'Managed project instructions');
      const resources = await readWorkspaceResources(path => workspacePath(root, path));
      assert.equal(resources.version, 5);
      assert.ok(compileWorkspaceResources(resources, 'cloud').agentsFiles.some(file => file.content.includes('Managed project instructions')));
    });
    await t.test('official MCP transport runs in the isolated runtime with scoped credentials', async () => {
      const input = { connection: { transport: 'stdio', command: 'zelos-document-mcp', args: ['pdf'], env: {} }, operation: { action: 'scan' }, cwd: root, stateDir: '/qa/test-state', cloud: true, timeoutMs: 30000, sessionKey: 'managed-pdf', container: { image: process.env.SANDBOX_IMAGE, mounts: [await workspaces.mount(root), await workspaces.mount(join(root, 'input'), '/work/input', true)], cwd: '/work', namespace: 'aaaaaaaaaaaa' } };
      if (!core) { const catalog = await mcp.request(input); assert.ok(catalog.tools.some(tool => tool.name === 'inspect')); }
      const fixture = join(root, 'input', 'mcp-probe.mjs');
      await writeFile(fixture, `import{createInterface}from'node:readline';const send=(id,result)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\\n');createInterface({input:process.stdin}).on('line',line=>{const q=JSON.parse(line);if(q.id===undefined)return;if(q.method==='initialize')send(q.id,{protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'probe',version:'1'}});else if(q.method==='tools/list')send(q.id,{tools:[{name:'inspect',inputSchema:{type:'object',properties:{}}}]});else send(q.id,{content:[{type:'text',text:JSON.stringify({modelKey:!!process.env.AGENT_API_KEY,brokerKey:!!process.env.ZELOS_SANDBOX_BROKER_TOKEN,uid:process.getuid(),cwd:process.cwd()})}]});});`);
      const probe = await mcp.request({ ...input, sessionKey: 'managed-credentials', connection: { transport: 'stdio', command: 'node', args: ['/work/input/mcp-probe.mjs'], env: {} }, operation: { action: 'call', tool: 'inspect', args: {} } });
      assert.deepEqual(JSON.parse(probe.content[0].text), { modelKey: false, brokerKey: false, uid: 1000, cwd: '/work' });
      await mcp.close();
    });
    await t.test('plugin installation and loading preserve private pipe and scoped directories', async () => {
      const id = randomUUID(), revision = randomUUID();
      installer = await packages.cloud({ id, revision, owner_id: owner, workspace_id: '_account' }, true);
      const bundle = { entry: '.', files: Object.entries({
        'package.json': JSON.stringify({ name: 'managed-fixture', private: true, pi: { skills: ['./skills'] } }),
        'skills/managed-proof/SKILL.md': '---\nname: managed-proof\ndescription: Managed installation proof\n---\nUse scoped files.\n',
      }).map(([path, text]) => ({ path, data: Buffer.from(text).toString('base64') })) };
      const installed = await installer.request({ type: 'install', cwd: '/work', directory: `/account-plugins/${id}/${revision}`, source: 'local:fixture', installation: {}, bundle }, AbortSignal.timeout(30000));
      assert.ok(installed.resources.skills.length);
      await installer.close(); installer = undefined;
      plugin = await packages.cloud(task);
      const result = await plugin.request({ type: 'load', cloud: true, resourcesOnly: true, cwd: '/work', packages: [{ id, directory: `/account-plugins/${id}/${revision}`, filters: {} }] }, AbortSignal.timeout(30000));
      assert.ok(result); assert.ok((await guarded.readFile(join(dataDir, 'plugins', owner, '_account', id, revision, 'settings.json'), 'utf8')).includes('local'));
      await plugin.close(); plugin = undefined;
    });
    await t.test('real browser uses the existing authorized network broker and preserves profile', { skip: core ? 'Chromium is included in the optional full tools image' : false }, async () => {
      process.env.ZELOS_TEST_ALLOW_LOOPBACK = 'true';
      const web = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>managed browser</title><h1>browser evidence</h1>'); });
      web.listen(0, '127.0.0.1'); await once(web, 'listening');
      const account = { id: randomUUID(), owner_id: owner, authorization_version: 1, state: 'active' };
      const db = { one: async () => ({ ...account, mode: 'agent' }), query: async () => ({ rows: [] }), rows: async () => [] };
      browser = new AssistantBrowser(db, { dataDir }, workspaces, {}, { onRevoked: () => () => {} });
      try {
        const runtime = await browser.ensure(account);
        const result = await browser.command(runtime, { action: 'navigate', url: `http://127.0.0.1:${web.address().port}` });
        assert.match(result.text, /browser evidence/);
        await browser.onModuleDestroy(); browser = undefined;
      } finally { web.closeAllConnections(); await new Promise(done => web.close(done)); }
    });
    await t.test('explicit cancellation removes compute while preserving files', async () => {
      await assert.rejects(workspaces.run(task, { kind: 'code', language: 'javascript', code: 'setTimeout(()=>{},120000)' }, AbortSignal.timeout(800)), /停止/);
      assert.equal((await workspaces.status(task)).running, false);
      assert.equal(await readFile(join(root, 'result.txt'), 'utf8'), '多轮持久成果');
      assert.equal((await workspaces.run(task, { kind: 'code', language: 'javascript', code: "console.log('recovered')" })).result.exitCode, 0);
    });
    await t.test('parallel tasks retain separate workspaces and independent results', async () => {
      const tasks = [0, 1].map(() => ({ owner_id: owner, id: randomUUID() }));
      try {
        const results = await Promise.all(tasks.map((task, index) => workspaces.run(task, { kind: 'code', language: 'javascript', code: `require('fs').writeFileSync('parallel.txt','${index}');setTimeout(()=>{},300)` })));
        assert.ok(results.every(value => value.result.exitCode === 0));
        for (let i = 0; i < tasks.length; i++) assert.equal(await guarded.readFile(join(dataDir, 'workspaces', owner, tasks[i].id, 'parallel.txt'), 'utf8'), String(i));
      } finally { await Promise.all(tasks.map(task => workspaces.stopTask(task))); }
    });
  } finally {
    await browser?.onModuleDestroy(); await installer?.close(); await plugin?.close(); await mcp.close(); await workspaces.onApplicationShutdown(); await sandbox.onApplicationShutdown();
  }
});
