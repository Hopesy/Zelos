import { readFile, writeFile, readdir, lstat, cp } from './guarded-fs.mjs';
import { createHash } from 'node:crypto';
import { join, relative, isAbsolute, resolve } from 'node:path';
import { createRequire } from 'node:module';
import type { Database } from './database.js';
const runtime = createRequire(import.meta.url)('../runtime-home.cjs');
const storage = createRequire(import.meta.url)('../storage-layout.cjs');

// Only relocate file metadata; message text and user-authored documents stay byte-for-byte intact.
export async function finishDataMigration(db: Database) {
  const marker = storage.localPath(db.config.home, 'migration');
  const record = runtime.json(marker, null);
  if (!record?.source || (record.completed && record.snapshotsRebased) || resolve(record.target) !== db.config.dataDir) return;
  const replacePath = (value: string) => {
    if (!isAbsolute(value)) return value;
    const path = relative(resolve(record.source), resolve(value));
    return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith('..\\') && !path.startsWith('../')) ? join(db.config.dataDir, path) : value;
  };
  await db.transaction(async tx => {
    for (const [table, column] of [['files', 'path'], ['artifact_shares', 'path'], ['tasks', 'session_path']] as const) {
      const rows = await tx.query(`SELECT id,${column} AS path FROM ${table} WHERE ${column} IS NOT NULL`);
      for (const row of rows.rows) {
        const path = replacePath(row.path);
        if (path !== row.path) await tx.query(`UPDATE ${table} SET ${column}=$2 WHERE id=$1`, [row.id, path]);
      }
    }
  });
  // Pi transcript headers contain cwd and parent session references. Never rewrite message payloads.
  const walk = async (directory: string) => {
    for (const entry of await readdir(directory, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return []; throw e; })) {
      const path = join(directory, entry.name);
      if ((await lstat(path)).isSymbolicLink()) throw Error('迁移会话目录不支持符号链接');
      if (entry.isDirectory()) await walk(path);
      else if (entry.name.endsWith('.jsonl')) {
        const before = await readFile(path, 'utf8'); let changed = false;
        const lines = before.split('\n').map(line => {
          if (!line.trim()) return line;
          let item; try { item = JSON.parse(line); } catch { return line; }
          if (item.type !== 'session') return line;
          let updated = false;
          for (const key of ['cwd', 'parentSession']) if (typeof item[key] === 'string') { const next = replacePath(item[key]); if (next !== item[key]) { item[key] = next; updated = true; } }
          changed ||= updated; return updated ? JSON.stringify(item) : line;
        });
        if (changed) await writeFile(path, lines.join('\n'));
      }
    }
  };
  await walk(join(db.config.dataDir, 'runtime'));
  // Historical cloud previews are keyed by workspace + absolute root. Preserve those snapshots too.
  const tasks = await db.rows("SELECT DISTINCT t.id,t.owner_id,t.workspace_id FROM tasks t LEFT JOIN workspace_catalog w ON w.id=t.workspace_id WHERE w.execution_target IS DISTINCT FROM 'desktop'");
  const key = (id: string, root: string) => createHash('sha256').update(JSON.stringify([id, process.platform === 'win32' ? root.toLowerCase() : root])).digest('hex');
  for (const task of tasks) {
    const id = task.workspace_id || task.id;
    const fromRoot = resolve(record.source, 'workspaces', task.owner_id, id), toRoot = resolve(db.config.dataDir, 'workspaces', task.owner_id, id);
    const base = join(db.config.dataDir, 'project-preview-cache', 'artifact-snapshots');
    const from = join(base, key(id, fromRoot)), to = join(base, key(id, toRoot));
    const info = await lstat(from).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; });
    if (info?.isSymbolicLink()) throw Error('历史预览快照目录不能使用符号链接');
    if (info?.isDirectory() && from !== to) await cp(from, to, { recursive: true, force: false, errorOnExist: false });
  }
  runtime.atomicJson(marker, { ...record, completed: true, snapshotsRebased: true, completedAt: new Date().toISOString() });
}
