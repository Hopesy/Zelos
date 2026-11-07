import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { pruneContainer } from '../../scripts/prune-container.mjs';
import {copyInstalledDependencies} from '../../scripts/cli-dependencies.mjs';
import {withBuildScratch} from '../../scripts/build-scratch.mjs';
import {packageContainer} from '../../scripts/package-container.mjs';
import {runtimeBuildArgs,runtimeSourceHash} from '../../scripts/runtime-image.mjs';

test('retired full image requests fail before writing an output or starting Docker',async()=>{
  await withBuildScratch(tmpdir(),'zelos-core-profile-',async root=>{
    const target=join(root,'output');
    for(const role of ['app','runtime'])await assert.rejects(packageContainer(role,'full',target),/independent capabilities/);
    await assert.rejects(stat(target),{code:'ENOENT'});
    await assert.rejects(runtimeSourceHash('full'),/independent capabilities/);
    assert.throws(()=>runtimeBuildArgs('test-image','test-hash','full'),/independent capabilities/);
    const args=runtimeBuildArgs('test-image','test-hash');
    assert.equal(args[args.indexOf('--target')+1],'core');
  });
});

test('pinned Node packages retain runnable entries and notices while pruning development and browser files before copying',async()=>{
  await withBuildScratch(tmpdir(),'zelos-pruning-policy-',async root=>{
    const source=join(root,'source'),target=join(root,'target');await mkdir(source);await mkdir(target);
    await writeFile(join(target,'package.json'),JSON.stringify({name:'@zelos/pruning-fixture'}));
    const cases=[['pdfkit','0.20.2','.yarn/releases/yarn.cjs'],['exceljs','4.4.0','dist/exceljs.min.js'],['pi-web-access','0.36.0','banner.png']];
    for(const [name,version,removed]of cases){
      const directory=join(source,'node_modules',name);await mkdir(join(directory,removed,'..'),{recursive:true});
      await writeFile(join(directory,'package.json'),JSON.stringify({name,version,main:'index.cjs'}));
      await writeFile(join(directory,'index.cjs'),'module.exports = 42');await writeFile(join(directory,'LICENSE'),'retain license');await writeFile(join(directory,removed),'unused');
    }
    await copyInstalledDependencies(source,target,cases.map(([name])=>name));
    const require=createRequire(join(target,'package.json'));
    for(const [name,,removed]of cases){assert.equal(require(name),42);assert.equal(await readFile(join(target,'node_modules',name,'LICENSE'),'utf8'),'retain license');await assert.rejects(stat(join(target,'node_modules',name,removed)),{code:'ENOENT'});}
    // An upstream version change requires a renewed review of path-based rules.
    const next=join(target,'node_modules/exceljs');await writeFile(join(next,'package.json'),JSON.stringify({name:'exceljs',version:'5.0.0'}));await mkdir(join(next,'dist'),{recursive:true});await writeFile(join(next,'dist/entry.js'),'new entry');
    await pruneContainer(target);assert.equal(await readFile(join(next,'dist/entry.js'),'utf8'),'new entry');
  });
});

test('container dedup preserves distinct peer resolution, executable modes and runtime TS resources', async t => {
  const root = await mkdtemp(join(tmpdir(), 'zelos-prune-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const write = async (name, data, mode) => { const path = join(root, name); await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, data, { mode }); };
  await write('package.json', JSON.stringify({ name: '@zelos/prune-test' }));
  for (const [parent, version] of [['first', '1'], ['second', '2']]) {
    await write(`node_modules/${parent}/index.cjs`, "module.exports = require('peer')");
    await write(`node_modules/${parent}/node_modules/peer/index.js`, `module.exports = '${version}'`);
    await write(`node_modules/${parent}/index.d.ts`, 'export declare const value: string;');
    await write(`node_modules/${parent}/runtime.ts`, 'export const run = () => 42;');
    await write(`node_modules/${parent}/LICENSE`, 'License retained');
  }
  await write('node_modules/demo/bin', 'same bytes', 0o755);
  await write('node_modules/demo/data', 'same bytes', 0o644);
  await write('node_modules/pi-web-access/pi-web-fetch-demo.mp4', 'demo only');
  const result = await pruneContainer(root), require = createRequire(join(root, 'package.json'));
  assert.equal(require('first/index.cjs'), '1'); assert.equal(require('second/index.cjs'), '2');
  const first = await stat(join(root, 'node_modules/first/index.cjs')), second = await stat(join(root, 'node_modules/second/index.cjs'));
  assert.equal(first.ino, second.ino);
  assert.notEqual(await import(pathToFileURL(join(root, 'node_modules/first/index.cjs')).href), await import(pathToFileURL(join(root, 'node_modules/second/index.cjs')).href));
  if (process.platform !== 'win32') assert.notEqual((await stat(join(root, 'node_modules/demo/bin'))).ino, (await stat(join(root, 'node_modules/demo/data'))).ino);
  await assert.rejects(readFile(join(root, 'node_modules/first/index.d.ts')), { code: 'ENOENT' });
  await assert.rejects(readFile(join(root, 'node_modules/pi-web-access/pi-web-fetch-demo.mp4')), { code: 'ENOENT' });
  assert.match(await readFile(join(root, 'node_modules/second/runtime.ts'), 'utf8'), /run/);
  assert.equal(await readFile(join(root, 'node_modules/first/LICENSE'), 'utf8'), 'License retained');
  assert.equal(result.removedFiles, 3); assert.ok(result.sharedBytes > 0);
});
