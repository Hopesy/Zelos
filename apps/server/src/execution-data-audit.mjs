// Offline migration check. Open each component without following links and
// inspect metadata only. Callers must stop writers before auditing the volume.
import { open, opendir } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const flags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
const areas = ['workspaces', 'plugins', 'connectors', 'browser-profiles', 'browser-downloads', 'skill-runs'];
export async function auditExecutionData(dataRoot) {
  if (process.platform !== 'linux' || !dataRoot || resolve(dataRoot) !== dataRoot)
    throw Error('Execution data audit requires an absolute Linux volume mount');
  const root = await open(dataRoot, flags), result = { directories: 0, files: 0, bytes: 0 };
  const reject = path => Error(`Unsafe execution data entry: ${JSON.stringify(path)}`);
  async function visit(parent, name, path, depth) {
    if (depth > 128) throw reject(path);
    const location = `/proc/self/fd/${parent.fd}/${name}`;
    let handle;
    try { handle = await open(location, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
    catch { throw reject(path); }
    try {
      const info = await handle.stat();
      if (info.isDirectory()) {
        result.directories++;
        const directory = await opendir(`/proc/self/fd/${handle.fd}`);
        for await (const entry of directory) await visit(handle, entry.name, `${path}/${entry.name}`, depth + 1);
      } else if (info.isFile() && info.nlink === 1) { result.files++; result.bytes += info.size; }
      else throw reject(path);
    } finally { await handle.close(); }
  }
  try {
    const info = await root.stat();
    if (info.uid !== process.getuid() || info.mode & 0o077) throw Error('Execution data root must be owned by the service UID with mode 0700');
    const directory = await opendir(`/proc/self/fd/${root.fd}`);
    for await (const entry of directory) if (areas.includes(entry.name)) await visit(root, entry.name, entry.name, 0);
    return result;
  } finally { await root.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = await auditExecutionData(process.argv[2] || '/execution-data');
  console.log(`Execution data audit passed: ${result.directories} directories, ${result.files} files, ${result.bytes} bytes. No files changed.`);
}
