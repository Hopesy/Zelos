// Exercise the shipped dependency closure with controlled models and temporary data.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
const image = process.env.VERIFY_APP_IMAGE;
if (!image) throw Error('Set VERIFY_APP_IMAGE to a Zelos application image');
const tests = fileURLToPath(new URL('../apps/server/test', import.meta.url));
const network = 'zelos-agent-verify-' + randomUUID().slice(0, 8), database = network + '-db';
const password = randomBytes(24).toString('hex'), cleanup = [];
function docker(args, stream = false) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, {windowsHide:true, stdio:['ignore','pipe','pipe']});
    let output = '', errors = '';
    child.stdout.on('data', part => { output += part; if (stream) process.stdout.write(part); });
    child.stderr.on('data', part => { errors += part; if (stream) process.stderr.write(String(part).replaceAll(password, '[redacted]')); });
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve(output.trim()) : reject(Error((errors || output).replaceAll(password, '[redacted]').slice(-4000))));
  });
}
try {
  const postgres = process.env.VERIFY_AGENT_DATABASE !== 'pglite';
  if (postgres) {
    await docker(['network','create','--internal',network]); cleanup.push(['network','rm',network]);
    await docker(['run','-d','--name',database,'--network',network,'-e','POSTGRES_USER=zelos','-e',`POSTGRES_PASSWORD=${password}`,process.env.VERIFY_POSTGRES_IMAGE || 'postgres:17-bookworm']);
    cleanup.push(['rm','-fv',database]);
    let ready = false;
    for (let i = 0; i < 120; i++) {
      try { await docker(['exec',database,'pg_isready','-h','127.0.0.1','-U','zelos']); ready = true; break; } catch { await delay(500); }
    }
    if (!ready) throw Error('PostgreSQL startup timed out');
  }
  const groups = [
    ['a2a-core-image.test.mjs'],
    ['project-parallel.test.mjs'],
    ['project-recovery.test.mjs'],
    ['harness-dynamic-mcp.test.mjs'],
    ['pi-code-hooks.test.mjs', 'harness-plugin-reload.test.mjs', 'harness-output-recovery.test.mjs'],
  ];
  for (const [index, group] of groups.entries()) {
    const env = [];
    if (postgres) {
      const name = 'verify_' + index;
      await docker(['exec',database,'createdb','-h','127.0.0.1','-U','zelos',name]);
      const url = `postgresql://zelos:${password}@${database}:5432/${name}`;
      env.push('-e',`DATABASE_URL=${url}`,'-e',`ZELOS_TEST_DATABASE_URL=${url}`);
    }
    const container = network + '-test-' + index;
    cleanup.push(['rm','-f',container]);
    console.log(`Verifying ${image}: ${group.join(', ')}`);
    await docker(['run','--rm','--name',container,'--network',postgres ? network : 'none','--read-only','--cap-drop','ALL',
      '--security-opt','no-new-privileges','--tmpfs','/tmp:rw,size=8g,uid=1000,gid=1000,mode=1777',
      '--mount',`type=bind,source=${tests},target=/app/server/test,readonly`,
      '-e','PI_OFFLINE=1',...env,'--entrypoint','node',image,'--test',...group.map(file => 'test/' + file)], true);
  }
} finally {
  for (const args of cleanup.reverse()) await docker(args).catch(() => {});
}
