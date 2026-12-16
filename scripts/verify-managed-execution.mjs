// Both containers and both volumes are disposable; the application container
// has no Docker socket. Never reuse a user's data volume or live app image tag.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { stat } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
const exec = promisify(execFile), id = randomUUID(), label = 'io.zelos.test=managed-' + id;
const docker = args => exec('docker', args, { windowsHide: true, timeout: 300000, maxBuffer: 4 * 1024 * 1024 });
const data = 'zelos-managed-data-' + id, ipc = 'zelos-managed-ipc-' + id, broker = 'zelos-managed-service-' + id, client = 'zelos-managed-client-' + id;
const app = process.env.VERIFY_APP_IMAGE || 'zelos-app:0.1.0', runtime = process.env.SANDBOX_IMAGE || app;
const token = randomBytes(32).toString('hex');
// Use the shipped backend by default. Source-mode verification is explicit.
const source = [...(process.env.VERIFY_USE_HOST_DIST === '1' ? ['--mount', `type=bind,source=${resolve('apps/server/dist')},target=/app/server/dist,readonly`] : []), '--mount', `type=bind,source=${resolve('apps/server/test')},target=/app/server/test,readonly`];
const env = ['-e', 'NODE_ENV=test', '-e', 'ZELOS_SANDBOX_BROKER_MODE=all', '-e', 'ZELOS_SANDBOX_BROKER_SOCKET=/ipc/execution.sock', '-e', `ZELOS_SANDBOX_BROKER_TOKEN=${token}`];
if(process.env.ZELOS_SKILL_IMAGES)env.push('-e','ZELOS_SKILL_IMAGES='+process.env.ZELOS_SKILL_IMAGES);
if (process.env.ZELOS_SANDBOX_RUNTIME) env.push('-e', `ZELOS_SANDBOX_RUNTIME=${process.env.ZELOS_SANDBOX_RUNTIME}`);
let namespace;
try {
  const socket = process.env.DOCKER_SOCKET || (process.env.DOCKER_HOST?.startsWith('unix://') ? process.env.DOCKER_HOST.slice(7) : '/var/run/docker.sock');
  const rootless = process.platform === 'linux' && JSON.parse((await docker(['info', '--format', '{{json .SecurityOptions}}'])).stdout).some(value => value.includes('rootless'));
  const socketGroup = process.platform === 'linux' && !rootless ? String((await stat(socket)).gid) : '0';
  for (const volume of [data, ipc]) await docker(['volume', 'create', '--label', label, volume]);
  await docker(['run', '--rm', '--network', 'none', '--user', '0:0', '--no-healthcheck', '--read-only', '--cap-drop', 'ALL', '--cap-add', 'CHOWN', '--cap-add', 'FOWNER', '--cap-add', 'DAC_OVERRIDE', ...source,
    '--mount', `type=volume,source=${data},target=/execution-data`, '--mount', `type=volume,source=${ipc},target=/execution-ipc`, '--entrypoint', 'node', app, 'dist/execution-volume-init.mjs']);
  await docker(['run', '--rm', '--network', 'none', '--user', '1000:1000', '--no-healthcheck', '--read-only', '--cap-drop', 'ALL', ...source,
    '--mount', `type=volume,source=${data},target=/execution-data,readonly`, '--entrypoint', 'node', app, 'dist/execution-data-audit.mjs']);
  await docker(['run', '-d', '--name', broker, '--label', label, '--network', 'none', '--user', '1000:1000', '--group-add', socketGroup, '--no-healthcheck', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--tmpfs', '/tmp:rw,size=64m,uid=1000,gid=1000,mode=1777', ...env, ...source,
    '-e', `ZELOS_EXECUTION_DATA_VOLUME=${data}`, '-e', 'ZELOS_EXECUTION_DATA_ROOT=/execution-data', '--mount', `type=volume,source=${data},target=/execution-data`, '-e', `SANDBOX_IMAGE=${runtime}`, '--mount', `type=volume,source=${ipc},target=/ipc`,
    '--mount', `type=bind,source=${socket},target=/var/run/docker.sock`, '--entrypoint', 'node', app, 'test/helpers/managed-broker-fixture.mjs']);
  const deadline = Date.now() + 30000;
  for (;;) {
    const output = await docker(['logs', broker]);
    if (output.stdout.includes('managed-broker-ready')) break;
    if (Date.now() > deadline) throw Error('Broker did not start: ' + output.stderr);
    await delay(250);
  }
  await docker(['exec', broker, 'node', 'dist/sandbox-broker-health.mjs']);
  namespace = createHash('sha256').update(`/ipc/execution.sock\0${data}`).digest('hex').slice(0,20);
  const result = await docker(['run', '--rm', '--name', client, '--label', label, '--network', 'none', '--user', '1000:1000', '--no-healthcheck', ...env, ...source,
    // This isolated volume has no desktop layout. Keep the coordinator inside its writable mount.
    '-e', 'DATA_DIR=/qa', '-e', 'ZELOS_STORAGE_CONTROL_DIR=/qa/state/storage-control', '-e', `SANDBOX_IMAGE=${runtime}`, '-e', 'DOCKER_HOST=unix:///missing-docker.sock',
    '--mount', `type=volume,source=${data},target=/qa`, '--mount', `type=volume,source=${ipc},target=/ipc,readonly`,
    '--entrypoint', 'node', app, '--test', '--test-concurrency=1', ...(process.env.ZELOS_VERIFY_SKILL_RUNTIME==='1'?['test/skill-runtime.verify.mjs']:['test/execution-data-audit.test.mjs', 'test/sandbox-broker-health.test.mjs', 'test/managed-execution.verify.mjs'])]);
  process.stdout.write(result.stdout); process.stderr.write(result.stderr);
} catch (error) { process.stderr.write(((error.stdout || '') + (error.stderr || '') + error.message + '\n').replaceAll(token, '[test-token]')); process.exitCode = 1; }
finally {
  await docker(['rm', '-f', client]).catch(() => {});
  await docker(['stop', '-t', '45', broker]).catch(() => {});
  if (namespace) {
    const leftovers = (await docker(['ps', '-aq', '--filter', `label=zelos.managed=${namespace}`])).stdout.trim();
    if (leftovers) { process.stderr.write('Broker left execution containers behind\n'); process.exitCode = 1; }
    // Never delete other broker namespaces as a convenience cleanup.
  }
  await docker(['rm', '-f', broker]).catch(() => {});
  for (const volume of [data, ipc]) {
    const info = JSON.parse((await docker(['volume', 'inspect', volume]).catch(() => ({ stdout: '[]' }))).stdout)[0];
    if (info?.Name === volume && info.Labels?.['io.zelos.test'] === 'managed-' + id) await docker(['volume', 'rm', volume]).catch(error => { process.stderr.write(error.message); process.exitCode = 1; });
  }
}
