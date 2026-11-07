import { spawn, execFile } from 'node:child_process';
import { existsSync, mkdirSync, createWriteStream, readFileSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv, promisify } from 'node:util';
import { runtimeSourceHash, runtimeSourceLabel, runtimeBuildArgs } from './runtime-image.mjs';
import { prepareDesktopShell } from './prepare-desktop-shell.mjs';
import { buildInfo } from './build-info.mjs';
import { pnpmCommand } from './package-manager.mjs';
import runtimeHome from '../apps/server/runtime-home.cjs';
import releaseRuntime from '../apps/server/release-runtime.cjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const apiUrl = 'http://127.0.0.1:3100';
const webUrl = 'http://127.0.0.1:5173';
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
  const image = release ? releaseRuntime.releaseImage(release, configuredImage) : configuredImage || 'zelos-app:0.1.0';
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
  if (image !== 'zelos-app:0.1.0' && !available) throw Error(`配置的执行镜像 ${image} 不可用，请先准备该镜像。`);
  const sourceHash = image === 'zelos-app:0.1.0' ? await runtimeSourceHash() : null;
  if (sourceHash && (!available || labels[runtimeSourceLabel] !== sourceHash)) {
    if (!buildFromSource) {
      // Do not let a new source backend execute against an incompatible old image.
      process.env.SANDBOX_IMAGE = `zelos-app:source-${sourceHash}`;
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
  const tools = join(root, 'apps/desktop/.stage/service/executor-tools/bin');
  if (!existsSync(join(tools, 'rg.exe')) || !existsSync(join(tools, 'fd.exe'))) {
    console.log('首次启动：准备文件搜索工具…');
    await prepare('tools', process.execPath, ['scripts/prepare-executor-tools.mjs']);
  }
}

async function prepare(name, executable, args) {
  const entry = start(name, executable, args);
  const [code] = await once(entry.child, 'exit');
  if (code !== 0) assertRunning(entry);
  owned.splice(owned.indexOf(entry), 1);
}

async function ensureDesktopBuild() {
  const identity = await buildInfo(), marker = join(root, 'apps/desktop/.stage/source-build.json');
  const saved = runtimeHome.json(marker, {});
  if (saved.sourceHash === identity.sourceHash && ['apps/server/dist/app.js', 'apps/web/dist/index.html'].every(path => existsSync(join(root, path)))) return;
  console.log('更新桌面所需的源码编译结果…');
  await prepare('build', ...pnpmCommand(['run', 'build']));
  // A failed build leaves no successful-source marker.
  mkdirSync(join(root, 'apps/desktop/.stage'), { recursive: true });
  writeFileSync(marker, JSON.stringify(identity) + '\n');
}

async function desktop() {
  await ensureDesktopBuild();
  const env = { ...process.env, ZELOS_DEV_NODE: process.execPath };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ZELOS_SMOKE_TEST;
  const executable = await prepareDesktopShell();
  const entry = start('desktop', executable, ['.'], { env, windowsHide: false });
  const existing = await new Promise((resolve, reject) => {
    const finish = (error, existing = false) => {
      clearTimeout(timer);
      entry.child.off('message', message);
      entry.child.off('exit', exited);
      entry.child.off('error', failed);
      error ? reject(error) : resolve(existing);
    };
    const message = data => {
      if (data?.type === 'zelos-launcher-ready') finish();
      if (data?.type === 'zelos-launcher-existing') finish(null, true);
      if (data?.type === 'zelos-launcher-error') finish(Error(data.message));
    };
    const failed = error => finish(error);
    const exited = code => finish(Error(code === 0 ? '已有桌面实例或窗口已关闭。若旧窗口未连接当前开发服务，请退出旧窗口后重试。' : `桌面启动失败，请查看 ${entry.logPath}`));
    const timer = setTimeout(() => finish(Error(`桌面启动超时，请查看 ${entry.logPath}`)), 120_000);
    entry.child.on('message', message);
    entry.child.once('exit', exited);
    entry.child.once('error', failed);
  });
  console.log(existing ? '\n已唤起当前运行目录的桌面窗口。' : '\n桌面版已打开。页面、后端与本机执行器使用当前源码；本机服务随桌面启动和退出。');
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
  const configuration = runtimeHome.loadEnvironment();
  console.log(`\n运行目录：${configuration.home}\n账号与任务：${configuration.dataDir}`);
  await ensureSearchTools();
  if (buildFromSource) await ensureCloudRuntime(true);
  if (mode === 'desktop') await desktop();
  else {
    await ensureService('server', 3100, `${apiUrl}/api/health`, 'server', ['--import', 'tsx', 'src/main.ts'], {
      cwd: join(root, 'apps/server'), env: { ...process.env, ZELOS_HOME: configuration.home, HOST: '127.0.0.1', PORT: '3100', ZELOS_LAUNCHER: '1' },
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
