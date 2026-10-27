import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const tests = dirname(fileURLToPath(import.meta.url)), root = join(tests, '../../..');
const server = spawn(process.execPath, ['test/local-command-logs.test.mjs'], { cwd: join(root, 'apps/server'), env: { ...process.env, LOCAL_COMMAND_LOGS_UI: '1' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
const exited = new Promise(resolve => server.once('exit', resolve));
let runtime;
try {
  runtime = await new Promise((resolve, reject) => {
    let output = ''; const timer = setTimeout(() => reject(Error('Command log UI startup timed out: ' + output)), 180000);
    server.stdout.on('data', chunk => { output += chunk; for (const line of output.split('\n')) {
      const start = line.indexOf('{"origin":'); if (start < 0) continue;
      try { const value = JSON.parse(line.slice(start)); clearTimeout(timer); resolve(value); } catch { /* wait for complete JSON */ }
    } });
    server.stderr.on('data', chunk => { output += chunk; });
    server.once('error', error => { clearTimeout(timer); reject(error); });
    server.once('exit', code => { clearTimeout(timer); reject(Error(`Command log fixture exited ${code}: ${output}`)); });
  });
  await mkdir(join(root, 'logs'), { recursive: true });
  const file = join(root, 'logs/local-command-logs-ui-runtime.json'); await writeFile(file, JSON.stringify(runtime));
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(createRequire(import.meta.url)('electron'), [join(tests, 'local-command-logs-ui.cjs'), file], { env, windowsHide: true, stdio: 'inherit' });
  process.exitCode = await new Promise((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
} finally {
  if (runtime) await fetch(runtime.controlUrl + '/__stop', { method: 'POST' }); else server.kill();
  const code = await exited; if (code) process.exitCode ||= code;
}
