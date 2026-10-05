import { lstat, readFile } from 'node:fs/promises';
import { dirname, basename, join, relative, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { LocalSnapshots } from './snapshots.js';
export const previewMime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.txt': 'text/plain', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg' };
export type PreviewManifest = { entry: string; root: string; revision: string; resources: { path: string; hash: string; type: string; size: number }[] };
export const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
export function previewPath(raw: string) {
  const value = decodeURIComponent(raw.split('?')[0]!);
  if (value.length > 2048 || /[\\\x00-\x1f:]/.test(value) || value.startsWith('/') || value.split('/').some(part => part.startsWith('.') || part === 'node_modules')) throw Error('预览路径无效');
  return value;
}
/** Capture a coherent static project; every tab serves immutable resources,
 * including CSS/JS-only revisions. The original workspace is never modified. */
export async function capturePreview(entry: string, guard: (path: string) => Promise<string>, snapshots: LocalSnapshots, workspace: string, workspaceRoot: string): Promise<PreviewManifest> {
  previewPath(encodeURIComponent(entry));
  if (!/\.html?$/i.test(entry)) throw Error('请选择 HTML 网站入口');
  const full = await guard(entry), root = dirname(full), resources: PreviewManifest['resources'] = [];
  // Follow the site's dependencies instead of publishing every sibling file
  // from a shared workspace. HTML navigation, CSS/font/image and module edges
  // form one immutable project revision.
  const queue = [encodeURIComponent(basename(full))], visited = new Set<string>();
  while (queue.length) {
    let path = previewPath(queue.shift()!);
    if (visited.has(path)) continue;
    visited.add(path);
    let fullPath = await guard(join(root, path));
    let stat = await lstat(fullPath).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'ENOENT') throw e; return undefined; });
    if (!stat) continue;
    if (stat.isDirectory()) {
      path = path.replace(/\/$/, '') + '/index.html'; fullPath = await guard(join(root, path));
      stat = await lstat(fullPath).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'ENOENT') throw e; return undefined; });
      if (!stat) continue;
    }
    const type = previewMime[extname(path).toLowerCase()];
    if (!type || !stat.isFile() || stat.isSymbolicLink()) continue;
    if (stat.size > 8 * 1024 * 1024) throw Error('网站资源超过预览支持的大小：' + path);
    const bytes = await readFile(fullPath), snapshotPath = relative(workspaceRoot, fullPath).replaceAll('\\', '/');
    resources.push({ path, hash: await snapshots.put(workspace, workspaceRoot, snapshotPath, bytes), type, size: bytes.length });
    if (/html|css|javascript|svg/.test(type)) {
      const source = bytes.toString('utf8'), refs: string[] = [];
      for (const match of source.matchAll(/\b(?:src|href|poster)\s*=\s*(["'])(.*?)\1/gi)) refs.push(match[2]!);
      for (const match of source.matchAll(/\bsrcset\s*=\s*(["'])(.*?)\1/gi)) refs.push(...match[2]!.split(',').map(value => value.trim().split(/\s+/)[0]!));
      for (const match of source.matchAll(/url\(\s*["']?([^\s"')]+)["']?\s*\)|@import\s+["']([^"']+)["']|(?:\bfrom\s*|\bimport\s*\(?\s*|\bnew\s+URL\(\s*)["']([^"']+)["']/g)) refs.push(match[1] || match[2] || match[3]!);
      for (const ref of refs) {
        if (!ref || ref.startsWith('#')) continue;
        try {
          const url = new URL(ref, 'https://preview.invalid/' + path.split('/').map(encodeURIComponent).join('/'));
          if (url.origin !== 'https://preview.invalid') continue;
          previewPath(url.pathname.slice(1)); queue.push(url.pathname.slice(1));
        } catch { /* Not a permitted static resource. */ }
      }
    }
  }
  for (const resource of resources) if (digest(await readFile(await guard(join(root, resource.path)))) !== resource.hash) throw Error('网页文件仍在更新，请稍后重试');
  resources.sort((a,b) => a.path.localeCompare(b.path));
  if (!resources.some(resource => resource.path === basename(full))) throw Error('网站入口不可用');
  return { entry: basename(full), root: relative(workspaceRoot, root).replaceAll('\\', '/'), revision: digest(JSON.stringify(resources)), resources };
}
