const { createHash, randomUUID } = require('node:crypto');
const { mkdir, readFile, stat, unlink } = require('node:fs/promises');
const { join, basename } = require('node:path');
const { BrowserCdp } = require('./browser-cdp.cjs');

const identity = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function browserUrl(value) {
  if (value === 'about:blank') return value;
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || value.length > 8192) throw Error('请选择 HTTP 或 HTTPS 网页');
  return url.href;
}
function scopeKey(scope) { return identity([scope.origin, scope.ownerId]); }
function taskKey(scope) { return identity([scope.origin, scope.ownerId, scope.taskId]); }
function validScope(scope) {
  if (!scope?.origin || !scope.ownerId || !/^[a-f0-9-]{16,80}$/i.test(scope.taskId) || !scope.workspaceId) throw Error('浏览器任务身份无效');
}

/** Native pages outlive renderer tabs. Inspired by PI-Desktop's retained-page
 * design; authority, receipts and task delivery use Zelos host contracts. */
class BrowserHost {
  constructor({ BrowserWindow, WebContentsView, session, win, dataRoot, profileNamespace, emit = () => {}, limits = {} }) {
    Object.assign(this, { BrowserWindow, WebContentsView, session, win, dataRoot, profileNamespace, emit });
    this.pages = new Map(); this.connected = new Map(); this.profiles = new Map();
    this.limits = { total: 24, account: 12, task: 6, ...limits };
    this.selected = undefined; this.blocked = false; this.disposed = false;
    this.epoch=0;
  }
  backing() {
    if (!this.background || this.background.isDestroyed()) {
      this.background = new this.BrowserWindow({ show: false, skipTaskbar: true, width: 1280, height: 900,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling:false } });
      this.background.setMenu(null);
    }
    return this.background;
  }
  meta(page) {
    const wc = page.view.webContents;
    return { pageId: page.id, taskId: page.scope.taskId, workspaceId: page.scope.workspaceId, profile: page.profile,
      url: wc.isDestroyed() ? page.url : wc.getURL() || page.url, title: wc.isDestroyed() ? page.title : (wc.getTitle() || page.title).slice(0, 120),
      mode: page.mode, version: page.version, busy: page.busy, crashed: page.crashed, lastUsed: page.lastUsed, downloads: [...page.downloads.values()].map(({ path, item, ...value }) => value) };
  }
  notify(page, reveal = false) { if (this.pages.has(page.id)) this.emit({ scope: page.scope, page: this.meta(page), reveal }); }
  list(scope) { validScope(scope); return [...this.pages.values()].filter(page => taskKey(page.scope) === taskKey(scope)).map(page => this.meta(page)); }
  get(scope, id) {
    validScope(scope);
    const page = this.pages.get(id || this.connected.get(taskKey(scope)));
    if (!page || taskKey(page.scope) !== taskKey(scope) || page.scope.workspaceId !== scope.workspaceId) throw Error('此任务的浏览器页面已关闭或尚未创建');
    return page;
  }
  async profileSession(scope, profile) {
    const key = identity([this.profileNamespace?.(scope)||scope.origin, scope.ownerId, profile]);
    if (this.profiles.has(key)) return this.profiles.get(key).session;
    const ses = this.session.fromPartition(`persist:zelos-browser-${key}`);
    const directory = join(this.dataRoot, 'cache', 'browser-downloads', key);
    await mkdir(directory, { recursive: true });
    ses.setPermissionRequestHandler((_wc, _permission, respond) => respond(false));
    ses.setPermissionCheckHandler(() => false);
    // Only web resources enter these profiles, including subframes and redirects.
    ses.webRequest.onBeforeRequest((details, callback) => {
      let allowed = false;
      try { allowed = ['http:', 'https:', 'ws:', 'wss:', 'data:', 'blob:', 'about:'].includes(new URL(details.url).protocol); } catch {}
      callback({ cancel: !allowed });
    });
    const download = (_event, item, contents) => {
      const page = [...this.pages.values()].find(p => p.view.webContents === contents);
      if (!page || page.downloads.size >= 20) { item.cancel(); return; }
      const id = randomUUID(), name = basename(item.getFilename()).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(-100) || 'download';
      const entry = { id, name, path: join(directory, id), status: 'progressing', bytes: 0, item };
      page.downloads.set(id, entry); item.setSavePath(entry.path);
      item.on('updated', () => { entry.bytes = item.getReceivedBytes(); if (entry.bytes > 64 * 1024 * 1024 || item.getTotalBytes() > 64 * 1024 * 1024) item.cancel(); });
      item.once('done', (_e, state) => { entry.status = state; entry.bytes = item.getReceivedBytes(); entry.item = undefined; this.notify(page); });
      this.notify(page);
    };
    ses.on('will-download', download); this.profiles.set(key, { session: ses, download }); return ses;
  }
  create(scope, profile = 'default', signal) {
    const epoch=this.epoch;
    const pending=(this.creating||Promise.resolve()).catch(()=>{}).then(()=>{signal?.throwIfAborted();if(epoch!==this.epoch)throw Error('浏览器创建已撤销');return this.createPage(scope,profile,signal,epoch);});
    this.creating=pending;return pending;
  }
  async createPage(scope, profile = 'default', signal, epoch=this.epoch) {
    validScope(scope);
    if (this.disposed) throw Error('浏览器宿主正在关闭');
    if (typeof profile!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(profile)) throw Error('浏览器资料名称无效');
    const pages = [...this.pages.values()];
    if (pages.length >= this.limits.total || pages.filter(p => scopeKey(p.scope) === scopeKey(scope)).length >= this.limits.account || this.list(scope).length >= this.limits.task) {
      // Never silently discard form state to meet a quota.
      throw Error('浏览器页面已达到配额，请使用 list 核对并关闭已完成的页面');
    }
    const ses = await this.profileSession(scope, profile);
    signal?.throwIfAborted();if (this.disposed||epoch!==this.epoch) throw Error('浏览器创建已撤销');
    const view = new this.WebContentsView({ webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: true, autoplayPolicy: 'user-gesture-required' } });
    const page = { id: randomUUID(), scope: { ...scope }, profile, view, mode: 'agent', version: 1, busy: false, lastUsed: Date.now(),
      title: '浏览器', url: 'about:blank', queue: Promise.resolve(), downloads: new Map(), crashed: false };
    page.cdp = new BrowserCdp(view.webContents);
    this.pages.set(page.id, page); this.connected.set(taskKey(scope), page.id);
    this.park(page); view.setBounds({ x: 0, y: 0, width: 1280, height: 800 });
    const wc = view.webContents;
    const guard = (event, url) => { try { browserUrl(url); } catch { event.preventDefault(); } };
    wc.on('will-navigate', guard); wc.on('will-redirect', guard);
    wc.on('will-attach-webview', event => event.preventDefault());
    wc.setWindowOpenHandler(({ url }) => {
      try { browserUrl(url); } catch { return { action: 'deny' }; }
      // User/agent popup stays in its originating page, keeping task ownership.
      void wc.loadURL(url).catch(() => {}); return { action: 'deny' };
    });
    wc.on('did-navigate', () => { page.cdp.invalidate(); this.notify(page); });
    wc.on('did-navigate-in-page', () => { page.cdp.invalidate(); this.notify(page); });
    wc.on('page-title-updated', () => this.notify(page));
    wc.on('render-process-gone', () => { page.crashed = true; page.cdp.invalidate(); this.notify(page); });
    const input = event => { if (page.mode !== 'human' && !page.busy) event.preventDefault(); else if(page.mode==='human')page.cdp.invalidate(); };
    wc.on('before-input-event', input); wc.on('before-mouse-event', input);
    try{await wc.loadURL('about:blank');signal?.throwIfAborted();if(epoch!==this.epoch)throw Error('浏览器创建已撤销');this.notify(page,true);return page;}catch(error){await this.close(page);throw error;}
  }
  park(page) {
    if (page.parent && !page.parent.isDestroyed()) { try { page.parent.contentView.removeChildView(page.view); } catch {} }
    page.parent = this.backing(); page.parent.contentView.addChildView(page.view); page.view.setVisible(true);
    page.view.setBounds({...page.view.getBounds(),x:0,y:0});
  }
  detach() { this.selected = undefined; for (const page of this.pages.values()) if (page.parent !== this.background) this.park(page); }
  setBlocked(value) { this.blocked = value; if (value) { for (const page of this.pages.values()) if (page.parent !== this.background) this.park(page); } else this.layout(); }
  layout() {
    if (!this.selected || this.blocked) return;
    const page = this.pages.get(this.selected.id), win = this.win();
    if (!page || !win || win.isDestroyed()) return;
    if(page.busy && page.mode==='agent'){this.park(page);return;}
    const zoom=win.webContents.getZoomFactor(),bounds=Object.fromEntries(Object.entries(this.selected.bounds).map(([key,value])=>[key,value*zoom])),[width,height]=win.getContentSize();
    const x = Math.max(0, Math.min(width, Math.round(bounds.x))), y = Math.max(30, Math.min(height, Math.round(bounds.y)));
    const w = Math.max(0, Math.min(width - x, Math.round(bounds.width))), h = Math.max(0, Math.min(height - y, Math.round(bounds.height)));
    if (w < 50 || h < 50) { this.park(page); return; }
    if (page.parent !== win) { if (page.parent && !page.parent.isDestroyed()) page.parent.contentView.removeChildView(page.view); win.contentView.addChildView(page.view); page.parent = win; }
    if (!page.busy) page.view.setBounds({ x, y, width: w, height: h });
    page.view.setVisible(true);
  }
  display(scope, id, bounds, token) {
    if (!bounds || !['x', 'y', 'width', 'height'].every(k => Number.isFinite(bounds[k])) || typeof token !== 'string' || token.length > 100) throw Error('浏览器布局无效');
    const page = this.get(scope, id);
    for (const other of this.pages.values()) if (other !== page && other.parent !== this.background) this.park(other);
    this.selected = { id: page.id, bounds, token }; this.layout(); return this.meta(page);
  }
  hide(scope, id, token) { const page = this.get(scope, id); if (this.selected?.id === page.id && this.selected.token === token) { this.selected = undefined; this.park(page); } }
  takeover(scope, id, version) {
    const page = this.get(scope, id);
    if (page.version !== version) throw Error('浏览器接管状态已变化，请刷新');
    if (page.busy) throw Error('浏览器正在完成操作，请稍后接管');
    page.mode = 'human'; page.lease = randomUUID(); page.version++; page.cdp.invalidate(); this.notify(page);
    return { ...this.meta(page), lease: page.lease };
  }
  release(scope, id, lease) {
    const page = this.get(scope, id);
    if (!lease || page.lease !== lease || page.mode !== 'human') throw Error('浏览器接管已转移，请刷新');
    page.mode = 'agent'; page.lease = undefined; page.version++; page.cdp.invalidate(); this.notify(page); return this.meta(page);
  }
  async human(scope, args) {
    const page = this.get(scope, args.pageId);
    if (page.mode !== 'human' || args.lease !== page.lease) throw Error('请先接管浏览器');
    if (!['navigate', 'back', 'forward', 'reload'].includes(args.action)) throw Error('浏览器界面操作无效');
    return this.enqueue(page, async () => {
      if (page.mode !== 'human' || args.lease !== page.lease) throw Error('浏览器接管已转移');
      page.cdp.invalidate();
      if (args.action === 'navigate') await this.navigate(page,browserUrl(args.url));
      if (args.action === 'reload') page.view.webContents.reload();
      const nav = page.view.webContents.navigationHistory;
      if (args.action === 'back' && nav.canGoBack()) nav.goBack();
      if (args.action === 'forward' && nav.canGoForward()) nav.goForward();
      return this.meta(page);
    });
  }
  async navigate(page,url,signal){
    const abort=()=>{if(!page.view.webContents.isDestroyed())page.view.webContents.stop();};
    signal?.throwIfAborted();signal?.addEventListener('abort',abort,{once:true});
    let expired=false;const timer=setTimeout(()=>{expired=true;abort();},15000);
    try{await page.view.webContents.loadURL(url);if(expired)throw Error('导航等待超时');signal?.throwIfAborted();page.crashed=false;}
    catch(error){throw Object.assign(Error(`页面导航未确认完成，请重新观察：${error.message}`),{code:'EXECUTION_UNCERTAIN'});}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
  }
  enqueue(page, fn) {
    const operation = page.queue.catch(() => {}).then(async () => {
      if (!this.pages.has(page.id)) throw Error('浏览器页面已关闭');
      page.busy = true; page.lastUsed = Date.now(); if(page.mode==='agent')this.park(page); this.notify(page);
      const wc = page.view.webContents; wc.setBackgroundThrottling(false);
      try { return await fn(); } finally { page.busy = false; if (!wc.isDestroyed()) wc.setBackgroundThrottling(true); this.layout(); this.notify(page); }
    });
    page.queue = operation; return operation;
  }
  async execute(scope, args, signal) {
    validScope(scope); signal?.throwIfAborted();
    if (args.action === 'list') return { pages: this.list(scope), limits: this.limits };
    let page;
    if(['open','navigate'].includes(args.action))browserUrl(args.url||'about:blank');
    if (args.action === 'open') page = await this.create(scope, args.profile,signal);
    else if (args.action === 'navigate' && !args.pageId && !this.connected.has(taskKey(scope))) page = await this.create(scope, args.profile,signal);
    else page = this.get(scope, args.pageId);
    if(scope.runId)page.scope.runId=scope.runId;
    if (args.action === 'close') { if (page.mode === 'human') throw Error('用户正在接管此页面'); if (page.busy) throw Error('页面有正在执行的操作'); await this.close(page); return { closed: true, pageId: page.id }; }
    return this.enqueue(page, async () => {
      signal?.throwIfAborted();
      if (page.mode === 'human') throw Error('用户正在接管浏览器，交还后请重新 observe');
      if (page.crashed && !['navigate', 'open'].includes(args.action)) throw Error('浏览器页面进程已退出，请重新导航并核对任务状态');
      let result = {};
      if (['open', 'navigate'].includes(args.action)) {
        const url = browserUrl(args.url || 'about:blank'); page.cdp.invalidate();
        await this.navigate(page,url,signal);
        this.connected.set(taskKey(scope), page.id);
      } else if (args.action === 'observe') result = await page.cdp.observe(signal);
      else if (args.action === 'screenshot') {
        const bounds = page.view.getBounds();
        try { page.view.setBounds({ ...bounds, width: Math.min(1280, bounds.width), height: Math.min(900, bounds.height) }); result = await page.cdp.screenshot(signal); }
        finally { if (!page.view.webContents.isDestroyed()) page.view.setBounds(bounds); }
      } else if (['click', 'fill', 'key', 'scroll', 'upload'].includes(args.action)) result = await page.cdp.interact(args, signal);
      else if (args.action === 'evaluate') {
        await page.cdp.assertObservation(args.observation, signal);
        try{const value = await page.cdp.evaluate(args.expression, signal), json = JSON.stringify(value ?? null);
          result = { value: json.slice(0, 24000), truncated: json.length > 24000 };
        }catch(error){throw Object.assign(error,{code:'EXECUTION_UNCERTAIN'});}finally{page.cdp.invalidate();}
      } else if (args.action === 'console') result = { messages: page.cdp.console };
      else if (args.action === 'downloads') result = { downloads: this.meta(page).downloads };
      else if (args.action === 'save_download') {
        const entry = page.downloads.get(args.downloadId);
        if (!entry || entry.status !== 'completed') throw Error('下载尚未完成或已失效');
        const info = await stat(entry.path); if (info.size > 64 * 1024 * 1024) throw Error('下载超过 64 MiB');
        result = { download: { id: entry.id, name: entry.name, bytes: (await readFile(entry.path)).toString('base64') } };
      } else throw Error('浏览器动作无效');
      return { ...result, page: this.meta(page) };
    });
  }
  async close(page) {
    if (!this.pages.delete(page.id)) return;
    if (this.selected?.id === page.id) this.selected = undefined;
    if (this.connected.get(taskKey(page.scope)) === page.id) this.connected.delete(taskKey(page.scope));
    page.cdp.dispose(); if (page.parent && !page.parent.isDestroyed()) { try { page.parent.contentView.removeChildView(page.view); } catch {} }
    if (!page.view.webContents.isDestroyed()) page.view.webContents.close({ waitForBeforeUnload: false });
    await Promise.all([...page.downloads.values()].map(async entry => { entry.item?.cancel(); await unlink(entry.path).catch(() => {}); }));
    this.emit({ scope: page.scope, page: { pageId: page.id, taskId: page.scope.taskId }, closed: true });
    if (!this.pages.size && this.background && !this.background.isDestroyed()) { this.background.destroy(); this.background = undefined; }
  }
  async clear(predicate = () => true) { this.epoch++;await Promise.all([...this.pages.values()].filter(page => predicate(page.scope)).map(page => this.close(page))); }
  diagnostics() { return { source: 'electron-main', pages: [...this.pages.values()].map(page => ({ taskId: page.scope.taskId, pageId: page.id, busy: page.busy, mode: page.mode, lastUsed: page.lastUsed, pid: page.view.webContents.isDestroyed() ? null : page.view.webContents.getOSProcessId() })), limits: this.limits }; }
  async dispose() { this.disposed = true; await this.clear(); for (const { session, download } of this.profiles.values()) session.off('will-download', download); this.profiles.clear(); }
}
module.exports = { BrowserHost, browserUrl };
