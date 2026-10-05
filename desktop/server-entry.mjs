// Runs with the bundled Node runtime, never Electron's Node ABI.
import './dist/bootstrap.js';
import { createApp } from './dist/app.js';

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
  }
} catch (error) {
  console.error(error);
  process.send?.({ type: 'startup-error', message: error instanceof Error ? error.message : String(error) });
  await close();
}
