import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const exec = promisify(execFile);
export function offlineArchiveFormat(path) {
  if (path.endsWith('.zip')) return 'zip';
  if (path.endsWith('.tar.gz')) return 'tar.gz';
  throw Error('Offline package output must end in .zip or .tar.gz');
}

export function offlineBundleName(app, stamp = new Date().toISOString().replaceAll(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')) {
  return `zelos-app-offline-${app.version}-${app.platform.replace('/', '-')}-${stamp}.zip`;
}

// Archive the directory's contents so install.cmd is at the extraction root.
// Windows bsdtar includes dotfiles in ZIP; Linux uses the system zip utility.
export async function packOfflineDirectory(directory, output) {
  const archive = resolve(output), format = offlineArchiveFormat(archive);
  const command = format === 'zip' && process.platform !== 'win32' ? 'zip' : 'tar';
  const args = format === 'tar.gz' ? ['-czf', archive, '.']
    : process.platform === 'win32' ? ['-a', '-cf', archive, '.'] : ['-q', '-r', archive, '.'];
  await exec(command, args, { cwd: directory, windowsHide: true });
}

export async function extractOfflineArchive(archive, directory) {
  const format = offlineArchiveFormat(archive);
  await mkdir(directory, { recursive: true });
  if (format === 'zip' && process.platform !== 'win32')
    await exec('unzip', ['-q', resolve(archive), '-d', resolve(directory)], { windowsHide: true });
  else await exec('tar', ['-xf', resolve(archive), '-C', resolve(directory)], { windowsHide: true });
}
