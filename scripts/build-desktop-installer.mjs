import { mkdtemp, copyFile, readdir, rm, realpath, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { recordDesktopPackage } from './desktop-package.mjs';
import {requireBuildSpace} from './build-scratch.mjs';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { build, Platform, Arch } = require('electron-builder');
const root = fileURLToPath(new URL('../', import.meta.url));
const temporaryRoot = await realpath(tmpdir());
await requireBuildSpace(temporaryRoot,3*1024**3);
const directory = await mkdtemp(join(temporaryRoot, 'zelos-installer-'));
const unpacked = join(root, 'release/win-unpacked');
// The standalone extractor supports Unicode/deep paths for 7z as well as ZIP.
// Solid LZMA2 also compresses identical dependency files across module paths.
const useZip = false;
process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL ??= '5';
console.log(`Installer payload: ${useZip ? 'zip' : '7z'}; compression level ${process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL}`);
// NSIS executes a generated helper while building its uninstaller. Keep that
// executable outside the checkout, whose execution environment can differ.
try {
  const builderRequire = createRequire(require.resolve('electron-builder'));
  assert.equal(builderRequire('app-builder-lib/package.json').version, '26.17.0', 'Review the NSIS extraction override when updating electron-builder');
  const { getPath7za } = builderRequire('app-builder-lib/out/toolsets/7zip.js');
  const { nsisTemplatesDir } = builderRequire('app-builder-lib/out/targets/nsis/nsisUtil.js');
  const { nsisEscapeString } = builderRequire('app-builder-lib/out/targets/nsis/nsisScriptGenerator.js');
  const extractor = await getPath7za();
  const includes = join(directory, 'nsis-includes');
  await mkdir(includes);
  const template = await readFile(join(nsisTemplatesDir, 'include/extractAppPackage.nsh'), 'utf8');
  const macro = /^!macro decompress\r?\n[\s\S]*?^!macroend/gm;
  assert.equal([...template.matchAll(macro)].length, 1, 'NSIS extraction template changed');
  const replacement = await readFile(join(root, 'apps/desktop/installer-extract.nsh'), 'utf8');
  await writeFile(join(includes, 'extractAppPackage.nsh'), template.replace(macro, () => replacement));
  await build({ projectDir: root, prepackaged: unpacked,
    targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
    // Compiler include paths precede builder's header includes. The customInstall
    // guard fails compilation if that search order ever stops selecting ours.
    // Stock installer/uninstaller generation and signing remain in effect.
    effectiveOptionComputed: async ([defines, commands]) => {
      defines.ZELOS_7ZA_PATH = extractor;
      commands['!addincludedir'] = `"${nsisEscapeString(includes)}"`;
      return false;
    },
    config: { extends: join(root, 'apps/desktop/electron-builder.yml'), electronVersion: require('electron/package.json').version, directories: { output: directory }, nsis: { useZip },
      forceCodeSigning: process.env.ZELOS_REQUIRE_CODE_SIGNING === '1' } });
  const artifacts = await readdir(directory);
  assert.equal(artifacts.filter(name => /^Zelos-[\w.+-]+-win-x64-setup\.exe$/.test(name)).length, 1, 'Expected one complete NSIS installer');
  for (const name of artifacts) {
    if (/^Zelos-[\w.+-]+-win-x64-setup\.exe(?:\.blockmap)?$/.test(name))
      await copyFile(join(directory, name), join(root, 'release', name));
  }
  // Record the bytes shipped by the completed installer. Package-manager shim
  // metadata in the working directory can be rebased while packaging runs.
  const payloadDirectory = join(directory, 'verified-payload');
  await mkdir(payloadDirectory);
  const installer = artifacts.find(name => /^Zelos-[\w.+-]+-win-x64-setup\.exe$/.test(name));
  const extracted = spawnSync(await getPath7za(), ['x', '-y', '-bso0', '-bsp0', join(directory, installer), '-o' + payloadDirectory],
    { encoding: 'utf8', windowsHide: true });
  assert.equal(extracted.status, 0, extracted.stderr);
  await recordDesktopPackage({ installerFormat: useZip ? 'zip' : '7z', payloadDirectory });
} finally {
  const target = resolve(directory), relativePath = relative(temporaryRoot, target);
  if (!relativePath.startsWith('zelos-installer-') || relativePath.includes(sep) || await realpath(directory) !== target)
    throw Error('Unexpected installer staging directory; preserving it for inspection');
  await rm(target, { recursive: true, force: true });
}
