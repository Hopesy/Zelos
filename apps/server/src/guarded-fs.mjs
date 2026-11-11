// Linux descriptor-relative access for untrusted execution data. All-mode only;
// local desktop paths and existing deployments retain Node's native behavior.
// Holding each parent fd removes the check-then-open symlink race. O_NOFOLLOW
// applies to every component; regular files with multiple links are rejected.
import * as fs from 'node:fs/promises';
import { constants, createReadStream as nativeReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { resolve, relative, isAbsolute, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
export * from 'node:fs/promises';
const areas = new Set(['workspaces', 'plugins', 'connectors', 'browser-profiles', 'browser-downloads', 'skill-runs']);
const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
const deny = () => Object.assign(Error('文件路径或链接不符合隔离要求'), { code: 'EACCES' });
const pathString = path => path instanceof URL ? fileURLToPath(path) : typeof path === 'string' ? path : undefined;
export function guardedPath(path) {
  if (process.env.ZELOS_SANDBOX_BROKER_MODE !== 'all') return undefined;
  const value = pathString(path); if (value === undefined) return undefined;
  const dataDir = createRequire(import.meta.url)('../runtime-home.cjs').layout().dataDir;
  const absolute = resolve(value), sub = relative(dataDir, absolute);
  if (isAbsolute(sub) || sub === '..' || sub.startsWith('../') || !areas.has(sub.split('/')[0])) return undefined;
  if (process.platform !== 'linux') throw Error('完整执行隔离需要 Linux 文件系统');
  return { dataDir, path: absolute, parts: sub.split('/') };
}
const fdPath = handle => `/proc/self/fd/${handle.fd}`;
async function anchor(scope, count = scope.parts.length - 1, create = false, mode = 0o777) {
  let current = await fs.open(scope.dataDir, directoryFlags);
  try {
    for (const part of scope.parts.slice(0, count)) {
      if (!part || part === '.' || part === '..' || part.includes('\0')) throw deny();
      const path = fdPath(current) + '/' + part;
      if (create) await fs.mkdir(path, { mode }).catch(error => { if (error.code !== 'EEXIST') throw error; });
      const next = await fs.open(path, directoryFlags); await current.close(); current = next;
    }
    return current;
  } catch (error) { await current.close(); throw error; }
}
async function parent(path, callback) {
  const scope = guardedPath(path);
  if (!scope) return callback(path);
  const handle = await anchor(scope);
  try { return await callback(fdPath(handle) + '/' + scope.parts.at(-1)); }
  finally { await handle.close(); }
}
function flagsFor(flags) {
  if (typeof flags === 'number') return flags;
  const c = constants, modes = {
    r: c.O_RDONLY, 'r+': c.O_RDWR, rs: c.O_RDONLY | c.O_SYNC, 'rs+': c.O_RDWR | c.O_SYNC,
    w: c.O_WRONLY | c.O_CREAT | c.O_TRUNC, wx: c.O_WRONLY | c.O_CREAT | c.O_TRUNC | c.O_EXCL,
    'w+': c.O_RDWR | c.O_CREAT | c.O_TRUNC, 'wx+': c.O_RDWR | c.O_CREAT | c.O_TRUNC | c.O_EXCL,
    a: c.O_WRONLY | c.O_CREAT | c.O_APPEND, ax: c.O_WRONLY | c.O_CREAT | c.O_APPEND | c.O_EXCL,
    'a+': c.O_RDWR | c.O_CREAT | c.O_APPEND, 'ax+': c.O_RDWR | c.O_CREAT | c.O_APPEND | c.O_EXCL,
  };
  if (!(flags in modes)) throw Error('Unsupported guarded file mode');
  return modes[flags];
}
export async function open(path, flags = 'r', mode) {
  if (!guardedPath(path)) return fs.open(path, flags, mode);
  return parent(path, async target => {
    const value = flagsFor(flags), truncate = !!(value & constants.O_TRUNC);
    const file = await fs.open(target, (value & ~constants.O_TRUNC) | constants.O_NOFOLLOW | constants.O_NONBLOCK, mode);
    try {
      const info = await file.stat();
      if (!info.isDirectory() && (!info.isFile() || info.nlink !== 1)) throw deny();
      if (truncate) await file.truncate(0);
      return file;
    } catch (error) { await file.close(); throw error; }
  });
}
export async function readFile(path, options) {
  if (!guardedPath(path)) return fs.readFile(path, options);
  const file = await open(path, typeof options === 'object' ? options?.flag || 'r' : 'r');
  try {
    const stat = await file.stat(); if (!stat.isFile() || stat.size > 128 * 1024 * 1024) throw deny();
    return await file.readFile(options);
  } finally { await file.close(); }
}
export async function writeFile(path, data, options) {
  if (!guardedPath(path)) return fs.writeFile(path, data, options);
  const file = await open(path, typeof options === 'object' ? options?.flag || 'w' : 'w', typeof options === 'object' ? options?.mode : undefined);
  try { return await file.writeFile(data, options); } finally { await file.close(); }
}
export async function appendFile(path, data, options) { return writeFile(path, data, { ...(typeof options === 'string' ? { encoding: options } : options), flag: typeof options === 'object' ? options?.flag || 'a' : 'a' }); }
export async function lstat(path, options) { return parent(path, target => fs.lstat(target, options)); }
export async function stat(path, options) {
  if (!guardedPath(path)) return fs.stat(path, options);
  const info = await lstat(path, options); if (info?.isSymbolicLink()) throw deny(); return info;
}
export async function realpath(path, options) {
  if (!guardedPath(path)) return fs.realpath(path, options);
  const file = await open(path); await file.close();
  const absolute = resolve(pathString(path)); return options === 'buffer' || options?.encoding === 'buffer' ? Buffer.from(absolute) : absolute;
}
export async function readdir(path, options) {
  const scope = guardedPath(path); if (!scope) return fs.readdir(path, options);
  if (options?.recursive) {
    if (options.encoding === 'buffer') throw Error('Recursive guarded listing requires string paths');
    const result = [];
    const visit = async current => {
      for (const entry of await readdir(current, { ...options, recursive: false, withFileTypes: true })) {
        const child = join(current, entry.name);
        result.push(options.withFileTypes ? entry : relative(scope.path, child));
        if (entry.isDirectory()) await visit(child);
      }
    };
    await visit(scope.path); return result;
  }
  const directory = await anchor(scope, scope.parts.length);
  try {
    const entries = await fs.readdir(fdPath(directory), options);
    if (options?.withFileTypes) for (const entry of entries) { entry.parentPath = scope.path; }
    return entries;
  } finally { await directory.close(); }
}
export async function mkdir(path, options) {
  const scope = guardedPath(path); if (!scope) return fs.mkdir(path, options);
  const mode = typeof options === 'number' ? options : options?.mode;
  if (options?.recursive) { const directory = await anchor(scope, scope.parts.length, true, mode); await directory.close(); return undefined; }
  return parent(path, target => fs.mkdir(target, options));
}
export async function access(path, mode) {
  if (!guardedPath(path)) return fs.access(path, mode);
  const file = await open(path); try { return await fs.access(fdPath(file), mode); } finally { await file.close(); }
}
export async function chmod(path, mode) {
  if (!guardedPath(path)) return fs.chmod(path, mode);
  const file = await open(path); try { return await file.chmod(mode); } finally { await file.close(); }
}
export async function unlink(path) { return parent(path, target => fs.unlink(target)); }
export async function rmdir(path, options) {
  if (guardedPath(path) && options?.recursive) return rm(path, options);
  return parent(path, target => fs.rmdir(target, options));
}
export async function rename(source, destination) {
  if (!guardedPath(source) && !guardedPath(destination)) return fs.rename(source, destination);
  return parent(source, from => parent(destination, async to => {
    const info = await fs.lstat(from); if (info.isSymbolicLink() || info.isFile() && info.nlink !== 1) throw deny();
    await fs.rename(from, to);
  }));
}
export async function link(source, destination) {
  if (!guardedPath(source) && !guardedPath(destination)) return fs.link(source, destination);
  return parent(source, from => parent(destination, async to => {
    const info = await fs.lstat(from); if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw deny();
    await fs.link(from, to);
  }));
}
export async function copyFile(source, destination, mode = 0) {
  if (!guardedPath(source) && !guardedPath(destination)) return fs.copyFile(source, destination, mode);
  const input = await open(source, 'r'); let output;
  try {
    const a = await input.stat(); if (!a.isFile()) throw deny();
    output = await open(destination, mode & constants.COPYFILE_EXCL ? 'wx' : 'a+');
    const b = await output.stat(); if (a.dev === b.dev && a.ino === b.ino) throw deny();
    await output.truncate(0);
    const bytes = Buffer.alloc(512 * 1024); let position = 0;
    for (;;) {
      const { bytesRead } = await input.read(bytes, 0, bytes.length, position); if (!bytesRead) break;
      let used = 0; while (used < bytesRead) { const { bytesWritten } = await output.write(bytes, used, bytesRead - used, position + used); if (!bytesWritten) throw Error('File copy did not complete'); used += bytesWritten; }
      position += bytesRead;
    }
  } finally { await input.close(); await output?.close(); }
}
export async function rm(path, options) {
  if (!guardedPath(path)) return fs.rm(path, options);
  const remove = async target => {
    const info = await fs.lstat(target);
    if (!info.isDirectory()) return fs.unlink(target);
    if (!options?.recursive) throw Object.assign(Error('Path is a directory'), { code: 'ERR_FS_EISDIR' });
    const directory = await fs.open(target, directoryFlags);
    try { for (const name of await fs.readdir(fdPath(directory))) await remove(fdPath(directory) + '/' + name); }
    finally { await directory.close(); }
    await fs.rmdir(target);
  };
  try { return await parent(path, remove); } catch (error) { if (!(options?.force && error.code === 'ENOENT')) throw error; }
}
export async function cp(source, destination, options = {}) {
  if (!guardedPath(source) && !guardedPath(destination)) return fs.cp(source, destination, options);
  if (options.filter && !await options.filter(source, destination)) return;
  const info = await lstat(source);
  if (info.isSymbolicLink()) throw deny();
  if (info.isDirectory()) {
    if (!options.recursive) throw deny(); await mkdir(destination, { recursive: true });
    for (const name of await readdir(source)) await cp(join(source, name), join(destination, name), options);
  } else {
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(source, destination, options.force === false ? constants.COPYFILE_EXCL : 0);
  }
}
export function createReadStream(path, options = {}) {
  if (!guardedPath(path)) return nativeReadStream(path, options);
  const stream = Readable.from((async function* () {
    const file = await open(path, 'r');
    try {
      const info = await file.stat(); if (!info.isFile()) throw deny();
      let position = options.start || 0, end = options.end ?? Infinity;
      while (position <= end) {
        const chunk = Buffer.alloc(Math.min(options.highWaterMark || 64 * 1024, end - position + 1));
        const { bytesRead } = await file.read(chunk, 0, chunk.length, position); if (!bytesRead) break;
        position += bytesRead; yield chunk.subarray(0, bytesRead);
      }
    } finally { await file.close(); }
  })());
  if (options.encoding) stream.setEncoding(options.encoding);
  return stream;
}
