import { mkdtemp, copyFile, readdir, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { recordDesktopPackage } from './desktop-package.mjs';

const require = createRequire(import.meta.url);
const { build, Platform, Arch } = require('electron-builder');
const root = fileURLToPath(new URL('../', import.meta.url));
const temporaryRoot = await realpath(tmpdir());
const directory = await mkdtemp(join(temporaryRoot, 'zelos-installer-'));
const unpacked = join(root, 'release/win-unpacked');
// Direct ZIP extraction avoids Shell CopyFiles retries for the normal ASCII
// runtime tree. Use the Unicode-capable 7z path if a dependency adds such names.
const useZip = !(await readdir(unpacked, { recursive: true })).some(name => /[^\x00-\x7f]/.test(name));
process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL ??= '5';
console.log(`Installer payload: ${useZip ? 'zip' : '7z'}; compression level ${process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL}`);
// NSIS executes a generated helper while building its uninstaller. Keep that
// executable outside the checkout, whose execution environment can differ.
try {
  await build({ projectDir: root, prepackaged: unpacked,
    targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
    config: { extends: join(root, 'App/desktop/electron-builder.yml'), directories: { output: directory }, nsis: { useZip },
      forceCodeSigning: process.env.ZELOS_REQUIRE_CODE_SIGNING === '1' } });
  const artifacts = await readdir(directory);
  assert.equal(artifacts.filter(name => /^Zelos-[\w.+-]+-win-x64-setup\.exe$/.test(name)).length, 1, 'Expected one complete NSIS installer');
  for (const name of artifacts) {
    if (/^Zelos-[\w.+-]+-win-x64-setup\.exe(?:\.blockmap)?$/.test(name))
      await copyFile(join(directory, name), join(root, 'release', name));
  }
  await recordDesktopPackage({ installerFormat: useZip ? 'zip' : '7z' });
} finally {
  const target = resolve(directory), relativePath = relative(temporaryRoot, target);
  if (!relativePath.startsWith('zelos-installer-') || relativePath.includes(sep) || await realpath(directory) !== target)
    throw Error('Unexpected installer staging directory; preserving it for inspection');
  await rm(target, { recursive: true, force: true });
}
