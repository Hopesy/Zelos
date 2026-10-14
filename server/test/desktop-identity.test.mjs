import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureSourceIdentity } from '../../desktop/main/windows-identity.cjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zelos-identity-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'project'), home = join(dir, 'home'), appData = join(dir, 'roaming');
  const programs = join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  mkdirSync(programs, { recursive: true });
  const shell = { readShortcutLink: path => JSON.parse(readFileSync(path, 'utf8')),
    writeShortcutLink: (path, operation, details) => { writeFileSync(path, JSON.stringify(details)); return true; } };
  const options = { shell, appData, home, root, executable: join(root, 'node_modules/electron/dist/Zelos.exe'),
    args: '"source entry.cjs" "node.exe"', icon: join(root, 'desktop/assets/icon.ico'), appId: 'com.zelos.desktop' };
  return { options, programs, legacy: join(programs, 'Electron.lnk'), shortcut: join(programs, 'Zelos.lnk') };
}

test('source startup replaces its duplicate Electron identity with a branded entry and retains the old shortcut backup', t => {
  const f = fixture(t), old = { target: join(f.options.root, 'node_modules/electron/dist/electron.exe'), args: '', appUserModelId: f.options.appId };
  const bytes = JSON.stringify(old); writeFileSync(f.legacy, bytes);
  const result = ensureSourceIdentity(f.options);
  assert.equal(result.changed, true); assert.equal(existsSync(f.legacy), false);
  assert.equal(readFileSync(result.backup, 'utf8'), bytes);
  const installed = f.options.shell.readShortcutLink(f.shortcut);
  assert.equal(installed.target, f.options.executable); assert.equal(installed.appUserModelId, f.options.appId);
  assert.equal(installed.icon, f.options.icon); assert.equal(installed.args, f.options.args);
  assert.equal(ensureSourceIdentity(f.options).changed, false);
});

test('identity migration leaves another project, another application ID and an installed shortcut intact', t => {
  const f = fixture(t);
  for (const old of [{ target: join(f.options.home, 'other/electron.exe'), appUserModelId: f.options.appId },
    { target: f.options.executable, appUserModelId: 'another.app' }]) {
    const bytes = JSON.stringify(old); writeFileSync(f.legacy, bytes);
    ensureSourceIdentity(f.options); assert.equal(readFileSync(f.legacy, 'utf8'), bytes);
  }
  const packaged = JSON.stringify({ target: join(f.options.home, 'installed/Zelos.exe'), appUserModelId: f.options.appId });
  writeFileSync(f.shortcut, packaged);
  assert.equal(ensureSourceIdentity(f.options).changed, false);
  assert.equal(readFileSync(f.shortcut, 'utf8'), packaged);
});

test('a failed canonical shortcut write cannot remove the old launch entry', t => {
  const f = fixture(t);
  writeFileSync(f.legacy, JSON.stringify({ target: f.options.executable, appUserModelId: f.options.appId }));
  f.options.shell.writeShortcutLink = () => false;
  assert.throws(() => ensureSourceIdentity(f.options));
  assert.equal(existsSync(f.legacy), true);
});
