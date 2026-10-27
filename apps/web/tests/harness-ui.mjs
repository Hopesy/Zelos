import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const tests = dirname(fileURLToPath(import.meta.url)), root = join(tests, '../../..');
const server = spawn(process.execPath, ['test/pi-advanced-ui-server.mjs'], { env:{...process.env,HARNESS_UI:'1'}, cwd: join(root, 'apps/server'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let runtime;
try {
  runtime = await new Promise((resolve, reject) => {
    let output = ''; const timer = setTimeout(() => reject(Error('Startup timed out: ' + output)), 40000);
    server.stdout.on('data', chunk => { output += chunk; for (const line of output.split('\n')) if (line.startsWith('{"origin":')) { try { const value = JSON.parse(line); clearTimeout(timer); resolve(value); } catch {} } });
    server.stderr.on('data', chunk => { output += chunk; });
    server.once('error', reject); server.once('exit', code => { clearTimeout(timer); reject(Error(`Fixture exited ${code}: ${output}`)); });
  });
  const file = join(root, `logs/harness-ui-runtime-${process.pid}.json`); await writeFile(file, JSON.stringify(runtime));
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(createRequire(import.meta.url)('electron'), [join(tests, env.USAGE_LAYOUT_UI === '1' ? 'usage-layout-ui.cjs' : env.ACCOUNT_SHELL_UI === '1' ? 'account-shell-ui.cjs' : env.MODEL_CONTROLS_UI === '1' ? 'model-controls-ui.cjs' : env.SIMPLIFY_UI === '1' ? 'product-simplification-ui.cjs' : env.ACCOUNT_PACKAGES_UI === '1' ? 'account-packages-ui.cjs' : env.LAYOUT_UI === '1' ? 'settings-layout-ui.cjs' : env.ADVANCED_UI === '1' ? 'pi-advanced-ui.cjs' : 'harness-ui.cjs'), file], { env, windowsHide: true, stdio: 'inherit' });
  process.exitCode = await new Promise((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
} finally { if (runtime) await fetch(runtime.controlUrl + '/__stop', { method: 'POST' }); else server.kill(); }
