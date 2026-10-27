import assert from 'node:assert/strict';
import { readFile, writeFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { inventory, sha256 } from './desktop-package.mjs';

export async function archiveCli(root, target, dependencyInventory) {
const output = join(root, 'release');
assert.equal(resolve(target), join(resolve(output), 'cli-win-x64'));
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const servicePackage = JSON.parse(await readFile(join(target, 'resources/service/package.json'), 'utf8'));
assert.equal(servicePackage.version, pkg.version);
const payload = (await inventory(target)).filter(file => file.path !== 'cli-package.json' && !file.path.split('/').includes('.cache'));
assert.ok(!payload.some(file => /(?:^|\/)(?:\.env(?:\.|$)|\.encryption-key$|desktop-session\.json$|settings\.json$|postgres\/)/.test(file.path)), 'User data found in package');
const git = args => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).stdout?.trim();
const manifest = { schema: 1, version: pkg.version, platform: 'win32', arch: 'x64', protocolVersion: 1,
  distribution: 'cli', dependencyInventory, node: (await readFile(join(target, 'resources/runtime/version.txt'), 'utf8')).trim(), piVersion: servicePackage.dependencies['@earendil-works/pi-coding-agent'],
  createdAt: new Date().toISOString(), source: { revision: git(['rev-parse', 'HEAD']) || null, dirty: Boolean(git(['status', '--porcelain'])) }, payload };
await writeFile(join(target, 'cli-package.json'), JSON.stringify(manifest, null, 2) + '\n');
const archiveName = `zelos-cli-${pkg.version}-win-x64.zip`, archive = join(output, archiveName);
await rm(archive, { force: true });
const desktopRequire = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const builderRequire = createRequire(desktopRequire.resolve('electron-builder'));
const { getPath7za } = builderRequire('app-builder-lib/out/toolsets/7zip.js');
const zip = await getPath7za();
const result = spawnSync(zip, ['a', '-tzip', '-mx=5', '-mmt=4', '-xr!.cache', archive, '.'], { cwd: target, stdio: 'inherit', windowsHide: true });
assert.equal(result.status, 0, 'CLI archive creation failed');
const archiveInfo = { file: archiveName, bytes: (await stat(archive)).size, sha256: await sha256(archive) };
await writeFile(join(output, 'cli-package.json'), JSON.stringify({ ...manifest, archive: archiveInfo }, null, 2) + '\n');
await writeFile(archive + '.sha256', `${archiveInfo.sha256}  ${archiveName}\n`);
console.log(`CLI package: ${archiveName}; ${payload.length} files; SHA256 ${archiveInfo.sha256}`);

return { ...manifest, archive: archiveInfo };
}
