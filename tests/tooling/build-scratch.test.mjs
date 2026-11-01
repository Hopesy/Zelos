import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile,readdir,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withBuildScratch,cleanBuildPath,requireBuildSpace} from '../../scripts/build-scratch.mjs';

test('scratch cleanup runs on success and failure, while retaining files outside the job',async()=>{
  await withBuildScratch(tmpdir(),'zelos-scratch-test-',async root=>{
    await writeFile(join(root,'retained'),'keep');
    await withBuildScratch(root,'job-',async dir=>{await writeFile(join(dir,'payload'),'test');});
    await assert.rejects(withBuildScratch(root,'job-',async dir=>{await writeFile(join(dir,'partial'),'test');throw Error('fixture failure');}),/fixture failure/);
    assert.deepEqual(await readdir(root),['retained']);
    await assert.rejects(cleanBuildPath(root,root),/路径校验/);
    assert.equal(await readFile(join(root,'retained'),'utf8'),'keep');
    await assert.rejects(requireBuildSpace(root,Number.MAX_SAFE_INTEGER,0),/空间不足/);
  });
});

test('generated cleanup rejects an escaped path and a junction to another directory',async()=>{
  await withBuildScratch(tmpdir(),'zelos-scratch-test-',async root=>{
    const inside=join(root,'inside'),outside=join(root,'outside');await mkdir(inside);await mkdir(outside);
    await writeFile(join(outside,'retained'),'keep');
    await assert.rejects(cleanBuildPath(inside,outside),/路径校验/);
    await symlink(outside,join(inside,'escape'),process.platform==='win32'?'junction':'dir');
    await assert.rejects(cleanBuildPath(inside,join(inside,'escape')),/路径校验/);
    assert.equal(await readFile(join(outside,'retained'),'utf8'),'keep');
  });
});
