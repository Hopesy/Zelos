import { PI_COMPATIBILITY_VERSION } from '../src/pi/contracts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {verifyPi} from '../scripts/verify-pi.mjs';
import {verifyPiRuntime} from '../../../scripts/verify-pi-runtime.mjs';
import {readDependencyLock} from '../../../scripts/workspace-lock.mjs';
import {fileURLToPath} from 'node:url';

test('the SDK upgrade gate checks actual adapters and rejects lockfile, transitive and image version drift',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-sdk-gate-'));
 const manifest=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8')),original=await readDependencyLock(fileURLToPath(new URL('../',import.meta.url)));
 const save=async(lock=original)=>{await writeFile(join(directory,'package.json'),JSON.stringify(manifest));await writeFile(join(directory,'package-lock.json'),JSON.stringify(lock));};
 try{
  const actual=await verifyPiRuntime();assert.equal(actual.version,PI_COMPATIBILITY_VERSION);assert.ok(actual.workerSources.includes('apps/server/src/plugin-wire.mjs'));assert.ok(actual.internalAdapters.includes('core/mcp-servers.js'));
  await save();assert.equal((await verifyPi(directory,{installed:false})).version,PI_COMPATIBILITY_VERSION);
  await assert.rejects(verifyPi(directory,{installed:false,reference:'1.0.4'}),/版本不一致/);
  let lock=structuredClone(original);lock.packages['node_modules/@earendil-works/pi-mcp'].version='1.0.4';await save(lock);await assert.rejects(verifyPi(directory,{installed:false}),/锁定/);
  lock=structuredClone(original);lock.packages['node_modules/fixture/node_modules/@earendil-works/pi-schema']={version:'1.0.4'};await save(lock);await assert.rejects(verifyPi(directory,{installed:false}),/不同版本副本/);
  manifest.dependencies['@earendil-works/pi-coding-agent']='^'+PI_COMPATIBILITY_VERSION;await save();await assert.rejects(verifyPi(directory,{installed:false}),/版本不一致/);
 }finally{await rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
