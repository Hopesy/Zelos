// A deliberately narrow execution service. Requests cannot supply Docker flags,
// mounts, images, container environment, container IDs or a persistent mode.
import { createServer } from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { chmod, lstat, realpath, unlink } from 'node:fs/promises';
import { createConnection } from 'node:net';
import lockfile from 'proper-lockfile';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { transientIsolation, validateSandboxHost } from './sandbox-policy.mjs';
import { createManagedBroker } from './managed-broker.mjs';

const exec = promisify(execFile);
const maxFrameBytes = 32 * 1024 * 1024;
const keys = new Set(['kind', 'outputDir', 'pages', 'language', 'code', 'timeoutSeconds', 'path', 'format', 'url', 'actions', 'files', 'env']);
export function validateTransientRequest(value) {
  // This env is passed only to the isolated job's child process, never Docker
  // or the broker host. Match the runner's bounded string dictionary contract.
  if(value?.env!==undefined&&(!value.env||typeof value.env!=='object'||Array.isArray(value.env)||Object.keys(value.env).length>128||JSON.stringify(value.env).length>32768||Object.entries(value.env).some(([key,item])=>!/^[_a-zA-Z][_a-zA-Z0-9]*$/.test(key)||typeof item!=='string'||item.includes('\0'))))throw Error('Invalid job environment');
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.has(key)) ||
      !['code', 'convert', 'browser', 'review'].includes(value.kind)) throw Error('不支持的隔离执行请求');
  if ((value.code !== undefined && (typeof value.code !== 'string' || value.code.length > 32000)) ||
      (value.files !== undefined && (!Array.isArray(value.files) || JSON.stringify(value.files).length > 28 * 1024 * 1024)))
    throw Error('代码或输入文件超过执行上限');
  return value;
}
function authenticated(header, token) {
  const supplied = Buffer.from(typeof header === 'string' ? header : '');
  const expected = Buffer.from(`Bearer ${token}`);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
async function* frames(stream) {
  let chunks = [], length = 0;
  for await (const chunk of stream) {
    let start = 0, end;
    while ((end = chunk.indexOf(10, start)) !== -1) {
      const part = chunk.subarray(start, end); length += part.length;
      if (length > maxFrameBytes) throw Error('执行协议单条消息过大');
      chunks.push(part); yield JSON.parse(Buffer.concat(chunks, length).toString('utf8'));
      chunks = []; length = 0; start = end + 1;
    }
    if (start < chunk.length) { const part = chunk.subarray(start); chunks.push(part); length += part.length; }
    if (length > maxFrameBytes) throw Error('执行协议单条消息过大');
  }
  if (length) throw Error('执行协议消息不完整');
}
const docker = (args, timeout = 10000) => exec('docker', args, { windowsHide: true, timeout, maxBuffer: 1024 * 1024 });

export async function startSandboxBroker({ socketPath, token, image, runtime = '', capacity = 2, dataVolume, dataRoot }) {
  if (typeof token !== 'string' || token.length < 32 || /[\r\n]/.test(token)) throw Error('Set a separate sandbox broker token of at least 32 characters');
  if (!socketPath || !image || !Number.isInteger(capacity) || capacity < 1 || capacity > 64) throw Error('Invalid sandbox broker configuration');
  if (process.platform !== 'win32') {
    if (socketPath !== resolve(socketPath)) throw Error('The broker socket must use an absolute path');
    const parent = dirname(socketPath), info = await lstat(parent);
    if (!info.isDirectory() || info.isSymbolicLink() || await realpath(parent) !== parent || info.uid !== process.getuid() || (info.mode & 0o077))
      throw Error('Use an owned, private directory for the broker socket');
  } else if (!socketPath.startsWith('\\\\.\\pipe\\')) throw Error('Use a named pipe for Windows development');
  const namespace = createHash('sha256').update(dataVolume ? `${socketPath}\0${dataVolume}` : socketPath).digest('hex').slice(0, 20);
  const jobs = new Map(); let accepting = false, faulted = false, stopping, releaseSocketLease;
  const managed = dataVolume ? createManagedBroker({ image, runtime, dataVolume, dataRoot, namespace, fault: () => { faulted = true; void managed.close().catch(() => {}); } }) : undefined;
  const status = async () => {
    if (!accepting || faulted) return { available: false, image, protocol: 1, backend: 'broker', message: '独立执行服务尚未就绪或回收未确认', setupHint: '请检查执行服务状态后重试' };
    try {
      const actual = (await docker(['image', 'inspect', image, '--format', '{{.Id}}'], 3000)).stdout.trim();
      if (!/^sha256:[a-f0-9]{64}$/.test(actual)) throw Error();
      return { available: accepting && !faulted, image, protocol: 1, backend: 'broker', managed: !!managed };
    } catch { return { available: false, image, protocol: 1, backend: 'broker', message: '独立执行服务的 Docker 或执行镜像不可用', setupHint: '请检查执行服务的镜像与隔离运行时配置' }; }
  };
  const server = createServer((req, res) => {
    const json = (code, value) => { res.writeHead(code, { 'content-type': 'application/json', connection: 'close' }); res.end(JSON.stringify(value)); };
    if (!authenticated(req.headers.authorization, token)) { json(401, { error: 'Unauthorized' }); return; }
    if (req.method === 'GET' && req.url === '/v1/status') { void status().then(value => json(200, value)); return; }
    if (req.url?.startsWith('/v2/')) {
      if (!accepting || faulted) { json(503, { error: 'Execution service is unavailable; cleanup must be confirmed before new work' }); return; }
      if (managed?.handle(req, res)) return;
    }
    if (req.method !== 'POST' || req.url !== '/v1/run') { json(404, { error: 'Unknown operation' }); return; }
    if (!accepting || faulted || jobs.size >= capacity) { json(503, { error: faulted ? '执行服务回收失败，已停止接受新任务' : '隔离环境正忙，请稍后重试' }); return; }
    if (req.headers['content-type'] !== 'application/x-ndjson') { json(415, { error: 'Use the execution stream protocol' }); return; }
    const name = `zelos-broker-${randomUUID()}`;
    let child, creating, cleanup, stderr = '', inputCount = 0, started = false;
    // Reserve capacity before awaiting input, Docker or cleanup. A stalled
    // connection cannot exceed capacity or leave an untracked container.
    const finish = error => cleanup ||= (async () => {
      clearTimeout(handshake);
      let confirmed = true;
      if (creating) {
        // A cancel during Docker create must wait for that command; otherwise
        // a container could appear after an earlier rm reported "not found".
        await creating.catch(() => {});
        if (child) { child.stdin.destroy(); child.kill(); child.stdout.unpipe(res); child.stdout.resume(); child.stderr.resume(); }
        let removed = false;
        for (let attempt = 0; attempt < 2; attempt++) {
          try { await docker(['rm', '-f', name]); removed = true; break; }
          catch {
            // Not finding a container is safe only when the daemon responds.
            try { if (!(await docker(['ps', '-aq', '--filter', `name=^/${name}$`])).stdout.trim()) { removed = true; break; } } catch {}
          }
        }
        if (!removed) { confirmed = false; faulted = true; error = Error('执行容器回收未确认，服务已暂停接收新任务'); }
      }
      if (!res.destroyed) {
        if (error) res.write(JSON.stringify({ type: 'error', message: error.message }) + '\n');
        res.addTrailers({ 'zelos-sandbox-cleanup': confirmed ? 'confirmed' : 'failed' });
        res.end();
      }
      if (confirmed) jobs.delete(name);
    })();
    const handshake = setTimeout(() => void finish(Error('执行请求未完整送达')), 10000);
    jobs.set(name, { finish });
    res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', trailer: 'zelos-sandbox-cleanup' }); res.flushHeaders();
    res.on('close', () => { void finish(Error('执行连接已断开')); });
    req.on('error', () => { void finish(Error('执行连接已断开')); });
    void (async () => {
      try {
        for await (const frame of frames(req)) {
          if (cleanup) break;
          if (frame?.type === 'cancel') { await finish(Error('隔离任务已取消')); break; }
          if (!started) {
            const config = validateTransientRequest(frame); started = true; clearTimeout(handshake);
            // Everything that controls Docker is operator-owned. No host data
            // or credentials are mounted; files arrive through the input pipe.
            creating = docker(['create', '--rm', '-i', '--name', name, '--label', `zelos.broker=${namespace}`, ...transientIsolation(config.kind, { ...process.env, ZELOS_SANDBOX_RUNTIME: runtime }),
              '--log-driver', 'none', '--workdir', '/work',
              '--ulimit', 'nofile=256:256', '--tmpfs', '/work:rw,size=96m,uid=1000,gid=1000,mode=0700',
              '--tmpfs', '/tmp:rw,size=192m,uid=1000,gid=1000,mode=1777', '--entrypoint', 'node', image, '/opt/zelos/runner.mjs'], 30000);
            await creating;
            if (cleanup) break;
            child = spawn('docker', ['start', '-a', '-i', name],
              { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
            child.stdout.pipe(res, { end: false });
            child.stderr.on('data', bytes => { stderr = (stderr + bytes.toString()).slice(-2000); });
            child.stdin.on('error', () => { void finish(Error('执行输入连接中断')); });
            child.once('error', () => { void finish(Error('无法启动独立执行容器')); });
            child.once('close', code => { void finish(code === 0 ? undefined : Error(`隔离环境退出（${code}）：${stderr.slice(-300)}`)); });
            child.stdin.write(JSON.stringify(config) + '\n');
          } else {
            // Browser downloads are still authorized by the application. This
            // service has no general URL-fetch or network forwarding endpoint.
            if (frame?.type !== 'fetch-result' || ++inputCount > 80 || typeof frame.id !== 'string' || frame.id.length > 32 ||
                (frame.body !== undefined && (typeof frame.body !== 'string' || frame.body.length > 3 * 1024 * 1024))) throw Error('执行输入消息无效');
            if (!child.stdin.write(JSON.stringify(frame) + '\n')) await new Promise((done, reject) => {
              const fail = () => { clean(); reject(Error('执行输入连接中断')); };
              const clean = () => { child.stdin.off('drain', ready); child.stdin.off('close', fail); };
              const ready = () => { clean(); done(); };
              child.stdin.once('drain', ready); child.stdin.once('close', fail);
            });
          }
        }
        if (!cleanup) await finish(Error('执行输入提前结束'));
      } catch (error) { await finish(error instanceof Error ? error : Error('执行协议无效')); }
    })();
  });
  // Long tasks have no HTTP execution deadline; only the initial frame has a
  // handshake deadline. Cancellation and explicit tool timeouts still apply.
  server.requestTimeout = 0; server.timeout = 0; server.headersTimeout = 10000;
  server.maxConnections = capacity * 4 + (managed ? 96 : 16);
  server.on('clientError', (_error, socket) => socket.destroy());
  try {
    if (process.platform !== 'win32') {
      releaseSocketLease = await lockfile.lock(socketPath, { realpath: false, stale: 10000, update: 2000,
        retries: { retries: 6, factor: 1, minTimeout: 2000, maxTimeout: 2000 }, onCompromised() {
          faulted = true; accepting = false;
          void managed?.close().catch(() => {});
          void Promise.allSettled([...jobs.values()].map(job => job.finish(Error('执行服务失去独占锁'))));
        } });
      const old = await lstat(socketPath).catch(error => { if (error.code !== 'ENOENT') throw error; });
      if (old) {
        if (!old.isSocket() || old.uid !== process.getuid()) throw Error('Refusing to replace an unowned broker socket');
        const alive = await new Promise((done, reject) => {
          const connection = createConnection(socketPath);
          connection.once('connect', () => { connection.destroy(); done(true); });
          connection.once('error', error => ['ECONNREFUSED', 'ENOENT'].includes(error.code) ? done(false) : reject(error));
          connection.setTimeout(2000, () => { connection.destroy(); reject(Error('Existing broker socket did not respond')); });
        });
        if (alive) throw Error('An execution service already owns this socket');
        await unlink(socketPath);
      }
    }
    await new Promise((done, reject) => { server.once('error', reject); server.listen(socketPath, () => { server.off('error', reject); done(); }); });
    if (process.platform !== 'win32') await chmod(socketPath, 0o600);
    // Bind first: another instance using this socket must never remove live
    // jobs. Only this service's stale namespace is reconciled, never app jobs.
    const stale = (await docker(['ps', '-aq', '--filter', `label=zelos.broker=${namespace}`])).stdout.trim().split(/\s+/).filter(Boolean);
    if (stale.length) await docker(['rm', '-f', ...stale]);
    await managed?.start();
    accepting = true;
  } catch (error) { server.closeAllConnections(); await new Promise(done => server.close(done)); await managed?.close().catch(() => {}); await releaseSocketLease?.().catch(() => {}); throw error; }
  return { socketPath, namespace, get active() { return jobs.size; }, close() {
    return stopping ||= (async () => {
      accepting = false; const closed = new Promise(done => server.close(done));
      await Promise.allSettled([...jobs.values()].map(job => job.finish(Error('执行服务正在关闭'))));
      const managedClosed = await managed?.close().then(() => undefined, error => error);
      server.closeAllConnections(); await closed;
      await releaseSocketLease?.().catch(() => {});
      if (managedClosed) throw managedClosed;
    })();
  } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.platform !== 'linux') throw Error('The deployed execution service requires Linux');
  const runtime = process.env.ZELOS_SANDBOX_RUNTIME || 'runsc';
  validateSandboxHost(JSON.parse((await docker(['info', '--format', '{{json .}}'])).stdout), runtime);
  const broker = await startSandboxBroker({ socketPath: process.env.ZELOS_SANDBOX_BROKER_SOCKET, token: process.env.ZELOS_SANDBOX_BROKER_TOKEN,
    image: process.env.SANDBOX_IMAGE, runtime, capacity: Number(process.env.ZELOS_SANDBOX_BROKER_CAPACITY || 2), dataVolume: process.env.ZELOS_EXECUTION_DATA_VOLUME, dataRoot: process.env.ZELOS_EXECUTION_DATA_ROOT });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void broker.close().then(() => process.exit(0)); });
  console.log('Sandbox execution service ready (private socket, no public listener).');
}
