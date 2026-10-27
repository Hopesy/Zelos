import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { homedir } from 'node:os';
import { prepareDesktopIcons } from './prepare-desktop-icons.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(join(root, 'apps/desktop/package.json'));
const exec = promisify(execFile);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
async function fileDigest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function prepareDesktopShell({ runtimeRoot = join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Zelos', 'source-runtime') } = {}) {
  const source = require('electron');
  if (process.platform !== 'win32') return source;
  const { ico } = await prepareDesktopIcons();
  // Electron can exit before JavaScript starts when run inside a checkout with
  // inherited Windows execution metadata. Copy file contents into a normal
  // per-user runtime directory; retain the original Electron and its ACLs.
  const files = {};
  async function inspect(directory, prefix = '') {
    for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!prefix && /^(Zelos\.exe(?:\.json)?|zelos-shell-.*\.exe)$/i.test(entry.name)) continue;
      const name = prefix + entry.name, path = join(directory, entry.name);
      if (entry.isDirectory()) await inspect(path, name + '/');
      else if (entry.isFile()) files[name] = await fileDigest(path);
      else throw Error(`Unsupported Electron runtime entry: ${path}`);
    }
  }
  await inspect(dirname(source));
  const fingerprint = digest(JSON.stringify(['zelos-desktop-shell-v2', files, await fileDigest(ico)]));
  const directory = join(runtimeRoot, fingerprint);
  const target = join(directory, 'Zelos.exe'), stamp = target + '.json';
  const previous = await readFile(stamp, 'utf8').then(JSON.parse).catch(() => null);
  if (previous?.fingerprint === fingerprint) {
    const valid = await Promise.all(Object.entries(files).map(async ([name, hash]) => await fileDigest(join(directory, name)).catch(() => null) === hash));
    if (valid.every(Boolean) && await fileDigest(target).catch(() => null) === previous.outputHash) return target;
  }
  await mkdir(directory, { recursive: true });
  for (const name of Object.keys(files)) {
    await mkdir(dirname(join(directory, name)), { recursive: true });
    await copyFile(join(dirname(source), name), join(directory, name));
  }
  const temporary = join(dirname(source), `zelos-shell-${randomUUID()}.exe`);
  const editor = join(dirname(require.resolve('electron-winstaller/package.json')), 'vendor/rcedit.exe');
  try {
    await copyFile(source, temporary);
    await exec(editor, [temporary, '--set-icon', ico,
      '--set-version-string', 'ProductName', 'Zelos',
      '--set-version-string', 'FileDescription', 'Zelos',
      '--set-version-string', 'InternalName', 'Zelos',
      '--set-version-string', 'OriginalFilename', 'Zelos.exe'], { windowsHide: true });
    await copyFile(temporary, target);
  } finally { await rm(temporary, { force: true }); }
  const outputHash = await fileDigest(target);
  await writeFile(stamp, JSON.stringify({ fingerprint, outputHash }) + '\n');
  return target;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(await prepareDesktopShell());
