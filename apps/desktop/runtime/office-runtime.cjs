const storage = require('../../server/storage-layout.cjs');
const { mkdir, mkdtemp, open, rename, rm, stat, readdir } = require('node:fs/promises');
const { join, resolve, relative, sep } = require('node:path');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const manifest = require('./office-runtime.json');

function createOfficeRuntime(dataRoot) {
  const root = storage.localPath(dataRoot, 'office'), directory = join(root, manifest.version);
  let state = { phase: 'idle', received: 0, total: manifest.bytes }, controller, pending;
  async function status() {
    const managed = await stat(join(directory, 'program', 'soffice.com')).then(s => s.isFile()).catch(() => false);
    const system = !managed && await stat(join(process.env.ProgramFiles || 'C:/Program Files', 'LibreOffice/program/soffice.com')).then(s => s.isFile()).catch(() => false);
    return { ...state, ready: managed || system, version: managed ? manifest.version : system ? '系统安装版' : manifest.version, downloadBytes: manifest.bytes };
  }
  function checked(path) {
    const rel = relative(root, resolve(path));
    if (!rel || rel === '..' || rel.startsWith('..' + sep) || resolve(root, rel) !== resolve(path)) throw Error('Invalid engine staging path');
    return resolve(path);
  }
  async function clean(path) {
    await rm(checked(path), { recursive: true, force: true });
  }
  async function install() {
    if (pending) return pending;
    pending = (async () => {
      if ((await status()).ready) return status();
      if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('自动安装文档引擎目前支持 Windows x64');
      controller = new AbortController(); const signal = controller.signal;
      await mkdir(root, { recursive: true });
      const temp = await mkdtemp(join(root, 'download-')), installer = join(temp, 'engine.msi');
      try {
        let downloaded = false, failure;
        for (const url of [manifest.url, ...manifest.mirrors]) {
          signal.throwIfAborted();
          state = { phase: 'downloading', received: 0, total: manifest.bytes };
          let handle;
          try {
            const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(20 * 60_000)]) });
            if (!response.ok || new URL(response.url).protocol !== 'https:' || !response.body) throw Error('文档引擎下载失败：' + response.status);
            const digest = createHash('sha256'); handle = await open(installer, 'w', 0o600);
            for await (const chunk of response.body) {
              signal.throwIfAborted(); state.received += chunk.length;
              if (state.received > manifest.bytes) throw Error('文档引擎下载大小不匹配');
              digest.update(chunk); await handle.writeFile(chunk);
            }
            await handle.close(); handle = undefined;
            state.phase = 'verifying';
            if (state.received !== manifest.bytes || digest.digest('hex') !== manifest.sha256) throw Error('文档引擎 SHA-256 校验失败');
            downloaded = true; break;
          } catch (error) { failure = error; signal.throwIfAborted(); }
          finally { await handle?.close(); }
        }
        if (!downloaded) throw failure || Error('无法下载文档引擎');
        signal.throwIfAborted(); state.phase = 'extracting';
        const output = join(temp, 'extracted'); await mkdir(output);
        // Administrative extraction only: do not register an application, change
        // file associations or invoke a machine-wide /i installation.
        await new Promise((done, reject) => {
          const child = spawn(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'msiexec.exe'), ['/a', installer, '/qn', 'TARGETDIR=' + output], { windowsHide: true, stdio: 'ignore' });
          child.once('error', reject);
          child.once('exit', code => code === 0 ? done() : reject(Error('文档引擎解压失败（Windows Installer ' + code + '）')));
        });
        signal.throwIfAborted();
        const candidates = [output, ...(await readdir(output, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => join(output, e.name))];
        let extracted;
        for (const path of candidates) if (await stat(join(path, 'program', 'soffice.com')).then(s => s.isFile()).catch(() => false)) { extracted = path; break; }
        if (!extracted) throw Error('下载的文档引擎缺少运行文件');
        if (await stat(directory).catch(() => false)) await rename(checked(directory), checked(directory + '.incomplete-' + Date.now()));
        await rename(checked(extracted), checked(directory));
        state = { phase: 'ready', received: manifest.bytes, total: manifest.bytes };
        return status();
      } catch (error) {
        state = { ...state, phase: signal.aborted ? 'cancelled' : 'failed', error: signal.aborted ? '下载已取消' : error.message };
        throw Error(state.error);
      } finally { await clean(temp); }
    })();
    try { return await pending; } finally { pending = undefined; controller = undefined; }
  }
  function cancel() {
    if (state.phase === 'extracting') return { cancelled: false, message: '正在完成文档引擎解压，请稍候' };
    controller?.abort(); return { cancelled: true };
  }
  async function stop() { controller?.abort(); await pending?.catch(() => {}); }
  return { directory, status, install, cancel, stop };
}
module.exports = { createOfficeRuntime, manifest };
