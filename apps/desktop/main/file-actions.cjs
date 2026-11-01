const { mkdir, realpath, lstat, copyFile, unlink, rename } = require('node:fs/promises');
const { createReadStream, createWriteStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { Readable, Transform } = require('node:stream');
const { resolve, join, relative, sep, extname } = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const storageLayout = require('../../server/storage-layout.cjs');
const runtimeHome = require('../../server/runtime-home.cjs');
async function fileHash(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}
function cleanName(value) {
  let name = String(value).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').slice(0, 180) || 'file';
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(name)) name = '_' + name;
  return name;
}
async function beneath(root, path) {
  const base = await realpath(root), target = await realpath(path), rel = relative(base, target);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || resolve(base, rel) !== target || (await lstat(path)).isSymbolicLink()) throw new Error('文件位置无效');
  return target;
}
// The renderer supplies only a file ID. Authenticated metadata and bytes come from the selected server.
async function prepareFile({ id, origin, local, dataRoot, localArtifact, fetch: request, signal, progress = () => {} }) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new Error('文件标识无效');
  signal?.throwIfAborted();
  const metaResponse = await request(`${origin}/api/files/${id}/location`, { redirect: 'error', signal });
  if (!metaResponse.ok) throw new Error('文件不可访问，请检查登录状态');
  const meta = await metaResponse.json(), name = cleanName(meta.name);
  if (meta.deviceId && localArtifact) {
    const prepared = await localArtifact(meta);
    if (prepared) return prepared;
  }
  if (!Number.isSafeInteger(meta.size) || meta.size < 0) throw new Error('文件大小无效');
  if (typeof meta.contentHash !== 'string' || !/^[a-f0-9]{64}$/i.test(meta.contentHash)) throw new Error('文件校验失败：缺少有效的内容哈希');
  if (local && typeof meta.workspacePath === 'string' && /^workspaces\/[0-9a-f-]{36}\/[0-9a-f-]{36}\//i.test(meta.workspacePath)) {
    try {
      const [,owner,workspace,...parts] = meta.workspacePath.split('/');
      const root = storageLayout.workspace(runtimeHome.layout({...process.env,ZELOS_HOME:dataRoot}).dataDir,owner,workspace);
      const path = await beneath(root, resolve(root,...parts));
      const stat = await lstat(path);
      if (stat.isFile() && stat.size === meta.size && await fileHash(path) === meta.contentHash) return { path, name, workspace: true };
    } catch { /* Fall back to the exact, immutable artifact version. */ }
  }
  const root = storageLayout.localPath(dataRoot, 'artifacts');
  await mkdir(root, { recursive: true });
  const scope = createHash('sha256').update(origin).digest('hex');
  const folder = join(root, scope, id); await mkdir(folder, { recursive: true }); await beneath(root, folder);
  const path = join(folder, name);
  try {
    await beneath(root, path); const stat = await lstat(path);
    if (stat.isFile() && stat.size === meta.size && await fileHash(path) === meta.contentHash) return { path, name, workspace: false };
    if (!stat.isFile()) throw new Error('下载位置无效');
    await unlink(path);
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const response = await request(`${origin}/api/files/${id}/download`, { redirect: 'error', signal });
  if (!response.ok) throw new Error('下载失败，请重试');
  if (!response.body) throw new Error('下载响应为空');
  const temporary = join(folder, '.' + randomUUID() + '.partial'), digest = createHash('sha256');
  let length = 0, notified = 0;
  progress({ name, received: 0, total: meta.size });
  const meter = new Transform({ transform(chunk, _encoding, callback) {
    length += chunk.length;
    if (length > meta.size) return callback(new Error('文件大小与登记版本不符'));
    digest.update(chunk);
    if (Date.now() - notified > 100 || length === meta.size) { notified = Date.now(); progress({ name, received: length, total: meta.size }); }
    callback(null, chunk);
  } });
  try {
    await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }), { signal });
    if (length !== meta.size || digest.digest('hex') !== meta.contentHash) throw new Error('文件校验失败，请重试');
    signal?.throwIfAborted();
    await beneath(root, folder);
    await rename(temporary, path);
  } finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  return { path, name, workspace: false };
}
async function performFileAction({ action, prepared, win, dialog, shell, downloads }) {
  if (action === 'save') {
    const result = await dialog.showSaveDialog(win, { title: '另存成果', defaultPath: join(downloads, prepared.name) });
    if (result.canceled || !result.filePath) return { ok: false, cancelled: true };
    if (resolve(result.filePath) !== resolve(prepared.path)) await copyFile(prepared.path, result.filePath);
  } else if (action === 'reveal') shell.showItemInFolder(prepared.path);
  else if (action === 'open') {
    // Opening a generated program would execute it. Keep this action to document/media formats.
    if (!/^\.(txt|md|pdf|docx?|xlsx?|pptx?|csv|tsv|png|jpe?g|gif|webp|mp3|wav|ogg|m4a|mp4|webm)$/i.test(extname(prepared.name))) {
      shell.showItemInFolder(prepared.path);
      return { ok: true, revealed: true };
    }
    const error = await shell.openPath(prepared.path);
    if (error) throw new Error('本地打开失败：' + error);
  } else throw new Error('不支持的文件操作');
  return { ok: true };
}
module.exports = { prepareFile, performFileAction, cleanName, beneath, fileHash };
