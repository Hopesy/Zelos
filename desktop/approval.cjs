const { join } = require('node:path');
const { pathToFileURL } = require('node:url');

// Consent is rendered by a bundled page, separate from the remote application.
// Only this specific window can answer its own pending approval.
function createApprovals({ BrowserWindow, ipcMain, parent, fontRoot, log }) {
  const page = join(__dirname, 'approval.html');
  const pageUrl = pathToFileURL(page).href;
  let pending, queue = Promise.resolve(), closed = false;
  function authorized(event) {
    return pending && !pending.window.isDestroyed() && event.sender === pending.window.webContents &&
      event.senderFrame === pending.window.webContents.mainFrame && event.senderFrame.url === pageUrl;
  }
  ipcMain.handle('approval:details', event => {
    if (!authorized(event)) throw Error('授权窗口已关闭');
    return { ...pending.details, fontUrl: pathToFileURL(join(fontRoot, 'pingfang-400-complete.woff2')).href };
  });
  ipcMain.handle('approval:respond', (event, allowed) => {
    if (!authorized(event) || typeof allowed !== 'boolean') throw Error('授权请求无效');
    const finish = pending.finish;
    // Let the invoke response settle before destroying its renderer.
    setImmediate(() => finish(allowed));
    return { ok: true };
  });
  function show(details, signal) {
    if (closed || signal?.aborted || !parent() || parent().isDestroyed()) return false;
    return new Promise(resolve => {
      const owner = parent(), ownerContents = owner.webContents, bounds = owner.getBounds(), width = 488, height = details.kind === 'folder' ? 460 : 570;
      const window = new BrowserWindow({
        parent: owner, modal: true, width, height, useContentSize: true,
        x: Math.round(bounds.x + (bounds.width - width) / 2), y: Math.round(bounds.y + (bounds.height - height) / 2),
        show: false, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
        title: 'Zelos · 本机授权', backgroundColor: '#ffffff', icon: join(__dirname, 'assets/icon.png'),
        webPreferences: { preload: join(__dirname, 'approval-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false },
      });
      let settled = false;
      const finish = allowed => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', abort);
        owner.off('closed', abort);
        ownerContents.off('render-process-gone', abort);
        if (pending?.window === window) pending = undefined;
        if (!window.isDestroyed()) window.destroy();
        resolve(allowed);
      };
      const abort = () => finish(false);
      pending = { window, details, finish };
      signal?.addEventListener('abort', abort, { once: true });
      owner.once('closed', abort);
      ownerContents.once('render-process-gone', abort);
      window.setMenu(null);
      window.once('ready-to-show', () => { if (!settled) { window.show(); window.focus(); } });
      window.once('closed', abort);
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      window.webContents.on('will-navigate', event => event.preventDefault());
      window.webContents.on('will-redirect', event => event.preventDefault());
      window.webContents.on('will-attach-webview', event => event.preventDefault());
      window.webContents.once('render-process-gone', abort);
      void window.loadFile(page).catch(error => { log('Approval page: ' + error.message); abort(); });
    });
  }
  return {
    request(details, signal) {
      const result = queue.then(() => show(details, signal));
      queue = result.catch(() => {});
      return result;
    },
    close() { closed = true; pending?.finish(false); },
  };
}
module.exports = { createApprovals };
