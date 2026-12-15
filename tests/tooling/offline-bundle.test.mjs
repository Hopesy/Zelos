import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import yaml from 'js-yaml';
import { imageRecord, sha256, writeOfflineBundleFiles } from '../../scripts/create-offline-bundle.mjs';
import { extractOfflineArchive, offlineBundleName, packOfflineDirectory } from '../../scripts/offline-archive.mjs';

const id = 'sha256:' + 'a'.repeat(64);
const info = { Id: id, Os: 'linux', Architecture: 'amd64', Size: 100,
  Config: { Labels: { 'io.zelos.image-profile': 'core', 'org.opencontainers.image.version': '0.1.0' }, Env: ['PG_MAJOR=17', 'CADDY_VERSION=v2.11.7'] } };

async function fixture(directory) {
  await mkdir(join(directory, 'runtime'), { recursive: true });
  await writeFile(join(directory, 'runtime/images.tar'), 'opaque test image');
  const images = Object.fromEntries(['app', 'postgres', 'caddy'].map(role => [role, imageRecord(info, role)]));
  await writeOfflineBundleFiles(directory, { schema: 3, images, archive: { file: 'runtime/images.tar', sha256: await sha256(join(directory, 'runtime/images.tar')) } });
}

test('offline archives extract directly into the install directory with required dotfiles', async () => {
  assert.equal(offlineBundleName(imageRecord(info, 'app'), '20261029'), 'zelos-app-offline-0.1.0-linux-amd64-20261029.zip');
  const work = await mkdtemp(join(tmpdir(), 'zelos offline 封装-'));
  try {
    const source = join(work, 'source');
    await fixture(source);
    await mkdir(join(source,'runtime/中文目录'));await writeFile(join(source,'runtime/中文目录/记录.txt'),'中文与Unicode保留');
    const paths = ['install.cmd', 'runtime/deploy.ps1', 'runtime/deploy.sh', 'runtime/images.tar', 'runtime/.images.env', '.env.example', 'runtime/deploy/Caddyfile', 'README.md', 'runtime/SHA256SUMS','runtime/中文目录/记录.txt'];
    const fixtures = Object.fromEntries(await Promise.all(paths.map(async path => [path, await readFile(join(source, path), 'utf8')])));
    for (const extension of ['zip', 'tar.gz']) {
      const archive = join(work, `package.${extension}`), extracted = join(work, `extract-${extension}`);
      await packOfflineDirectory(source, archive);
      await extractOfflineArchive(archive, extracted);
      assert.deepEqual((await readdir(extracted)).sort(), ['.env.example', 'README.md', 'install.cmd', 'runtime']);
      for (const [path, bytes] of Object.entries(fixtures)) assert.equal(await readFile(join(extracted, path), 'utf8'), bytes);
      if (process.platform === 'win32' && extension === 'zip') {
        const native = join(work, 'PowerShell 解压');
        await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; $env:PSModulePath=$PSHOME+'\\Modules'; Expand-Archive -LiteralPath $env:ZELOS_TEST_ARCHIVE -DestinationPath $env:ZELOS_TEST_EXTRACT"], {
          windowsHide: true, env: { ...process.env, ZELOS_TEST_ARCHIVE: archive, ZELOS_TEST_EXTRACT: native },
        });
        for (const [path, bytes] of Object.entries(fixtures)) assert.equal(await readFile(join(native, path), 'utf8'), bytes);
      }
    }
  } finally { await rm(work, { recursive: true, force: true }); }
});

test('Windows install entry verifies package files, initializes once and uses runtime paths', { skip: process.platform !== 'win32' }, async () => {
  const work = await mkdtemp(join(tmpdir(), 'zelos 安装 & 验证-'));
  const bundle = join(work, 'package'), mock = join(work, 'mock');
  try {
    await fixture(bundle); await mkdir(mock);
    await writeFile(join(mock, 'docker.cmd'), '@echo off\r\n"%ZELOS_TEST_NODE%" "%~dp0docker.mjs" %*\r\nexit /b %errorlevel%\r\n');
    await writeFile(join(mock, 'docker.mjs'), `import fs from 'node:fs';
const args=process.argv.slice(2),base=process.env.ZELOS_TEST_MOCK;
fs.appendFileSync(base+'/calls.jsonl',JSON.stringify(args)+'\\n');
if(args[0]==='info')console.log(args.includes('{{.OSType}}')?'linux':args.includes('{{.Architecture}}')?'amd64':'Docker Desktop');
else if(args[0]==='context')console.log('npipe:////./pipe/dockerDesktopLinuxEngine');
else if(args[0]==='image'&&args[1]==='load')fs.writeFileSync(base+'/loaded','yes');
else if(args[0]==='image'&&args[1]==='inspect'){if(!fs.existsSync(base+'/loaded'))process.exit(1);console.log('${id}');}
else if(args[0]==='compose')console.log('fixture compose');
else process.exit(2);
`);
    const env = { ...process.env, PATH: mock + ';' + process.env.PATH, ZELOS_TEST_NODE: process.execPath, ZELOS_TEST_MOCK: mock };
    const invoke = action => promisify(execFile)('cmd.exe', ['/d', '/c', 'install.cmd', action], { cwd: bundle, windowsHide: true, env });
    assert.match((await invoke('verify-files')).stdout, /Offline package files verified/);
    assert.equal(await access(join(mock, 'calls.jsonl')).then(() => true, () => false), false);
    await invoke('init');
    const config = await readFile(join(bundle, '.env'), 'utf8');
    assert.match(config, /POSTGRES_PASSWORD=[a-f0-9]{48}/);
    assert.equal(Buffer.from(config.match(/ENCRYPTION_KEY=(.+)/)[1], 'base64').length, 32);
    await invoke('init'); assert.equal(await readFile(join(bundle, '.env'), 'utf8'), config);
    await invoke('status');
    const calls = (await readFile(join(mock, 'calls.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.ok(calls.some(args => args[0] === 'image' && args[1] === 'load' && args.includes(join(bundle, 'runtime/images.tar'))));
    assert.ok(calls.some(args => args[0] === 'compose' && args.includes(join(bundle, '.env')) && args.includes(join(bundle, 'runtime/.images.env')) && args.includes(join(bundle, 'runtime/deploy/compose.offline.yml')) && args.includes(bundle)));
    const before = await readFile(join(mock, 'calls.jsonl'), 'utf8');
    await writeFile(join(bundle, 'runtime/.images.env'), 'corrupted\n');
    await assert.rejects(invoke('verify-files'), /SHA256 mismatch/);
    assert.equal(await readFile(join(mock, 'calls.jsonl'), 'utf8'), before);
    await assert.rejects(invoke('unknown-action'));
  } finally { await rm(work, { recursive: true, force: true }); }
});

test('offline image aliases track content IDs independently of mutable input tags', () => {
  const app = imageRecord(info, 'app');
  assert.equal(app.ref, 'zelos-app:offline-' + 'a'.repeat(16));
  assert.equal(app.id, id);
  assert.equal(app.platform, 'linux/amd64');
  const changed = imageRecord({ ...info, Id: 'sha256:' + 'b'.repeat(64) }, 'app');
  assert.notEqual(changed.ref, app.ref);
});

test('offline bundles reject incompatible platforms, heavy profiles and database major versions', () => {
  for (const patch of [{ Id: 'latest' }, { Os: 'windows' }, { Architecture: '386' },
    { Config: { Labels: { 'io.zelos.image-profile': 'full' } } }])
    assert.throws(() => imageRecord({ ...info, ...patch }, 'app'));
  assert.throws(() => imageRecord({ ...info, Config: { Env: ['PG_MAJOR=18'] } }, 'postgres'));
  assert.equal(imageRecord(info, 'postgres').ref, 'zelos-postgres:offline-' + 'a'.repeat(16));
  assert.equal(imageRecord(info, 'caddy').ref, 'zelos-caddy:offline-' + 'a'.repeat(16));
  assert.throws(() => imageRecord({ ...info, Config: { Env: ['CADDY_VERSION=v3.0.0'] } }, 'caddy'));
});

test('offline Compose shares app/execution image, never pulls/builds and persists both services', async () => {
  const config = yaml.load(await readFile(new URL('../../deploy/offline/compose.yaml', import.meta.url), 'utf8'));
  assert.equal(config.services.app.image, config.services.app.environment.SANDBOX_IMAGE);
  for (const service of Object.values(config.services)) {
    assert.equal(service.pull_policy, 'never');
    assert.equal(service.build, undefined);
    assert.ok(service.volumes.some(volume => typeof volume === 'string' && volume.includes('data:')));
  }
  assert.equal(config.services.app.depends_on.db.condition, 'service_healthy');
  assert.equal(config.services.db.ports, undefined);
  assert.equal(config.services.edge.depends_on.app.condition, 'service_healthy');
  assert.ok(config.services.edge.volumes.includes('caddy-data:/data'));
  assert.ok(config.services.edge.volumes.some(volume => volume?.source === './runtime/deploy/Caddyfile'));
  assert.ok(config.services.app.volumes.every(volume => typeof volume !== 'string' || !volume.startsWith('caddy-data:')));
  const { WEB_ORIGINS, A2A_PUBLIC_URL, A2A_INTERNAL_URL } = config.services.app.environment;
  assert.equal(A2A_PUBLIC_URL, '${A2A_PUBLIC_URL:-' + WEB_ORIGINS + '}');
  assert.equal(A2A_INTERNAL_URL, '${A2A_INTERNAL_URL:-http://zelos:3100}');
  assert.deepEqual(config.services.app.networks.services.aliases, ['zelos']);
  assert.equal(config.services.db.networks?.services, undefined);
  const caddy = await readFile(new URL('../../deploy/offline/Caddyfile', import.meta.url), 'utf8');
  assert.match(caddy, /tls internal/);
  assert.match(caddy, /reverse_proxy app:3100/);
  assert.match(caddy, /flush_interval -1/);
});
