// Shared source/package entry. Runs with Node, separately from Electron's ABI.
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
let app, starting, shutdown;
let closing = false;
function close(code = 0) {
  if (shutdown) return shutdown;
  closing = true;
  shutdown = (async () => {
    const timeout = setTimeout(() => process.exit(1), 12_000);
    try { await starting?.catch(() => {}); await app?.close(); }
    finally { clearTimeout(timeout); process.exit(code); }
  })();
  return shutdown;
}
process.on('message', message => { if (message?.type === 'shutdown') void close(); });
process.on('disconnect', () => void close());
process.on('SIGINT', () => void close());
process.on('SIGTERM', () => void close());
starting = (async () => {
  await import('./dist/bootstrap.js');
  const { default: releaseRuntime } = await import('./release-runtime.cjs');
  const release = releaseRuntime.loadRelease(dirname(fileURLToPath(import.meta.url)), JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version);
  if (release) {
    process.env.SANDBOX_IMAGE = releaseRuntime.releaseImage(release, process.env.SANDBOX_IMAGE);
    process.env.ZELOS_VERSION = release.version;
  }
  if (closing) return;
  const { createApp } = await import('./dist/app.js');
  app = await createApp(true);
  if (!closing) {
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();
    if (!closing && process.connected) process.send({ type: 'ready', port: address.port });
  }
})();
starting.catch(async error => {
  console.error(error);
  if (process.connected) process.send({ type: 'startup-error', message: error instanceof Error ? error.message : String(error) });
  await close(1);
});
