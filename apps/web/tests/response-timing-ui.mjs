import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const tests = dirname(fileURLToPath(import.meta.url)), root = join(tests, '../../..');
const server = spawn(process.execPath, ['test/permissions-preview-ui-server.mjs'], { cwd: join(root, 'apps/server'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let runtime;
try {
  runtime = await new Promise((resolve, reject) => {
    let output = '';
    const timeout = setTimeout(() => reject(Error('Fixture startup timed out: ' + output)), 30000);
    server.stdout.on('data', chunk => {
      output += chunk;
      for (const line of output.split('\n')) {
        if (!line.startsWith('{"origin":')) continue;
        try { const value = JSON.parse(line); clearTimeout(timeout); resolve(value); } catch {}
      }
    });
    server.stderr.on('data', chunk => { output += chunk; });
    server.once('error', error => { clearTimeout(timeout); reject(error); });
    server.once('exit', code => { clearTimeout(timeout); reject(Error('Fixture exited ' + code + ': ' + output)); });
  });
  const logs = join(root, 'logs');
  await mkdir(logs, { recursive: true });
  const runtimeFile = join(logs, 'response-timing-ui-runtime.json');
  await writeFile(runtimeFile, JSON.stringify(runtime));
  const require = createRequire(import.meta.url), env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require('electron'), [join(tests, 'response-timing-ui.cjs'), runtimeFile], { env, windowsHide: true, stdio: 'inherit' });
  process.exitCode = await new Promise((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
} finally {
  if (runtime) await fetch(runtime.controlUrl + '/__stop', { method: 'POST' });
  else server.kill();
}
