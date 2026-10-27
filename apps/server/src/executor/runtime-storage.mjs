import { createHash } from 'node:crypto';
import { lstat, mkdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

// Portable tool references are not project folders. On desktop their bytes live
// in executor state. Exact existing legacy paths remain readable in place.
export const runtimePrefix = '.zelos/runtime';
export function runtimeRoot(stateDir, projectRoot) {
  const root = resolve(projectRoot);
  const key = createHash('sha256').update(process.platform === 'win32' ? root.toLowerCase() : root).digest('hex');
  return join(stateDir, 'projects', key);
}
function inside(root, target) {
  const rel = relative(root, target);
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}
export function runtimeRelative(stateDir, projectRoot, target) {
  const root = runtimeRoot(stateDir, projectRoot);
  return inside(root, target) ? [runtimePrefix, relative(root, target).split(sep).join('/')].filter(Boolean).join('/') : relative(projectRoot, target).split(sep).join('/');
}
export async function privateRuntimePath(stateDir, projectRoot, suffix, write = false) {
  if (suffix.split(/[\\/]/).some(part => part === '..' || part === '.' || /[:\x00-\x1f]/.test(part) || process.platform === 'win32' && (/[. ]$/.test(part) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)))) throw Error('运行文件路径无效');
  const root = runtimeRoot(stateDir, projectRoot), target = resolve(root, suffix);
  if (!inside(root, target)) throw Error('运行文件超出当前项目');
  try { if ((await realpath(stateDir)).toLowerCase() !== resolve(stateDir).toLowerCase()) throw Error('运行目录位置已变化'); }
  catch(error) { if(error.code!=='ENOENT')throw error; }
  // Check every existing component, including the state root, before creation.
  let current = resolve(stateDir);
  for (const part of ['', ...relative(current, target).split(sep)].filter((part, index) => index === 0 || part)) {
    current = part ? join(current, part) : current;
    try { if ((await lstat(current)).isSymbolicLink()) throw Error('运行文件不能使用符号链接'); }
    catch (error) { if (error.code !== 'ENOENT' || !write) throw error; }
  }
  if (write) await mkdir(root, { recursive: true });
  if ((await realpath(root)).toLowerCase() !== resolve(root).toLowerCase()) throw Error('运行目录位置已变化');
  return target;
}
export async function resolveRuntimePath(stateDir, projectRoot, target, write = false) {
  const privateRoot = runtimeRoot(stateDir, projectRoot);
  if (inside(privateRoot, target)) return privateRuntimePath(stateDir, projectRoot, relative(privateRoot, target), write);
  let logical = relative(projectRoot, target).split(sep).join('/');
  if(logical==='output/mcp'||logical.startsWith('output/mcp/')){
    try{await lstat(target);return undefined;}catch(error){if(error.code!=='ENOENT')throw error;}
    logical=runtimePrefix+'/mcp'+logical.slice('output/mcp'.length);
  }
  if (logical !== runtimePrefix && !logical.startsWith(runtimePrefix + '/')) return undefined;
  let legacy=projectRoot;
  for(const segment of logical.split('/')){
    legacy=join(legacy,segment);
    try{if((await lstat(legacy)).isSymbolicLink())throw Error('运行文件不能使用符号链接');}
    catch(error){if(error.code!=='ENOENT')throw error;break;}
  }
  // Never relocate historical task snapshots implicitly.
  try { await lstat(target); return undefined; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return privateRuntimePath(stateDir, projectRoot, logical.slice(runtimePrefix.length + 1), write);
}
