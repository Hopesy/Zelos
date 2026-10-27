import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const tests = dirname(fileURLToPath(import.meta.url)), root = join(tests, '../../..');
const server = spawn(process.execPath, ['test/extension-host-ui-server.mjs'], { cwd: join(root, 'apps/server'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let runtime;
try {
  runtime = await new Promise((resolve, reject) => {
    let output = ''; const timer = setTimeout(() => reject(Error('Startup timed out: ' + output)), 40000);
    server.stdout.on('data', chunk => { output += chunk; for (const line of output.split('\n')) if (line.startsWith('{"origin":')) { try { const value = JSON.parse(line); clearTimeout(timer); resolve(value); } catch {} } });
    server.stderr.on('data', chunk => { output += chunk; });
    server.once('error', reject); server.once('exit', code => { clearTimeout(timer); reject(Error(`Fixture exited ${code}: ${output}`)); });
  });
  const file = join(root, 'logs/extension-host-ui-runtime.json'); await writeFile(file, JSON.stringify(runtime));
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(createRequire(import.meta.url)('electron'), [join(tests, env.EXTENSION_PACKAGES_FIXTURE === '1' ? 'extension-packages-ui.cjs' : env.SESSION_ACTIONS_FIXTURE === '1' ? 'extension-session-actions-ui.cjs' : env.SUBTASK_FIXTURE === '1' ? 'subtasks-ui.cjs' : env.FILE_CHECKPOINT_FIXTURE === '1' ? 'file-checkpoints-ui.cjs' : env.MODEL_ACCOUNTS_FIXTURE === '1' ? 'model-accounts-ui.cjs' : env.USER_COMMAND_FIXTURE === '1' ? 'user-command-ui.cjs' : env.PRICING_FIXTURE === '1' ? 'model-pricing-ui.cjs' : env.AGENT_MODES_FIXTURE === '1' ? 'agent-modes-ui.cjs' : 'extension-host-ui.cjs'), file], { env, windowsHide: true, stdio: 'inherit' });
  process.exitCode = await new Promise((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
} finally { if (runtime) await fetch(runtime.controlUrl + '/__stop', { method: 'POST' }); else server.kill(); }
