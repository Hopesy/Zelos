import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import PDFDocument from 'pdfkit';
import {SkillRuntime,skillRuntimeManifest} from '../dist/skill-runtime.js';
import {documentServicePackages} from '../dist/document-service-packages.mjs';

test('native SkillRuntime uses the published engines, whole PDF and immutable receipts', {timeout:180000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-digitize-host-'));
  const runtime=new SkillRuntime(join(root,'state'));
  t.after(async()=>{await runtime.close();const inside=relative(tmpdir(),root);assert.ok(inside.startsWith('zelos-digitize-host-')&&!isAbsolute(inside));await rm(root,{recursive:true,force:true,maxRetries:3});});
  const doc=new PDFDocument({size:[72,144],margin:0}),chunks=[];
  const pdf=new Promise((resolve,reject)=>{doc.on('data',data=>chunks.push(data));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);});
  doc.rect(10,20,20,10).fill('black');doc.addPage().rect(10,50,20,10).fill('black');doc.end();
  await writeFile(join(root,'原件.pdf'),await pdf);
  const taskId=randomUUID(),run=(command,args)=>runtime.execute(root,{id:randomUUID(),taskId,args:{skill:'digitize-drawing',command,args}},AbortSignal.timeout(120000));
  const doctor=(await run('doctor',{})).value;
  assert.equal(doctor.ready,true);assert.equal(doctor.recad.ready,true);assert.equal(doctor.repdf.pdfPngProbe,true);
  assert.ok(doctor.symbolCount>=163);assert.ok(doctor.fontCount>=15);
  const descriptor=await skillRuntimeManifest('digitize-drawing');
  const index=JSON.parse(await readFile(join(doctor.root,'runtime-manifest.json'),'utf8'));
  assert.equal(index.checksum,descriptor.checksum);
  assert.ok(Object.keys(index.files).every(path=>!path.startsWith('recad/')));
  assert.equal(await stat(join(doctor.root,'recad')).then(()=>true,()=>false),false);
  const locked=JSON.parse(await readFile(join(doctor.root,'package-lock.json'),'utf8')).packages;
  for(const {name,version} of Object.values(documentServicePackages)){
    assert.equal(locked['node_modules/'+name].version,version);
    const installed=JSON.parse(await readFile(join(doctor.root,'node_modules',name,'package.json'),'utf8'));
    assert.equal(installed.version,version);
  }
  const args={source:'原件.pdf',output:'deliverables/input'},prepared=await run('prepare',args);
  assert.equal(prepared.event,'digitization_receipt');
  assert.equal(prepared.receipt.toolchainChecksum,descriptor.checksum);
  const manifest=JSON.parse(await readFile(join(root,'deliverables/input/input-manifest.json'),'utf8'));
  assert.equal(manifest.pageCount,2);assert.deepEqual(manifest.units.map(unit=>unit.page),[1,2]);
  assert.notEqual(manifest.units[0].sha256,manifest.units[1].sha256);
  for(const page of [1,2]){
    const receipt=JSON.parse(await readFile(join(root,`deliverables/input/${page}/pdf-input.json`),'utf8'));
    assert.equal(receipt.engine.name,'MuPDF.js');assert.equal(receipt.page,page);assert.equal(receipt.dpi,300);
    assert.ok(prepared.receipt.files[`deliverables/input/${page}/review/scan.json`]);
  }
  assert.equal((await run('prepare',args)).receipt.id,prepared.receipt.id);
  await writeFile(join(root,'deliverables/input/2/source.png'),'changed');
  await assert.rejects(run('prepare',args),/已修订/);
});
