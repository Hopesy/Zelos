import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {publishPrepared} from '../src/resource-preparation.mjs';
test('Windows publication retains verified files through temporary scanner locks and cancellation',{skip:process.platform!=='win32'},async t=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-publish-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const stage=join(root,'.bundle.partial'),target=join(root,'bundle');await mkdir(stage);await writeFile(join(stage,'evidence'),'original');
 let calls=0;await publishPrepared(stage,target,undefined,async(a,b)=>{if(++calls<3)throw Object.assign(Error('scanner'),{code:'EPERM'});await rename(a,b);});
 assert.equal(calls,3);assert.equal(await readFile(join(target,'evidence'),'utf8'),'original');
 const abort=new AbortController();await mkdir(stage);await writeFile(join(stage,'evidence'),'cancelled evidence');
 await assert.rejects(publishPrepared(stage,join(root,'other'),abort.signal,async()=>{abort.abort(Error('cancelled'));throw Object.assign(Error('scanner'),{code:'EACCES'});}),/abort|cancel/i);
 assert.equal(await readFile(join(stage,'evidence'),'utf8'),'cancelled evidence');
});
