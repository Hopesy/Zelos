import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,mkdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {inspectInputBundle,expandInputBundle} from '../dist/input-bundle-archive.mjs';

const xd=process.env.XDTERMINAL_SOURCE_ROOT||fileURLToPath(new URL('../../../../XDTerminal/',import.meta.url));
test('XD Python packages expand through the Zelos host contract with exact bytes and no caller paths',{skip:!existsSync(join(xd,'apps/server/api/src/infrastructure/recognition/zelos-input.mjs'))},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-xd-bundles-'));
  t.after(async()=>{const rel=relative(resolve(tmpdir()),resolve(root));assert.ok(rel.startsWith('zelos-xd-bundles-')&&!isAbsolute(rel)&&!rel.includes('..'));await rm(root,{recursive:true,force:true});});
  const {packageZelosInput}=await import(pathToFileURL(join(xd,'apps/server/api/src/infrastructure/recognition/zelos-input.mjs')).href),files=[];
  for(let n=1;n<=145;n++){
    const path=join(root,`evidence-${n}.txt`),bytes=Buffer.from(`跨服务证据 ${n}`);await writeFile(path,bytes);
    files.push({path,name:`pages/${n}/native.txt`,sha256:createHash('sha256').update(bytes).digest('hex')});
  }
  const specification=join(root,'files.json');await writeFile(specification,JSON.stringify({files}));
  const packed=await packageZelosInput(specification,join(root,'packages'),new AbortController().signal);assert.equal(packed.bundles.length,1);
  const bundle=packed.bundles[0],reference={fileId:randomUUID(),sha256:bundle.sha256,manifestSha256:bundle.manifestSha256},archive=join(root,'packages',bundle.path);
  const inspected=await inspectInputBundle(archive,reference);assert.equal(inspected.manifest.files.length,145);
  assert.ok(!inspected.manifestBytes.includes(Buffer.from(root)),'host-private source paths never enter the archive manifest');
  await mkdir(join(root,'host'));
  const expanded=await expandInputBundle(archive,reference,join(root,'host'),new AbortController().signal);
  assert.equal(await readFile(join(root,'host',expanded.path,'pages/145/native.txt'),'utf8'),'跨服务证据 145');
});
