// Drives the product screenshot service in real Electron, with no app account.
const { app, BrowserWindow, session } = require('electron');
const { createPreviewRenderer } = require('../apps/desktop/main/preview-renderer.cjs');
app.setPath('userData', process.argv[2]);
app.on('window-all-closed', () => {});
app.whenReady().then(() => {
  const render = createPreviewRenderer({ BrowserWindow, session }), controllers = new Map();
  process.on('message', async message => {
    if (message.type === 'stop') { app.quit(); return; }
    if (message.type === 'cancel') { controllers.get(message.id)?.abort(); return; }
    if (message.type !== 'render') return;
    const controller = new AbortController(); controllers.set(message.id, controller);
    try { process.send?.({ id: message.id, result: await render(message.request, controller.signal) }); }
    catch (error) { process.send?.({ id: message.id, error: error.message, code: error.code,
      captureDiagnostics: typeof error.code==='string' && error.code.startsWith('CAPTURE_') ? {electron: process.versions.electron, gpu: app.getGPUFeatureStatus()} : undefined }); }
    finally { controllers.delete(message.id); }
  });
  process.send?.({ type: 'ready' });
});
process.on('disconnect', () => app.quit());
