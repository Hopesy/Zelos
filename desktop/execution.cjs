const { spawn } = require('node:child_process');
const { readFile, writeFile, mkdir, realpath, lstat } = require('node:fs/promises');
const { join, resolve, relative, sep, basename } = require('node:path');
const { existsSync } = require('node:fs');
const { randomUUID, createHash } = require('node:crypto');
const { hostname } = require('node:os');
const officeManifest = require('./office-runtime.json');

// Only main-process authenticated fetch and native dialogs enter this module.
// Neither device credentials nor arbitrary filesystem/command APIs reach Vue.
function createExecution({ dataRoot, resources, win, origin, dialog, log }) {
  let child, account, online = false, connecting, generation = 0;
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
  const save = async value => { await writeFile(configFile, JSON.stringify(value, null, 2), { mode: 0o600 }); };
  async function ready(current) {
    if (child === current && online) return;
    await new Promise((resolveReady, reject) => {
      const finish = error => {
        clearTimeout(timer); current.off('message', message); current.off('exit', exited);
        error ? reject(error) : resolveReady();
      };
      const message = value => { if (value?.type === 'status' && value.online && child === current) finish(); };
      const exited = () => finish(Error('本机执行器已退出，请重新连接'));
      const timer = setTimeout(() => finish(Error('本机执行器暂时无法连接，请检查网络以及服务的 WebSocket 配置')), 15000);
      current.on('message', message); current.once('exit', exited);
      if (current.exitCode !== null) exited();
    });
  }
  async function stop() {
    generation++;
    online = false; account = undefined;
    const process = child; child = undefined;
    if (process && process.exitCode === null) {
      await new Promise(resolveStop => {
        const timeout = setTimeout(() => { process.kill(); resolveStop(); }, 4000);
        process.once('exit', () => { clearTimeout(timeout); resolveStop(); });
        if (process.connected) process.send({ type: 'shutdown' }); else process.kill();
      });
    }
  }
  async function start(allowNew = false) {
    const user = await request('/auth/me'), key = origin() + '|' + user.id;
    if (account?.key === key && child && child.exitCode === null) { await ready(child); return { online, deviceId: account.id }; }
    await stop();
    const attempt = ++generation, config = await load(); let saved = config[key];
    if (!saved && !allowNew) return { online: false };
    let registered;
    try { registered = await request('/devices/register', { ...(saved ? { id: saved.id } : {}), name: hostname().slice(0, 80), platform: process.platform }, 'POST'); }
    catch (error) {
      if (!allowNew || error.status !== 404) throw error;
      saved = undefined;
      registered = await request('/devices/register', { name: hostname().slice(0, 80), platform: process.platform }, 'POST');
    }
    if (registered.ownerId !== user.id || (await request('/auth/me')).id !== user.id) throw Error('账号已变化，请重新连接本机');
    if (generation !== attempt) throw Error('本机连接已取消');
    account = { key, id: registered.id, grants: saved?.grants || [] };
    config[key] = { id: registered.id, grants: account.grants }; await save(config);
    const staged = join(resources, 'service'), service = existsSync(join(staged, 'dist/executor/worker.js')) ? staged : resolve(__dirname, '../server');
    const runtime = join(resources, 'runtime/node.exe');
    if (!existsSync(runtime)) throw Error('请先构建桌面运行环境：npm run desktop:prepare');
    // Allow only ordinary local OS/process settings into tools. Cloud/model
    // credentials and Electron/Node injection flags are deliberately absent.
    const env = {};
    for (const [name, value] of Object.entries(process.env)) if (/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMDATA|HOME|LANG|LC_.+)$/i.test(name)) env[name] = value;
    env.NO_COLOR = '1';
    env.PI_CODING_AGENT_DIR = join(service, 'executor-tools');
    env.PI_OFFLINE = '1';
    const stateDir = join(dataRoot, 'executor', registered.id); await mkdir(stateDir, { recursive: true });
    if (generation !== attempt) throw Error('本机连接已取消');
    const current = child = spawn(runtime, [join(service, 'dist/executor/worker.js')], { cwd: service, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    current.stdout.on('data', () => {});
    current.stderr.on('data', () => {});
    current.on('error', error => { online = false; log('Executor: ' + error.message); });
    current.on('exit', () => { if (child === current) { child = undefined; online = false; } });
    let approvalQueue = Promise.resolve();
    current.on('message', message => {
      if (child !== current) return;
      if (message?.type === 'status') online = message.online;
      if (message?.type === 'approval') {
        approvalQueue = approvalQueue.then(async () => {
          if (child !== current || win().isDestroyed()) return;
          const answer = await dialog.showMessageBox(win(), {
            type: 'question', title: '允许执行本机命令', message: `在「${message.workspace}」运行 ${message.shell} 命令？`,
            detail: `工作目录：${message.root}\n\n${String(message.command).slice(0, 12000)}\n\n命令使用当前系统账号权限，可能访问目录以外的文件及网络。`,
            buttons: ['拒绝', '允许运行本次'], defaultId: 0, cancelId: 0, noLink: true,
          });
          if (child === current && current.connected) current.send({ type: 'approval', id: message.id, allowed: answer.response === 1 });
        }).catch(error => log('Executor approval: ' + error.message));
      }
    });
    current.send({ type: 'start', settings: { origin: origin(), token: registered.token, stateDir, grants: account.grants, officeRoot: join(dataRoot, 'office-engine', officeManifest.version) } });
    await ready(current);
    return { online, deviceId: account.id };
  }
  async function connect(allowNew = false) {
    if (connecting) await connecting;
    connecting = start(allowNew);
    try { return await connecting; } finally { connecting = undefined; }
  }
  async function chooseWorkspace() {
    await request('/auth/me');
    const selected = await dialog.showOpenDialog(win(), { title: '选择允许 Zelos 读写的本机工作目录', properties: ['openDirectory', 'createDirectory'] });
    if (selected.canceled || !selected.filePaths[0]) return null;
    const root = await realpath(selected.filePaths[0]);
    const answer = await dialog.showMessageBox(win(), {
      type: 'question', title: '授权本机工作空间', message: `允许 Zelos 读写「${basename(root) || root}」？`,
      detail: `${root}\n\nAgent 在云端规划任务，文件工具在本机执行。模型需要的文件片段和工具输出会发送到云端；不会自动上传整个目录。命令执行另行确认。`,
      buttons: ['取消', '授权此目录'], defaultId: 0, cancelId: 0, noLink: true,
    });
    if (answer.response !== 1) return null;
    await connect(true);
    const grant = { id: randomUUID(), name: (basename(root) || root).slice(0, 80), root };
    const workspace = await request(`/devices/${account.id}/workspaces`, { id: grant.id, name: grant.name }, 'POST');
    const config = await load(); account.grants.push(grant); config[account.key] = { id: account.id, grants: account.grants }; await save(config);
    if (child?.connected) child.send({ type: 'grants', grants: account.grants });
    return { ...workspace, online };
  }
  async function revokeWorkspace(id) {
    if (!account) return;
    await request(`/devices/${account.id}/workspaces/${id}/revoke`, {}, 'POST');
    account.grants = account.grants.filter(grant => grant.id !== id);
    const config = await load(); config[account.key] = { id: account.id, grants: account.grants }; await save(config);
    if (child?.connected) child.send({ type: 'grants', grants: account.grants });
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
  return { connect, chooseWorkspace, revokeWorkspace, localArtifact, stop, status: () => ({ online, deviceId: account?.id }) };
}
module.exports = { createExecution };
