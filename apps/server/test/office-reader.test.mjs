import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import JSZip from 'jszip';
import {readerFixture} from './office-reader-fixture.mjs';
import {ArtifactShares} from '../dist/artifacts.js';
import {OfficePreviews} from '../dist/office-previews.js';
import {SandboxService} from '../dist/sandbox.js';
import {LocalExecutor} from '../dist/executor/local.js';
import {LocalSnapshots} from '../dist/executor/snapshots.js';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

test('read-only PDF and workbook previews retain versions and access boundaries',{timeout:180000},async t=>{
  const f=await readerFixture();t.after(()=>f.close());
  await t.test('XLSX retains sheets, merged headers, formats and saved formula results without Office',async()=>{
    const response=await f.api(`/files/${f.saved.xlsx.file.id}/workbook`);assert.equal(response.statusCode,200,response.body);
    const workbook=response.json(),sheet=workbook.sheets[0],cell=address=>sheet.cells.find(item=>`${item.row}:${item.col}`===address);
    assert.equal(workbook.sheets.length,2);assert.equal(sheet.rows,3000);assert.deepEqual(sheet.merges[0],{top:1,bottom:1,left:1,right:5});
    assert.equal(cell('3:3').text,'37.50');assert.equal(cell('3:3').formula,'25+12.5');assert.equal(cell('4:3').missingResult,true);assert.equal(cell('4:3').text,'—');assert.equal(cell('3:4').text,'12.5%');assert.equal(cell('3:5').text,'2026-10-15');assert.equal(cell('2:1').background,'#2E6AEC');
    assert.deepEqual(await readFile((await f.files.get(f.owner.id,f.saved.xlsx.file.id)).path),f.saved.xlsx.bytes);
  });
  await t.test('real isolated LibreOffice converts DOCX/PPTX once and preserves original files',async()=>{
    const office=f.app.get(OfficePreviews).office,convert=office.convert.bind(office);let calls=0;office.convert=(...args)=>{calls++;return convert(...args);};
    try{for(const kind of ['docx','pptx']){
      const path=`/files/${f.saved[kind].file.id}/preview-pdf`,response=await f.api(path);assert.equal(response.statusCode,200,response.body);
      assert.match(response.headers['content-type'],/application\/pdf/);assert.equal(response.rawPayload.subarray(0,5).toString(),'%PDF-');
      assert.deepEqual((await f.api(path)).rawPayload,response.rawPayload);assert.deepEqual(await readFile((await f.files.get(f.owner.id,f.saved[kind].file.id)).path),f.saved[kind].bytes);
    }assert.equal(calls,2);}finally{office.convert=convert;}
    assert.equal((await f.files.list(f.owner.id)).length,3);
  });
  await t.test('private and shared reads recheck access even with populated caches',async()=>{
    for(const [kind,endpoint] of [['docx','preview-pdf'],['xlsx','workbook']]){
      const id=f.saved[kind].file.id;assert.equal((await f.api(`/files/${id}/${endpoint}`,f.other.cookie)).statusCode,404);assert.equal((await f.api(`/files/${id}/${endpoint}`,'')).statusCode,401);
      const shares=f.app.get(ArtifactShares),share=await shares.create(f.owner.id,id,1),token=share.url.split('/').at(-1);
      assert.equal((await f.api(`/shared/${token}/${endpoint}`,'')).statusCode,200);
      await shares.revoke(f.owner.id,share.id);assert.equal((await f.api(`/shared/${token}/${endpoint}`,'')).statusCode,410);
    }
  });
  await t.test('malformed and macro-bearing workbooks fail before rendering',async()=>{
    const broken=await f.files.put(f.owner.id,'broken.xlsx',Buffer.from('not a zip'));
    assert.equal((await f.api(`/files/${broken.id}/workbook`)).statusCode,400);
    const zip=await JSZip.loadAsync(f.saved.xlsx.bytes);zip.file('xl/vbaProject.bin','macro');const macro=await f.files.put(f.owner.id,'macro.xlsx',await zip.generateAsync({type:'nodebuffer'}));
    assert.match((await f.api(`/files/${macro.id}/workbook`)).body,/宏/);
    assert.equal((await f.api(`/files/${f.saved.docx.file.id}/workbook`)).statusCode,400);
  });
  await t.test('local table preview reads the registered snapshot with no write receipts',async child=>{
    const root=join(f.directory,'local'),state=join(f.directory,'executor');await mkdir(root);
    const grant={id:randomUUID(),root,name:'Preview'},executor=new LocalExecutor(state,[grant],async()=>assert.fail('preview never asks for shell approval'));child.after(()=>executor.close());
    const snapshots=new LocalSnapshots(state);await snapshots.put(grant.id,root,'budget.xlsx',f.saved.xlsx.bytes);
    await writeFile(join(root,'budget.xlsx'),'new working copy');
    const call={version:2,id:randomUUID(),taskId:randomUUID(),runId:'office-preview',workspaceId:grant.id,tool:'office_preview',args:{path:'budget.xlsx',hash:hash(f.saved.xlsx.bytes),mode:'workbook'},deadline:Date.now()+30000};
    const response=await executor.execute(call);assert.equal(response.status,'completed',JSON.stringify(response));assert.equal(response.result.contentHash,call.args.hash);assert.equal(response.result.workbook.sheets[0].rows,3000);
    assert.deepEqual(await readdir(join(state,'receipts')).catch(()=>[]),[]);assert.equal(await readFile(join(root,'budget.xlsx'),'utf8'),'new working copy');
    const invalid=await executor.execute({...call,id:randomUUID(),args:{...call.args,mode:'write'}});assert.equal(invalid.status,'failed');
  });
  await t.test('cancelled conversion does not cache unfinished results',async()=>{
    const previews=f.app.get(OfficePreviews),file=await f.files.put(f.owner.id,'cancel.docx',f.saved.docx.bytes),office=previews.office,original=office.convert;let entered;const started=new Promise(resolve=>entered=resolve);
    office.convert=async(_source,_format,signal)=>{entered();return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));};
    try{const controller=new AbortController(),pending=previews.document({owner:f.owner.id,id:file.id},'pdf',controller.signal);const rejected=assert.rejects(pending,/取消/);await started;controller.abort();await rejected;assert.equal(previews.active.size,0);assert.ok(![...previews.documentsCache.keys()].some(key=>key.includes(file.id)));}finally{office.convert=original;}
  });
});
