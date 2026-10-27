import { spawn, execFile } from 'node:child_process';
import { existsSync, mkdirSync, createWriteStream, readFileSync } from 'node:fs';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv, promisify } from 'node:util';
import { runtimeSourceHash, runtimeSourceLabel, runtimeBuildArgs } from './runtime-image.mjs';
import { prepareDesktopShell } from './prepare-desktop-shell.mjs';
import { verifyBackendBuild } from './verify-backend-build.mjs';
import runtimeHome from '../apps/server/runtime-home.cjs';
import { homedir } from 'node:os';
import releaseRuntime from '../apps/server/release-runtime.cjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const apiUrl = 'http://127.0.0.1:3100';
const webUrl = 'http://127.0.0.1:5173';
const containerName = process.env.ZELOS_CONTAINER_NAME || 'zelos-app';
const owned = [];
const exec = promisify(execFile);
let stopping = false, shuttingDown;

async function menu() {
  console.log('\n  Zelos 启动器\n\n  1. 桌面版（默认，加载当前源码）\n  2. 网页版\n  0. 退出\n');
  const input = createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (;;) {
      const answer = (await input.question('请选择 [1]：')).trim() || '1';
      if (['0', '1', '2'].includes(answer)) return { 0: 'exit', 1: 'desktop', 2: 'web' }[answer];
      console.log('请输入 1、2 或 0。');
    }
  } finally { input.close(); }
}

function requireFile(path, command) {
  if (!existsSync(join(root, path))) throw Error(`缺少 ${path}。请先在项目目录运行：${command}`);
}

function start(name, executable, args, options = {}) {
  if (stopping) throw Error('启动已取消');
  const logsDir = runtimeHome.layout().logsDir;
  mkdirSync(logsDir, { recursive: true });
  const logPath = join(logsDir, `launch-${name}-${Date.now()}.log`);
  const log = createWriteStream(logPath, { flags: 'a' });
  log.on('error', error => console.error(`日志写入失败：${error.message}`));
  const child = spawn(executable, args, {
    cwd: root, windowsHide: true, ...options,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const entry = { name, child, logPath, tail: '', failure: null, exited: false };
  owned.push(entry);
  for (const output of [child.stdout, child.stderr]) output.on('data', data => {
    log.write(data);
    entry.tail = (entry.tail + data.toString()).slice(-6000);
  });
  child.on('error', error => { entry.failure = error; });
  child.once('exit', () => { entry.exited = true; });
  child.once('close', () => log.end());
  console.log(`启动 ${name}；日志：${logPath}`);
  return entry;
}

function assertRunning(entry) {
  if (entry && (entry.failure || entry.exited))
    throw Error(`${entry.name} 启动失败：${entry.failure?.message || entry.tail.trim() || `退出码 ${entry.child.exitCode}`}\n日志：${entry.logPath}`);
}

async function occupied(port) {
  return new Promise(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const finish = value => { socket.destroy(); resolve(value); };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(1500, () => finish(true));
  });
}

async function ready(url, kind) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2000), redirect: 'error' });
    if (!response.ok) return false;
    if (kind === 'server') {
      const data = await response.json();
      return data.ok === true && data.service === 'Zelos';
    }
    const html = await response.text();
    // A locally published container serves the built UI on the same address.
    // Reuse it too, instead of treating its occupied port as a broken Vite server.
    return html.includes('<title>Zelos') && (html.includes('/@vite/client') || /<script[^>]+src=["']\/assets\//.test(html));
  } catch { return false; }
}

async function ensureService(name, port, url, kind, args, options) {
  if (await ready(url, kind)) { console.log(`复用已运行的 ${name}：${url}`); return; }
  let entry;
  if (await occupied(port)) {
    console.log(`端口 ${port} 已占用，等待服务就绪…`);
  } else entry = start(name, process.execPath, args, options);
  const deadline = Date.now() + (entry ? 90_000 : 15_000);
  while (Date.now() < deadline && !stopping) {
    assertRunning(entry);
    if (await ready(url, kind)) return;
    await delay(700);
  }
  if (stopping) throw Error('启动已取消');
  throw Error(entry ? `${name} 启动超时，请查看 ${entry.logPath}` : `端口 ${port} 未提供可用的 Zelos 服务，请关闭占用它的程序后重试。`);
}

async function ensureContainerBackend() {
  const docker = args => exec('docker', args, { windowsHide: true, timeout: 15_000, maxBuffer: 16_384 });
  try { await docker(['version', '--format', '{{.Server.Version}}']); }
  catch (error) { throw Error(`Docker 后端不可用，请启动 Docker Desktop 后重试：${error.message}`); }
  let inspected;
  try { inspected = (await docker(['inspect', '--format', '{{.State.Status}}', containerName])).stdout.trim(); }
  catch { throw Error(`未找到后端容器 ${containerName}。请先启动 Zelos Docker 后端，或设置 ZELOS_CONTAINER_NAME。`); }
  if (inspected !== 'running') await docker(['start', containerName]);
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (await ready(`${apiUrl}/api/health`, 'server')) return;
    await delay(700);
  }
  throw Error(`容器 ${containerName} 已启动，但 ${apiUrl}/api/health 未就绪`);
}

async function ensureCloudRuntime(buildFromSource = false) {
  const envFile = runtimeHome.layout().envFile;
  const settings = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
  const env = { ...process.env };
  for (const key of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH'])
    if (env[key] === undefined && settings[key] !== undefined) env[key] = settings[key];
  const manifestPath = process.env.ZELOS_RELEASE_MANIFEST;
  const release = manifestPath ? releaseRuntime.validateRelease(JSON.parse(readFileSync(manifestPath, 'utf8')),
    JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version) : null;
  const configuredImage = process.env.SANDBOX_IMAGE || settings.SANDBOX_IMAGE;
  const image = release ? releaseRuntime.releaseImage(release, configuredImage) : configuredImage || 'zelos-runtime:0.1.0';
  process.env.SANDBOX_IMAGE = image;
  if (release) process.env.ZELOS_VERSION = release.version;
  const docker = args => exec('docker', args, { env, windowsHide: true, timeout: 5000, maxBuffer: 16_384 });
  const engineReady = async () => {
    try { return Boolean((await docker(['version', '--format', '{{.Server.Version}}'])).stdout.trim()); }
    catch (error) { if (error.code === 'ENOENT') throw Error('未安装 Docker，请先安装 Docker Desktop。'); return false; }
  };
  console.log('检查云端执行环境…');
  if (!await engineReady()) {
    let localEngine = !env.DOCKER_HOST || /^(npipe:|unix:)/.test(env.DOCKER_HOST);
    if (!env.DOCKER_HOST) {
      const context = await docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']).catch(() => null);
      localEngine = !!context && /^(npipe:|unix:)/.test(context.stdout.trim());
    }
    const desktopPath = process.platform === 'win32' && localEngine ? [
      process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs/DockerDesktop/Docker Desktop.exe'),
      process.env.ProgramFiles && join(process.env.ProgramFiles, 'Docker/Docker/Docker Desktop.exe'),
    ].find(path => path && existsSync(path)) : undefined;
    if (!desktopPath) throw Error('Docker 引擎无法连接，请启动服务端 Docker 后重试。');
    console.log('正在后台启动 Docker Desktop…');
    // Docker is a shared service and stays running when Zelos exits.
    const desktop = spawn(desktopPath, [], { detached: true, windowsHide: true, stdio: 'ignore' });
    await once(desktop, 'spawn');
    desktop.unref();
    const deadline = Date.now() + 180_000;
    let ready = false, nextNotice = Date.now() + 15_000;
    while (!stopping && Date.now() < deadline) {
      if (await engineReady()) { ready = true; break; }
      if (Date.now() >= nextNotice) { console.log('等待 Docker 引擎启动…'); nextNotice = Date.now() + 15_000; }
      await delay(1500);
    }
    if (!ready) throw Error(stopping ? '启动已取消' : 'Docker 启动超时，请在 Docker Desktop 中检查引擎状态。');
  }
  if (releaseRuntime.digestPattern.test(image)) {
    await releaseRuntime.ensureRuntimeImage({ image,
      expectedSource: release?.runtimeSource,
      docker: async args => (await exec('docker', args, { env, windowsHide: true, timeout: args[0] === 'pull' ? 30 * 60000 : 15000, maxBuffer: 4 * 1024 * 1024 })).stdout,
      log: console.log,
    });
    return;
  }
  if (release) throw Error('发布模式的执行镜像必须使用固定摘要');
  let available = false, labels = {};
  try {
    labels = JSON.parse((await docker(['image', 'inspect', image, '--format', '{{json .Config.Labels}}'])).stdout) || {};
    available = true;
  } catch { /* Missing images are built below. */ }
  if (image !== 'zelos-runtime:0.1.0' && !available) throw Error(`配置的执行镜像 ${image} 不可用，请先准备该镜像。`);
  const sourceHash = image === 'zelos-runtime:0.1.0' ? await runtimeSourceHash() : null;
  if (sourceHash && (!available || labels[runtimeSourceLabel] !== sourceHash)) {
    if (!buildFromSource) {
      // Do not let a new source backend execute against an incompatible old image.
      process.env.SANDBOX_IMAGE = `zelos-runtime:source-${sourceHash}`;
      throw Error('开发执行镜像缺失或与源码不一致，请执行 pnpm run sandbox:build；也可使用 --build-runtime 显式构建。');
    }
    console.log(available ? '执行镜像需要更新，正在按当前源码增量构建…' : '首次启动：构建云端执行镜像，下载依赖可能需要几分钟…');
    const build = start('sandbox', 'docker', runtimeBuildArgs(image, sourceHash), { env });
    const notice = setInterval(() => console.log(`正在准备云端执行镜像；进度见 ${build.logPath}`), 15_000);
    try {
      const [code] = await once(build.child, 'exit');
      if (code !== 0) throw Error(`执行镜像构建失败，请查看 ${build.logPath}`);
    } finally {
      clearInterval(notice);
      if (build.exited || build.failure) {
        const index = owned.indexOf(build);
        if (index >= 0) owned.splice(index, 1);
      }
    }
    const updated = JSON.parse((await docker(['image', 'inspect', image, '--format', '{{json .Config.Labels}}'])).stdout);
    if (updated?.[runtimeSourceLabel] !== sourceHash) throw Error('执行镜像源码标记不匹配，请重新构建。');
  }
  console.log('云端执行环境已就绪。');
}

async function terminate(entry) {
  const { child } = entry;
  if (entry.exited || !child.pid) return;
  const ended = once(child, 'exit').catch(() => {});
  if (child.connected && ['server', 'desktop'].includes(entry.name)) {
    child.send({ type: 'zelos-launcher-stop' }, () => {});
    await Promise.race([ended, delay(15_000)]);
  }
  if (!entry.exited) {
    if (process.platform === 'win32') {
      // Only terminate a child started by this launcher, including its own helpers.
      const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      await once(killer, 'exit').catch(() => {});
    } else child.kill('SIGTERM');
    await Promise.race([ended, delay(2000)]);
  }
}

function stop() {
  if (shuttingDown) return shuttingDown;
  stopping = true;
  shuttingDown = (async () => {
    for (const entry of [...owned].reverse()) await terminate(entry);
  })();
  return shuttingDown;
}

async function ensureSearchTools() {
  if (process.platform !== 'win32') return;
  const documentPreparation = start('document-tools', process.execPath, ['scripts/prepare-document-mcp.mjs']);
  const [documentCode] = await once(documentPreparation.child, 'exit');
  if (documentCode !== 0) assertRunning(documentPreparation);
  const tools = join(root, 'apps/desktop/.stage/service/executor-tools/bin');
  if (!existsSync(join(tools, 'rg.exe')) || !existsSync(join(tools, 'fd.exe'))) {
    console.log('首次启动：准备文件搜索工具…');
    const preparation = start('tools', process.execPath, ['scripts/prepare-executor-tools.mjs']);
    const [code] = await once(preparation.child, 'exit');
    if (code !== 0) assertRunning(preparation);
  }
}

async function desktop() {
  await ensureContainerBackend();
  try {
    const build = await verifyBackendBuild({ root, container: containerName });
    if (build.differences.length) console.warn(`后端容器与本地构建有 ${build.differences.length} 个文件不同。开发测试前请同步完整构建并重启后端；pnpm run verify:backend 可查看差异。`);
    else console.log(`已核对后端完整构建：${build.files} 个文件一致。`);
  } catch (error) { console.warn(`未能核对后端构建：${error.message}。后端使用容器内的版本。`); }
  const env = { ...process.env, ZELOS_SERVER_URL: apiUrl, ZELOS_DEV_NODE: process.execPath };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ZELOS_SMOKE_TEST;
  const executable = await prepareDesktopShell();
  const entry = start('desktop', executable, ['.'], { env, windowsHide: false });
  await new Promise((resolve, reject) => {
    const finish = error => {
      clearTimeout(timer);
      entry.child.off('message', message);
      entry.child.off('exit', exited);
      entry.child.off('error', failed);
      error ? reject(error) : resolve();
    };
    const message = data => {
      if (data?.type === 'zelos-launcher-ready') finish();
      if (data?.type === 'zelos-launcher-error') finish(Error(data.message));
    };
    const failed = error => finish(error);
    const exited = code => finish(Error(code === 0 ? '已有桌面实例或窗口已关闭。若旧窗口未连接当前开发服务，请退出旧窗口后重试。' : `桌面启动失败，请查看 ${entry.logPath}`));
    const timer = setTimeout(() => finish(Error(`桌面启动超时，请查看 ${entry.logPath}`)), 45_000);
    entry.child.on('message', message);
    entry.child.once('exit', exited);
    entry.child.once('error', failed);
  });
  console.log(`\n桌面版已打开。桌面外壳和本机执行器使用当前源码，页面与后端由 ${containerName} 提供。关闭桌面窗口会停止本次启动的服务；复用的服务会保留。`);
  if (!entry.exited) await once(entry.child, 'exit');
}

async function main() {
  const args = process.argv.slice(2), buildFromSource = args.includes('--build-runtime');
  const modes = args.filter(value => value !== '--build-runtime');
  if (modes.length > 1 || args.filter(value => value === '--build-runtime').length > 1) throw Error('启动参数重复');
  const argument = modes[0];
  if (['--help', '-h'].includes(argument)) {
    console.log('交互启动：pnpm run launch 或双击 start.cmd\n直接启动：pnpm run launch --desktop / --web\n开发构建：增加 --build-runtime；发布镜像由 ZELOS_RELEASE_MANIFEST 指定并按摘要拉取');
    return;
  }
  if (argument && !['--desktop', '--web'].includes(argument)) throw Error('可用参数：--desktop、--web、--help');
  if (Number(process.versions.node.split('.')[0]) < 24) throw Error('需要 Node.js 24 或更新版本。');
  const mode = argument?.slice(2) || await menu();
  if (mode === 'exit') return;
  if (mode === 'desktop' && process.platform !== 'win32') throw Error('当前桌面启动器支持 Windows。');
  requireFile('apps/server/node_modules/tsx/dist/loader.mjs', 'pnpm run setup');
  requireFile('apps/web/node_modules/vite/bin/vite.js', 'pnpm run setup');
  if (mode === 'desktop') requireFile('apps/desktop/node_modules/electron/dist/electron.exe', 'pnpm install --frozen-lockfile');
  const configuration = runtimeHome.loadEnvironment({ legacyServer: join(root, 'apps/server'), legacyDesktop: process.platform === 'win32' ? join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'Zelos') : undefined });
  console.log(`\n运行目录：${configuration.home}\n账号与任务：${configuration.dataDir}`);
  await ensureSearchTools();
  if (mode === 'desktop') await desktop();
  else {
    if (buildFromSource || !await ready(`${apiUrl}/api/health`, 'server')) await ensureCloudRuntime(buildFromSource).catch(error => {
      if (stopping) throw error;
      console.warn(`云端执行环境未就绪：${error.message}`);
      console.warn('应用将继续启动；云端代码执行暂不可用，本机目录工具仍可使用。');
    });
    await ensureService('server', 3100, `${apiUrl}/api/health`, 'server', ['--import', 'tsx', 'src/main.ts'], {
      cwd: join(root, 'apps/server'), env: { ...process.env, HOST: '127.0.0.1', PORT: '3100', ZELOS_LAUNCHER: '1' },
    });
    await ensureService('web', 5173, webUrl, 'web', ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--strictPort'], { cwd: join(root, 'apps/web') });
  }
  if (mode !== 'desktop') {
    console.log(`\n网页版已就绪：${webUrl}\n按 Ctrl+C 停止本次启动的服务。`);
    while (!stopping) { for (const entry of owned) assertRunning(entry); await delay(1000); }
  }
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void stop(); });
try { await main(); }
catch (error) { if (!stopping) { console.error(`\n启动失败：${error.message}`); process.exitCode = 1; } }
finally { await stop(); }
