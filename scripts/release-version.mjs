import { readFile, writeFile } from 'node:fs/promises';
import release from '../apps/server/release-runtime.cjs';
import { spawnSync } from 'node:child_process';
import { pnpmCommand } from './package-manager.mjs';
const version = process.argv[2];
if (!release.versionPattern.test(version || '')) throw Error('Usage: pnpm run release:version 0.2.0');
const files = [];
for (const directory of ['', 'apps/server/', 'apps/web/', 'apps/desktop/', 'apps/cli/', 'packages/execution-runtime/']) {
  for (const name of ['package.json']) {
    const path = directory + name, value = JSON.parse(await readFile(path, 'utf8'));
    value.version = version;
    files.push([path, JSON.stringify(value, null, 2) + '\n']);
  }
}
for (const [path, value] of files) await writeFile(path, value);
const [command, args] = pnpmCommand(['install', '--lockfile-only', '--ignore-scripts']);
const result = spawnSync(command, args, { stdio: 'inherit', windowsHide: true });
if (result.status !== 0) throw Error('Package versions updated; refresh pnpm-lock.yaml before releasing.');
console.log(`Package versions set to ${version}. Commit before creating v${version}.`);
