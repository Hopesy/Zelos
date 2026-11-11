const { randomUUID } = require('node:crypto');
const { capturePage } = require('./capture-image.cjs');

// Product renderer, isolated from the signed-in app window and its cookies.
function createPreviewRenderer({ BrowserWindow, session }) {
  let isolatedSession, active = false;
  const partition = 'zelos-preview-' + randomUUID();
  return async function renderPreview(request, signal) {
    const base = new URL(request.baseUrl), target = new URL(request.url);
    if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || base.username || base.password || !/^\/[\w-]{43}\/$/.test(base.pathname) || target.href !== base.href) throw Error('网页截图地址无效');
    signal.throwIfAborted();
    if (active) throw Error('网页截图正在进行');
    const isolated = isolatedSession || session.fromPartition(partition, { cache: false });
    if (!isolatedSession) { isolatedSession = isolated; isolated.on('will-download', event => event.preventDefault()); }
    active = true;
    const errors = [], pages = [];
    const record = value => { if (errors.length < 30 && !errors.includes(value)) errors.push(String(value).slice(0, 500)); };
    const allowed = value => { try { const u = new URL(value); return u.origin === base.origin && u.pathname.startsWith(base.pathname); } catch { return false; } };
    // No remote network, file URLs, app cookies, downloads, popups or permissions.
    isolated.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    isolated.setPermissionCheckHandler(() => false);
    isolated.webRequest.onBeforeRequest((details, callback) => {
      const ok = allowed(details.url) || /^(data|blob):/.test(details.url);
      if (!ok) record('已阻止非预览资源：' + details.resourceType);
      callback({ cancel: !ok });
    });
    isolated.webRequest.onErrorOccurred(details => record('资源加载失败：' + details.resourceType + ' ' + details.error));
    isolated.webRequest.onCompleted(details => { if (details.statusCode >= 400) record('资源响应 ' + details.statusCode + '：' + details.resourceType); });
    let window;
    const close = () => { if (window && !window.isDestroyed()) window.destroy(); };
    let timeout;
    const aborted = new Promise((_, reject) => {
      const fail = () => { close(); reject(Error('网页截图已取消')); };
      signal.addEventListener('abort', fail, { once: true });
      timeout = { abort: fail, timer: setTimeout(() => { close(); reject(Error('网页截图超过 45 秒')); }, 45000) };
    });
    try {
      return await Promise.race([aborted, (async () => {
        for (const viewport of [{ name: 'desktop', width: 1440, height: 900 }, { name: 'mobile', width: 390, height: 844 }]) {
          signal.throwIfAborted();
          window = new BrowserWindow({ show: false, width: viewport.width, height: viewport.height, useContentSize: true, paintWhenInitiallyHidden: true,
            webPreferences: { session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false, spellcheck: false, devTools: false, navigateOnDragDrop: false, disableDialogs: true } });
          const wc = window.webContents;
          wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
          wc.setWindowOpenHandler(() => ({ action: 'deny' }));
          wc.on('will-navigate', (event, url) => { if (!allowed(url)) event.preventDefault(); });
          wc.on('will-redirect', (event, url) => { if (!allowed(url)) event.preventDefault(); });
          wc.on('will-attach-webview', event => event.preventDefault());
          wc.on('console-message', details => { if (details.level === 'error') record(details.message.replaceAll(base.href, '[preview]/')); });
          await wc.loadURL(target.href);
          const result = await wc.executeJavaScriptInIsolatedWorld(1001, [{ code: `(async () => {
            await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 2000))]);
            await Promise.all(Array.from(document.images).map(i => i.complete ? null : new Promise(r => { i.addEventListener('load', r, {once:true}); i.addEventListener('error', r, {once:true}); setTimeout(r, 2000); })));
            await new Promise(r => setTimeout(r, 500));
            return { title: document.title.slice(0, 200), overflow: document.documentElement.scrollWidth > innerWidth + 2,
              missing: Array.from(document.images).filter(i => !i.complete || !i.naturalWidth).length };
          })()` }]);
          if (result.missing) record(viewport.name + ' 有 ' + result.missing + ' 张图片未加载');
          signal.throwIfAborted();
          const png = (await capturePage(wc, {signal})).toPNG();
          if (png.length > 8 * 1024 * 1024) throw Error('网页截图超过 8 MiB');
          pages.push({ ...viewport, title: result.title, overflow: result.overflow, base64: png.toString('base64') });
          close();
        }
        return { pages, errors };
      })()]);
    } finally {
      clearTimeout(timeout.timer); signal.removeEventListener('abort', timeout.abort); close();
      isolated.webRequest.onBeforeRequest(null); isolated.webRequest.onErrorOccurred(null); isolated.webRequest.onCompleted(null);
      await isolated.clearStorageData().catch(() => {});
      await isolated.closeAllConnections().catch(() => {});
      active = false;
    }
  };
}
module.exports = { createPreviewRenderer };
