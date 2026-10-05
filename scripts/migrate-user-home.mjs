// Offline upgrade/verification. Retains every original source; never merges databases.
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import runtime from '../server/runtime-home.cjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const options = { legacyServer: join(root, 'server'), legacyDesktop: process.platform === 'win32' ? join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'Zelos') : undefined };
const effective = runtime.loadEnvironment(options);
const migration = runtime.migrateData(effective, options);
const { Config } = await import('../server/dist/config.js'), { Database } = await import('../server/dist/database.js');
const database = new Database(new Config()); await database.onModuleInit();
try {
  const tables = ['users', 'tasks', 'messages', 'files', 'models', 'skills', 'mcp_servers', 'memories', 'workspace_catalog'];
  const counts = {};
  for (const table of tables) counts[table] = Number((await database.one(`SELECT count(*) AS count FROM ${table}`)).count);
  if (migration.source && !migration.completed) {
    const { PGlite } = createRequire(new URL('../server/package.json', import.meta.url))('@electric-sql/pglite');
    const original = new PGlite(join(migration.source, 'postgres'));
    try {
      for (const table of tables) {
        const count = Number((await original.query(`SELECT count(*) AS count FROM ${table}`)).rows[0].count);
        if (count !== counts[table]) throw Error(`迁移核验失败：${table} 记录数不一致`);
      }
      const oldKey = await readFile(join(migration.source, '.encryption-key'));
      const newKey = await readFile(join(effective.dataDir, '.encryption-key'));
      if (!oldKey.equals(newKey)) throw Error('迁移核验失败：加密密钥不一致');
    } finally { await original.close(); }
  }
  console.log(JSON.stringify({ home: effective.home, dataDir: effective.dataDir, sourceRetained: migration.source || null, verified: true, sourceCompared: !!migration.source && !migration.completed, counts }));
} finally { await database.onApplicationShutdown(); }
