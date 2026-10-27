const { existsSync, mkdirSync, renameSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { randomUUID } = require('node:crypto');

function ensureSourceIdentity({ shell, appData, home, root, executable, args, icon, appId }) {
  const programs = join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  const shortcut = join(programs, 'Zelos.lnk'), legacy = join(programs, 'Electron.lnk');
  const original = join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
  const currentSource = join(root, 'apps', 'desktop', 'node_modules', 'electron', 'dist', 'electron.exe');
  const ownsTarget = target => typeof target === 'string' && [original, currentSource, executable].some(path => resolve(path).toLowerCase() === resolve(target).toLowerCase());
  const read = path => existsSync(path) ? shell.readShortcutLink(path) : undefined;
  const current = read(shortcut);
  // Keep an installed copy or a user-owned shortcut pointing elsewhere intact.
  if (current && (!ownsTarget(current.target) || current.appUserModelId !== appId)) return { changed: false };
  const details = { target: executable, args, cwd: root, description: 'Zelos', icon, iconIndex: 0, appUserModelId: appId };
  const changed = !current || Object.entries(details).some(([key, value]) => current[key] !== value);
  if (changed) {
    mkdirSync(programs, { recursive: true });
    if (!shell.writeShortcutLink(shortcut, current ? 'update' : 'create', details)) throw Error('无法更新 Zelos 启动入口');
  }
  const old = read(legacy);
  let backup;
  if (old?.appUserModelId === appId && ownsTarget(old.target)) {
    const backups = join(home, 'backups', 'desktop-shortcuts');
    mkdirSync(backups, { recursive: true });
    backup = join(backups, `Electron-${Date.now()}-${randomUUID()}.lnk`);
    renameSync(legacy, backup);
  }
  return { changed: changed || !!backup, shortcut, backup };
}

module.exports = { ensureSourceIdentity };
