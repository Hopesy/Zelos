import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, relative } from 'node:path';
import { packageContainer } from './package-container.mjs';
import { pruneContainer } from './prune-container.mjs';
import { runtimeWorkerSources } from './verify-pi-runtime.mjs';

// Package both roles in one layer so identical files share storage across roles.
const [profile = 'core', output = '/out/image'] = process.argv.slice(2);
if (profile !== 'core') throw Error('Usage: package-image.mjs core <output>; business tools are independent capabilities');
const target = resolve(output);
await mkdir(target, { recursive: true });
await packageContainer('app', profile, join(target, 'app/server'));
await packageContainer('runtime', profile, join(target, 'opt/zelos'));
for (const name of ['runner', 'command', 'preview-fetch', 'file-tools', 'browser', 'browser-proxy'])
  await cp(`packages/execution-runtime/${name}.mjs`, join(target, 'opt/zelos', name + '.mjs'));
for (const source of await runtimeWorkerSources()) {
  // Workers keep source-relative imports, including the audited pi/ adapters.
  const destination = join(target, 'opt/zelos', relative(resolve('apps/server/src'),resolve(source)));
  await mkdir(dirname(destination), { recursive: true });
  await cp(source, destination);
}
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
await writeFile(join(target, 'package.json'), JSON.stringify({ name: '@zelos/image', version }));
const optimization = await pruneContainer(target);
await rm(join(target, 'package.json'));
await writeFile(join(target, 'app/server/image-inventory.json'), JSON.stringify({
  profile, roles: ['app', 'runtime'], optimization,
}, null, 2) + '\n');
console.log(`Unified image ${profile}: ${JSON.stringify(optimization)}`);
