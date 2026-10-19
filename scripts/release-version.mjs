import { readFile, writeFile } from 'node:fs/promises';
import release from '../App/server/release-runtime.cjs';
const version = process.argv[2];
if (!release.versionPattern.test(version || '')) throw Error('Usage: npm run release:version -- 0.2.0');
const files = [];
for (const directory of ['', 'App/server/', 'App/web/', 'sandbox/']) {
  for (const name of ['package.json', 'package-lock.json']) {
    const path = directory + name, value = JSON.parse(await readFile(path, 'utf8'));
    value.version = version;
    if (name === 'package-lock.json') value.packages[''].version = version;
    files.push([path, JSON.stringify(value, null, 2) + '\n']);
  }
}
for (const [path, value] of files) await writeFile(path, value);
console.log(`Package versions set to ${version}. Commit before creating v${version}.`);
