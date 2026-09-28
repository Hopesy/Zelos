const { app, BrowserWindow, Menu, dialog, shell, nativeTheme, ipcMain } = require('electron');
const { prepareFile, performFileAction } = require('./file-actions.cjs');
const { createExecution } = require('./execution.cjs');
const { createOfficeRuntime } = require('./office-runtime.cjs');
const { spawn } = require('node:child_process');
const { join, resolve } = require('node:path');
const { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } = require('node:fs');

app.setName('Zelos');
app.setAppUserModelId('com.zelos.desktop');
// Used by repeatable package verification; normal installs use %APPDATA%/Zelos.
if (process.env.ZELOS_USER_DATA) app.setPath('userData', resolve(process.env.ZELOS_USER_DATA));
const dataRoot = app.getPath('userData');
mkdirSync(join(dataRoot, 'logs'), { recursive: true });
const logPath = join(dataRoot, 'logs', 'desktop.log');
const configPath = join(dataRoot, 'desktop.json');
function readJson(path) { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return {}; } }
function log(message) {
  try { appendFileSync(logPath, `[${new Date().toISOString()}] ${String(message)}\n`); } catch {}
}
let win, backend, origin, stopping = false, stopped = false;
const settings = readJson(configPath);
const localMode = !(process.env.ZELOS_SERVER_URL || settings.serverUrl);
let fileOperation = false;
ipcMain.handle('artifact:file-action', async (event, id, action) => {
  if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || !origin || new URL(event.senderFrame.url).origin !== origin)
    throw new Error('无法在此页面操作文件');
  if (!['open', 'reveal', 'save'].includes(action) || typeof id !== 'string') throw new Error('文件操作无效');
  if (fileOperation) throw new Error('正在处理文件，请稍候');
  fileOperation = true;
  try {
    const prepared = await prepareFile({ id, origin, local: localMode, dataRoot, localArtifact: meta => execution.localArtifact(meta), fetch: (url, options) => win.webContents.session.fetch(url, { ...options, credentials: 'include', signal: AbortSignal.timeout(30000) }) });
    return await performFileAction({ action, prepared, win, dialog, shell, downloads: app.getPath('downloads') });
  } finally { fileOperation = false; }
});
const resources = app.isPackaged ? process.resourcesPath : join(__dirname, '.stage');
const webRoot = app.isPackaged ? join(resources, 'web') : resolve(__dirname, '../web/dist');
const execution = createExecution({ dataRoot, resources, win: () => win, origin: () => origin, dialog, log });
const officeRuntime = createOfficeRuntime(dataRoot);
for (const [name, handler] of Object.entries({ status: () => officeRuntime.status(), cancel: () => officeRuntime.cancel(), install: async () => {
  if (!(await officeRuntime.status()).ready) {
    const answer = await dialog.showMessageBox(win, { type: 'question', title: '安装文档引擎', message: '下载本机 Office 文档引擎？', detail: '将从 LibreOffice 官方发布源下载约 356 MiB，校验后解压到 Zelos 数据目录，建议预留 2 GB 空间。不会更改系统文件关联，安装后可离线转换和渲染文档。', buttons: ['取消', '下载安装'], defaultId: 0, cancelId: 0, noLink: true });
    if (answer.response !== 1) return officeRuntime.status();
  }
  return officeRuntime.install();
} })) ipcMain.handle('office:' + name, async event => {
  if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || !origin || new URL(event.senderFrame.url).origin !== origin) throw Error('无法在此页面管理文档引擎');
  return handler();
});
for (const [name, handler] of Object.entries({ connect: () => execution.connect(), chooseWorkspace: () => execution.chooseWorkspace(), status: () => execution.status(), disconnect: () => execution.stop(), revokeWorkspace: id => execution.revokeWorkspace(id) })) {
  ipcMain.handle('execution:' + name, async (event, ...args) => {
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || !origin || new URL(event.senderFrame.url).origin !== origin) throw Error('无法在此页面连接本机执行器');
    return handler(...args);
  });
}

function cloudUrl(value) {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/')
    throw new Error('云端地址请填写服务根地址，不包含账号、路径或查询参数。');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
    throw new Error('云端服务需要 HTTPS；本机测试可使用 http://127.0.0.1:端口。');
  return url.origin;
}
function startBackend() {
  return new Promise((resolveReady, reject) => {
    const service = join(resources, 'service');
    const runtime = join(resources, 'runtime', 'node.exe');
    if (!existsSync(runtime)) return reject(new Error('缺少内置运行环境，请重新安装 Zelos。'));
    const env = { ...process.env };
    // Local test profiles must not accidentally inherit production databases or credentials.
    for (const key of Object.keys(env)) {
      if (/^(AGENT_|DATABASE_URL$|DATA_DIR$|ENCRYPTION_KEY$|WEB_DIST$|NODE_OPTIONS$|NODE_PATH$|DOTENV_)/i.test(key)) delete env[key];
    }
    Object.assign(env, {
      NODE_ENV: 'desktop', HOST: '127.0.0.1', PORT: '0', DATABASE_URL: '',
      DATA_DIR: join(dataRoot, 'data'), WEB_DIST: webRoot, WEB_ORIGINS: 'http://127.0.0.1',
      ALLOW_REGISTRATION: 'false', NO_COLOR: '1',
    });
    backend = spawn(runtime, [join(service, 'desktop-entry.mjs')], {
      cwd: service, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    backend.stdout.on('data', data => log(data.toString().trimEnd()));
    backend.stderr.on('data', data => log(data.toString().trimEnd()));
    const timer = setTimeout(() => reject(new Error('服务启动超时，请查看桌面日志。')), 90_000);
    backend.once('error', error => { clearTimeout(timer); reject(error); });
    backend.on('message', message => {
      if (message?.type === 'ready' && Number.isInteger(message.port) && message.port > 0 && message.port < 65536) {
        clearTimeout(timer);
        log(`Backend ready on loopback port ${message.port}, pid ${backend.pid}`);
        resolveReady(`http://127.0.0.1:${message.port}`);
      } else if (message?.type === 'startup-error') { clearTimeout(timer); reject(new Error(message.message)); }
    });
    backend.once('exit', (code, signal) => {
      clearTimeout(timer);
      log(`Backend exited: ${code ?? signal}`);
      if (!stopping) {
        reject(new Error('内置服务已退出，请查看日志后重试。'));
        if (origin) void showFailure(new Error('内置服务意外退出，请重新启动 Zelos。'));
      }
    });
  });
}
async function stopBackend() {
  if (!backend || backend.exitCode !== null || backend.signalCode !== null) return;
  await new Promise(resolveStop => {
    const timer = setTimeout(() => { backend.kill(); resolveStop(); }, 15_000);
    backend.once('exit', () => { clearTimeout(timer); resolveStop(); });
    if (backend.connected) backend.send({ type: 'shutdown' });
    else { backend.kill(); clearTimeout(timer); resolveStop(); }
  });
}
async function showFailure(error) {
  if (stopping) return;
  log(`Startup failure: ${error.stack || error.message}`);
  const result = await dialog.showMessageBox(win, {
    type: 'error', title: 'Zelos 启动失败', message: error.message,
    detail: `日志：${logPath}\n如果上次异常退出，请等待 30 秒后重新打开。`,
    buttons: ['退出', '打开日志目录'], defaultId: 0, cancelId: 0,
  });
  if (result.response === 1) await shell.openPath(join(dataRoot, 'logs'));
  app.quit();
}
function openExternal(url) {
  try {
    const parsed = new URL(url);
    if (['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password)
      void shell.openExternal(parsed.href).catch(error => log(error.message));
  } catch {}
}
function createWindow() {
  let microphoneAllowed = false;
  const saved = settings.window || {};
  win = new BrowserWindow({
    width: Math.max(860, Math.min(Number(saved.width) || 1280, 2400)),
    height: Math.max(600, Math.min(Number(saved.height) || 840, 1600)),
    minWidth: 860, minHeight: 600, show: false, title: 'Zelos',
    backgroundColor: '#fafafa', icon: join(__dirname, 'assets', 'icon.png'),
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#f3f3f3', symbolColor: '#555555', height: 30 },
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true,
      nodeIntegration: false, webSecurity: true, spellcheck: false,
      additionalArguments: localMode ? ['--zelos-local'] : [],
    },
  });
  Menu.setApplicationMenu(null);
  nativeTheme.themeSource = 'light';
  win.once('ready-to-show', () => { win.show(); if (saved.maximized) win.maximize(); });
  win.on('close', () => {
    if (!origin) return;
    try { writeFileSync(configPath, JSON.stringify({ ...settings, window: { ...win.getNormalBounds(), maximized: win.isMaximized() } }, null, 2)); } catch (error) { log(error.message); }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Authenticated PDF previews must keep the desktop session instead of opening an unauthenticated browser.
    try {
      const target = new URL(url);
      if (target.origin === origin && /^\/api\/files\/[0-9a-f-]+\/preview$/.test(target.pathname))
        return { action: 'allow', overrideBrowserWindowOptions: {
          parent: win, width: 1000, height: 800, autoHideMenuBar: true,
          icon: join(__dirname, 'assets', 'icon.png'), title: 'Zelos · 文档预览',
          webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true },
        } };
    } catch {}
    openExternal(url); return { action: 'deny' };
  });
  win.webContents.on('did-create-window', child => {
    child.setMenu(null);
    child.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
    child.webContents.on('will-navigate', (event, url) => {
      try { if (new URL(url).origin === origin) return; } catch {}
      event.preventDefault(); openExternal(url);
    });
    win.once('closed', () => { if (!child.isDestroyed()) child.destroy(); });
  });
  const guardNavigation = (event, url) => {
    try { if (new URL(url).origin === origin) return; } catch {}
    event.preventDefault(); openExternal(url);
  };
  win.webContents.on('will-navigate', guardNavigation);
  win.webContents.on('will-redirect', guardNavigation);
  win.webContents.on('will-attach-webview', event => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler(async (contents, permission, callback, details) => {
    // Voice input is the only device capability used by Zelos. Consent lasts for this window.
    if (contents !== win.webContents || permission !== 'media' || !origin ||
        details.requestingUrl?.split('/').slice(0, 3).join('/') !== origin ||
        !details.mediaTypes?.length || details.mediaTypes.some(type => type !== 'audio')) return callback(false);
    const choice = await dialog.showMessageBox(win, {
      type: 'question', title: '语音输入', message: '允许 Zelos 在本次打开期间使用麦克风？',
      buttons: ['取消', '允许录音'], defaultId: 0, cancelId: 0,
    });
    microphoneAllowed = choice.response === 1;
    callback(microphoneAllowed);
  });
  win.webContents.session.setPermissionCheckHandler((contents, permission, requestingOrigin, details) =>
    contents === win.webContents && permission === 'media' && requestingOrigin === origin &&
    details.mediaType === 'audio' && microphoneAllowed);
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r'))) {
      event.preventDefault(); if (origin) win.webContents.reload();
    }
  });
  win.webContents.on('render-process-gone', (_event, detail) => {
    if (!stopping) void showFailure(new Error(`页面进程退出（${detail.reason}），请重新启动应用。`));
  });
  return win.loadFile(join(__dirname, 'loading.html'));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  if (process.env.ZELOS_SMOKE_TEST === '1' && process.env.ZELOS_USER_DATA)
    process.on('message', message => { if (message?.type === 'smoke-stop') app.quit(); });
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => {
    if (stopped) return;
    event.preventDefault();
    if (stopping) return;
    stopping = true;
    void Promise.all([execution.stop(), officeRuntime.stop()]).then(() => stopBackend()).finally(() => { stopped = true; app.quit(); });
  });
  app.whenReady().then(async () => {
    log(`Starting Zelos ${app.getVersion()}, Electron ${process.versions.electron}`);
    await createWindow();
    const configured = process.env.ZELOS_SERVER_URL || settings.serverUrl;
    origin = configured ? cloudUrl(configured) : await startBackend();
    if (stopping || win.isDestroyed()) return;
    const health = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(15_000) });
    if (!health.ok || !(await health.json()).ok) throw new Error('服务健康检查未通过，请检查服务地址和网络。');
    await win.loadURL(origin);
    log(`Window loaded (${configured ? 'cloud' : 'local'})`);
    if (process.env.ZELOS_SMOKE_TEST === '1') {
      // Only a dedicated temporary profile is eligible for automated package smoke tests.
      if (!process.env.ZELOS_USER_DATA) throw new Error('Smoke tests require an isolated profile');
      const status = await (await fetch(`${origin}/api/auth/status`)).json();
      writeFileSync(join(dataRoot, 'smoke-result.json'), JSON.stringify({ ok: true, origin, backendPid: backend?.pid, setupRequired: status.setupRequired, electron: process.versions.electron }));
      if (process.env.ZELOS_SMOKE_KEEP_OPEN !== '1') app.quit();
    }
  }).catch(error => void showFailure(error));
}
