const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const runtimeHome = require('../../server/runtime-home.cjs');
const storage = require('../../server/storage-layout.cjs');

function backendEnvironment({ home, webRoot, environment = process.env }) {
  const env = { ...environment };
  for (const key of Object.keys(env)) {
    if (/^(AGENT_|DATABASE_URL$|DATA_DIR$|ENCRYPTION_KEY$|WEB_DIST$|NODE_OPTIONS$|NODE_PATH$|DOTENV_|ZELOS_(USER_DATA|MIGRATE_FROM|CONFIG_SOURCES|RESOLVED_HOME)$)/i.test(key)) delete env[key];
  }
  return Object.assign(env, {
    NODE_ENV: 'desktop', HOST: '127.0.0.1', PORT: '0', DATABASE_URL: '', ZELOS_HOME: home,
    DATA_DIR: runtimeHome.layout({ ZELOS_HOME: home }).dataDir, WEB_DIST: webRoot, WEB_ORIGINS: 'http://127.0.0.1',
    ZELOS_OFFICE_ROOT: storage.localPath(home, 'office', require('../runtime/office-runtime.json').version),
    ZELOS_CAPABILITY_CACHE: join(home, 'cache', 'capabilities'), ALLOW_REGISTRATION: 'false', NO_COLOR: '1',
  });
}

// Own exactly one child. Recovery creates a new owner after this one has stopped.
function createBackend({ runtime, service, home, webRoot, environment, log = () => {}, onExit = () => {},
  spawnProcess = spawn, startupTimeout = 90000, shutdownTimeout = 15000 }) {
  const entry = join(service, 'desktop-entry.mjs');
  if (!existsSync(runtime) || !existsSync(entry)) throw Error('缺少本机运行环境或服务入口，请运行 pnpm run setup 并重新启动。');
  const child = spawnProcess(runtime, [entry], { cwd: service, env: backendEnvironment({ home, webRoot, environment }),
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let ended = false, stopping = false, stoppingPromise, settled = false, timer, accept, reject;
  const ready = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
  const exited = new Promise(resolve => {
    child.once('exit', (code, signal) => {
      ended = true; clearTimeout(timer); resolve();
      log(`Backend exited: ${code ?? signal}`);
      if (!settled) { settled = true; reject(Error('本机服务已退出，请查看桌面日志。')); }
      if (!stopping) onExit();
    });
    child.once('error', error => {
      ended = true; clearTimeout(timer); resolve();
      if (!settled) { settled = true; reject(error); }
    });
  });
  function stop() {
    if (stoppingPromise) return stoppingPromise;
    stopping = true; clearTimeout(timer);
    if (!settled) { settled = true; reject(Error('服务启动已取消')); }
    stoppingPromise = (async () => {
      if (ended) return;
      const force = setTimeout(() => child.kill(), shutdownTimeout);
      try {
        if (child.connected) child.send({ type: 'shutdown' }, error => { if (error && !ended) child.kill(); });
        else child.kill();
        await exited;
      } finally { clearTimeout(force); }
    })();
    return stoppingPromise;
  }
  const fail = error => {
    if (settled) return;
    settled = true;
    // Reclaim timed-out children before allowing a retry to open the same data.
    void stop().then(() => reject(error));
  };
  timer = setTimeout(() => fail(Error('服务启动超时，请查看桌面日志。')), startupTimeout);
  for (const output of [child.stdout, child.stderr]) output?.on('data', data => log(data.toString().trimEnd()));
  child.on('message', message => {
    if (settled || stopping) return;
    if (message?.type === 'ready' && Number.isInteger(message.port) && message.port > 0 && message.port < 65536) {
      settled = true; clearTimeout(timer);
      log(`Backend ready on loopback port ${message.port}, pid ${child.pid}`);
      accept(`http://127.0.0.1:${message.port}`);
    } else if (message?.type === 'startup-error') fail(Error(message.message));
  });
  function exitActivity() {
    if (!child.connected || stopping) return Promise.resolve({ unknown: true });
    return new Promise(resolve => {
      const id = randomUUID();
      const finish = state => {
        clearTimeout(deadline);
        child.off('message', receive); child.off('disconnect', unavailable);
        resolve(state);
      };
      const unavailable = () => finish({ unknown: true });
      const receive = message => { if (message?.type === 'exit-activity' && message.id === id) finish(message.state); };
      const deadline = setTimeout(unavailable, 5000);
      child.on('message', receive); child.once('disconnect', unavailable);
      child.send({ type: 'exit-activity', id }, error => { if (error) unavailable(); });
    });
  }
  return { child, ready, stop, exitActivity };
}
module.exports = { backendEnvironment, createBackend };
