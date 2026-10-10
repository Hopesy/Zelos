import { copyFile, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { prepareDesktopIcons } from './prepare-desktop-icons.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(join(root, 'package.json'));
const exec = promisify(execFile);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
async function fileDigest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function prepareDesktopShell() {
  const source = require('electron');
  if (process.platform !== 'win32') return source;
  const { ico } = await prepareDesktopIcons();
  const target = join(dirname(source), 'Zelos.exe'), stamp = target + '.json';
  const fingerprint = digest(JSON.stringify(['zelos-desktop-shell-v1', await fileDigest(source), await fileDigest(ico)]));
  const previous = await readFile(stamp, 'utf8').then(JSON.parse).catch(() => null);
  if (previous?.fingerprint === fingerprint) {
    if (await fileDigest(target).catch(() => null) === previous.outputHash) return target;
  }
  // Keep Electron's original executable intact; the branded sibling shares its runtime.
  const temporary = join(dirname(source), `zelos-shell-${randomUUID()}.exe`);
  try {
    await copyFile(source, temporary);
    const editor = join(dirname(require.resolve('electron-winstaller/package.json')), 'vendor/rcedit.exe');
    await exec(editor, [temporary, '--set-icon', ico,
      '--set-version-string', 'ProductName', 'Zelos',
      '--set-version-string', 'FileDescription', 'Zelos',
      '--set-version-string', 'InternalName', 'Zelos',
      '--set-version-string', 'OriginalFilename', 'Zelos.exe'], { windowsHide: true });
    const outputHash = await fileDigest(temporary);
    await rename(temporary, target);
    await writeFile(stamp, JSON.stringify({ fingerprint, outputHash }) + '\n');
  } finally { await rm(temporary, { force: true }); }
  return target;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(await prepareDesktopShell());
