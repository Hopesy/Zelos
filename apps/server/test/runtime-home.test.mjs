import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import runtime from '../runtime-home.cjs';
import resources from '../local-resources.cjs';
import lockfile from 'proper-lockfile';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'zelos-home-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const home = join(root, 'home'); await mkdir(home);
  return { root, home, env: { ZELOS_HOME: home } };
}
test('runtime home is independent of cwd, honors env > env file > settings and isolates explicit profiles', async t => {
  const f = await fixture(t), legacy = join(f.root, 'server'); await mkdir(legacy);
  await writeFile(join(legacy, '.env'), 'AGENT_API_KEY=must-not-import');
  runtime.initializeHome({ env: f.env, legacyServer: legacy });
  assert.equal(await stat(join(f.home, '.env')).catch(() => null), null);
  runtime.writeSettings(f.home, current => ({ ...current, server: { port: 3010, dataDir: 'records', host: '127.0.0.2' } }));
  await writeFile(join(f.home, '.env'), 'PORT=3020\nALLOW_REGISTRATION=true\nZELOS_HOME=C:/invalid');
  f.env.PORT = '3030';
  const effective = runtime.loadEnvironment({ env: f.env });
  assert.equal(f.env.PORT, '3030'); assert.equal(f.env.HOST, '127.0.0.2'); assert.equal(f.env.ALLOW_REGISTRATION, 'true');
  assert.equal(effective.dataDir, join(f.home, 'records')); assert.equal(effective.home, f.home); assert.equal(f.env.AGENT_API_KEY, undefined);
  assert.match(effective.origins.HOST, /settings.json/);
  runtime.writeSettings(f.home, current => ({ ...current, desktop: { window: { width: 1200 } } }));
  assert.equal(runtime.readSettings(f.home).server.port, 3010);
  await writeFile(join(f.home, 'settings.json'), '{bad');
  assert.match(runtime.describeHome(f.home).errors[0], /配置文件无法解析/);
});
test('migration copies old data and key without mutating source, resumes safely, and refuses an active source', async t => {
  const f = await fixture(t), source = join(f.root, 'old'); await mkdir(join(source, 'postgres'), { recursive: true });
  await writeFile(join(source, '.encryption-key'), 'existing-key'); await writeFile(join(source, 'postgres', 'fixture'), 'old-data');
  f.env.ZELOS_MIGRATE_FROM = source; const paths = runtime.initializeHome({ env: f.env });
  const unlock = await lockfile.lock(source, { lockfilePath: join(source, '.zelos.lock') });
  assert.throws(() => runtime.migrateData(paths, { env: f.env }), /lock/i); await unlock();
  const record = runtime.migrateData(paths, { env: f.env });
  assert.equal(record.originalRetained, true); assert.equal(await readFile(join(source, '.encryption-key'), 'utf8'), 'existing-key');
  assert.equal(await readFile(join(paths.dataDir, '.encryption-key'), 'utf8'), 'existing-key');
  await writeFile(join(paths.dataDir, 'postgres', 'fixture'), 'new-data'); runtime.migrateData(paths, { env: f.env });
  assert.equal(await readFile(join(paths.dataDir, 'postgres', 'fixture'), 'utf8'), 'new-data');
});
test('two legacy databases require an explicit source and never create a merged destination', async t => {
  const f = await fixture(t), legacyServer = join(f.root, 'server'), legacyDesktop = join(f.root, 'desktop');
  for (const directory of [legacyServer, legacyDesktop]) { await mkdir(join(directory, 'data', 'postgres'), { recursive: true }); }
  const paths = runtime.initializeHome({ env: f.env });
  assert.throws(() => runtime.migrateData(paths, { env: {}, legacyServer, legacyDesktop }), /多份旧数据/);
  assert.equal(await stat(join(paths.dataDir,'postgres')).catch(() => null), null);
});
test('local discovery imports skill assets and parses Codex/Claude MCP without returning credentials or executing scripts', async t => {
  const f = await fixture(t), personal = join(f.root, 'personal');
  const skill = join(personal, '.claude', 'skills', 'test-skill'); await mkdir(join(skill, 'scripts'), { recursive: true });
  await writeFile(join(skill, 'SKILL.md'), '---\nname: test-skill\ndescription: Test local import\n---\nTest body');
  await writeFile(join(skill, 'scripts', 'demo.py'), 'raise Exception("DO NOT RUN")');
  await mkdir(join(personal, '.codex'), { recursive: true });
  await writeFile(join(personal, '.codex', 'config.toml'), '[mcp_servers.test]\ncommand="node"\nargs=["server.js"]\n[mcp_servers.test.env]\nAPI_KEY="do-not-export-key"');
  await writeFile(join(personal, '.claude.json'), JSON.stringify({ oauthToken: 'do-not-export-login', mcpServers: { remote: { type: 'http', url: 'https://example.test/mcp', headers: { Authorization: 'do-not-export-bearer' } } } }));
  const service = resources.createLocalResources({ home: f.home, userHome: personal });
  const listed = await service.list(); assert.equal(listed.errors.length, 0); assert.equal(listed.items.length, 3);
  const exported = await Promise.all(listed.items.map(item => service.prepare(item.id)));
  assert.ok(!JSON.stringify([listed, exported]).includes('do-not-export'));
  assert.equal(exported.find(item => item.kind === 'skill').files.length, 2);
  assert.deepEqual(exported.find(item => item.name === 'test').connection.env, { API_KEY: '' });
  assert.deepEqual(exported.find(item => item.name === 'remote').connection.headers, { Authorization: '' });
  await assert.rejects(service.prepare('../../auth.json'), /重新扫描|刷新/);
  await writeFile(join(skill, 'scripts', 'huge'), Buffer.alloc(4 * 1024 * 1024));
  await assert.rejects(service.prepare(listed.items.find(item => item.kind === 'skill').id), /4 MiB/);
});
