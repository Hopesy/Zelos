const { createHash, randomUUID } = require('node:crypto');
const { join, basename, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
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
  constructor({ BrowserWindow, WebContentsView, session, win, dataRoot, sessionDataRoot=dataRoot, serviceRoot=resolve(__dirname,'../../server'), profileNamespace, emit = () => {}, limits = {} }) {
    Object.assign(this, { BrowserWindow, WebContentsView, session, win, dataRoot, sessionDataRoot, profileNamespace, emit });
    this.pages = new Map(); this.connected = new Map(); this.profiles = new Map();
    this.limits = { total: 24, account: 12, task: 6, ...limits };
    this.selected = undefined; this.blocked = false; this.disposed = false;
    this.epoch=0;
    this.serviceRoot=serviceRoot;this.closingPages=new Set();
  }
  storage(){return this.storageReady??=(async()=>{
    if(!this.storageInstance){
      const module=name=>import(pathToFileURL(join(this.serviceRoot,'dist',name+'.mjs')).href);
      const owner=process.versions.electron&&process.platform==='win32'?await (await module('browser-process-proof')).browserProcessOwner(this.sessionDataRoot):undefined;
      const {BrowserStorage}=await module('storage-browser');this.storageInstance=new BrowserStorage(this.dataRoot,{producer:owner?.context,sessionDataRoot:this.sessionDataRoot});
    }
    await this.storageInstance.recover();return this.storageInstance;
  })().catch(error=>{this.storageReady=undefined;throw error;});}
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
      mode: page.mode, version: page.version, busy: page.busy, crashed: page.crashed, lastUsed: page.lastUsed, downloads: [...page.downloads.values()].map(({id,name,status,bytes,error,cleanupError}) => ({id,name,status,bytes,...error?{error}:{},...cleanupError?{cleanupError}:{}})) };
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
    if (this.profiles.has(key)) {const profile=this.profiles.get(key);await profile.cleaning;if(profile.failure)throw profile.failure;await this.initializeProfile(profile);await profile.storage.check();profile.idle=false;return profile;}
    const storage=await this.storage();let entry;
    const guard=process.platform==='win32'?await storage.prepareProfile(scope,key,error=>{if(entry){entry.failure=error;entry.idle=true;void this.quiesceProfile(entry).catch(failure=>{entry.cleanupError=failure;});}}):{path:storage.profilePath(key),check:async()=>{}};
    const ses = this.session.fromPath?this.session.fromPath(guard.path,{cache:false}):this.session.fromPartition(`persist:zelos-browser-${key}`,{cache:false});
    if(ses.getStoragePath&&resolve(ses.getStoragePath())!==guard.path)throw Error('浏览器资料路径与计量位置不一致');
    // Preserve cookies/localStorage; reclaim only regenerable browser caches.
    ses.setPermissionRequestHandler((_wc, _permission, respond) => respond(false));
    ses.setPermissionCheckHandler(() => false);
    // Only web resources enter these profiles, including subframes and redirects.
    ses.webRequest.onBeforeRequest((details, callback) => {
      let allowed = false;
      try { allowed = ['http:', 'https:', 'ws:', 'wss:', 'data:', 'blob:', 'about:'].includes(new URL(details.url).protocol); } catch {}
      callback({ cancel: !allowed||!!entry?.failure||!!entry?.idle });
    });
    const download = (_event, item, contents) => {
      const page = [...this.pages.values()].find(p => p.view.webContents === contents);
      if (!page || page.downloads.size >= 20) { item.cancel(); return; }
      const id = randomUUID(), name = basename(item.getFilename()).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(-100) || 'download';
      const entry = { id, name, path: join(page.storage.directory, id,'payload'), status: 'progressing', bytes: 0, item };
      page.downloads.set(id, entry); item.setSavePath(entry.path);
      const errorInfo=error=>({code:error.code||'BROWSER_DOWNLOAD_FAILED',message:error.message});
      const fail=error=>{entry.error??=errorInfo(error);if(entry.item)entry.item.cancel();};
      let complete;entry.done=new Promise(resolve=>complete=resolve);
      item.once('done', (_e, state) => {
        entry.bytes = item.getReceivedBytes();entry.item = undefined;
        let status;
        void Promise.resolve().then(async()=>{
          await entry.admission;
          if(state==='completed'&&!entry.error){await entry.guard?.complete();status='completed';}
          else status=state==='completed'?'cancelled':state;
        }).catch(error=>{fail(error);status='cancelled';}).then(async()=>{
          if(status!=='completed')await page.storage.discard(id);
        }).catch(error=>{entry.cleanupError=errorInfo(error);fail(error);status='cleanup-pending';}).finally(()=>{entry.status=status;complete();this.notify(page);});
      });
      const total=item.getTotalBytes(),limit=64*1024*1024;
      item.on('updated', () => { entry.bytes = item.getReceivedBytes(); if (entry.bytes > limit || item.getTotalBytes() > limit)fail(Object.assign(Error('下载超过 64 MiB'),{code:'STORAGE_WRITE_LIMIT'})); });
      item.pause();
      entry.admission=(async()=>{
        entry.guard=await page.storage.admit(id,total>0?total:0,fail);
        if(!this.pages.has(page.id)||page.closing)throw Error('浏览器页面已关闭');
        if(entry.item)entry.item.resume();
      })().catch(fail);
      this.notify(page);
    };
    ses.on('will-download', download);entry={key,session:ses,download,storage:guard};this.profiles.set(key,entry);await this.initializeProfile(entry);return entry;
  }
  initializeProfile(profile){
    if(profile.initialized)return Promise.resolve();
    return profile.initializing??=(async()=>{await profile.session.clearCache();await profile.session.clearCodeCaches({});profile.initialized=true;})().finally(()=>{profile.initializing=undefined;});
  }
  async stopProfileWorkers(profile){
    return profile.stoppingWorkers??=(async()=>{
      let control,cdp;
      try{
        if(Object.keys(profile.session.serviceWorkers?.getAllRunning()||{}).length){
          control=new this.WebContentsView({webPreferences:{session:profile.session,sandbox:true,contextIsolation:true,nodeIntegration:false}});
          await control.webContents.loadURL('about:blank');cdp=new BrowserCdp(control.webContents);
        }
        if(cdp&&profile.session.serviceWorkers){await cdp.attach();await cdp.send('ServiceWorker.enable');await cdp.send('ServiceWorker.stopAllWorkers');}
        if(profile.session.serviceWorkers){
          const deadline=Date.now()+5000;
          while(Object.keys(profile.session.serviceWorkers.getAllRunning()).length){if(Date.now()>deadline)throw Error('浏览器后台工作进程停止待确认');await new Promise(resolve=>setTimeout(resolve,25));}
        }
        await profile.session.closeAllConnections?.();profile.session.flushStorageData?.();await profile.session.cookies?.flushStore();
      }finally{if(control){cdp?.dispose();if(!control.webContents.isDestroyed()){const destroyed=new Promise(resolve=>control.webContents.once('destroyed',resolve));control.webContents.close({waitForBeforeUnload:false});await destroyed;}}}
    })().finally(()=>{profile.stoppingWorkers=undefined;});
  }
  quiesceProfile(profile){return profile.quiescing??=(async()=>{
    profile.idle=true;
    await Promise.all([...this.pages.values(),...this.closingPages].filter(page=>page.profileState===profile).map(page=>this.close(page)));
    await this.stopProfileWorkers(profile);
  })().finally(()=>{profile.quiescing=undefined;});}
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
    const profileState = await this.profileSession(scope, profile),ses=profileState.session;
    signal?.throwIfAborted();if (this.disposed||epoch!==this.epoch) throw Error('浏览器创建已撤销');
    const storage=await (await this.storage()).prepare(scope,profileState.key);
    if(signal?.aborted||this.disposed||epoch!==this.epoch){await storage.finish(async()=>{});signal?.throwIfAborted();throw Error('浏览器创建已撤销');}
    let view;try{view=new this.WebContentsView({ webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: true, autoplayPolicy: 'user-gesture-required' } });}catch(error){await storage.finish(async()=>{});throw error;}
    const page = { id: randomUUID(), scope: { ...scope }, profile, view, mode: 'agent', version: 1, busy: false, lastUsed: Date.now(),
      title: '浏览器', url: 'about:blank', queue: Promise.resolve(), downloads: new Map(), crashed: false, storage, profileState };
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
      if(page.profileState.failure)throw page.profileState.failure;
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
        result = { download: { id: entry.id, name: entry.name, bytes: (await page.storage.read(entry.id)).toString('base64') } };
      } else throw Error('浏览器动作无效');
      return { ...result, page: this.meta(page) };
    });
  }
  async close(page) {
    if(page.closing)return page.closing;
    if (!this.pages.delete(page.id)&&!this.closingPages.has(page)) return;
    this.closingPages.add(page);
    return page.closing=this.finishClose(page).then(()=>{this.closingPages.delete(page);},error=>{page.closing=undefined;throw error;});
  }
  async finishClose(page) {
    if (this.selected?.id === page.id) this.selected = undefined;
    if (this.connected.get(taskKey(page.scope)) === page.id) this.connected.delete(taskKey(page.scope));
    const profile=page.profileState,last=![...this.pages.values()].some(other=>other.profileState===profile);
    if(last)profile.idle=true;
    page.cdp.dispose(); if (page.parent && !page.parent.isDestroyed()) { try { page.parent.contentView.removeChildView(page.view); } catch {} }
    const wc=page.view.webContents;
    const destroyed=wc.isDestroyed()?Promise.resolve():new Promise(resolve=>wc.once('destroyed',resolve));
    for(const entry of page.downloads.values())entry.item?.cancel();
    if (!wc.isDestroyed()) wc.close({ waitForBeforeUnload: false });
    await page.storage.finish(async()=>{
      await destroyed;
      await Promise.all([...page.downloads.values()].map(async entry=>{await entry.admission;await entry.done;}));
      await page.queue.catch(()=>{});
    });
    if(![...this.pages.values()].some(other=>other.profileState===profile)){
      await this.stopProfileWorkers(profile);
      profile.cleaning=(async()=>{try{if(profile.failure?.code!=='STORAGE_ROOT_CHANGED'){await profile.session.clearCache();await profile.session.clearCodeCaches({});}}finally{profile.cleaning=undefined;}})();
      await profile.cleaning;
    }
    this.emit({ scope: page.scope, page: { pageId: page.id, taskId: page.scope.taskId }, closed: true });
    if (!this.pages.size && this.background && !this.background.isDestroyed()) { this.background.destroy(); this.background = undefined; }
  }
  async clear(predicate = () => true) {
    this.epoch++;
    const creating=this.creating;
    const selected=()=>[...new Set([...this.pages.values(),...this.closingPages])].filter(page=>predicate(page.scope));
    // Revoke creation first, then await its cleanup as well as existing pages.
    // Failed close attempts stay in closingPages and can be retried here.
    await Promise.allSettled([creating,...selected().map(page=>this.close(page))]);
    const closed=await Promise.allSettled(selected().map(page=>this.close(page)));
    const failed=closed.find(result=>result.status==='rejected');if(failed)throw failed.reason;
  }
  diagnostics() { return { source: 'electron-main', pages: [...this.pages.values()].map(page => ({ taskId: page.scope.taskId, pageId: page.id, busy: page.busy, mode: page.mode, lastUsed: page.lastUsed, pid: page.view.webContents.isDestroyed() ? null : page.view.webContents.getOSProcessId() })), limits: this.limits }; }
  dispose() {
    this.disposed = true;
    return this.disposing??=(async()=>{try{await this.clear();for(const {session,download} of this.profiles.values())session.off('will-download',download);this.profiles.clear();await this.storageInstance?.dispose();}finally{this.disposing=undefined;}})();
  }
}
module.exports = { BrowserHost, browserUrl };
