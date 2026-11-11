import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

export async function electronRenderer(profile) {
  const require = createRequire(new URL('../../desktop/package.json', import.meta.url)), electron = require('electron');
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; delete env.NODE_OPTIONS;
  const child = spawn(electron, [fileURLToPath(new URL('../../../scripts/preview-render-fixture.cjs', import.meta.url)), profile], { env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  let stderr = ''; child.stderr.on('data', data => { stderr += data; });
  const pending = new Map();
  const exited = new Promise(resolve => child.once('exit', () => { for (const finish of pending.values()) finish({ error: 'Electron exited: ' + stderr }); resolve(); }));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(Error('Electron startup timed out: ' + stderr)); }, 20000);
    child.once('exit', () => { clearTimeout(timer); reject(Error('Electron exited: ' + stderr)); });
    child.on('message', value => {
      if (value.type === 'ready') { clearTimeout(timer); resolve(); }
      else pending.get(value.id)?.(value);
    });
  });
  return {
    render: (request, signal) => new Promise((resolve, reject) => {
      const id = randomUUID(), abort = () => child.connected && child.send({ type: 'cancel', id });
      pending.set(id, value => { pending.delete(id); signal.removeEventListener('abort', abort); value.error ? reject(Object.assign(Error(value.error+(value.captureDiagnostics?'\nCapture: '+JSON.stringify(value.captureDiagnostics)+'\nElectron: '+stderr.slice(-2000):'')),{code:value.code})) : resolve(value.result); });
      signal.addEventListener('abort', abort, { once: true });
      child.send({ type: 'render', id, request }); if (signal.aborted) abort();
    }),
    stop: async () => { if (child.connected) child.send({ type: 'stop' }); await Promise.race([exited, delay(5000).then(() => { if (child.exitCode === null) child.kill(); })]); },
  };
}
