const { mkdir, realpath, lstat, readFile, writeFile, copyFile, unlink } = require('node:fs/promises');
const { resolve, join, relative, sep, extname } = require('node:path');
const { createHash } = require('node:crypto');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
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
async function prepareFile({ id, origin, local, dataRoot, localArtifact, fetch: request }) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new Error('文件标识无效');
  const metaResponse = await request(`${origin}/api/files/${id}/location`, { redirect: 'error' });
  if (!metaResponse.ok) throw new Error('文件不可访问，请检查登录状态');
  const meta = await metaResponse.json(), name = cleanName(meta.name);
  if (meta.deviceId && localArtifact) {
    const prepared = await localArtifact(meta);
    if (prepared) return prepared;
  }
  if (!Number.isInteger(meta.size) || meta.size < 0 || meta.size > 20 * 1024 * 1024) throw new Error('文件大小无效');
  if (local && typeof meta.workspacePath === 'string' && /^workspaces\/[0-9a-f-]{36}\/[0-9a-f-]{36}\//i.test(meta.workspacePath)) {
    try {
      const root = join(dataRoot, 'data', 'workspaces');
      const path = await beneath(root, resolve(dataRoot, 'data', meta.workspacePath));
      const stat = await lstat(path);
      if (stat.isFile() && stat.size === meta.size && hash(await readFile(path)) === meta.contentHash) return { path, name, workspace: true };
    } catch { /* Fall back to the exact, immutable artifact version. */ }
  }
  const root = join(dataRoot, 'artifacts');
  await mkdir(root, { recursive: true });
  const folder = join(root, id); await mkdir(folder, { recursive: true }); await beneath(root, folder);
  const path = join(folder, name);
  try {
    await beneath(root, path); const stat = await lstat(path);
    if (stat.isFile() && stat.size === meta.size && meta.contentHash && hash(await readFile(path)) === meta.contentHash) return { path, name, workspace: false };
    if (!stat.isFile()) throw new Error('下载位置无效');
    await unlink(path);
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const response = await request(`${origin}/api/files/${id}/download`, { redirect: 'error' });
  if (!response.ok) throw new Error('下载失败，请重试');
  const chunks = []; let length = 0;
  for await (const chunk of response.body) { length += chunk.length; if (length > 20 * 1024 * 1024) throw new Error('文件超过下载上限'); chunks.push(Buffer.from(chunk)); }
  const bytes = Buffer.concat(chunks);
  if (bytes.length !== meta.size || (meta.contentHash && hash(bytes) !== meta.contentHash)) throw new Error('文件校验失败，请重试');
  await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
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
module.exports = { prepareFile, performFileAction, cleanName, beneath };
