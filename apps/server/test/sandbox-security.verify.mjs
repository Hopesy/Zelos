// Explicit Docker integration check. Uses only a disposable directory/container.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile, chmod, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PluginPackages } from '../dist/plugin-packages.js';
import { sandboxIsolation } from '../dist/sandbox-policy.mjs';
import { McpRuntime } from '../dist/mcp-runtime.js';
const exec = promisify(execFile), docker = args => exec('docker', args, { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 });

test('real cloud installer cannot access sibling packages, write inputs, get root or use direct networking', { timeout: 60000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-isolation-')), owner = randomUUID(), id = randomUUID(), revision = randomUUID();
  // Disposable synthetic fixtures only. Linux CI's host UID can differ from
  // the fixed sandbox UID; writable bind targets must allow that UID too.
  await chmod(directory, 0o777);
  const foreign = join(directory, 'plugins', owner, '_account', randomUUID()); await mkdir(foreign, { recursive: true });
  await writeFile(join(foreign, 'private.txt'), 'sibling-must-not-be-mounted');
  const workspaces = { mount: async (root, target, readOnly = false) => {
    await chmod(root, 0o777);
    return `type=bind,source=${root},target=${target}${readOnly ? ',readonly' : ''}`;
  } };
  const packages = new PluginPackages({}, { dataDir: directory }, workspaces, {});
  let worker;
  try {
    worker = await packages.cloud({ id, revision, owner_id: owner, workspace_id: '_account' }, true);
    await worker.request({ type: 'load', cloud: true, resourcesOnly: true, cwd: '/work', packages: [] }, AbortSignal.timeout(30000));
    const args = worker.child.spawnargs, name = args[args.indexOf('--name') + 1];
    const info = JSON.parse((await docker(['inspect', name])).stdout)[0];
    assert.equal(info.Config.User, '1000:1000'); assert.equal(info.HostConfig.NetworkMode, 'none');
    assert.equal(info.HostConfig.ReadonlyRootfs, true); assert.equal(info.HostConfig.MemorySwap, info.HostConfig.Memory);
    assert.ok(info.HostConfig.CapDrop.includes('ALL')); assert.ok(info.HostConfig.SecurityOpt.some(value => value.startsWith('no-new-privileges')));
    assert.deepEqual(info.Mounts.filter(mount => mount.RW && mount.Destination !== '/tmp').map(mount => mount.Destination), [`/account-plugins/${id}/${revision}`]);
    const script = `import assert from 'node:assert/strict';import{writeFile,access,readFile,readdir}from'node:fs/promises';import{networkInterfaces}from'node:os';
      assert.equal(process.getuid(),1000);assert.match(await readFile('/proc/self/status','utf8'),/^CapEff:\\s+0+$/m);
      assert.ok(Object.keys(networkInterfaces()).every(name=>name==='lo'));
      await assert.rejects(access('/var/run/docker.sock'));await assert.rejects(writeFile('/opt/zelos/probe','denied'));
      await assert.rejects(writeFile('/work/probe','denied'));await assert.rejects(writeFile('/work/input/probe','denied'));
      assert.deepEqual(await readdir('/account-plugins'),[${JSON.stringify(id)}]);
      await writeFile('/account-plugins/${id}/${revision}/proof.txt','scoped write');console.log('container-boundary-passed');`;
    assert.match((await docker(['exec', name, 'node', '--input-type=module', '-e', script])).stdout, /container-boundary-passed/);
    assert.equal(await readFile(join(directory, 'plugins', owner, '_account', id, revision, 'proof.txt'), 'utf8'), 'scoped write');
    assert.equal(await readFile(join(foreign, 'private.txt'), 'utf8'), 'sibling-must-not-be-mounted');
  } finally { await worker?.close(); assert.ok(resolve(directory).startsWith(resolve(tmpdir()))); await rm(directory, { recursive: true, force: true, maxRetries: 3 }); }
});

test('an unavailable selected runtime fails without falling back', { timeout: 30000 }, async () => {
  const image = process.env.SANDBOX_IMAGE || 'zelos-app:0.1.0';
  await assert.rejects(docker(['run', '--rm', ...sandboxIsolation('transient', { ZELOS_SANDBOX_RUNTIME: 'zelos-missing-' + randomUUID() }), '--entrypoint', 'node', image, '-e', 'process.exit(0)']), /runtime/i);
});

test('cloud MCP also preserves the selected runtime across its sanitized host worker', { timeout: 60000 }, async () => {
  const directory=await mkdtemp(join(tmpdir(),'zelos-mcp-isolation-')), runtime=new McpRuntime(), previous=process.env.ZELOS_SANDBOX_RUNTIME;
  await chmod(directory,0o777);
  await copyFile(new URL('./mcp-fixture.mjs',import.meta.url),join(directory,'mcp-fixture.mjs'));
  const input={connection:{transport:'stdio',command:'node',args:['/work/mcp-fixture.mjs','--stdio'],env:{}},operation:{action:'scan'},
    cwd:directory,stateDir:join(directory,'state'),cloud:true,timeoutMs:15000,
    container:{image:process.env.SANDBOX_IMAGE||'zelos-app:0.1.0',mounts:[`type=bind,source=${directory},target=/work`],cwd:'/work',namespace:'security-'+randomUUID()}};
  try {
    const catalog=await runtime.request({...input,sessionKey:'known-good'});assert.ok(catalog.tools.some(tool=>tool.name==='echo'));
    process.env.ZELOS_SANDBOX_RUNTIME='zelos-missing-'+randomUUID();
    await assert.rejects(runtime.request({...input,sessionKey:'missing-runtime'}),/runtime|MCP|exited/i);
  } finally {
    if(previous===undefined)delete process.env.ZELOS_SANDBOX_RUNTIME;else process.env.ZELOS_SANDBOX_RUNTIME=previous;
    await runtime.close();assert.ok(resolve(directory).startsWith(resolve(tmpdir())));await rm(directory,{recursive:true,force:true,maxRetries:3});
  }
});
