import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Config } from '../dist/config.js';
import { WorkspacesService } from '../dist/workspaces.js';
import { SandboxService } from '../dist/sandbox.js';
test('persistent workspace uses real Docker, registry broker, preview and restart recovery',{timeout:240000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'zelos-workspaces-'));Object.assign(process.env,{DATA_DIR:dir,DATABASE_URL:'',NODE_ENV:'test'});
  const sandbox=new SandboxService();let service=new WorkspacesService(new Config(),sandbox);await service.onApplicationBootstrap();
  const task={id:randomUUID(),owner_id:randomUUID()},other={id:randomUUID(),owner_id:randomUUID()};
  try{
    await t.test('multiple commands keep files and stream output without network access',async()=>{
      const progress=[];const a=await service.run(task,{kind:'code',language:'shell',code:"printf 'persistent evidence' > marker.txt; echo begin; sleep 1; echo end"},undefined,v=>progress.push(v));
      assert.equal(a.result.exitCode,0,JSON.stringify(a));assert.ok(progress.some(p=>p.stdout?.includes('begin')));
      const b=await service.run(task,{kind:'code',language:'shell',code:'cat marker.txt; test -z "$(ls -A /app/data)"; test ! -e /var/run/docker.sock; test $(id -u) -eq 1000'});assert.equal(b.result.exitCode,0);assert.match(b.result.stdout,/persistent evidence/);
      assert.equal(await readFile(join(dir,'workspaces',task.owner_id,task.id,'marker.txt'),'utf8'),'persistent evidence');
      const isolated=await service.run(other,{kind:'code',language:'shell',code:'test ! -e marker.txt'});assert.equal(isolated.result.exitCode,0);
    });
    await t.test('public npm dependency installs through the broker and remains usable offline',async()=>{
      const installed=await service.run(task,{kind:'install',packages:['is-number@7.0.0'],timeoutSeconds:120});assert.equal(installed.result.exitCode,0,JSON.stringify(installed.result));
      const used=await service.run(task,{kind:'code',language:'javascript',code:"console.log(require('is-number')(42))"});assert.equal(used.result.exitCode,0,JSON.stringify(used.result));assert.match(used.result.stdout,/true/);
      const lock=await readFile(join(dir,'workspaces',task.owner_id,task.id,'package-lock.json'),'utf8');assert.ok(lock.includes('https://registry.npmjs.org'));assert.ok(!lock.includes('127.0.0.1:4873'));
    });
    await t.test('large artifact responses are completely flushed before the runner exits',async()=>{
      const output=await service.run(task,{kind:'code',language:'shell',code:'head -c 196608 /dev/urandom > binary.dat',outputs:['binary.dat']});assert.equal(Buffer.from(output.files[0].data,'base64').length,196608);
    });
    await t.test('real local Git keeps commits and reports modifications',async()=>{
      const output=await service.run(task,{kind:'code',language:'shell',code:"git init && git -c core.hooksPath=/dev/null add marker.txt && git -c core.hooksPath=/dev/null -c user.name=Zelos -c user.email=agent@zelos.local commit -m initial && echo changed >> marker.txt && git diff -- marker.txt"});assert.equal(output.result.exitCode,0,JSON.stringify(output.result));assert.match(output.result.stdout,/\+persistent evidencechanged/);
    });
    await t.test('host file operations freeze background writers until the operation ends',async()=>{
      await service.run(task,{kind:'code',language:'shell',code:'(sleep 1; echo done > later.txt) > /tmp/background.log 2>&1 < /dev/null &'});
      await service.withFrozenFiles(task,async()=>{await delay(1500);await assert.rejects(readFile(join(dir,'workspaces',task.owner_id,task.id,'later.txt')),e=>e.code==='ENOENT');});
      await delay(1200);assert.equal((await readFile(join(dir,'workspaces',task.owner_id,task.id,'later.txt'),'utf8')).trim(),'done');
    });
    await t.test('preview serves actual project content and can be explicitly stopped',async()=>{
      await service.run(task,{kind:'code',language:'shell',code:"printf '<html><head><title>Workspace preview</title></head><body><h1>Preview evidence</h1></body></html>' > index.html"});
      await service.startPreview(task,'python3 -m http.server 4173 --bind 127.0.0.1',4173);
      const page=await service.preview(task,'/');assert.equal(page.status,200);assert.match(Buffer.from(page.body,'base64').toString(),/Preview evidence/);
      const checked=await service.inspect(task,'review');assert.equal(checked.result.passed,true,JSON.stringify(checked.result));assert.equal(checked.files.length,2);
      await service.stopTask(task);assert.equal((await service.status(task)).running,false);
    });
    await t.test('application restart recreates processes while preserving files and installed dependencies',async()=>{
      await service.onApplicationShutdown();service=new WorkspacesService(new Config(),sandbox);await service.onApplicationBootstrap();
      const output=await service.run(task,{kind:'code',language:'javascript',code:"console.log(require('node:fs').readFileSync('marker.txt','utf8'));console.log(require('is-number')(73))"});assert.equal(output.result.exitCode,0);assert.match(output.result.stdout,/persistent evidencechanged/);assert.match(output.result.stdout,/true/);
    });
    await t.test('cancel terminates the container but retains the worktree',async()=>{
      const controller=new AbortController(),work=service.run(task,{kind:'code',language:'shell',code:'sleep 60'},controller.signal);const rejected=assert.rejects(work,/停止/);await delay(1200);controller.abort();await rejected;assert.equal((await service.status(task)).running,false);assert.match(await readFile(join(dir,'workspaces',task.owner_id,task.id,'marker.txt'),'utf8'),/persistent evidence/);
    });
  }finally{await service.onApplicationShutdown();const inside=relative(resolve(tmpdir()),resolve(dir));assert.ok(inside.startsWith('zelos-workspaces-')&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(dir,{recursive:true,force:true});}
});
