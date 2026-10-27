import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const tests = dirname(fileURLToPath(import.meta.url)), root = join(tests, '../../..');
const server = spawn(process.execPath, ['test/conversation-navigation.test.mjs'], { cwd: join(root, 'apps/server'), env: { ...process.env, CONVERSATION_NAVIGATION_UI: '1' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
const exited = new Promise(done => server.once('exit', done)); let runtime;
try {
  runtime = await new Promise((done, reject) => {
    // The fixture first exercises real native branches and restart recovery;
    // allow that setup to complete before starting the separate UI checks.
    let output = ''; const timer = setTimeout(() => reject(Error('Navigation fixture startup timed out: ' + output)), 180000);
    server.stdout.on('data', chunk => { output += chunk; for (const line of output.split('\n')) { const start = line.indexOf('{"origin":'); if (start < 0) continue; try { const value = JSON.parse(line.slice(start)); clearTimeout(timer); done(value); } catch {} } });
    server.stderr.on('data', chunk => { output += chunk; }); server.once('error', reject);
    server.once('exit', code => { clearTimeout(timer); reject(Error(`Navigation fixture exited ${code}: ${output}`)); });
  });
  const file = join(root, 'logs/conversation-navigation-ui-runtime.json'); await writeFile(file, JSON.stringify(runtime));
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(createRequire(import.meta.url)('electron'), [join(tests, 'conversation-navigation-ui.cjs'), file], { env, windowsHide: true, stdio: 'inherit' });
  process.exitCode = await new Promise((done, reject) => { child.once('exit', done); child.once('error', reject); });
} finally {
  if (runtime) await fetch(runtime.controlUrl + '/__stop', { method: 'POST' }); else server.kill();
  const code = await exited; if (code) process.exitCode ||= code;
}
