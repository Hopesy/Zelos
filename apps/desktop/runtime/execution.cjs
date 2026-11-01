const storageLayout = require('../../server/storage-layout.cjs');
const { spawn } = require('node:child_process');
const { readFile, writeFile, mkdir, realpath, lstat, rename } = require('node:fs/promises');
const { join, resolve, relative, sep, basename } = require('node:path');
const { existsSync } = require('node:fs');
const { randomUUID, createHash } = require('node:crypto');
const { hostname } = require('node:os');
const officeManifest = require('./office-runtime.json');
const { pathToFileURL } = require('node:url');

const directoryChecks = new Map();
async function workspaceDirectoryStates(workspaces) {
  return Promise.all(workspaces.map(async workspace => {
    let check = directoryChecks.get(workspace.path);
    if (!check) {
      check = lstat(workspace.path).then(info => info.isDirectory() ? 'available' : info.isSymbolicLink() ? 'unknown' : 'missing')
        .catch(error => ['ENOENT', 'ENOTDIR'].includes(error.code) ? 'missing' : 'unknown')
        .finally(() => directoryChecks.delete(workspace.path));
      directoryChecks.set(workspace.path, check);
    }
    // A disconnected drive must not hold up the project list. Reuse in-flight
    // filesystem checks so repeated status polls cannot queue more stalled I/O.
    let timer;
    try {
      const directoryState = await Promise.race([check, new Promise(resolve => { timer = setTimeout(() => resolve('unknown'), 1500); })]);
      return { ...workspace, directoryState };
    } finally { clearTimeout(timer); }
  }));
}

// Only main-process authenticated fetch and native dialogs enter this module.
// Neither device credentials nor arbitrary filesystem/command APIs reach Vue.
function createExecution({ dataRoot, resources, development, win, origin, dialog, log, renderPreview, browserHost, storage, shell, shareSession }) {
  let child, account, online = false, connecting, generation = 0;
  let phase = 'disconnected', lastError = '', lastConnected = null, activeCalls = 0;
  let configQueue = Promise.resolve();
  const renders = new Map();
  const browsers = new Map();
  const cancelBrowsers = () => { for(const controller of browsers.values())controller.abort();browsers.clear(); };
  const cancelRenders = () => { for (const controller of renders.values()) controller.abort(); renders.clear(); };
  const configFile = storageLayout.localPath(dataRoot, 'executorConfig');
  const request = async (path, body, method = 'GET') => {
    const response = await win().webContents.session.fetch(origin() + '/api' + path, {
      method, credentials: 'include', redirect: 'error', signal: AbortSignal.timeout(20000),
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(Error(data.message || '设备连接失败'), { status: response.status });
    return data;
  };
  const load = async () => {
    try { return JSON.parse(await readFile(configFile, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
  };
  const updateConfig = update => {
    const job = configQueue.catch(() => {}).then(async () => { const value = await load(); update(value); await mkdir(resolve(configFile,'..'),{recursive:true});const temp = configFile + '.' + randomUUID() + '.tmp'; await writeFile(temp, JSON.stringify(value, null, 2), { mode: 0o600 }); await rename(temp, configFile); });
    configQueue = job; return job;
  };
  const saveAccount = current => updateConfig(config => { config[current.key] = { id: current.id, grants: current.grants }; });
  async function savedAccount(config, key, ownerId) {
    const saved = config[key], suffix = '|' + ownerId;
    const loopback = value => /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(value);
    if (!loopback(key.slice(0, -suffix.length))) return saved;
    const candidates = Object.entries(config).filter(([entryKey, value]) =>
      entryKey.endsWith(suffix) && loopback(entryKey.slice(0, -suffix.length)) && value?.id && Array.isArray(value.grants));
    if (!candidates.some(([entryKey, value]) => entryKey !== key && value.grants.length)) return saved;
    // A local frontend/API port change must not forget existing directory grants.
    // Match the current server's account, live device and workspace bindings;
    // unrelated servers, transferred folders and revoked grants cannot qualify.
    const [devices, spaces] = await Promise.all([request('/devices'), request('/workspaces')]);
    const accounts = new Map();
    for (const [, value] of candidates) {
      if (!devices.some(device => device.id === value.id && !device.revoked)) continue;
      let candidate = accounts.get(value.id);
      if (!candidate) accounts.set(value.id, candidate = { id: value.id, grants: new Map(), conflicts: new Set() });
      for (const grant of value.grants) {
        if (!grant?.root || !spaces.some(space => space.id === grant.id && space.execution_target === 'desktop' && space.device_id === value.id)) continue;
        const previous = candidate.grants.get(grant.id);
        if (previous && resolve(previous.root).toLowerCase() !== resolve(grant.root).toLowerCase()) candidate.conflicts.add(grant.id);
        candidate.grants.set(grant.id, grant);
      }
    }
    const available = [...accounts.values()].map(candidate => ({ id: candidate.id,
      grants: [...candidate.grants.values()].filter(grant => !candidate.conflicts.has(grant.id)),
    })).filter(candidate => candidate.grants.length).sort((a, b) => b.grants.length - a.grants.length);
    const current = available.find(candidate => candidate.id === saved?.id);
    // Keep an established current device; do not guess between equally suitable histories.
    const restored = current || (available[0]?.grants.length > (available[1]?.grants.length || 0) ? available[0] : undefined);
    if (!restored) return saved;
    if (restored.id !== saved?.id || restored.grants.length !== saved?.grants?.length)
      log(`Restored ${restored.grants.length} local workspace bindings after a local service address change`);
    return restored;
  }
  const status = () => ({ online, phase, error: lastError, ownerId: account?.ownerId, deviceId: account?.id, workspaceIds: account?.grants.map(grant => grant.id) || [], workspaces: account?.grants.map(grant => ({ id: grant.id, name: grant.name, path: grant.root })) || [], lastConnected, activeCalls });
  async function checkedStatus() {
    const current = account, attempt = generation, grants = current?.grants;
    const workspaces = await workspaceDirectoryStates(status().workspaces);
    if (account !== current || generation !== attempt || account?.grants !== grants) return status();
    return { ...status(), workspaces };
  }
  async function ready(current) {
    if (child === current && online) return;
    await new Promise((resolveReady, reject) => {
      let settled = false;
      const finish = error => {
        if (settled) return;
        settled = true;
        clearTimeout(timer); current.off('message', message); current.off('exit', exited); current.off('error', failed);
        error ? reject(error) : resolveReady();
      };
      const message = value => {
        if (value?.type !== 'status' || child !== current) return;
        if (value.online) finish();
        else if (['error', 'revoked'].includes(value.phase)) finish(Error(value.error || '本机连接失败，请重新连接'));
      };
      const exited = () => finish(Error(lastError || '本机执行器已退出，请重新连接'));
      const failed = () => finish(Error('本机执行器未能启动，请检查桌面运行环境'));
      const timer = setTimeout(() => finish(Error(lastError || '准备本地执行环境超时，请在空间与连接中重试')), 15000);
      current.on('message', message); current.once('exit', exited); current.once('error', failed);
      if (current.exitCode !== null) exited();
    });
  }
  async function stop() {
    cancelRenders();
    cancelBrowsers();
    generation++;
    online = false; account = undefined; phase = 'disconnected'; lastError = ''; activeCalls = 0;
    const process = child; child = undefined;
    await browserHost?.clear();
    if (process && process.exitCode === null) {
      await new Promise(resolveStop => {
        const timeout = setTimeout(() => { process.kill(); resolveStop(); }, 14000);
        process.once('exit', () => { clearTimeout(timeout); resolveStop(); });
        if (process.connected) process.send({ type: 'shutdown' }); else process.kill();
      });
    }
  }
  async function start(allowNew = false, force = false) {
    const beforeAuth = generation;
    const user = await request('/auth/me'), key = origin() + '|' + user.id;
    if (beforeAuth !== generation) throw Error('本机连接已取消');
    await shareSession?.(user, origin());
    if (!force && account?.key === key && child && child.exitCode === null) { await ready(child); return status(); }
    const stoppingGeneration = generation + 1;
    await stop();
    if (generation !== stoppingGeneration) throw Error('本机连接已取消');
    const attempt = ++generation, config = await load();
    let saved = await savedAccount(config, key, user.id);
    if (generation !== attempt) throw Error('本机连接已取消');
    phase = 'connecting';
    if (!saved && !allowNew) { phase = 'unconfigured'; return status(); }
    let registered;
    try { registered = await request('/devices/register', { ...(saved ? { id: saved.id } : {}), name: hostname().slice(0, 80), platform: process.platform }, 'POST'); }
    catch (error) {
      if (!allowNew || error.status !== 404) throw error;
      saved = undefined;
      registered = await request('/devices/register', { name: hostname().slice(0, 80), platform: process.platform }, 'POST');
    }
    if (registered.ownerId !== user.id || (await request('/auth/me')).id !== user.id) throw Error('账号已变化，请重新连接本机');
    if (generation !== attempt) throw Error('本机连接已取消');
    const spaces = await request('/workspaces');
    if (generation !== attempt) throw Error('本机连接已取消');
    account = { key, ownerId: user.id, id: registered.id, grants: (saved?.grants || []).filter(grant => spaces.some(space => space.id === grant.id && space.device_id === registered.id)) };
    await saveAccount(account);
    const staged = join(resources, 'service'), service = development?.service || (existsSync(join(staged, 'dist/executor/worker.js')) ? staged : resolve(__dirname, '../../server'));
    const runtime = development?.node || join(resources, 'runtime/node.exe');
    if (!existsSync(runtime)) throw Error('请先构建桌面运行环境：pnpm run desktop:prepare');
    // Allow only ordinary local OS/process settings into tools. Cloud/model
    // credentials and Electron/Node injection flags are deliberately absent.
    const env = {};
    for (const [name, value] of Object.entries(process.env)) if (/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMDATA|HOME|LANG|LC_.+)$/i.test(name)) env[name] = value;
    env.NO_COLOR = '1';
    env.ZELOS_CAPABILITY_CACHE = join(dataRoot, 'cache', 'capabilities');
    env.PI_CODING_AGENT_DIR = join(development ? staged : service, 'executor-tools');
    env.ZELOS_CAD_MCP_BRIDGE = join(development ? staged : service, 'dist', 'cad-mcp.mjs');
    env.ZELOS_CAD_MCP_NODE = runtime;
    env.PI_OFFLINE = '1';
    const stateDir = storageLayout.localPath(dataRoot, 'executor', registered.id); await mkdir(stateDir, { recursive: true });
    if (generation !== attempt) throw Error('本机连接已取消');
    // Match the desktop browser's trust in enterprise/offline CAs installed by
    // the user. Keep certificate validation enabled for the WSS device channel.
    const args = ['--use-system-ca', ...(development ? ['--import', 'tsx', join(service, 'src/executor/worker.ts')] : [join(service, 'dist/executor/worker.js')])];
    const current = child = spawn(runtime, args, { cwd: service, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    current.stdout.on('data', () => {});
    current.stderr.on('data', () => {});
    current.on('error', error => { if (child === current) { online = false; phase = 'error'; lastError = '本机执行器启动失败，请检查桌面运行环境'; } log('Executor: ' + error.message); });
    current.on('exit', () => { if (child === current) { cancelRenders(); cancelBrowsers();void browserHost?.clear();child = undefined; online = false; activeCalls = 0; if (phase !== 'revoked') { phase = 'error'; lastError ||= '本机执行器已退出，请重新连接'; } } });
    current.on('message', message => {
      if (child !== current) return;
      if (message?.type === 'resolve-proxy' && typeof message.id === 'string') {
        const url = origin() + '/api/devices/connect';
        void Promise.resolve().then(() => win().webContents.session.resolveProxy?.(url) || 'DIRECT').then(proxy => {
          if (child === current && current.connected) current.send({ type: 'proxy-result', id: message.id, proxy });
        }).catch(() => {
          if (child === current && current.connected) current.send({ type: 'proxy-result', id: message.id, error: '读取桌面网络代理失败' });
        });
        return;
      }
      if (message?.type === 'status') {
        if (message.error && message.error !== lastError) log('Executor connection: ' + message.error);
        online = message.online === true; phase = message.phase || (online ? 'online' : 'reconnecting'); lastError = message.error || ''; if (online) lastConnected = new Date().toISOString();
      }
      if (message?.type === 'activity') activeCalls = Math.max(0, Math.min(100, Number(message.activeCalls) || 0));
      if (message?.type === 'grant-revoked' && account) {
        void browserHost?.clear(scope=>scope.workspaceId===message.workspaceId);
        account.grants = account.grants.filter(grant => grant.id !== message.workspaceId);
        void saveAccount(account).catch(error => { lastError = '目录撤销已生效，但本机配置保存失败'; log(error.message); });
      }
      if (message?.type === 'preview-cancel') renders.get(message.id)?.abort();
      if (message?.type === 'browser-cancel') browsers.get(message.id)?.abort();
      if (message?.type === 'browser-call') {
        const controller=new AbortController(), owner=account;
        const respond=value=>{if(child===current&&current.connected)current.send({type:'browser-result',id:message.id,...value});};
        if(!browserHost||!owner||!owner.grants.some(grant=>grant.id===message.request?.workspaceId)){respond({error:'此任务的浏览器执行授权已失效'});return;}
        browsers.set(message.id,controller);
        const scope={origin:origin(),ownerId:owner.ownerId,taskId:message.request.taskId,workspaceId:message.request.workspaceId,runId:message.request.runId};
        Promise.resolve().then(()=>browserHost.execute(scope,message.request.args,controller.signal))
          .then(result=>respond({result}),error=>respond({error:error.message,code:error.code}))
          .finally(()=>browsers.delete(message.id));
      }
      if (message?.type === 'preview-render') {
        const controller = new AbortController();
        const respond = value => { if (child === current && current.connected) current.send({ type: 'preview-result', id: message.id, ...value }); };
        if (renders.size || !renderPreview) { respond({ error: renders.size ? '网页截图正在进行' : '此桌面版本不支持网页截图' }); return; }
        renders.set(message.id, controller);
        Promise.resolve().then(() => renderPreview(message.request, controller.signal))
          .then(result => respond({ result }), error => respond({ error: error.message || '网页截图失败' }))
          .finally(() => { if (renders.get(message.id) === controller) renders.delete(message.id); });
      }
    });
    current.send({ type: 'start', settings: { origin: origin(), token: registered.token, stateDir, grants: account.grants, userHome: dataRoot, officeRoot: storageLayout.localPath(dataRoot, 'office', officeManifest.version), desktopProxy: true, browser:!!browserHost } });
    await ready(current);
    return status();
  }
  async function connect(allowNew = false, force = false) {
    if (connecting) return connecting;
    if (!online) phase = 'connecting'; lastError = '';
    connecting = start(allowNew, force);
    try { await connecting; return await checkedStatus(); } catch (error) { if (phase !== 'disconnected' && phase !== 'revoked') { phase = error.status === 404 ? 'revoked' : 'error'; lastError = error.message; } throw error; }
    finally { connecting = undefined; }
  }
  async function chooseWorkspaceOnce(workspaceId, newName) {
    const user = await request('/auth/me'), selectedOrigin = origin(), beforeDialog = generation;
    let existing;
    if (workspaceId !== undefined) {
      if (typeof workspaceId !== 'string' || !/^[a-f0-9-]{36}$/i.test(workspaceId)) throw Error('本地空间无效');
      existing = await request('/workspaces/' + workspaceId);
      if (existing.execution_target !== 'desktop' || existing.archived_at) throw Error('请先恢复本地空间后选择文件夹');
    }
    const selected = newName !== undefined
      ? { canceled:false, filePaths:[await storage.createWorkspace(newName)] }
      : await dialog.showOpenDialog(win(), { title: existing ? `选择「${existing.name}」的本地文件夹` : '打开本地文件夹', buttonLabel: '选择文件夹', defaultPath:storage?.defaultDirectory(), properties: ['openDirectory'] });
    if (selected.canceled || !selected.filePaths[0]) return null;
    const root = await realpath(selected.filePaths[0]);
    if (generation !== beforeDialog || origin() !== selectedOrigin || (await request('/auth/me')).id !== user.id) throw Error('账号或连接已变化，请重新选择目录');
    await connect(true);
    const currentAccount = account, currentGeneration = generation;
    if (!currentAccount || currentAccount.key !== selectedOrigin + '|' + user.id) throw Error('账号已变化，请重新选择目录');
    // Reuse a historical workspace when the user selects the same local
    // directory again. Removing a workspace only hides it from the catalog;
    // the saved device grant lets us match the directory without creating a
    // duplicate workspace or losing its sessions and artifacts.
    const spaces = await request('/workspaces');
    const normalizeRoot = value => resolve(value).replace(/[\\/]+$/, '').toLowerCase();
    const sameRoot = (left, right) => normalizeRoot(left) === normalizeRoot(right);
    let matched = existing ? spaces.find(space => space.id === existing.id) || existing : undefined;
    if (!matched) {
      for (const savedGrant of currentAccount.grants) {
        if (!savedGrant?.root || !sameRoot(savedGrant.root, root)) continue;
        const candidate = spaces.find(space => space.id === savedGrant.id && space.device_id === currentAccount.id && space.execution_target === 'desktop');
        if (candidate) { matched = candidate; break; }
      }
    }
    if (matched?.archived_at) throw Error('该目录对应的工作空间已归档，请先恢复后再选择文件夹');
    if (matched?.deleted_at) {
      matched = await request(`/workspaces/${matched.id}/restore`, { version: matched.version }, 'POST');
    }
    const grant = { id: matched?.id || randomUUID(), name: matched?.name || (basename(root) || root).slice(0, 80), root };
    const workspace = matched
      ? await request(`/devices/${currentAccount.id}/workspaces/${matched.id}/attach`, {}, 'POST')
      : await request(`/devices/${currentAccount.id}/workspaces`, { id: grant.id, name: grant.name }, 'POST');
    if (account !== currentAccount || generation !== currentGeneration) throw Error('本机连接已变化，请重新授权目录');
    currentAccount.grants = [...currentAccount.grants.filter(value => value.id !== grant.id), grant]; await saveAccount(currentAccount);
    if (account !== currentAccount || generation !== currentGeneration) throw Error('本机连接已变化，请重连后核对目录');
    if (child?.connected) child.send({ type: 'grants', grants: currentAccount.grants });
    return { ...workspace, online };
  }
  let choosing = false;
  async function chooseWorkspace(workspaceId, newName) {
    if (choosing) throw Error('请先完成当前文件夹的选择或授权');
    choosing = true;
    try { return await chooseWorkspaceOnce(workspaceId, newName); } finally { choosing = false; }
  }
  async function revokeWorkspace(id) {
    if (!account) return;
    const current = account;
    if (!current.grants.some(grant => grant.id === id)) throw Error('此目录未在本机授权');
    await request(`/devices/${current.id}/workspaces/${id}/revoke`, {}, 'POST');
    await browserHost?.clear(scope=>scope.workspaceId===id);
    current.grants = current.grants.filter(grant => grant.id !== id); await saveAccount(current);
    if (account === current && child?.connected) child.send({ type: 'grants', grants: current.grants });
    return { ok: true };
  }
  async function openWorkspace(id) {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) throw Error('本地空间无效');
    const selectedOrigin = origin(), attempt = generation, user = await request('/auth/me');
    const space = await request('/workspaces/' + id);
    if (space.execution_target !== 'desktop' || space.deleted_at) throw Error('此工作目录没有可打开的本地文件夹');
    const saved = (await load())[selectedOrigin + '|' + user.id];
    const grant = saved?.id === space.device_id && saved.grants?.find(item => item.id === id);
    if (!grant) throw Error('此工作目录尚未关联本机文件夹，请在空间与连接中选择目录');
    const root = await realpath(grant.root);
    if (root.toLowerCase() !== resolve(grant.root).toLowerCase() || !(await lstat(root)).isDirectory()) throw Error('工作目录已移动，请重新选择文件夹');
    const currentUser = await request('/auth/me');
    if (generation !== attempt || origin() !== selectedOrigin || currentUser.id !== user.id) throw Error('账号或连接已变化，请重试');
    const error = await shell.openPath(root);
    if (error) throw Error('无法打开文件夹：' + error);
    return { ok: true };
  }
  async function localArtifact(meta) {
    await connect();
    if (!account || account.id !== meta.deviceId) return null;
    const grant = account.grants.find(grant => grant.id === meta.workspaceId);
    if (!grant) throw Error('本机工作空间授权已撤销');
    let root = await realpath(grant.root), path = resolve(root, meta.relativePath);
    if(root.toLowerCase() !== resolve(grant.root).toLowerCase())throw Error('授权目录位置已变化');
    const staged=join(resources,'service'),service=development?.service || (existsSync(join(staged,'dist/executor/runtime-storage.mjs'))?staged:resolve(__dirname,'../../server'));
    const runtime=await import(pathToFileURL(join(service,development?'src/executor/runtime-storage.mjs':'dist/executor/runtime-storage.mjs')).href);
    const stateDir=storageLayout.localPath(dataRoot,'executor',account.id);
    try{const mapped=await runtime.resolveRuntimePath(stateDir,root,path);if(mapped){path=mapped;root=runtime.runtimeRoot(stateDir,root);}}
    catch(error){if(error.code==='ENOENT')return null;throw error;}
    const rel = relative(root, path);
    if (!rel || rel.startsWith('..' + sep) || rel === '..' || resolve(root, rel) !== path || rel.includes(':')) throw Error('文件超出授权目录');
    let part = root;
    for (const segment of rel.split(sep)) {
      part = join(part, segment);
      try { if ((await lstat(part)).isSymbolicLink()) throw Error('文件位置是符号链接'); }
      catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    }
    const info = await lstat(path);
    if (!info.isFile()) throw Error('成果路径不是普通文件');
    // Historical revisions are served from the executor's immutable snapshot.
    if (info.size !== meta.size || info.size > 128 * 1024 * 1024 || createHash('sha256').update(await readFile(path)).digest('hex') !== meta.contentHash) return null;
    return { path, name: basename(path), workspace: true };
  }
  const reconnect = async () => { if (connecting) await connecting.catch(() => {}); return connect(true, true); };
  const networkChanged = () => { if (child?.connected) child.send({ type: 'network-changed' }); };
  return { connect, reconnect, chooseWorkspace, createWorkspace:name => chooseWorkspace(undefined, name), revokeWorkspace, openWorkspace, localArtifact, stop, status, checkedStatus, networkChanged };
}
module.exports = { createExecution, workspaceDirectoryStates };
