import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, copyFile, rm, realpath, rename, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
const {createExecution,workspaceDirectoryStates}=createRequire(import.meta.url)('../../desktop/runtime/execution.cjs');

test('desktop worker uses system CA trust while filtering TLS bypass and Node injection environment', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-worker-trust-'));
  const resources = join(directory, 'resources'), dataRoot = join(directory, 'data'), device = randomUUID();
  await mkdir(join(resources, 'runtime'), { recursive: true });
  await mkdir(join(resources, 'service/dist/executor'), { recursive: true });
  await mkdir(dataRoot);
  await copyFile(process.execPath, join(resources, 'runtime/node.exe'));
  await writeFile(join(resources,'service/package.json'),JSON.stringify({type:'module'}));
  await writeFile(join(resources, 'service/dist/executor/worker.js'), `
    import fs from 'node:fs';
    import path from 'node:path';
    process.on('message', message => {
      if (message.type === 'shutdown') process.exit(0);
      if (message.type !== 'start') return;
      fs.writeFileSync(path.join(message.settings.stateDir, 'trust-check.json'), JSON.stringify({ args: process.execArgv,
        tlsBypass: process.env.NODE_TLS_REJECT_UNAUTHORIZED, nodeOptions: process.env.NODE_OPTIONS, secret: process.env.AGENT_API_KEY }));
      process.send({ type: 'status', online: true, phase: 'online' });
    });
  `);
  const execution = createExecution({ dataRoot, resources, log: () => {}, origin: () => 'https://zelos.internal',
    win: () => ({ webContents: { session: { fetch: async url => {
      if (url.endsWith('/auth/me')) return Response.json({ id: 'owner' });
      if (url.endsWith('/devices/register')) return Response.json({ id: device, ownerId: 'owner', token: 'fixture' });
      if (url.endsWith('/workspaces')) return Response.json([]);
      throw Error('Unexpected test request');
    } } } }) });
  const names = ['NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_OPTIONS', 'AGENT_API_KEY'];
  const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
  try {
    Object.assign(process.env, { NODE_TLS_REJECT_UNAUTHORIZED: '0', NODE_OPTIONS: '--trace-warnings', AGENT_API_KEY: 'fixture-secret' });
    assert.equal((await execution.connect(true)).online, true);
    const report = JSON.parse(await readFile(join(dataRoot, 'executor', device, 'trust-check.json'), 'utf8'));
    assert.ok(report.args.includes('--use-system-ca'));
    assert.equal(report.tlsBypass, undefined); assert.equal(report.nodeOptions, undefined); assert.equal(report.secret, undefined);
  } finally {
    for (const name of names) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; }
    await execution.stop();
    await rm(directory, { recursive: true, force: true });
  }
});

test('directory status detects missing projects and recovers after a folder returns without recreating it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-directory-state-'));
  const root = join(directory, 'project'), moved = join(directory, 'moved'), file = join(directory, 'file.txt');
  await mkdir(root); await writeFile(file, 'file');
  const spaces = [{ id:'project', name:'Project', path:root }, { id:'missing', name:'Deleted', path:join(directory, 'deleted') }, { id:'file', name:'File', path:file }, { id:'nested', name:'Nested', path:join(file, 'child') }];
  try {
    assert.deepEqual((await workspaceDirectoryStates(spaces)).map(item => item.directoryState), ['available', 'missing', 'missing', 'missing']);
    await assert.rejects(stat(spaces[1].path), { code:'ENOENT' });
    await rename(root, moved);
    assert.equal((await workspaceDirectoryStates(spaces))[0].directoryState, 'missing');
    await rename(moved, root);
    const restored = await workspaceDirectoryStates(spaces);
    assert.equal(restored[0].directoryState, 'available');
    assert.equal(restored[0].path, root);
    assert.equal(restored[0].name, 'Project');
  } finally { await rm(directory, { recursive:true, force:true }); }
});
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
