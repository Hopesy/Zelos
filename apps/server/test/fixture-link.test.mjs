import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, symlink, lstat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fixtureLink } from './helpers/fixture-link.mjs';
async function fixture(t) {
  assert.ok(process.env.ZELOS_TEST_TEMP);
  const root=await mkdtemp(join(process.env.ZELOS_TEST_TEMP,'links-')),target=join(root,'target');await mkdir(target);await writeFile(join(target,'sentinel'),'keep');
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));return {root,target};
}
test('fresh native fixture links preserve their external sentinel across repeated creation',async t=>{
  const f=await fixture(t);let retries=0;
  for(let n=0;n<40;n++){const path=join(f.root,'link-'+n);await fixtureLink(f.target,path,{onRetry:()=>retries++});assert.equal((await lstat(path)).isSymbolicLink(),true);assert.equal(await readFile(join(path,'sentinel'),'utf8'),'keep');await rm(path);}
  assert.equal(await readFile(join(f.target,'sentinel'),'utf8'),'keep');t.diagnostic(`native junction retry count: ${retries}`);
});
test('junction EBUSY recovery handles only its fresh empty remainder', {skip:process.platform!=='win32'}, async t=>{
  const f=await fixture(t),path=join(f.root,'link');let attempts=0;
  await fixtureLink(f.target,path,{create:async(...args)=>{if(attempts++===0){await mkdir(path);throw Object.assign(Error('temporary Windows reparse handle'),{code:'EBUSY'});}return symlink(...args);}});
  assert.equal(attempts,2);assert.equal((await lstat(path)).isSymbolicLink(),true);
});
test('fixture retries preserve pre-existing and newly occupied destinations',async t=>{
  const f=await fixture(t),existing=join(f.root,'existing');await mkdir(existing);await writeFile(join(existing,'sentinel'),'existing');
  await assert.rejects(fixtureLink(f.target,existing),{code:'EEXIST'});assert.equal(await readFile(join(existing,'sentinel'),'utf8'),'existing');
  if(process.platform==='win32'){
    const path=join(f.root,'occupied');let attempts=0;
    await assert.rejects(fixtureLink(f.target,path,{create:async()=>{attempts++;await mkdir(path);await writeFile(join(path,'sentinel'),'new');throw Object.assign(Error('busy'),{code:'EBUSY'});}}),{code:'EBUSY'});
    assert.equal(attempts,1);assert.equal(await readFile(join(path,'sentinel'),'utf8'),'new');
  }
});
