import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import JSZip from 'jszip';
import { findOffice } from '../dist/executor/office.js';
import { LocalExecutor } from '../dist/executor/local.js';
import { officeInputs } from './office-model.mjs';
const engine = await findOffice(process.env.ZELOS_TEST_OFFICE_ROOT);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

test('Office previews preserve file versions and permission boundaries through real HTTP and device execution', {skip:!engine,timeout:240000}, async t => {
  const dir = await mkdtemp(join(tmpdir(),'zelos-office-preview-')), root=join(dir,'local'), state=join(dir,'worker'); await mkdir(root);
  Object.assign(process.env,{DATA_DIR:join(dir,'data'),DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'',AGENT_API_KEY:'',PUBLIC_APP_URL:'https://zelos.example.test',ZELOS_OFFICE_ROOT:process.env.ZELOS_TEST_OFFICE_ROOT || dirname(dirname(engine))});
  const {createApp}=await import('../dist/app.js'), {FilesService}=await import('../dist/files.js'), {OfficeService}=await import('../dist/office.js'), {OfficePreviews}=await import('../dist/office-previews.js'), {ArtifactShares}=await import('../dist/artifacts.js'), {DeviceExecution}=await import('../dist/device-execution.js'), {Database}=await import('../dist/database.js'), {SandboxService}=await import('../dist/sandbox.js');
  const app=await createApp(true), server=app.getHttpAdapter().getInstance(); await app.listen(0,'127.0.0.1');
  const origin=await app.getUrl(), files=app.get(FilesService), office=app.get(OfficeService), devices=app.get(DeviceExecution), db=app.get(Database), previews=app.get(OfficePreviews);
  let cookie, worker;
  const api=(url,auth=cookie)=>server.inject({url:'/api'+url,headers:auth ? {cookie:auth}: {}});
  const register=async name=> {const response=await server.inject({method:'POST',url:'/api/auth/register',payload:{name,email:name+'@example.test',password:randomUUID()}}); assert.equal(response.statusCode,201,response.body); return {id:response.json().id,cookie:response.headers['set-cookie'].split(';')[0]};};
  const result=response=>{assert.equal(response.statusCode,200,response.body);return response.json();};
  const valid=(page,number=1)=>{assert.equal(page.page,number);assert.ok(page.totalPages>=number);const bytes=Buffer.from(page.image,'base64');assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(bytes.readUInt32BE(16),page.width);assert.ok(page.width>100&&page.height>100);return page;};
  const saved={};
  try {
    const owner=await register('preview-owner'), other=await register('preview-other'); cookie=owner.cookie;
    await t.test('Word, Excel and PowerPoint return real paginated PNGs without creating extra artifacts',async()=>{
      for(const kind of ['docx','xlsx','pptx']) {
        const bytes=await office.generate(kind,officeInputs[kind]), file=await files.put(owner.id,officeInputs[kind].path,bytes); saved[kind]={file,bytes};
        const page=valid(result(await api(`/files/${file.id}/layout`))); assert.equal(page.contentHash,sha(bytes)); assert.equal(page.renderer,'service');
        if(kind==='pptx'){assert.equal(page.totalPages,3);const next=valid(result(await api(`/files/${file.id}/layout?page=2`)),2);assert.notEqual(next.image,page.image);}
        assert.deepEqual(await readFile((await files.get(owner.id,file.id)).path),bytes);
      }
      assert.equal((await files.list(owner.id)).length,3);
    });
    await t.test('invalid pages, formats, macros and cross-account requests fail before exposing content',async()=>{
      const id=saved.docx.file.id;
      assert.equal((await api(`/files/${id}/layout`,other.cookie)).statusCode,404);assert.equal((await api(`/files/${id}/layout`,'')).statusCode,401);
      for(const page of ['0','-1','201','1.5','abc']) assert.equal((await api(`/files/${id}/layout?page=${page}`)).statusCode,400);
      assert.equal((await api(`/files/${id}/layout?page=200`)).statusCode,400);
      const invalid=await files.put(owner.id,'fake.docx',Buffer.from('not a document')); const bad=await api(`/files/${invalid.id}/layout`);assert.equal(bad.statusCode,400);assert.match(bad.body,/损坏|格式/);
      const plain=await files.put(owner.id,'text.txt',Buffer.from('plain'));assert.equal((await api(`/files/${plain.id}/layout`)).statusCode,400);
      const zip=await JSZip.loadAsync(saved.docx.bytes);zip.file('word/vbaProject.bin','macro');const macro=await files.put(owner.id,'macro.docx',await zip.generateAsync({type:'nodebuffer'}));assert.match((await api(`/files/${macro.id}/layout`)).body,/宏/);
    });
    await t.test('shared snapshots render without cookies and revocation or expiry invalidates cached pages',async()=>{
      const shares=app.get(ArtifactShares), share=await shares.create(owner.id,saved.docx.file.id,1), token=share.url.split('/').at(-1);
      valid(result(await api(`/shared/${token}/layout`,'')));
      await shares.revoke(owner.id,share.id);assert.equal((await api(`/shared/${token}/layout`,'')).statusCode,410);
      const expired=await shares.create(owner.id,saved.docx.file.id,1);await db.query("UPDATE artifact_shares SET expires=now()-interval '1 second' WHERE id=$1",[expired.id]);assert.equal((await api(`/shared/${expired.url.split('/').at(-1)}/layout`,'')).statusCode,410);
    });
    await t.test('cloud fallback uses the isolated review contract; cached pages still recheck file access',async()=>{
      const sandbox=app.get(SandboxService), original=sandbox.run, env=process.env.ZELOS_OFFICE_ROOT;
      const reference=valid(result(await api(`/files/${saved.docx.file.id}/layout`))), file=await files.put(owner.id,'cloud.docx',saved.docx.bytes);let calls=0;
      delete process.env.ZELOS_OFFICE_ROOT;
      sandbox.run=async(config)=>{calls++;assert.equal(config.kind,'review');assert.deepEqual(config.pages,[1]);assert.equal(config.path,'source.docx');assert.equal(sha(Buffer.from(config.files[0].data,'base64')),sha(saved.docx.bytes));return{result:{totalPages:1},files:[{name:'pages/page-1.png',data:reference.image}]};};
      try {valid(result(await api(`/files/${file.id}/layout`)));valid(result(await api(`/files/${file.id}/layout`)));assert.equal(calls,1);await files.remove(owner.id,file.id);assert.equal((await api(`/files/${file.id}/layout`)).statusCode,404);}finally{sandbox.run=original;process.env.ZELOS_OFFICE_ROOT=env;}
    });
    await t.test('local old revisions render after source removal without uploading originals or durable image receipts',async()=>{
      const device=await devices.register(owner.id,{name:'Preview worker',platform:process.platform}), workspace=await devices.bind(owner.id,device.id,{id:randomUUID(),name:'Preview'}), task={id:randomUUID(),owner_id:owner.id,workspace_id:workspace.id};
      await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status) VALUES($1,$2,$3,'Preview','test','completed')",[task.id,owner.id,workspace.id]);
      worker=spawn(process.execPath,[fileURLToPath(new URL('../dist/executor/worker.js',import.meta.url))],{windowsHide:true,stdio:['ignore','ignore','inherit','ipc']});
      worker.send({type:'start',settings:{origin,token:device.token,stateDir:state,grants:[{id:workspace.id,root,name:'Preview'}],officeRoot:process.env.ZELOS_TEST_OFFICE_ROOT}});
      for(let i=0;!devices.online(device.id);i++){assert.ok(i<100,'worker connects');await delay(100);}
      const capture=async()=>{const info=await devices.call(owner.id,{id:randomUUID(),taskId:task.id,runId:'capture',workspaceId:workspace.id,tool:'snapshot_file',args:{path:'document.docx'}});return files.registerLocal(task,info);};
      await writeFile(join(root,'document.docx'),saved.docx.bytes); const first=await capture();
      const newBytes=await office.generate('docx',{...officeInputs.docx,title:'SECOND REVISION'});await writeFile(join(root,'document.docx'),newBytes);const second=await capture();
      await rm(join(root,'document.docx'));
      const receiptsBefore=await readdir(join(state,'receipts')), callsBefore=Number((await db.one('SELECT count(*) AS n FROM execution_calls')).n), filesBefore=(await files.list(owner.id)).length;
      const a=valid(result(await api(`/files/${first.id}/layout`))), b=valid(result(await api(`/files/${second.id}/layout`)));
      assert.equal(a.renderer,'device');assert.equal(a.contentHash,sha(saved.docx.bytes));assert.equal(b.contentHash,sha(newBytes));assert.notEqual(a.image,b.image);
      const firstPdf=await api(`/files/${first.id}/preview-pdf`),secondPdf=await api(`/files/${second.id}/preview-pdf`);
      for(const response of [firstPdf,secondPdf]){assert.equal(response.statusCode,200,response.body);assert.equal(response.rawPayload.subarray(0,5).toString(),'%PDF-');}
      assert.notDeepEqual(firstPdf.rawPayload,secondPdf.rawPayload);
      assert.equal((await files.list(owner.id)).length,filesBefore);assert.deepEqual(await readdir(join(root)),[]);
      assert.deepEqual(await readdir(join(state,'receipts')),receiptsBefore);assert.equal(Number((await db.one('SELECT count(*) AS n FROM execution_calls')).n),callsBefore);
      assert.deepEqual(await readdir(join(dir,'data','local-previews')).catch(()=>[]),[]);
      devices.sockets.get(device.id).terminate(); await delay(50);assert.equal((await api(`/files/${first.id}/layout`)).statusCode,503);assert.equal((await api(`/files/${first.id}/preview-pdf`)).statusCode,503);
      await devices.revokeWorkspace(owner.id,device.id,workspace.id);assert.equal((await api(`/files/${first.id}/layout`)).statusCode,404);assert.equal((await api(`/files/${first.id}/preview-pdf`)).statusCode,404);
    });
    await t.test('cancellation aborts the active renderer and cannot cache an unfinished result',async()=>{
      const file=await files.put(owner.id,'cancel.docx',saved.docx.bytes), original=previews.office.convert;
      let entered;const started=new Promise(resolve=>entered=resolve);let received;
      previews.office.convert=async(_source,_format,signal)=>{received=signal;entered();return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));};
      const controller=new AbortController();
      try{const run=previews.render({owner:owner.id,id:file.id},1,controller.signal);const failed=assert.rejects(run,/取消/);await started;controller.abort();await failed;assert.equal(received.aborted,true);assert.equal(previews.active.size,0);}finally{previews.office.convert=original;}
    });
  } finally {if(worker && worker.exitCode === null && !worker.signalCode){const exited=once(worker,'exit');worker.kill();await exited;}await app.close();await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
});

test('local preview validates arguments and cancels queued reads without persisting execution receipts',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'zelos-office-read-')),root=join(dir,'root');await mkdir(root);
  const grant={id:randomUUID(),root,name:'Preview'},executor=new LocalExecutor(join(dir,'state'),[grant],async()=>assert.fail('no shell approval'));
  t.after(async()=>{await executor.close();await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  const call=args=>({version:1,id:randomUUID(),taskId:randomUUID(),runId:'preview',workspaceId:grant.id,tool:'office_preview',args,deadline:Date.now()+20000});
  for(const args of [{path:'../escape.docx',hash:'a'.repeat(64),page:1},{path:'x.docx',hash:'invalid',page:1},{path:'x.docx',hash:'a'.repeat(64),page:201}])assert.equal((await executor.execute(call(args))).status,'failed');
  assert.deepEqual(await readdir(join(dir,'state','receipts')).catch(()=>[]),[]);
  const request=call({path:'x.docx',hash:'a'.repeat(64),page:1});const preceding=executor.scheduler.run({workspace:grant.id,project:grant.id,task:'preceding',category:'io',readOnly:false,isolated:false},()=>delay(40));const pending=executor.execute(request);executor.cancel(request.id);const result=await pending;await preceding;assert.equal(result.status,'failed');assert.equal(result.error.code,'TOOL_ERROR');
});
