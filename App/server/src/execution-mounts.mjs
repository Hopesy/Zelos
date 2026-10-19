// Docker volume-subpath resolves symlinks within the volume before pinning the
// mount. Validate under a volume-wide lease, with every overlapping writer
// frozen until Docker has pinned all mounts. A preflight realpath alone races.
import { open, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve, join } from 'node:path';
import lockfile from 'proper-lockfile';
const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;

export function executionMounts({ dataRoot, entries, docker, fault }) {
  if (process.platform !== 'linux' || !dataRoot || resolve(dataRoot) !== dataRoot) throw Error('Managed execution requires an absolute Linux data mount');
  let tail = Promise.resolve(), releaseLease, root, stopped = false;
  const exclusive = operation => {
    const result = tail.then(() => { if (stopped) throw Error('Execution mounts are closed'); return operation(); });
    tail = result.catch(() => {}); return result;
  };
  async function validate(path) {
    let parent = root, owned;
    try {
      for (const part of path.split('/')) {
        if (!part || part === '.' || part === '..') throw Error('Invalid mount component');
        const next = await open(`/proc/self/fd/${parent.fd}/${part}`, directoryFlags);
        await owned?.close(); owned = parent = next;
      }
    } finally { await owned?.close(); }
  }
  return {
    async start() {
      if (await realpath(dataRoot) !== dataRoot) throw Error('Execution data mount must not contain symlinks');
      root = await open(dataRoot, directoryFlags);
      const info = await root.stat();
      if (info.uid !== process.getuid() || info.mode & 0o077) throw Error('Execution data mount must be owned and private');
      // A second socket/namespace cannot independently resume shared writers.
      releaseLease = await lockfile.lock(join(dataRoot, '.zelos-execution'), {
        realpath: false, stale: 10000, update: 2000, retries: 0,
        onCompromised() { stopped = true; fault(); },
      });
    },
    exclusive,
    withMounts(entry, operation) {
      return exclusive(async () => {
        const paused = [];
        try {
          for (const writer of entries.values()) {
            if (writer === entry || !writer.started || !writer.spec.mounts.some(mount => !mount.readOnly &&
              entry.spec.mounts.some(target => target.path === mount.path || target.path.startsWith(mount.path + '/')))) continue;
            if (writer.removing) { await writer.removing; continue; }
            const state = JSON.parse((await docker(['inspect', '--format', '{{json .State}}', writer.name])).stdout);
            if (state.Running && !state.Paused) { await docker(['pause', writer.name]); paused.push(writer); }
          }
          for (const mount of entry.spec.mounts) await validate(mount.path);
          return await operation();
        } finally {
          let failed = false;
          for (const writer of paused.reverse()) {
            try { await docker(['unpause', writer.name]); }
            catch {
              // Concurrent cancellation may have removed it. A daemon failure
              // or a remaining paused container cannot be silently ignored.
              try { if ((await docker(['ps', '-aq', '--filter', `name=^/${writer.name}$`])).stdout.trim()) failed = true; }
              catch { failed = true; }
            }
          }
          if (failed) { stopped = true; fault(); throw Error('Mount writer resume was not confirmed'); }
        }
      });
    },
    async close() { stopped = true; await tail; await releaseLease?.(); releaseLease = undefined; await root?.close(); root = undefined; },
  };
}
