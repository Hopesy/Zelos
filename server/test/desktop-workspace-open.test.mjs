import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
const {createExecution}=createRequire(import.meta.url)('../../desktop/runtime/execution.cjs');
test('open folder resolves the signed-in account grant without starting an executor', async () => {
  const directory=await mkdtemp(join(tmpdir(),'zelos-open-workspace-')),root=join(directory,'project'),id=randomUUID(),device=randomUUID();
  await mkdir(root);
  let owner='owner',authCalls=0,switchAccount=false,opened=[],failure='',space={execution_target:'desktop',device_id:device};
  await writeFile(join(directory,'executor.json'),JSON.stringify({'https://zelos.test|owner':{id:device,grants:[{id,root}]}}));
  const execution=createExecution({dataRoot:directory,origin:()=> 'https://zelos.test',win:()=>({webContents:{session:{fetch:async url=>{
    if(url.endsWith('/auth/me')){authCalls++;return Response.json({id:switchAccount && authCalls%2===0?'other':owner});}
    assert.equal(url,'https://zelos.test/api/workspaces/'+id);return Response.json(space);
  }}}}),shell:{openPath:async path=>{opened.push(path);return failure;}}});
  try {
    assert.deepEqual(await execution.openWorkspace(id),{ok:true});
    assert.deepEqual(opened,[await realpath(root)]);assert.equal(execution.status().online,false);
    opened=[];owner='other';await assert.rejects(execution.openWorkspace(id),/尚未关联/);assert.deepEqual(opened,[]);
    owner='owner';space={execution_target:'cloud',device_id:device};await assert.rejects(execution.openWorkspace(id),/没有可打开/);
    space={execution_target:'desktop',device_id:randomUUID()};await assert.rejects(execution.openWorkspace(id),/尚未关联/);
    space={execution_target:'desktop',device_id:device,deleted_at:'removed'};await assert.rejects(execution.openWorkspace(id),/没有可打开/);
    space={execution_target:'desktop',device_id:device};authCalls=0;switchAccount=true;
    await assert.rejects(execution.openWorkspace(id),/账号或连接已变化/);assert.deepEqual(opened,[]);
    switchAccount=false;failure='not found';await assert.rejects(execution.openWorkspace(id),/无法打开文件夹/);
    await assert.rejects(execution.openWorkspace('../../bad'),/无效/);
  } finally { await rm(directory,{recursive:true,force:true}); }
});
