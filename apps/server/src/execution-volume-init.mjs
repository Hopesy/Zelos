// Explicit, one-shot deployment step. Never recurse into user data or remove
// files. The broker still validates ownership, leases and the actual volume.
import { lstat, realpath, chmod, chown } from 'node:fs/promises';
if (process.platform !== 'linux' || process.getuid() !== 0) throw Error('Volume initialization requires the Linux initialization container');
const roots = ['/execution-data', '/execution-ipc'];
for (const path of roots) {
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink() || await realpath(path) !== path || ![0, 1000].includes(info.uid))
    throw Error('Refusing to initialize an unexpected execution volume root');
}
for (const path of roots) { await chown(path, 1000, 1000); await chmod(path, 0o700); }
console.log('Execution volume roots initialized. Existing files were not modified.');
