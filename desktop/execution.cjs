const { spawn } = require('node:child_process');
const { readFile, writeFile, mkdir, realpath, lstat, rename } = require('node:fs/promises');
const { join, resolve, relative, sep, basename } = require('node:path');
const { existsSync } = require('node:fs');
const { randomUUID, createHash } = require('node:crypto');
const { hostname } = require('node:os');
const officeManifest = require('./office-runtime.json');

// Only main-process authenticated fetch and native dialogs enter this module.
// Neither device credentials nor arbitrary filesystem/command APIs reach Vue.
function createExecution({ dataRoot, resources, development, approve, win, origin, dialog, log, renderPreview }) {
  let child, account, online = false, connecting, generation = 0;
  let phase = 'disconnected', lastError = '', lastConnected = null, activeCalls = 0;
  let configQueue = Promise.resolve();
  const renders = new Map();
  const approvalControllers = new Map();
  const cancelApprovals = () => { for (const controller of approvalControllers.values()) controller.abort(); approvalControllers.clear(); };
  const cancelRenders = () => { for (const controller of renders.values()) controller.abort(); renders.clear(); };
  const configFile = join(dataRoot, 'executor.json');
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
    const job = configQueue.catch(() => {}).then(async () => { const value = await load(); update(value); const temp = configFile + '.' + randomUUID() + '.tmp'; await writeFile(temp, JSON.stringify(value, null, 2), { mode: 0o600 }); await rename(temp, configFile); });
    configQueue = job; return job;
  };
  const saveAccount = current => updateConfig(config => { config[current.key] = { id: current.id, grants: current.grants }; });
  const status = () => ({ online, phase, error: lastError, deviceId: account?.id, workspaceIds: account?.grants.map(grant => grant.id) || [], workspaces: account?.grants.map(grant => ({ id: grant.id, name: grant.name, path: grant.root })) || [], lastConnected, activeCalls });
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
      const timer = setTimeout(() => finish(Error(lastError || '连接本机执行器超时，请在设备与连接中重试')), 15000);
      current.on('message', message); current.once('exit', exited); current.once('error', failed);
      if (current.exitCode !== null) exited();
    });
  }
  async function stop() {
    cancelRenders();
    cancelApprovals();
    generation++;
    online = false; account = undefined; phase = 'disconnected'; lastError = ''; activeCalls = 0;
    const process = child; child = undefined;
    if (process && process.exitCode === null) {
      await new Promise(resolveStop => {
        const timeout = setTimeout(() => { process.kill(); resolveStop(); }, 4000);
        process.once('exit', () => { clearTimeout(timeout); resolveStop(); });
        if (process.connected) process.send({ type: 'shutdown' }); else process.kill();
      });
    }
  }
  async function start(allowNew = false, force = false) {
    const beforeAuth = generation;
    const user = await request('/auth/me'), key = origin() + '|' + user.id;
    if (beforeAuth !== generation) throw Error('本机连接已取消');
    if (!force && account?.key === key && child && child.exitCode === null) { await ready(child); return status(); }
    const stoppingGeneration = generation + 1;
    await stop();
    if (generation !== stoppingGeneration) throw Error('本机连接已取消');
    const attempt = ++generation, config = await load(); let saved = config[key];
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
    account = { key, id: registered.id, grants: (saved?.grants || []).filter(grant => spaces.some(space => space.id === grant.id && space.device_id === registered.id)) };
    await saveAccount(account);
    const staged = join(resources, 'service'), service = development?.service || (existsSync(join(staged, 'dist/executor/worker.js')) ? staged : resolve(__dirname, '../server'));
    const runtime = development?.node || join(resources, 'runtime/node.exe');
    if (!existsSync(runtime)) throw Error('请先构建桌面运行环境：npm run desktop:prepare');
    // Allow only ordinary local OS/process settings into tools. Cloud/model
    // credentials and Electron/Node injection flags are deliberately absent.
    const env = {};
    for (const [name, value] of Object.entries(process.env)) if (/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMDATA|HOME|LANG|LC_.+)$/i.test(name)) env[name] = value;
    env.NO_COLOR = '1';
    env.PI_CODING_AGENT_DIR = join(development ? staged : service, 'executor-tools');
    env.PI_OFFLINE = '1';
    const stateDir = join(dataRoot, 'executor', registered.id); await mkdir(stateDir, { recursive: true });
    if (generation !== attempt) throw Error('本机连接已取消');
    const args = development ? ['--import', 'tsx', join(service, 'src/executor/worker.ts')] : [join(service, 'dist/executor/worker.js')];
    const current = child = spawn(runtime, args, { cwd: service, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    current.stdout.on('data', () => {});
    current.stderr.on('data', () => {});
    current.on('error', error => { if (child === current) { online = false; phase = 'error'; lastError = '本机执行器启动失败，请检查桌面运行环境'; } log('Executor: ' + error.message); });
    current.on('exit', () => { if (child === current) { cancelRenders(); cancelApprovals(); child = undefined; online = false; activeCalls = 0; if (phase !== 'revoked') { phase = 'error'; lastError ||= '本机执行器已退出，请重新连接'; } } });
    let approvalQueue = Promise.resolve();
    current.on('message', message => {
      if (child !== current) return;
      if (message?.type === 'status') {
        if (message.error && message.error !== lastError) log('Executor connection: ' + message.error);
        online = message.online === true; phase = message.phase || (online ? 'online' : 'reconnecting'); lastError = message.error || ''; if (online) lastConnected = new Date().toISOString();
      }
      if (message?.type === 'activity') activeCalls = Math.max(0, Math.min(100, Number(message.activeCalls) || 0));
      if (message?.type === 'grant-revoked' && account) {
        account.grants = account.grants.filter(grant => grant.id !== message.workspaceId);
        void saveAccount(account).catch(error => { lastError = '目录撤销已生效，但本机配置保存失败'; log(error.message); });
      }
      if (message?.type === 'preview-cancel') renders.get(message.id)?.abort();
      if (message?.type === 'approval-cancel') approvalControllers.get(message.id)?.abort();
      if (message?.type === 'preview-render') {
        const controller = new AbortController();
        const respond = value => { if (child === current && current.connected) current.send({ type: 'preview-result', id: message.id, ...value }); };
        if (renders.size || !renderPreview) { respond({ error: renders.size ? '网页截图正在进行' : '此桌面版本不支持网页截图' }); return; }
        renders.set(message.id, controller);
        Promise.resolve().then(() => renderPreview(message.request, controller.signal))
          .then(result => respond({ result }), error => respond({ error: error.message || '网页截图失败' }))
          .finally(() => { if (renders.get(message.id) === controller) renders.delete(message.id); });
      }
      if (message?.type === 'approval') {
        const controller = new AbortController();
        approvalControllers.set(message.id, controller);
        approvalQueue = approvalQueue.then(async () => {
          if (child !== current || win().isDestroyed() || controller.signal.aborted) return;
          const allowed = approve ? await approve({ kind: 'command', name: message.workspace, path: message.root, shell: message.shell, command: String(message.command) }, controller.signal) : (await dialog.showMessageBox(win(), {
            type: 'question', title: message.shell === 'mcp_request' ? '允许本机 MCP 操作' : '允许执行本机命令', message: message.shell === 'mcp_request' ? `允许在「${message.workspace}」连接或调用 MCP 服务？` : `在「${message.workspace}」运行 ${message.shell} 命令？`,
            detail: `工作目录：${message.root}\n\n${String(message.command).slice(0, 12000)}\n\n命令使用当前系统账号权限，可能访问目录以外的文件及网络。`,
            buttons: ['拒绝', '允许运行本次'], defaultId: 0, cancelId: 0, noLink: true,
          })).response === 1;
          if (child === current && current.connected) current.send({ type: 'approval', id: message.id, allowed: allowed && !controller.signal.aborted });
        }).catch(error => {
          log('Executor approval: ' + error.message);
          if (child === current && current.connected) current.send({ type: 'approval', id: message.id, allowed: false });
        }).finally(() => { if (approvalControllers.get(message.id) === controller) approvalControllers.delete(message.id); });
      }
    });
    current.send({ type: 'start', settings: { origin: origin(), token: registered.token, stateDir, grants: account.grants, officeRoot: join(dataRoot, 'office-engine', officeManifest.version) } });
    await ready(current);
    return status();
  }
  async function connect(allowNew = false, force = false) {
    if (connecting) return connecting;
    if (!online) phase = 'connecting'; lastError = '';
    connecting = start(allowNew, force);
    try { return await connecting; } catch (error) { if (phase !== 'disconnected' && phase !== 'revoked') { phase = error.status === 404 ? 'revoked' : 'error'; lastError = error.message; } throw error; }
    finally { connecting = undefined; }
  }
  async function chooseWorkspaceOnce() {
    const user = await request('/auth/me'), selectedOrigin = origin(), beforeDialog = generation;
    const selected = await dialog.showOpenDialog(win(), { title: '打开本地文件夹', buttonLabel: '选择文件夹', properties: ['openDirectory'] });
    if (selected.canceled || !selected.filePaths[0]) return null;
    const root = await realpath(selected.filePaths[0]);
    const controller = new AbortController(), approvalId = randomUUID();
    approvalControllers.set(approvalId, controller);
    let allowed;
    try { allowed = approve ? await approve({ kind: 'folder', name: basename(root) || root, path: root }, controller.signal) : (await dialog.showMessageBox(win(), {
      type: 'question', title: '授权本机工作空间', message: `允许 Zelos 读写「${basename(root) || root}」？`,
      detail: `${root}\n\nAgent 在云端规划任务，文件工具在本机执行。模型需要的文件片段和工具输出会发送到云端；不会自动上传整个目录。命令执行另行确认。`,
      buttons: ['取消', '授权此目录'], defaultId: 0, cancelId: 0, noLink: true,
    })).response === 1; }
    finally { approvalControllers.delete(approvalId); }
    if (!allowed || controller.signal.aborted) return null;
    if (generation !== beforeDialog || origin() !== selectedOrigin || (await request('/auth/me')).id !== user.id) throw Error('账号或连接已变化，请重新选择目录');
    await connect(true);
    const currentAccount = account, currentGeneration = generation;
    if (!currentAccount || currentAccount.key !== selectedOrigin + '|' + user.id) throw Error('账号已变化，请重新选择目录');
    const grant = { id: randomUUID(), name: (basename(root) || root).slice(0, 80), root };
    const workspace = await request(`/devices/${currentAccount.id}/workspaces`, { id: grant.id, name: grant.name }, 'POST');
    if (account !== currentAccount || generation !== currentGeneration) throw Error('本机连接已变化，请重新授权目录');
    currentAccount.grants.push(grant); await saveAccount(currentAccount);
    if (account !== currentAccount || generation !== currentGeneration) throw Error('本机连接已变化，请重连后核对目录');
    if (child?.connected) child.send({ type: 'grants', grants: currentAccount.grants });
    return { ...workspace, online };
  }
  let choosing = false;
  async function chooseWorkspace() {
    if (choosing) throw Error('请先完成当前文件夹的选择或授权');
    choosing = true;
    try { return await chooseWorkspaceOnce(); } finally { choosing = false; }
  }
  async function revokeWorkspace(id) {
    if (!account) return;
    const current = account;
    if (!current.grants.some(grant => grant.id === id)) throw Error('此目录未在本机授权');
    await request(`/devices/${current.id}/workspaces/${id}/revoke`, {}, 'POST');
    current.grants = current.grants.filter(grant => grant.id !== id); await saveAccount(current);
    if (account === current && child?.connected) child.send({ type: 'grants', grants: current.grants });
    return { ok: true };
  }
  async function localArtifact(meta) {
    await connect();
    if (!account || account.id !== meta.deviceId) return null;
    const grant = account.grants.find(grant => grant.id === meta.workspaceId);
    if (!grant) throw Error('本机工作空间授权已撤销');
    const root = await realpath(grant.root), path = resolve(root, meta.relativePath), rel = relative(root, path);
    if (root.toLowerCase() !== resolve(grant.root).toLowerCase() || !rel || rel.startsWith('..' + sep) || rel === '..' || resolve(root, rel) !== path || rel.includes(':')) throw Error('文件超出授权目录');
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
  return { connect, reconnect, chooseWorkspace, revokeWorkspace, localArtifact, stop, status };
}
module.exports = { createExecution };
