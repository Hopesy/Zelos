import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import release from '../../apps/server/release-runtime.cjs';
import { updateImageEnvironment, releaseEnvironment, pullRelease } from '../../scripts/pull-release.mjs';
import { validateSandboxHost } from '../../apps/server/src/sandbox-policy.mjs';
import { checkTag } from '../../scripts/npm-cli-release.mjs';

test('npm CLI releases require the matching CLI tag and keep desktop releases separate', async () => {
  const { version } = JSON.parse(await readFile(new URL('../../apps/cli/package.json', import.meta.url), 'utf8'));
  assert.doesNotThrow(() => checkTag('publish', 'refs/tags/cli-v' + version));
  for (const ref of ['refs/tags/v' + version, 'refs/tags/cli-v' + version + '.1', 'refs/heads/cli-v' + version, 'refs/tags/cli-latest-v' + version]) {
    assert.throws(() => checkTag('publish', ref), /CLI tag/);
  }
  assert.throws(() => checkTag('promote', 'refs/tags/cli-v' + version), /CLI tag/);
});

const digest = 'a'.repeat(64), hash = 'b'.repeat(64);
test('public cloud preflight rejects ordinary runtimes and ineffective resource controls', () => {
  const host = { OSType:'linux', SecurityOptions:['name=rootless'], CgroupVersion:'2', CgroupDriver:'systemd', MemoryLimit:true, SwapLimit:true, PidsLimit:true, CpuCfsQuota:true, Runtimes:{runsc:{path:'runsc'}} };
  assert.doesNotThrow(() => validateSandboxHost(host));
  for (const update of [{SecurityOptions:[]},{CgroupVersion:'1'},{CgroupDriver:'none'},{MemoryLimit:false},{SwapLimit:false},{PidsLimit:false},{CpuCfsQuota:false},{Runtimes:{runc:{}}}])
    assert.throws(() => validateSandboxHost({...host,...update}));
  assert.throws(() => validateSandboxHost(host,'runc'));
});
function manifest() { return { schema: 1, version: '0.1.0', revision: 'c'.repeat(40), piVersion: '1.0.2', runtimeSource: hash, platforms: ['linux/amd64'],
  images: Object.fromEntries(['app', 'runtime', 'postgres', 'caddy'].map(key => [key, `ghcr.io/hopesy/${key}@sha256:${digest}`])) }; }

test('deployment archive contains current nested documentation and excludes raw archives', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-docs-release-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const fixtures = [
    'deploy/compose.service.yml', 'deploy/compose.cloud.yml', 'deploy/compose.http.yml','deploy/compose.windows-lan.yml','deploy/windows-lan.ps1','deploy/offline/Caddyfile','scripts/check-deployed-service.mjs', 'deploy/compose.cloud.isolated.yml', 'deploy/compose.documents.yml', 'deploy/documents.env.example', 'deploy/Caddyfile', 'deploy/cloud.env.example',
    'deploy/README.md', 'deploy/zelos-email-code.html', 'README.md',
    'scripts/pull-release.mjs', 'scripts/cloud-preflight.mjs', 'scripts/verify-production.mjs',
    'apps/server/release-runtime.cjs', 'apps/server/src/sandbox-policy.mjs',
    'docs/architecture.md', 'docs/design/storage-layout.md', 'docs/exec-plans/active/current.md',
    'docs/design/contracts/project-delivery.schema.json', 'docs/archive/legacy-2026-11-03/originals/old.md',
  ];
  for (const path of fixtures) {
    await mkdir(dirname(join(directory, path)), { recursive: true });
    await writeFile(join(directory, path), `fixture: ${path}\n`);
  }
  await mkdir(join(directory, 'release'));
  await writeFile(join(directory, 'release/release-manifest.json'), JSON.stringify(manifest()));
  const run = promisify(execFile);
  await run(process.execPath, [fileURLToPath(new URL('../../scripts/create-release-bundle.mjs', import.meta.url))],
    { cwd: directory, windowsHide: true });
  const archive = join(directory, 'release/zelos-deploy.zip');
  const { stdout } = await run(process.platform === 'win32' ? 'tar' : 'unzip',
    process.platform === 'win32' ? ['-tf', archive] : ['-Z1', archive], { windowsHide: true });
  const paths = stdout.replaceAll('\\', '/').split(/\r?\n/).map(path => path.replace(/^\.\//, ''));
  for (const path of ['docs/design/storage-layout.md', 'docs/exec-plans/active/current.md', 'docs/design/contracts/project-delivery.schema.json', 'deploy/compose.documents.yml', 'deploy/documents.env.example'])
    assert.ok(paths.includes(path), `Required current documentation missing: ${path}`);
  assert.ok(paths.every(path => !path.startsWith('docs/archive/')), 'Raw migration evidence belongs outside deployment archives');
});
test('release manifests reject incomplete, mutable or mismatched bundles', () => {
  assert.equal(release.validateRelease(manifest(), '0.1.0').version, '0.1.0');
  for (const update of [{ schema: 2 }, { revision: 'main' }, { version: '../other' }, { runtimeSource: '' }, { platforms: ['linux/arm64'] }, { piVersion: 'latest' }])
    assert.throws(() => release.validateRelease({ ...manifest(), ...update }));
  for (const image of ['zelos:latest', '--privileged', 'ghcr.io/app@sha256:bad', 'ghcr.io/app@sha256:' + digest + '\n'])
    assert.throws(() => release.validateRelease({ ...manifest(), images: { ...manifest().images, runtime: image } }));
  assert.throws(() => release.validateRelease(manifest(), '0.2.0'));
});
test('bundled release missing is development; malformed release is an error', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zelos-release-test-'));
  try {
    assert.equal(release.loadRelease(dir), null);
    await writeFile(join(dir, 'release-manifest.json'), '{bad'); assert.throws(() => release.loadRelease(dir));
    await writeFile(join(dir, 'release-manifest.json'), JSON.stringify(manifest()));
    assert.equal(release.loadRelease(dir, '0.1.0').images.runtime, manifest().images.runtime);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('installed releases replace the legacy default but reject mutable custom overrides', () => {
  const value = manifest();
  assert.equal(release.releaseImage(value), value.images.runtime);
  assert.equal(release.releaseImage(value, 'zelos-app:0.1.0'), value.images.runtime);
  assert.equal(release.releaseImage(value, 'zelos-runtime:0.1.0'), value.images.runtime);
  assert.throws(() => release.releaseImage(value, 'custom:latest'));
  const custom = 'ghcr.io/company/runtime@sha256:' + digest;
  assert.equal(release.releaseImage(value, custom), custom);
});
test('a cached compatible runtime works offline without pull or build', async () => {
  const calls = [], docker = async args => { calls.push(args); return args[0] === 'version' ? '29' : JSON.stringify({ [release.sourceLabel]: hash }); };
  await release.ensureRuntimeImage({ image: manifest().images.runtime, expectedSource: hash, docker });
  assert.deepEqual(calls.map(args => args[0]), ['version', 'image']);
});

test('unified release roles pull one Zelos image and pin both deployment references to it', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-unified-release-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'cloud.env'), value = manifest(), calls = [];
  value.images.runtime = value.images.app;
  await writeFile(file, 'ENCRYPTION_KEY=preserved\n');
  await pullRelease(value, file, { log: () => {}, docker: async args => {
    calls.push(args);
    return args[0] === 'image' ? JSON.stringify({ [release.sourceLabel]: hash }) : '29';
  } });
  assert.equal(calls.filter(args => args[0] === 'pull').length, 3);
  assert.equal(calls.filter(args => args[0] === 'pull' && args[1] === value.images.app).length, 1);
  const env = await readFile(file, 'utf8');
  assert.ok(env.includes('ENCRYPTION_KEY=preserved'));
  assert.ok(env.includes('ZELOS_APP_IMAGE=' + value.images.app));
  assert.ok(env.includes('ZELOS_RUNTIME_IMAGE=' + value.images.app));
});
test('missing runtime pulls only the immutable image and verifies its source', async () => {
  const calls = []; let present = false;
  const docker = async args => {
    calls.push(args);
    if (args[0] === 'pull') { assert.equal(args[1], manifest().images.runtime); present = true; return ''; }
    if (args[0] === 'version') return '29';
    if (!present) throw Object.assign(Error('inspect failed'), { stderr: 'No such image: runtime' });
    return JSON.stringify({ [release.sourceLabel]: hash });
  };
  await release.ensureRuntimeImage({ image: manifest().images.runtime, expectedSource: hash, docker });
  assert.deepEqual(calls.map(args => args[0]), ['version', 'image', 'pull', 'image']);
});
test('daemon failures, download errors and mismatched sources never trigger a source build', async () => {
  for (const failure of ['daemon', 'pull', 'mismatch', 'inspect']) {
    const calls = [], docker = async args => {
      calls.push(args[0]);
      if (args[0] === 'version') { if (failure === 'daemon') throw Error('Docker offline'); return '29'; }
      if (args[0] === 'pull') throw Error('registry unavailable');
      if (failure === 'inspect') throw Error('permission denied');
      if (failure === 'pull') throw Error('No such image');
      return '{}';
    };
    await assert.rejects(release.ensureRuntimeImage({ image: manifest().images.runtime, expectedSource: hash, docker }));
    assert.ok(!calls.includes('build'));
    if (['daemon', 'inspect', 'mismatch'].includes(failure)) assert.ok(!calls.includes('pull'));
  }
});
test('deployment image updates preserve credentials and unrelated settings', () => {
  const original = '# keep this\r\nPOSTGRES_PASSWORD="do-not-change"\r\nENCRYPTION_KEY=original\r\nZELOS_APP_IMAGE=old\r\nexport ZELOS_RUNTIME_IMAGE=old-runtime\r\nALLOW_REGISTRATION=false\r\n';
  const values = releaseEnvironment(manifest()), updated = updateImageEnvironment(original, values);
  assert.ok(updated.includes('POSTGRES_PASSWORD="do-not-change"'));
  assert.ok(updated.includes('ENCRYPTION_KEY=original'));
  assert.ok(updated.includes('ALLOW_REGISTRATION=false'));
  assert.equal(updated.match(/^ZELOS_APP_IMAGE=/gm).length, 1);
  assert.ok(!updated.includes('old-runtime')); assert.equal(updated, updateImageEnvironment(updated, values));
});
test('release pull commits configuration only after all downloads and compatibility checks succeed', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-release-pull-')), file = join(directory, 'cloud.env');
  const original = 'ENCRYPTION_KEY=keep-original\nZELOS_APP_IMAGE=old\n';
  try {
    for (const mode of ['pull-failure', 'mismatch', 'concurrent-edit', 'success']) {
      await writeFile(file, original); const calls = [];
      const docker = async args => {
        calls.push(args);
        if (args[0] === 'pull' && mode === 'pull-failure' && calls.filter(call => call[0] === 'pull').length === 3) throw Error('registry unavailable');
        if (args[0] === 'image') {
          if (mode === 'concurrent-edit') await writeFile(file, 'new user configuration\n');
          return JSON.stringify({ [release.sourceLabel]: mode === 'mismatch' ? 'wrong' : hash });
        }
        return '29';
      };
      const operation = pullRelease(manifest(), file, { docker, log: () => {} });
      if (mode === 'success') {
        await operation;
        assert.equal(await readFile(file, 'utf8'), updateImageEnvironment(original, releaseEnvironment(manifest())));
        assert.equal(calls.filter(call => call[0] === 'pull').length, 4);
      } else {
        await assert.rejects(operation);
        assert.equal(await readFile(file, 'utf8'), mode === 'concurrent-edit' ? 'new user configuration\n' : original);
      }
      assert.ok(calls.every(call => ['version', 'pull', 'image'].includes(call[0])));
      assert.deepEqual(await readdir(directory), ['cloud.env']);
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});
