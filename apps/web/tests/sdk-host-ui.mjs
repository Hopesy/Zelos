import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const tests = dirname(fileURLToPath(import.meta.url)), root = join(tests, '../../..');
const server = spawn(process.execPath, ['test/sdk-host-ui-server.mjs'], { cwd: join(root, 'apps/server'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let runtime;
try {
  runtime = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(Error('Fixture startup timed out: ' + output)), 40000);
    server.stdout.on('data', chunk => {
      output += chunk;
      for (const line of output.split('\n')) if (line.startsWith('{"origin":')) {
        try { const value = JSON.parse(line); clearTimeout(timer); resolve(value); } catch {}
      }
    });
    server.stderr.on('data', chunk => { output += chunk; });
    server.once('error', error => { clearTimeout(timer); reject(error); });
    server.once('exit', code => { clearTimeout(timer); reject(Error(`Fixture exited ${code}: ${output}`)); });
  });
  await mkdir(join(root, 'logs'), { recursive: true });
  const file = join(root, 'logs/sdk-host-ui-runtime.json'); await writeFile(file, JSON.stringify(runtime));
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(createRequire(import.meta.url)('electron'), [join(tests, env.RECOVERY_FIXTURE === '1' ? 'recovery-ui.cjs' : 'sdk-host-ui.cjs'), file], { env, windowsHide: true, stdio: 'inherit' });
  process.exitCode = await new Promise((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
} finally { if (runtime) await fetch(runtime.controlUrl + '/__stop', { method: 'POST' }); else server.kill(); }
