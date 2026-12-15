// Shared by the source launcher, packaged desktop and backend. No UI or DB imports.
const fs = require('node:fs');
const { join, resolve, relative, isAbsolute, dirname } = require('node:path');
const { homedir } = require('node:os');
const { parseEnv } = require('node:util');
const { randomUUID, createHash } = require('node:crypto');
const storage = require('./storage-layout.cjs');

const defaultHome = () => join(homedir(), '.zelos');
function layout(env = process.env) {
  const home = resolve(env.ZELOS_HOME || env.ZELOS_USER_DATA || defaultHome());
  storage.assertHomeAvailable(home);
  return { home, settingsFile: join(home, 'settings.json'), envFile: resolve(env.DOTENV_CONFIG_PATH || join(home, '.env')),
    dataDir: resolve(env.DATA_DIR || (storage.unified(home) ? home : join(home, 'data'))), logsDir: join(home, 'logs'), skillsDir: join(home, 'skills'), pluginsDir: join(home, 'plugins'),
    source: env.ZELOS_HOME ? 'ZELOS_HOME' : env.ZELOS_USER_DATA ? 'ZELOS_USER_DATA（兼容）' : '用户主目录默认值' };
}
function json(path, fallback) {
  if (!fs.existsSync(path)) return fallback;
  try { return JSON.parse(fs.readFileSync(path, 'utf8').replace(/^\uFEFF/, '')); }
  catch { throw Error(`配置文件无法解析：${path}。请修正 JSON 后重新加载。`); }
}
function readSettings(home) {
  const value = json(join(home, 'settings.json'), { version: 1, desktop: {}, server: {} });
  if (!value || Array.isArray(value) || typeof value !== 'object' || (value.version !== undefined && value.version !== 1)) throw Error('settings.json 的配置版本或格式不受支持');
  for (const key of ['desktop', 'server']) if (value[key] !== undefined && (!value[key] || Array.isArray(value[key]) || typeof value[key] !== 'object')) throw Error(`settings.json 中 ${key} 必须为对象`);
  const server = value.server || {};
  for (const key of ['dataDir', 'host', 'webOrigins']) if (server[key] !== undefined && typeof server[key] !== 'string') throw Error(`settings.json 中 server.${key} 必须为文本`);
  if (server.port !== undefined && (!Number.isInteger(server.port) || server.port < 0 || server.port > 65535)) throw Error('settings.json 中 server.port 必须为 0–65535 的整数');
  if (server.allowRegistration !== undefined && typeof server.allowRegistration !== 'boolean') throw Error('settings.json 中 server.allowRegistration 必须为布尔值');
  if (value.desktop?.serverUrl !== undefined && typeof value.desktop.serverUrl !== 'string') throw Error('settings.json 中 desktop.serverUrl 必须为文本');
  return value;
}
function atomicJson(path, value) {
  fs.mkdirSync(dirname(path), { recursive: true });
  const temporary = path + '.' + randomUUID() + '.tmp';
  try { fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); fs.renameSync(temporary, path); }
  finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}
function writeSettings(home, update) {
  const path = join(home, 'settings.json'), current = readSettings(home);
  if (fs.existsSync(path)) {
    const backups = storage.localPath(home, 'settingsBackups'); fs.mkdirSync(backups, { recursive: true });
    fs.copyFileSync(path, join(backups, Date.now() + '-' + randomUUID() + '.json'));
    const entries = fs.readdirSync(backups).filter(name => /^\d+-[a-f0-9-]+\.json$/.test(name)).sort();
    for (const name of entries.slice(0, -10)) fs.unlinkSync(join(backups, name));
  }
  const value = update(current); atomicJson(path, value); return value;
}
function beneath(root, path) { const r = relative(resolve(root), resolve(path)); return r === '' || (!isAbsolute(r) && r !== '..' && !r.startsWith('..\\') && !r.startsWith('../')); }
function copyTree(source, target) {
  if (beneath(source, target) || beneath(target, source)) throw Error('迁移源和目标目录不能相互包含');
  const walk = (from, to) => {
    const info = fs.lstatSync(from);
    if (info.isSymbolicLink()) throw Error(`迁移遇到符号链接，请先处理：${from}`);
    if (info.isDirectory()) {
      fs.mkdirSync(to, { recursive: true });
      for (const name of fs.readdirSync(from)) if (name !== '.zelos.lock') walk(join(from, name), join(to, name));
    } else if (info.isFile()) {
      fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
      const after = fs.statSync(from);
      if (after.size !== info.size || after.mtimeMs !== info.mtimeMs || fs.statSync(to).size !== info.size) throw Error('迁移期间源文件发生变化，请关闭旧服务后重试');
    } else throw Error(`迁移遇到不支持的文件类型：${from}`);
  };
  walk(source, target);
}
function initializeHome({ env = process.env, legacyServer, legacyDesktop } = {}) {
  let paths = layout(env); const explicit = !!(env.ZELOS_HOME || env.ZELOS_USER_DATA);
  const fresh = !fs.existsSync(paths.home) || fs.readdirSync(paths.home).length === 0;
  fs.mkdirSync(paths.home, { recursive: true });
  const legacyData = !explicit && [legacyServer, legacyDesktop].filter(Boolean).some(root => fs.existsSync(join(root, 'data', 'postgres')));
  if (fresh && !env.ZELOS_MIGRATE_FROM && !legacyData) {
    atomicJson(join(paths.home, 'state', 'layout.json'), { version: storage.VERSION, scope: storage.scope(env), createdAt: new Date().toISOString() });
    paths = layout(env);
  }
  for (const directory of ['skills', 'plugins', 'cache', 'logs', 'state']) fs.mkdirSync(join(paths.home, directory), { recursive: true });
  const marker = storage.localPath(paths.home, 'migration');
  let migration = json(marker, { version: 1, completed: false, sources: [] });
  const legacy = !explicit ? legacyDesktop : undefined;
  if (!fs.existsSync(paths.settingsFile)) {
    const desktop = legacy && !migration.desktopCopied ? json(join(legacy, 'desktop.json'), {}) : !migration.settingsCreated ? json(join(paths.home, 'desktop.json'), {}) : {};
    atomicJson(paths.settingsFile, { version: 1, desktop, server: {} });
    migration.settingsCreated = true; atomicJson(marker, migration);
  }
  if (legacy && resolve(legacy) !== paths.home && !migration.desktopCopied) {
    // Preserve the originals. Chromium keeps its own profile separately from user configuration.
    for (const name of ['executor.json', 'executor', 'office-engine']) {
      const from = join(legacy, name), to = join(paths.home, name);
      if (fs.existsSync(from) && !fs.existsSync(to)) {
        if (fs.statSync(from).isDirectory()) copyTree(from, to); else fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
      }
    }
    migration.desktopCopied = true; migration.desktopSource = legacy; atomicJson(marker, migration);
  }
  if (!explicit && !migration.envSource && legacyServer && !fs.existsSync(paths.envFile) && fs.existsSync(join(legacyServer, '.env'))) {
    fs.copyFileSync(join(legacyServer, '.env'), paths.envFile, fs.constants.COPYFILE_EXCL);
    migration.envSource = join(legacyServer, '.env'); atomicJson(marker, migration);
  }
  return paths;
}
function loadEnvironment({ env = process.env, legacyServer, legacyDesktop, initialize = true } = {}) {
  const initial = initialize ? initializeHome({ env, legacyServer, legacyDesktop }) : layout(env);
  const origins = env.ZELOS_CONFIG_SOURCES ? JSON.parse(env.ZELOS_CONFIG_SOURCES) : {};
  const settings = readSettings(initial.home);
  const fromFile = fs.existsSync(initial.envFile) ? parseEnv(fs.readFileSync(initial.envFile, 'utf8')) : {};
  // Startup path selection cannot be changed from inside an environment file.
  for (const [key, value] of Object.entries(fromFile)) if (!['ZELOS_HOME', 'ZELOS_USER_DATA', 'DOTENV_CONFIG_PATH'].includes(key) && env[key] === undefined) { env[key] = key === 'DATA_DIR' && value ? resolve(dirname(initial.envFile), value) : value; origins[key] = initial.envFile; }
  const map = { dataDir: 'DATA_DIR', host: 'HOST', port: 'PORT', webOrigins: 'WEB_ORIGINS', allowRegistration: 'ALLOW_REGISTRATION' };
  for (const [key, variable] of Object.entries(map)) if (env[variable] === undefined && settings.server?.[key] !== undefined) {
    env[variable] = key === 'dataDir' ? resolve(initial.home, settings.server[key]) : String(settings.server[key]); origins[variable] = initial.settingsFile + '#server.' + key;
  }
  const paths = layout(env);
  if (env.DATA_DIR === undefined) { env.DATA_DIR = paths.dataDir; origins.DATA_DIR = '运行目录默认值'; }
  env.ZELOS_RESOLVED_HOME = paths.home;
  env.ZELOS_CONFIG_SOURCES = JSON.stringify(origins);
  return { ...paths, settings, origins, loadedAt: new Date().toISOString() };
}
function migrateData({ home, dataDir }, { env = process.env, legacyServer, legacyDesktop } = {}) {
  const marker = storage.localPath(home, 'migration'), previous = json(marker, { version: 1, sources: [] });
  if (fs.existsSync(join(dataDir, 'postgres')) || fs.existsSync(join(dataDir, '.encryption-key'))) return previous;
  if ((dataDir !== join(home, 'data') && dataDir !== home) || env.DATABASE_URL) return previous;
  const candidates = env.ZELOS_MIGRATE_FROM ? [resolve(env.ZELOS_MIGRATE_FROM)] : (env.ZELOS_HOME || env.ZELOS_USER_DATA) ? [] : [legacyServer && join(legacyServer, 'data'), legacyDesktop && join(legacyDesktop, 'data')].filter(Boolean);
  const sources = [...new Set(candidates.map(p => resolve(p)))].filter(p => p !== dataDir && (fs.existsSync(join(p, 'postgres')) || fs.existsSync(join(p, '.encryption-key'))));
  if (env.ZELOS_MIGRATE_FROM && !sources.length) throw Error('ZELOS_MIGRATE_FROM 未指向已有 Zelos 数据目录');
  if (sources.length > 1) throw Error('发现多份旧数据，未合并或覆盖。请通过 ZELOS_MIGRATE_FROM 指定要沿用的数据目录：' + sources.join('；'));
  if (!sources.length) return previous;
  const source = sources[0];
  const lockfile = require('proper-lockfile');
  const release = lockfile.lockSync(source, { lockfilePath: join(source, '.zelos.lock'), stale: 30000, retries: 0 });
  try {
    const staging = join(home, 'backups', 'migration-' + randomUUID());
    copyTree(source, staging);
    if (fs.existsSync(dataDir)) {
      if (fs.readdirSync(dataDir).length) throw Error('目标数据目录非空，迁移已停止，旧数据和迁移副本均已保留');
      fs.rmdirSync(dataDir);
    }
    const record = { ...previous, version: 1, source, target: dataDir, copiedAt: new Date().toISOString(), completed: false, originalRetained: true };
    // Persist intent before promotion so a crash can never lose path relocation metadata.
    atomicJson(marker, record);
    fs.renameSync(staging, dataDir);
    return record;
  } finally { release(); }
}
function settingsFingerprint(home) { return createHash('sha256').update(JSON.stringify(readSettings(home))).digest('hex'); }
function startupFingerprint(home) {
  const settings = readSettings(home), envFile = layout({ ...process.env, ZELOS_HOME: home }).envFile;
  return createHash('sha256').update(JSON.stringify({ server: settings.server || {}, serverUrl: settings.desktop?.serverUrl || '' }))
    .update(fs.existsSync(envFile) ? fs.readFileSync(envFile) : '').digest('hex');
}
function describeHome(home) {
  const paths = layout({ ...process.env, ZELOS_HOME: home });
  const errors = []; let settings;
  try { settings = readSettings(home); } catch (error) { errors.push(error.message); }
  let migration; try { migration = json(storage.localPath(home, 'migration'), null); } catch (error) { errors.push(error.message); }
  return { home, settingsFile: paths.settingsFile, envFile: paths.envFile, logsDir: paths.logsDir, skillsDir: paths.skillsDir, pluginsDir: paths.pluginsDir, errors, migration,
    server: Object.fromEntries(Object.entries(settings?.server || {}).filter(([key]) => ['dataDir', 'host', 'port', 'webOrigins', 'allowRegistration'].includes(key))), desktop: { serverUrl: settings?.desktop?.serverUrl || '' } };
}
// Shared by the desktop selector, session handoff and CLI. Plain HTTP requires
// a local endpoint, private LAN address or explicitly selected service name.
function allowsServerUrl(url) {
  if (url.href !== url.origin + '/') return false;
  if (url.protocol === 'https:') return true;
  if (url.protocol !== 'http:') return false;
  const host = url.hostname;
  return host === '[::1]' || /^\[f[cd][\da-f]{2}:/.test(host) ||
    /^(?:127|10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./.test(host) && require('node:net').isIPv4(host) ||
    /^[a-z\d][a-z\d_-]*$/.test(host) || /\.(?:local|internal|lan)$/.test(host);
}
module.exports = { allowsServerUrl, layout, defaultHome, readSettings, writeSettings, atomicJson, json, beneath, initializeHome, loadEnvironment, migrateData, settingsFingerprint, startupFingerprint, describeHome };
