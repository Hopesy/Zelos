// Shared storage contract for Node services, CLI and Electron. No app imports.
const fs = require('node:fs');
const { resolve, join, relative, isAbsolute, dirname, basename } = require('node:path');
const { createHash } = require('node:crypto');
const VERSION = 3;
function segment(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(value)) throw Error('存储标识无效');
  return value;
}
function readLayout(root) {
  assertHomeAvailable(root);
  const file = join(root, 'state', 'layout.json');
  if (!fs.existsSync(file)) return null;
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (![2, VERSION].includes(value.version) || !['local', 'accounts'].includes(value.scope)) throw Error('存储目录版本不受支持，请使用匹配的 Zelos 版本');
  return value;
}
function assertHomeAvailable(root) {
  root = resolve(root);
  const source = root + '.zelos-home-move.json', target = root + '.zelos-home-target.json';
  let record;
  if (fs.existsSync(source)) record = JSON.parse(fs.readFileSync(source, 'utf8'));
  else if (fs.existsSync(target)) {
    const guard = JSON.parse(fs.readFileSync(target, 'utf8'));
    record = JSON.parse(fs.readFileSync(guard.journal, 'utf8'));
    if (guard.id !== record.id || resolve(record.destination) !== root) throw Error('存储迁移标记需要核对');
  }
  if (!record) return;
  if (record.phase === 'completed' && resolve(record.destination) === root) return;
  throw Object.assign(Error(record.phase === 'completed' ? 'AgentHome 已迁移，请使用新目录：' + record.destination : 'AgentHome 迁移待恢复，请重跑原 relocate-home 命令'), {code:'STORAGE_HOME_MOVING'});
}
function unified(root) { return Boolean(readLayout(root)); }
function scope(env = process.env) {
  const value = env.ZELOS_STORAGE_SCOPE || (env.DATABASE_URL && env.NODE_ENV !== 'cli' ? 'accounts' : 'local');
  if (!['local', 'accounts'].includes(value)) throw Error('ZELOS_STORAGE_SCOPE 应为 local 或 accounts');
  return value;
}
function account(root, owner) {
  const layout = readLayout(root);
  return layout?.scope === 'accounts' ? join(root, 'accounts', segment(owner)) : resolve(root);
}
function projectId(task) { return segment(task.workspace_id || task.project_id || task.parent_task_id || task.id); }
function session(root, task) {
  if (unified(root) && task.session_path) {
    const parent = dirname(resolve(task.session_path)), projects = join(account(root, task.owner_id), 'projects');
    if (inside(projects, parent) && basename(parent) === segment(task.id) && basename(dirname(parent)) === 'sessions') return parent;
  }
  return unified(root) ? join(account(root, task.owner_id), 'projects', projectId(task), 'sessions', segment(task.id))
    : join(root, 'runtime', segment(task.owner_id), segment(task.id));
}
function workspace(root, owner, id) {
  return unified(root) ? join(account(root, owner), 'projects', segment(id), 'workspace') : join(root, 'workspaces', segment(owner), segment(id));
}
function userPath(root, owner, area, ...parts) {
  const destinations = {
    runtime: ['state', 'runtime'], plugins: ['plugins', 'packages'], personalPlugins: ['plugins', 'legacy'],
    uploads: ['state', 'uploads'], connectors: ['state', 'connectors'], checkpoints: ['state', 'checkpoints'],
    'browser-profiles': ['state', 'browsers'], 'browser-downloads': ['cache', 'downloads'],
    'model-accounts': ['cache', 'models'], 'skill-import': ['cache', 'skill-import'],
  };
  if (!destinations[area]) throw Error('存储区域无效');
  if (parts.some(part => typeof part !== 'string' || part === '..' || part.includes('/') || part.includes('\\'))) throw Error('存储子路径无效');
  if (unified(root)) return join(account(root, owner), ...destinations[area], ...parts);
  if (area === 'plugins' || area === 'personalPlugins') return join(root, 'plugins', segment(owner), area === 'plugins' ? '_account' : '_personal', ...parts);
  if (area === 'model-accounts' || area === 'skill-import') return join(root, 'runtime', segment(owner), area, ...parts);
  return join(root, area, segment(owner), ...parts);
}
function servicePath(root, area, ...parts) {
  const destinations = {
    postgres: ['state', 'postgres'], key: ['state', 'auth', 'encryption.key'], lock: ['state', '.zelos.lock'],
    shares: ['state', 'shares'], 'local-previews': ['cache', 'previews'],
    'office-previews': ['cache', 'office-previews'], 'project-preview-cache': ['cache', 'project-previews'],
    'project-preview-manifests': ['cache', 'preview-manifests'], 'skill-host': ['cache', 'skill-host'],
    'skill-runs': ['cache', 'skill-runs'], 'skill-verifiers': ['cache', 'skill-verifiers'],
  };
  if (!destinations[area]) throw Error('服务存储区域无效');
  return join(root, ...(unified(root) ? destinations[area] : [area === 'key' ? '.encryption-key' : area === 'lock' ? '.zelos.lock' : area]), ...parts);
}
function localPath(home, area, ...parts) {
  const destinations = {
    modelsKey: ['state', 'auth', 'models.key'], desktopSession: ['state', 'auth', 'desktop-session.json'],
    executorConfig: ['state', 'devices', 'executor.json'], executor: ['state', 'executors'],
    settingsBackups: ['state', 'backups', 'settings'], migration: ['state', 'migrations', 'home-v1.json'],
    office: ['cache', 'tools', 'libreoffice'], artifacts: ['cache', 'downloads'],
  };
  const legacy = { modelsKey: ['runtime', 'models.key'], desktopSession: ['runtime', 'desktop-session.json'],
    executorConfig: ['executor.json'], executor: ['executor'], settingsBackups: ['backups', 'settings'],
    migration: ['migration.json'], office: ['office-engine'], artifacts: ['artifacts'] };
  if (!destinations[area]) throw Error('本地存储区域无效');
  return join(home, ...(unified(home) ? destinations[area] : legacy[area]), ...parts);
}
function projectKey(path) { return createHash('sha256').update(process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)).digest('hex').slice(0, 32); }
function inside(root, path) { const value = relative(resolve(root), resolve(path)); return value === '' || (!isAbsolute(value) && value !== '..' && !value.startsWith('..\\') && !value.startsWith('../')); }
module.exports = { VERSION, segment, readLayout, assertHomeAvailable, unified, scope, account, projectId, session, workspace, userPath, servicePath, localPath, projectKey, inside };
