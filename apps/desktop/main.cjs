const storageLayout = require('../server/storage-layout.cjs');
const { app, BrowserWindow, WebContentsView, Menu, Tray, dialog, shell, nativeTheme, ipcMain, session, powerSaveBlocker, Notification } = require('electron');
const { BrowserHost } = require('./main/browser-host.cjs');
const { createBrowserBridge } = require('./main/browser-bridge.cjs');
const { createLifecycle } = require('./main/lifecycle.cjs');
const { createLogger } = require('./main/logging.cjs');
const { diagnosticReport } = require('./main/diagnostics.cjs');
const { stageUpdate, windowsSignature, launchUpdate } = require('./main/updates.cjs');
const { createStorage } = require('./main/storage.cjs');
const { createNotifications } = require('./main/notifications.cjs');
const { createGeneralPreferences } = require('./main/general-preferences.cjs');
const { createWindowAppearance } = require('./main/window-appearance.cjs');
const { loginItemOptions, windowsCommandLine } = require('./login-startup.cjs');
const { ensureSourceIdentity } = require('./main/windows-identity.cjs');
const { createPreviewRenderer } = require('./main/preview-renderer.cjs');
const { installWindowPermissions } = require('./main/permissions.cjs');
const { cloudUrl, testConnection, createConnectionSettings, createConnectionRecovery, workspaceUrl } = require('./main/connection.cjs');
const { pathToFileURL } = require('node:url');
const { prepareFile, performFileAction } = require('./main/file-actions.cjs');
const { createExecution } = require('./runtime/execution.cjs');
const { createOfficeRuntime } = require('./runtime/office-runtime.cjs');
const { spawn } = require('node:child_process');
const { join, resolve, dirname } = require('node:path');
const { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } = require('node:fs');
const runtimeHome = require('../server/runtime-home.cjs');

// A branded Electron executable still runs source entries via default_app.
const packaged = app.isPackaged && !process.defaultApp;
app.setName('Zelos');
const appId = 'com.zelos.desktop';
const windowIcon = join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
app.setAppUserModelId(appId);
const legacyDesktop = app.getPath('userData');
const runtimePaths = runtimeHome.initializeHome({ legacyDesktop });
const dataRoot = runtimePaths.home;
// Keep the existing Chromium login profile on upgrades; isolated profiles stay isolated.
if (process.env.ZELOS_HOME || process.env.ZELOS_USER_DATA) {
  const profile = process.env.ZELOS_USER_DATA ? dataRoot : join(dataRoot, 'cache', 'desktop');
  mkdirSync(profile, { recursive: true }); app.setPath('userData', profile);
}
mkdirSync(join(dataRoot, 'logs'), { recursive: true });
const logPath = join(dataRoot, 'logs', 'desktop.log');
const configPath = runtimePaths.settingsFile;
function readJson(path) { try { return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')); } catch { return {}; } }
const logger = createLogger(logPath);
const log = message => logger.write(message);
let win, backend, origin, stopping = false, stopped = false;
const browserHost=new BrowserHost({BrowserWindow,WebContentsView,session,win:()=>win,dataRoot,profileNamespace:scope=>localMode?'embedded:'+dataRoot:scope.origin,emit:value=>{
  if(win&&!win.isDestroyed()&&value.scope.origin===origin)win.webContents.send('browser:changed',{...value,ownerId:value.scope.ownerId,scope:undefined});
}});
const browserBridge=createBrowserBridge({host:browserHost,win:()=>win,origin:()=>origin,execution:()=>execution});
const browserSweep=setInterval(()=>{void browserBridge.sweep().catch(()=>{});},30000);browserSweep.unref();
for(const name of ['list','open','display','hide','takeover','release','navigate','close'])ipcMain.handle('browser:'+name,async(event,input)=>{requireMainFrame(event);return browserBridge.call(name,input);});
const windowAppearance = createWindowAppearance(() => win, nativeTheme);
const settings = runtimeHome.readSettings(dataRoot).desktop || {};
// With no explicit server address, the desktop owns and starts its bundled
// backend. ZELOS_SERVER_URL and a saved serverUrl intentionally opt into a
// separately managed service.
const configuredServerUrl = process.env.ZELOS_SERVER_URL || settings.serverUrl;
const localMode = !configuredServerUrl;
let startupError = '';
let lastWorkspaceUrl = '';
const persistSettings = value => runtimeHome.writeSettings(dataRoot, current => {
  const desktop = { ...current.desktop, ...value };
  if (!value.serverUrl) delete desktop.serverUrl;
  return { ...current, desktop };
});
function requireMainFrame(event) {
  if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || !origin || new URL(event.senderFrame.url).origin !== origin) throw Error('无法在此页面读取本机配置');
}
let generalPreferences;
const storage = createStorage({ home:dataRoot, read:() => settings.storage, write:value => {
  runtimeHome.writeSettings(dataRoot, current => ({ ...current, desktop:{ ...current.desktop, storage:value } })); settings.storage = value;
}, dialog, win:() => win, shell });
const notifications = createNotifications({ Notification, win:() => win, account:async () => {
  const response = await win.webContents.session.fetch(origin + '/api/auth/me', { credentials:'include', signal:AbortSignal.timeout(10000) });
  if (!response.ok) throw Error('请先登录'); return response.json();
} });
for (const name of ['status','open','chooseDirectory']) ipcMain.handle('storage:' + name, event => { requireMainFrame(event); return storage[name](); });
ipcMain.handle('notifications:show', (event, input) => { requireMainFrame(event); return notifications.show(input); });
ipcMain.handle('notifications:reset', event => { requireMainFrame(event); notifications.reset(); });
ipcMain.handle('notifications:sync', (event,input) => { requireMainFrame(event); return notifications.sync(input); });
ipcMain.handle('general:status', event => { requireMainFrame(event); return generalPreferences.status(); });
ipcMain.handle('general:save', async (event, input) => { requireMainFrame(event); const value = await generalPreferences.save(input); execution.networkChanged(); return value; });
ipcMain.handle('appearance:theme', (event, theme) => {
  requireMainFrame(event);
  windowAppearance.setTheme(theme);
});
ipcMain.handle('appearance:modal', (event, open) => {
  requireMainFrame(event);
  windowAppearance.setModalOpen(open);
  browserHost.setBlocked(open);
});
ipcMain.handle('links:open', async (event, url, mode) => {
  requireMainFrame(event);
  if (typeof url !== 'string' || url.length > 8192 || !['internal', 'browser'].includes(mode)) throw Error('无效的选项');
  const target = new URL(url);
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) throw Error('不支持的链接');
  if (mode === 'browser') { await shell.openExternal(target.href); return; }
  const preview = new BrowserWindow({ parent: win, width: 1100, height: 780, title: 'Zelos · 浏览器', icon: windowIcon, autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, partition: 'zelos-links' } });
  preview.setMenu(null);
  preview.webContents.session.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  preview.webContents.session.setPermissionCheckHandler(() => false);
  preview.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  const guard = (event, url) => { try { const parsed = new URL(url); if (['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password) return; } catch {} event.preventDefault(); };
  preview.webContents.on('will-navigate', guard); preview.webContents.on('will-redirect', guard);
  preview.webContents.on('will-attach-webview', event => event.preventDefault());
  win.once('closed', () => { if (!preview.isDestroyed()) preview.destroy(); });
  await preview.loadURL(target.href);
});
let fileOperation;
ipcMain.handle('artifact:cancel', event => { requireMainFrame(event); fileOperation?.abort(); });
ipcMain.handle('artifact:file-action', async (event, id, action) => {
  if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || !origin || new URL(event.senderFrame.url).origin !== origin)
    throw new Error('无法在此页面操作文件');
  if (!['open', 'reveal', 'save'].includes(action) || typeof id !== 'string') throw new Error('文件操作无效');
  if (fileOperation) throw new Error('正在处理文件，请稍候');
  const controller = fileOperation = new AbortController();
  const progress = value => { if (!win?.isDestroyed()) win.webContents.send('artifact:progress', { id, ...value }); };
  try {
    const prepared = await prepareFile({ id, origin, local: localMode, dataRoot, localArtifact: meta => execution.localArtifact(meta), signal: controller.signal, progress,
      fetch: (url, options) => win.webContents.session.fetch(url, { ...options, credentials: 'include', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(url.endsWith('/location') ? 30000 : 1800000)]) }) });
    controller.signal.throwIfAborted();
    return await performFileAction({ action, prepared, win, dialog, shell, downloads: app.getPath('downloads') });
  } catch (error) { if (controller.signal.aborted) return { ok: false, cancelled: true }; throw error; }
  finally { fileOperation = undefined; progress({ done: true }); }
});
const resources = packaged ? process.resourcesPath : join(__dirname, '.stage');
let updating = false;
ipcMain.handle('runtime:update', async event => {
  requireMainFrame(event);
  if (!packaged) throw Error('请在安装版中使用离线升级');
  if (updating) throw Error('正在准备升级'); updating = true;
  try {
    const selected = await dialog.showOpenDialog(win, { title: '选择 Zelos 安装包（同目录须有 desktop-package.json）', properties: ['openFile'], filters: [{ name: 'Zelos 安装包', extensions: ['exe'] }] });
    if (selected.canceled || !selected.filePaths[0]) return { cancelled: true };
    const allowUnsigned = readJson(join(resources, 'build-info.json')).channel === 'internal';
    const candidate = await stageUpdate(selected.filePaths[0], { allowUnsigned, signature: windowsSignature, helper: join(resources, 'install-desktop-update.ps1') });
    const answer = await dialog.showMessageBox(win, { type: 'question', title: '安装更新', message: `安装 Zelos ${candidate.buildId}？`, detail: `文件 SHA256 已验证。${candidate.signature === 'Valid' ? '签名有效。' : '内部测试包，未签名。'}\n升级将退出应用并停止本机任务，保留用户数据和原程序备份。`, buttons: ['取消', '退出并安装'], defaultId: 0, cancelId: 0, noLink: true });
    if (answer.response !== 1) return { cancelled: true };
    await launchUpdate(candidate, { destination: dirname(process.execPath), pid: process.pid, allowUnsigned });
    lifecycle.approve(); app.quit(); return { installing: true };
  } finally { updating = false; }
});
async function runtimeStatus() {
  const [service, state, activity] = await Promise.all([
    testConnection(origin, (url, options) => session.defaultSession.fetch(url, options)).catch(error => ({ ok: false, error: error.message })),
    execution.checkedStatus(), runtimeActivity().catch(() => ({ unknown: true })),
  ]);
  const processes=app.getAppMetrics().map(value=>({pid:value.pid,type:value.type,workingSetMiB:Math.round(value.memory.workingSetSize/1024)}));
  const browser=browserHost.diagnostics(),browserPids=new Set(browser.pages.map(page=>page.pid));
  return { desktop: readJson(join(resources, 'build-info.json')), service, execution: state, activity,
    browser:{...browser,workingSetMiB:processes.filter(value=>browserPids.has(value.pid)).reduce((sum,value)=>sum+value.workingSetMiB,0)},mode: localMode ? 'embedded' : 'cloud', origin,processes };
}
ipcMain.handle('runtime:status', async event => { requireMainFrame(event); return runtimeStatus(); });
ipcMain.handle('runtime:diagnostics', async event => {
  requireMainFrame(event);
  const report = diagnosticReport(await runtimeStatus());
  const target = await dialog.showSaveDialog(win, { title: '保存运行诊断', defaultPath: join(app.getPath('downloads'), 'zelos-diagnostics.json'), filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (target.canceled || !target.filePath) return { cancelled: true };
  await require('node:fs/promises').writeFile(target.filePath, JSON.stringify(report, null, 2), { mode: 0o600 });
  return { saved: true };
});
const webRoot = packaged ? join(resources, 'web') : resolve(__dirname, '../web/dist');
const development = !packaged && process.env.ZELOS_DEV_NODE ? { node: resolve(process.env.ZELOS_DEV_NODE), service: resolve(__dirname, '../server') } : undefined;
const capabilityResources=require('./main/capability-resources.cjs').createCapabilityResources({dataRoot,service:development?.service||join(resources,'service'),dialog,win:()=>win,changed:value=>{if(win&&!win.isDestroyed())win.webContents.send('capabilities:changed',value);}});
for(const name of ['status','import','cancel'])ipcMain.handle('capabilities:'+name,event=>{requireMainFrame(event);return capabilityResources[name]();});
const localResources = require(packaged ? join(resources, 'service', 'local-resources.cjs') : '../server/local-resources.cjs').createLocalResources({ home: dataRoot });
ipcMain.handle('resources:list', async event => { requireMainFrame(event); return localResources.list(); });
ipcMain.handle('resources:prepare', async (event, id) => { requireMainFrame(event); return localResources.prepare(id); });
ipcMain.handle('resources:install-skill', async (event, id) => {
  requireMainFrame(event);
  const sourceOrigin = origin;
  const request = async (path, body) => {
    const response = await win.webContents.session.fetch(sourceOrigin + '/api' + path, { method: body ? 'POST' : 'GET', credentials: 'include', redirect: 'error', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const value = await response.json(); if (!response.ok) throw Error(value.message || '导入失败'); return value;
  };
  const owner = await request('/auth/me'), item = await localResources.prepare(id);
  if (item.kind !== 'skill') throw Error('请选择一个技能');
  // Match the account again immediately before the write if login state changed during disk IO.
  if ((await request('/auth/me')).id !== owner.id || origin !== sourceOrigin) throw Error('账号已切换，请重新导入');
  const installed = await request('/skill-packages', { name: item.name, files: item.files });
  let warning;
  try { localResources.record({ origin: sourceOrigin, owner: owner.id, id: installed.id, ...item }); }
  catch { warning = '技能已导入，但本机来源清单写入失败'; }
  return { name: item.name, id: installed.id, warning };
});
const execution = createExecution({ dataRoot, resources, development, win: () => win, origin: () => origin, dialog, shell, log, storage,browserHost,
  shareSession: async (user, url) => {
    const shared = require('./runtime/shared-session.cjs');
    await shared.publishDesktopSession(dataRoot, win.webContents.session, url, user.id);
    try { await shared.syncDesktopModels(dataRoot, win.webContents.session, url); } catch (error) { log(error.message); }
  },
  renderPreview: createPreviewRenderer({ BrowserWindow, session }) });
const officeRuntime = createOfficeRuntime(dataRoot);
ipcMain.handle('models:sync', async (event, preferLocal) => {
  requireMainFrame(event);
  if (!origin || new URL(event.senderFrame.url).origin !== origin) throw Error('请在 Zelos 主窗口同步配置');
  return require('./runtime/shared-session.cjs').syncDesktopModels(dataRoot, win.webContents.session, origin, { preferLocal: preferLocal !== false });
});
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
for (const [name, handler] of Object.entries({ connect: () => execution.connect(true), reconnect: () => execution.reconnect(), chooseWorkspace: id => execution.chooseWorkspace(id), createWorkspace: name => execution.createWorkspace(name), openWorkspace: id => execution.openWorkspace(id), status: () => execution.checkedStatus(), disconnect: () => execution.stop(), revokeWorkspace: id => execution.revokeWorkspace(id) })) {
  ipcMain.handle('execution:' + name, async (event, ...args) => {
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || !origin || new URL(event.senderFrame.url).origin !== origin) throw Error('无法在此页面连接本机执行器');
    return handler(...args);
  });
}

const connection = createConnectionSettings({ settings, save: persistSettings, environmentUrl: process.env.ZELOS_SERVER_URL, currentUrl: () => origin, localMode,
  confirm: async change => {
    const answer = await dialog.showMessageBox(win, { type: 'question', title: change.kind === 'save' ? '更改 Zelos 服务' : '重启 Zelos',
      message: change.kind === 'save' ? `下次启动连接「${change.target}」？` : `现在重启并连接「${change.target}」？`,
      detail: change.kind === 'save' ? `当前：${change.current}\n\n这里填写的是 Zelos 应用地址，不是模型网关。各服务的账号、模型设置、历史任务和目录授权相互独立，不会自动迁移。此时不会中断任务。`
        : '重启会断开本机执行器、停止本机工具和预览；内置模式的任务也会中断。请先保存编辑内容并结束正在运行的任务。已写入文件保留，云端独立任务可继续运行。',
      buttons: ['取消', change.kind === 'save' ? '保存配置' : '重启应用'], defaultId: 0, cancelId: 0, noLink: true });
    return answer.response === 1;
  }, restart: async () => { lifecycle.approve(); app.relaunch(); setImmediate(() => app.quit()); },
  request: (url, options) => session.defaultSession.fetch(url, options),
});
for (const name of ['status', 'test', 'save', 'restart', 'retry']) ipcMain.handle('connection:' + name, async (event, input) => {
  const frame = event.senderFrame, file = pathToFileURL(join(__dirname, 'renderer', 'loading.html')).href;
  if (!win || event.sender !== win.webContents || frame !== win.webContents.mainFrame || !(frame.url === file || (origin && new URL(frame.url).origin === origin))) throw Error('无法在此页面修改服务连接');
  if (name === 'retry') return recovery.retry();
  const result = await connection[name](input);
  return name === 'status' ? { ...result, startupError, recovery: recovery.status() } : result;
});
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
      DATA_DIR: runtimeHome.layout({ ...process.env, ZELOS_HOME:dataRoot }).dataDir, WEB_DIST: webRoot, WEB_ORIGINS: 'http://127.0.0.1',
      ZELOS_OFFICE_ROOT: storageLayout.localPath(dataRoot, 'office', require('./runtime/office-runtime.json').version),
      ZELOS_CAPABILITY_CACHE: join(dataRoot,'cache','capabilities'),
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
        if (origin) void recovery.retry();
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
  log(`Connection failure: ${error.stack || error.message}${error.cause ? `; cause: ${error.cause.stack || error.cause}` : ''}`);
  startupError = error.message;
  await execution.stop();
  if (win && !win.isDestroyed()) {
    const file = join(__dirname, 'renderer', 'loading.html');
    if (win.webContents.getURL() !== pathToFileURL(file).href) { await win.loadFile(file); win.show(); }
  }
}
const recovery = createConnectionRecovery({ automatic: !localMode,
  connect: async () => {
    const configured = configuredServerUrl;
    if (configured) {
      try { origin = cloudUrl(configured); } catch (error) { error.retryable = false; throw error; }
    } else if (!origin || !backend || backend.exitCode !== null || backend.signalCode !== null) {
      origin = '';
      await stopBackend();
      origin = await startBackend();
    }
    await testConnection(origin, (url, options) => session.defaultSession.fetch(url, options));
    if (stopping || !win || win.isDestroyed()) return;
    await win.loadURL(workspaceUrl(origin, lastWorkspaceUrl));
    startupError = '';
    log(`Window loaded (${localMode ? 'local' : 'cloud'})`);
    if (development && process.connected) process.send({ type: 'zelos-launcher-ready', origin });
    if (process.env.ZELOS_SMOKE_TEST === '1') {
      if (!process.env.ZELOS_USER_DATA) throw new Error('Smoke tests require an isolated profile');
      const status = await (await fetch(`${origin}/api/auth/status`)).json();
      writeFileSync(join(dataRoot, 'smoke-result.json'), JSON.stringify({ ok: true, origin, backendPid: backend?.pid, setupRequired: status.setupRequired, electron: process.versions.electron }));
      if (process.env.ZELOS_SMOKE_KEEP_OPEN !== '1') app.quit();
    }
  },
  failed: error => showFailure(error).catch(failure => log(`Recovery view: ${failure.message}`)),
});
function openExternal(url) {
  try {
    const parsed = new URL(url);
    if (['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password)
      void shell.openExternal(parsed.href).catch(error => log(error.message));
  } catch {}
}
let tray;
const showWindow = () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } };
async function runtimeActivity() {
  if (!origin || !win) return { active: 0, scheduled: 0 };
  const deviceId = execution.status().deviceId;
  if (!localMode && !deviceId) return { active: execution.status().activeCalls, scheduled: 0 };
  const response = await win.webContents.session.fetch(origin + '/api/desktop/activity' + (localMode ? '' : '?deviceId=' + encodeURIComponent(deviceId)), { credentials: 'include', signal: AbortSignal.timeout(5000) });
  if (response.status === 401 && !localMode) return { active: execution.status().activeCalls, scheduled: 0 };
  if (!response.ok) throw Error('任务状态暂不可用');
  const value = await response.json();
  return { active: Math.max(Number(value.active) || 0, execution.status().activeCalls), scheduled: Number(value.scheduled) || 0 };
}
const lifecycle = createLifecycle({ activity: runtimeActivity, show: showWindow, quit: () => app.quit(), onError: error => log(error.message),
  background: () => {
    if (!tray) {
      tray = new Tray(windowIcon); tray.setToolTip('Zelos · 后台运行');
      tray.setContextMenu(Menu.buildFromTemplate([{ label: '打开 Zelos', click: showWindow }, { type: 'separator' }, { label: '退出 Zelos', click: () => void lifecycle.request('quit') }]));
      tray.on('double-click', showWindow);
    }
    win.hide();
  },
  choose: async state => {
    const choices = state.background ? ['后台继续运行', '停止本机任务并退出', '返回工作空间'] : ['返回工作空间', '停止本机任务并退出'];
    const value = await dialog.showMessageBox(win, { type: 'question', title: '退出 Zelos', message: state.unknown ? '任务状态暂不可用，请选择退出方式' : `当前有 ${state.active} 项活动任务、${state.scheduled} 项定时任务`,
      detail: localMode ? '后台运行会保留内置服务与本机执行器。退出会中断本机运行任务，已保存的文件与历史保留。' : '后台运行会保留本机执行器。退出会中断依赖这台电脑的操作，远端独立任务继续执行。',
      buttons: choices, defaultId: 0, cancelId: state.background ? 2 : 0, noLink: true });
    return value.response === 1 ? 'quit' : state.background && value.response === 0 ? 'background' : 'cancel';
  },
});
function createWindow() {
  const saved = settings.window || {};
  win = new BrowserWindow({
    width: Math.max(860, Math.min(Number(saved.width) || 1280, 2400)),
    height: Math.max(600, Math.min(Number(saved.height) || 840, 1600)),
    minWidth: 860, minHeight: 600, show: false, title: 'Zelos',
    backgroundColor: '#fafafa', icon: windowIcon,
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#f3f3f3', symbolColor: '#555555', height: 30 },
    webPreferences: {
      preload: join(__dirname, 'renderer', 'preload.cjs'), contextIsolation: true, sandbox: true,
      nodeIntegration: false, webSecurity: true, spellcheck: false,
      additionalArguments: localMode ? ['--zelos-local'] : [],
    },
  });
  Menu.setApplicationMenu(null);
  nativeTheme.themeSource = 'light';
  win.on('close', event => {
    if (!stopping && !lifecycle.approved() && process.env.ZELOS_SMOKE_TEST !== '1') { event.preventDefault(); void lifecycle.request(); }
    if (!origin) return;
    try { settings.window = { ...win.getNormalBounds(), maximized: win.isMaximized() }; runtimeHome.writeSettings(dataRoot, current => ({ ...current, desktop: { ...current.desktop, window: settings.window } })); } catch (error) { log(error.message); }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Authenticated PDF previews must keep the desktop session instead of opening an unauthenticated browser.
    try {
      const target = new URL(url);
      if (target.origin === origin && /^\/api\/files\/[0-9a-f-]+\/preview$/.test(target.pathname))
        return { action: 'allow', overrideBrowserWindowOptions: {
          parent: win, width: 1000, height: 800, autoHideMenuBar: true,
          icon: windowIcon, title: 'Zelos · 文档预览',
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
  const rememberWorkspace = (_event, url) => { try { if (new URL(url).origin === origin) lastWorkspaceUrl = url; } catch {} };
  win.webContents.on('did-navigate', rememberWorkspace);
  win.webContents.on('did-navigate-in-page', (event, url, isMainFrame) => { if (isMainFrame) rememberWorkspace(event, url); });
  installWindowPermissions(win, () => origin, dialog);
  win.webContents.on('did-start-navigation', details => {
    if (details.isMainFrame && !details.isSameDocument) { browserBridge.invalidate();browserHost.setBlocked(false);windowAppearance.setModalOpen(false); fileOperation?.abort(); }
  });
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r'))) {
      event.preventDefault();
      if (win.webContents.getURL() === pathToFileURL(join(__dirname, 'renderer', 'loading.html')).href) void recovery.retry();
      else if (origin) win.webContents.reload();
    }
  });
  win.webContents.on('render-process-gone', (_event, detail) => {
    browserBridge.invalidate();browserHost.setBlocked(false);
    windowAppearance.setModalOpen(false);
    if (!stopping) { log(`Page process exited (${detail.reason})`); void recovery.retry(); }
  });
  return win.loadFile(join(__dirname, 'renderer', 'loading.html')).then(() => {
    // Show the local splash before starting network work. Some Windows starts
    // defer ready-to-show while the first renderer is still hidden.
    if (stopping || win.isDestroyed()) return;
    win.show();
    if (saved.maximized) win.maximize();
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  if (development) process.on('message', message => { if (message?.type === 'zelos-launcher-stop') { lifecycle.approve(); app.quit(); } });
  if (process.env.ZELOS_SMOKE_TEST === '1' && process.env.ZELOS_USER_DATA)
    process.on('message', message => { if (message?.type === 'smoke-stop') app.quit(); });
  app.on('second-instance', showWindow);
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => {
    windowAppearance.setModalOpen(false);
    if (stopped) return;
    event.preventDefault();
    if (!lifecycle.approved() && process.env.ZELOS_SMOKE_TEST !== '1') { void lifecycle.request('quit'); return; }
    if (stopping) return;
    stopping = true;
    fileOperation?.abort(); tray?.destroy();
    recovery.stop();
    notifications.reset();
    generalPreferences?.stop();
    clearInterval(browserSweep);
    void Promise.all([execution.stop(), officeRuntime.stop(),browserHost.dispose()]).then(() => stopBackend()).finally(async () => { await logger.flush(); stopped = true; app.quit(); });
  });
  app.whenReady().then(async () => {
    const networkSessions = [session.defaultSession, session.fromPartition('zelos-links')];
    const startupNode = development?.node || join(resources, 'runtime', 'node.exe');
    // Preserve the existing source-mode Windows login registration; its bootstrap
    // launches the branded desktop through scripts/launch.mjs.
    const loginExecutable = packaged ? process.execPath : join(dirname(process.execPath), 'electron.exe');
    const loginItem = process.platform === 'win32' && (packaged || existsSync(startupNode))
      ? loginItemOptions({ packaged, executable:loginExecutable, node:startupNode, root:resolve(__dirname, '../..') }) : undefined;
    if (development && loginItem && !process.env.ZELOS_SMOKE_TEST && !process.env.ZELOS_USER_DATA && !process.env.ZELOS_HOME) {
      try {
        const identity = ensureSourceIdentity({ shell, appData: app.getPath('appData'), home: dataRoot,
          root: resolve(__dirname, '../..'), executable: process.execPath, args: windowsCommandLine(loginItem.args), icon: windowIcon, appId });
        if (identity.changed) log('Windows application shortcut updated' + (identity.backup ? `; previous shortcut backed up: ${identity.backup}` : ''));
      } catch (error) { log(`Windows application shortcut: ${error.message}`); }
    }
    if (process.platform === 'win32') app.on('browser-window-created', (_event, window) => {
      // Windows taskbar launch metadata is separate from BrowserWindow.icon.
      // Keep the shell icon outside app.asar and reuse the working startup entry.
      window.setIcon(windowIcon);
      window.setAppDetails({
        appId, appIconPath: packaged ? process.execPath : windowIcon, appIconIndex: 0,
        ...(loginItem ? {
          relaunchCommand: windowsCommandLine([process.execPath, ...loginItem.args]),
          relaunchDisplayName: 'Zelos',
        } : {}),
      });
    });
    generalPreferences = createGeneralPreferences({ app, loginItem, session: {
      setProxy: value => Promise.all(networkSessions.map(target => target.setProxy(value))),
      closeAllConnections: () => Promise.all(networkSessions.map(target => target.closeAllConnections())),
    }, powerSaveBlocker,
      read: () => settings.general, write: value => { runtimeHome.writeSettings(dataRoot, current => ({ ...current, desktop: { ...current.desktop, general: value } })); settings.general = value; } });
    await generalPreferences.initialize();
    log(`Starting Zelos ${app.getVersion()}, Electron ${process.versions.electron}`);
    await createWindow();
    await recovery.retry();
  }).catch(error => void showFailure(error));
}
