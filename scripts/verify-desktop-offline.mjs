import assert from 'node:assert/strict';
import {mkdir,readFile,stat,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {buildInfo} from './build-info.mjs';
import {sha256} from './desktop-package.mjs';
const root=process.cwd(),release=join(root,'release'),read=async path=>JSON.parse(await readFile(path,'utf8'));
const report=await read(join(release,'desktop-package.json')),checks=[];
assert.equal((await buildInfo()).sourceHash,report.build.sourceHash);checks.push('Final package source fingerprint matches current source');
const folder=join(release,`Zelos-${report.build.buildId}-offline`),zip=folder+'.zip';
assert.deepEqual(await read(join(folder,'desktop-package.json')),report);
for(const base of [release,folder])assert.equal(await sha256(join(base,report.installer.file)),report.installer.sha256);
checks.push('Installer and offline package manifest share the same verified build');
const catalog=await read(join(folder,'capabilities','catalog.json'));
for(const item of catalog.entries){
 const manifestPath=join(folder,'capabilities',item.manifest),archive=join(folder,'capabilities',item.archive);
 assert.equal((await stat(manifestPath)).size,item.reference.manifest.bytes);
 assert.equal(await sha256(manifestPath),item.reference.manifest.sha256);
 const manifest=await read(manifestPath);
 assert.equal((await stat(archive)).size,manifest.archive.bytes);
 assert.equal(await sha256(archive),manifest.archive.sha256);
 if(item.kind==='builtin'){
   const registry=await read(join(release,'win-unpacked/resources/service/dist/builtin-capabilities.json'));
   assert.deepEqual(registry.capabilities[item.name],item.reference);
 }else{
   const runtime=await read(join(folder,'plugins','zelos-drawing-scenes','skills',item.name,'runtime.json'));
   assert.equal(runtime.format,'zelos.skill-runtime.v2');assert.ok(runtime.native.some(value=>value.manifest.sha256===item.reference.manifest.sha256));
 }
 checks.push(`${item.name}: manifest, archive and release reference agree`);
}
const require=createRequire(new URL('../apps/desktop/package.json',import.meta.url)),builder=createRequire(require.resolve('electron-builder'));
const {getPath7za}=builder('app-builder-lib/out/toolsets/7zip.js');
const integrity=spawnSync(await getPath7za(),['t',zip],{encoding:'utf8',windowsHide:true,timeout:180000});
assert.equal(integrity.status,0,integrity.stderr||integrity.stdout);assert.match(integrity.stdout,/Everything is Ok/);
checks.push('Complete offline ZIP passes archive integrity check');
const hash=await sha256(zip);assert.equal((await readFile(zip+'.sha256','utf8')).split(/\s/)[0],hash);
checks.push('Offline ZIP SHA256 matches delivery checksum');
const result={ok:true,build:report.build,installer:report.installer,offline:{file:zip,bytes:(await stat(zip)).size,sha256:hash},capabilities:catalog.entries,checks};
await mkdir(join(root,'apps/desktop/.qa'),{recursive:true});
await writeFile(join(root,'apps/desktop/.qa/offline-verification.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
