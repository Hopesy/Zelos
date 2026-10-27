import test from 'node:test';
import assert from 'node:assert/strict';
import { access, cp, mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cloudComposeArguments, cloudPreflight, validateCloudConfiguration, validateIsolatedCompose } from '../../scripts/cloud-preflight.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const values = {
  ZELOS_DOMAIN: 'zelos.example.com', ZELOS_APP_IMAGE: 'example/app@sha256:' + 'a'.repeat(64),
  ZELOS_RUNTIME_IMAGE: 'example/runtime@sha256:' + 'b'.repeat(64), ZELOS_POSTGRES_IMAGE: 'postgres@sha256:' + 'c'.repeat(64),
  ZELOS_CADDY_IMAGE: 'caddy@sha256:' + 'd'.repeat(64), ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  POSTGRES_PASSWORD: 'fixture-password-'.repeat(3), DOCKER_SOCKET: '/run/user/1000/docker.sock', DOCKER_GID: '0',
  ZELOS_SANDBOX_RUNTIME: 'runsc', ZELOS_SANDBOX_BROKER_TOKEN: 'fixture-token-'.repeat(5), ZELOS_EXECUTION_DATA_VOLUME: 'existing-fixture-data',
  ZELOS_SANDBOX_BROKER_CAPACITY: '2', ALLOW_REGISTRATION: 'false',
};

test('source deployment entry preserves root environment, build paths and existing project volumes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-source-check-'));
  try {
    await mkdir(join(directory, 'deploy'));
    for (const file of ['compose.yaml', 'Dockerfile']) await cp(join(root, 'deploy', file), join(directory, 'deploy', file));
    const fixture = { ...values, WEB_ORIGINS: 'https://source.example.com' };
    const environment = Object.entries(fixture).map(([key, value]) => `${key}=${value}`).join('\n');
    await writeFile(join(directory, '.env'), environment);
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (key.startsWith('COMPOSE_') || key in fixture) delete env[key];
    const scripts = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).scripts;
    const [command, ...args] = scripts['deploy:source'].split(' ');
    const config = async extra => JSON.parse((await promisify(execFile)(command,
      [...args, ...extra, 'config', '--format', 'json'], { cwd: directory, env, windowsHide: true, timeout: 20000 })).stdout);
    const source = await config([]);
    assert.equal(source.name, basename(directory).toLowerCase());
    assert.equal(resolve(source.services.app.build.context), directory);
    assert.equal(source.services.app.build.dockerfile, 'deploy/Dockerfile');
    await access(resolve(source.services.app.build.context, source.services.app.build.dockerfile));
    assert.equal(source.services.app.environment.WEB_ORIGINS, fixture.WEB_ORIGINS);
    assert.equal(source.volumes['postgres-data'].name, `${source.name}_postgres-data`);
    await writeFile(join(directory, '.env'), environment + '\nCOMPOSE_PROJECT_NAME=existing-zelos\n');
    const existing = await config([]);
    assert.equal(existing.name, 'existing-zelos');
    assert.equal(existing.volumes['zelos-data'].name, 'existing-zelos_zelos-data');
    assert.equal(existing.volumes['postgres-data'].name, 'existing-zelos_postgres-data');
    const restored = await config(['-p', 'zelos-restore']);
    assert.equal(restored.volumes['postgres-data'].name, 'zelos-restore_postgres-data');
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test('isolated deployment requires independent credentials, bounded capacity and an explicit named volume', () => {
  assert.doesNotThrow(() => validateCloudConfiguration(values, { isolated: true }));
  for (const update of [{ ZELOS_SANDBOX_BROKER_TOKEN: '' }, { ZELOS_SANDBOX_BROKER_TOKEN: values.POSTGRES_PASSWORD },
    { ZELOS_EXECUTION_DATA_VOLUME: '/host/data' }, { ZELOS_EXECUTION_DATA_VOLUME: '' },
    { ZELOS_SANDBOX_BROKER_CAPACITY: '65' }, { ZELOS_SANDBOX_BROKER_CAPACITY: '2.5' }, { ZELOS_SANDBOX_RUNTIME: 'runc' }])
    assert.throws(() => validateCloudConfiguration({ ...values, ...update }, { isolated: true }));
  assert.doesNotThrow(() => validateCloudConfiguration({ ...values, ZELOS_SANDBOX_BROKER_TOKEN: '', ZELOS_EXECUTION_DATA_VOLUME: '' }));
});

test('actual Compose merge removes application Docker authority and preflight rejects boundary regressions', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-compose-check-')), file = join(directory, 'cloud.env');
  try {
    await writeFile(file, Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n'));
    const docker = async args => (await promisify(execFile)('docker', args, { windowsHide: true, env: { ...process.env, ...values }, timeout: 20000 })).stdout;
    const base = JSON.parse(await docker([...cloudComposeArguments(file), 'config', '--format', 'json']));
    assert.ok(base.services.app.volumes.some(m => m.target === '/var/run/docker.sock'));
    assert.equal(base.services.execution, undefined);
    assert.equal(resolve(base.services.edge.volumes.find(m => m.target === '/etc/caddy/Caddyfile').source), join(root, 'deploy', 'Caddyfile'));
    const scripts = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).scripts;
    for (const name of ['deploy:cloud', 'deploy:isolated']) {
      const [command, ...args] = scripts[name].split(' ');
      assert.equal(command, 'docker');
      const actual = JSON.parse(await docker([...args, '--env-file', file, 'config', '--format', 'json']));
      assert.equal(actual.name, base.name);
      assert.equal(actual.volumes['cloud-postgres'].name, base.volumes['cloud-postgres'].name);
      assert.equal(resolve(actual.services.edge.volumes.find(m => m.target === '/etc/caddy/Caddyfile').source), join(root, 'deploy', 'Caddyfile'));
      if (name === 'deploy:isolated') validateIsolatedCompose(actual, values);
    }
    const config = JSON.parse(await docker([...cloudComposeArguments(file, { isolated: true }), 'config', '--format', 'json']));
    validateIsolatedCompose(config, values);
    assert.equal(config.services.app.depends_on.db.condition, 'service_healthy');
    assert.deepEqual(config.services.execution.healthcheck.test, ['CMD', 'node', 'dist/sandbox-broker-health.mjs']);
    for (const change of [
      c => c.services.app.volumes.push({ type: 'bind', source: '/run/user/1000/docker.sock', target: '/var/run/docker.sock' }),
      c => c.services.app.volumes.find(m => m.target === '/execution-ipc').read_only = false,
      c => c.services.app.group_add = ['0'], c => c.services.app.environment.ZELOS_SANDBOX_BROKER_MODE = '',
      c => c.services.execution.environment.ENCRYPTION_KEY = 'must-not-be-present',
      c => c.services.execution.environment.ZELOS_EXECUTION_DATA_VOLUME = 'wrong-volume',
      c => c.services.execution.environment.ZELOS_SANDBOX_RUNTIME = 'runc',
      c => c.services.execution.network_mode = 'host', c => c.volumes['cloud-data'].external = false,
    ]) { const broken = structuredClone(config); change(broken); assert.throws(() => validateIsolatedCompose(broken, values)); }
    await cloudPreflight(file, { isolated: true, docker });
    // No Docker daemon is needed for this test; configuration is the only call.
    const calls = [];
    await cloudPreflight(file, { isolated: true, docker: async args => { calls.push(args); return JSON.stringify(config); } });
    assert.equal(calls.length, 1); assert.ok(calls[0].includes('config'));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
