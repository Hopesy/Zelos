// Runs with the bundled Node runtime, never Electron's Node ABI.
import './dist/bootstrap.js';
import { createApp } from './dist/app.js';
import releaseRuntime from './release-runtime.cjs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
const serviceDirectory = dirname(fileURLToPath(import.meta.url));
const release = releaseRuntime.loadRelease(serviceDirectory, JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version);
if (release) {
  process.env.SANDBOX_IMAGE = releaseRuntime.releaseImage(release, process.env.SANDBOX_IMAGE);
  process.env.ZELOS_VERSION = release.version;
}

let app;
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  const timeout = setTimeout(() => process.exit(1), 12_000);
  try { await app?.close(); } finally { clearTimeout(timeout); process.exit(0); }
}
process.on('message', message => { if (message?.type === 'shutdown') void close(); });
process.on('disconnect', () => void close());
process.on('SIGINT', () => void close());
process.on('SIGTERM', () => void close());
try {
  app = await createApp(true);
  if (closing) await close();
  else {
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();
    process.send?.({ type: 'ready', port: address.port });
    if (release && process.env.ZELOS_SMOKE_TEST !== '1') {
      // Downloads belong to the local backend, not a desktop connected to a remote service.
      // Ordinary chat and the window do not wait for the optional Docker environment.
      void releaseRuntime.ensureRuntimeImage({ image: process.env.SANDBOX_IMAGE,
        expectedSource: release.runtimeSource,
        log: message => console.log(message),
      }).catch(error => console.warn(`执行环境尚未就绪：${error.message}`));
    }
  }
} catch (error) {
  console.error(error);
  process.send?.({ type: 'startup-error', message: error instanceof Error ? error.message : String(error) });
  await close();
}
