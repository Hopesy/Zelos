import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { readDependencyLock, lockedPackage } from '../../scripts/workspace-lock.mjs';
import { copyInstalledDependencies } from '../../scripts/cli-dependencies.mjs';
import { copyCliPayload } from '../../scripts/cli-payload.mjs';
import { normalizeDeployment } from '../../scripts/normalize-deployment.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'zelos-workspace-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('CLI packaging includes the scene library on a clean TypeScript build', async t => {
  const root = await fixture(t), source = join(root, 'server'), target = join(root, 'cli');
  await mkdir(join(source, 'dist'), {recursive:true});
  for (const file of ['cli-entry.mjs','runtime-home.cjs','model-configuration.cjs','storage-layout.cjs','credential-store.cjs'])
    await writeFile(join(source,file),'');
  await copyCliPayload(source,target);
  assert.deepEqual(await readFile(join(target,'dist/scenario-packages/scene-library/scenes.json')),
    await readFile(new URL('../../packages/scene-library/scenes.json',import.meta.url)));
});

test('workspace lock resolves the owning importer and keeps all transitive versions', async t => {
  const root = await fixture(t), app = join(root, 'apps/server');
  await mkdir(app, { recursive: true });
  await writeFile(join(root, 'pnpm-lock.yaml'), `lockfileVersion: '9.0'
importers:
  apps/server:
    dependencies:
      shared: {specifier: 2.0.0, version: 2.0.0(peer@1.0.0)}
      engine: {specifier: 'file:../../vendor/engine.tgz', version: 'file:vendor/engine.tgz(peer@1.0.0)'}
packages:
  shared@1.0.0: {resolution: {integrity: first}}
  shared@2.0.0: {resolution: {integrity: second}}
  engine@0.5.0: {resolution: {integrity: registry}}
  engine@file:vendor/engine.tgz: {version: 0.5.0, resolution: {integrity: local}}
`);
  const lock = await readDependencyLock(app);
  assert.equal(lock.importer, 'apps/server');
  assert.equal(lock.packages['node_modules/shared'].version, '2.0.0');
  assert.equal(lockedPackage(lock, 'shared', '1.0.0').integrity, 'first');
  assert.equal(lockedPackage(lock, 'engine', '0.5.0').integrity, 'local');
  assert.throws(() => lockedPackage(lock, 'shared', '3.0.0'), /differs from lockfile/);
  await writeFile(join(app, 'package-lock.json'), JSON.stringify({packages: {'node_modules/shared': {version: '1.0.0'}}}));
  assert.equal((await readDependencyLock(app)).packages['node_modules/shared'].version, '2.0.0');
  // A portable distribution nested in the checkout has its own dependency lock.
  const portable = join(root, 'release/service');
  await mkdir(portable, { recursive: true });
  await writeFile(join(portable, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/shared': { version: '1.0.0' } } }));
  assert.equal((await readDependencyLock(portable)).entries[0].version, '1.0.0');
});

test('portable dependencies retain pnpm version conflicts and cycles without links', async t => {
  const root = await fixture(t), source = join(root, 'app'), output = join(root, 'output');
  await mkdir(source, { recursive: true });
  const packages = {};
  for (const [id, name, version, dependencies, code] of [
    ['alpha1', 'alpha', '1.0.0', {}, "module.exports = 'alpha1'"],
    ['beta1', 'beta', '1.0.0', {}, "module.exports = 'beta1'"],
    ['parent', 'parent', '1.0.0', {alpha: '2.0.0'}, "module.exports = require('alpha')"],
    ['alpha2', 'alpha', '2.0.0', {beta: '2.0.0'}, "exports.version = 'alpha2'; exports.beta = require('beta').version"],
    ['beta2', 'beta', '2.0.0', {alpha: '2.0.0'}, "exports.version = 'beta2'; exports.alpha = require('alpha').version"],
  ]) {
    const path = packages[id] = join(root, '.pnpm', id, 'node_modules', name);
    await mkdir(path, {recursive: true});
    await writeFile(join(path, 'package.json'), JSON.stringify({ name, version, main: 'index.cjs', dependencies }));
    await writeFile(join(path, 'index.cjs'), code);
  }
  async function link(from, name, id) {
    const path = join(from, 'node_modules', name);
    await mkdir(dirname(path), {recursive: true});
    await symlink(packages[id], path, process.platform === 'win32' ? 'junction' : 'dir');
  }
  for (const [name, id] of [['alpha','alpha1'],['beta','beta1'],['parent','parent']]) await link(source, name, id);
  await link(packages.parent, 'alpha', 'alpha2');
  await link(packages.alpha2, 'beta', 'beta2');
  await link(packages.beta2, 'alpha', 'alpha2');
  const records = await copyInstalledDependencies(source, output, ['alpha', 'beta', 'parent']);
  assert.equal(records.length, 5);
  const require = createRequire(join(output, 'package.json'));
  assert.equal(require('alpha'), 'alpha1');
  assert.equal(require('beta'), 'beta1');
  assert.deepEqual(require('parent'), {version: 'alpha2', beta: 'beta2'});
  for (const entry of await readdir(output, {recursive: true, withFileTypes: true})) assert.equal(entry.isSymbolicLink(), false);
});

test('deploy manifests expose pinned semver while retaining the exact peer resolution', async t => {
  const root = await fixture(t);
  await writeFile(join(root, 'package.json'), JSON.stringify({dependencies: {shared: '2.0.0(peer@1.0.0)'}}));
  await writeFile(join(root, 'pnpm-lock.yaml'), `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      shared: {specifier: '2.0.0(peer@1.0.0)', version: '2.0.0(peer@1.0.0)'}
packages:
  shared@2.0.0: {resolution: {integrity: second}}
snapshots:
  shared@2.0.0(peer@1.0.0): {dependencies: {peer: 1.0.0}}
`);
  await normalizeDeployment(root);
  const {readFile} = await import('node:fs/promises');
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  assert.equal(manifest.dependencies.shared, '2.0.0');
  const {load} = await import('js-yaml');
  const lock = load(await readFile(join(root, 'pnpm-lock.yaml'), 'utf8'));
  assert.equal(lock.importers['.'].dependencies.shared.specifier, '2.0.0');
  assert.equal(lock.importers['.'].dependencies.shared.version, '2.0.0(peer@1.0.0)');
  assert.deepEqual(lock.snapshots['shared@2.0.0(peer@1.0.0)'], {dependencies: {peer: '1.0.0'}});
  await normalizeDeployment(root);
});

test('container exclusions omit an optional peer but reject a required dependency', async t => {
  const root = await fixture(t), source = join(root, 'app');
  for (const name of ['adapter', 'static']) {
    const path = join(source, 'node_modules', name);
    await mkdir(path, {recursive:true});
    await writeFile(join(path, 'package.json'), JSON.stringify({name,version:'1.0.0',main:'index.cjs',
      ...(name === 'adapter' ? {peerDependencies:{static:'*'},peerDependenciesMeta:{static:{optional:true}}} : {})}));
    await writeFile(join(path, 'index.cjs'), 'module.exports = 42;');
  }
  const records = await copyInstalledDependencies(source, join(root, 'optional'), ['adapter'], ['static']);
  assert.deepEqual(records.map(item => item.name), ['adapter']);
  await writeFile(join(source, 'node_modules/adapter/package.json'), JSON.stringify({name:'adapter',version:'1.0.0',dependencies:{static:'*'}}));
  await assert.rejects(copyInstalledDependencies(source, join(root, 'required'), ['adapter'], ['static']), /dependency entered CLI closure/);
});
