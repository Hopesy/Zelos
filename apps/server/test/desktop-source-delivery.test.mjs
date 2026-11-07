import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {register} from 'tsx/esm/api';
import {officeInputs} from './office-model.mjs';

register();
const {verifyCallerDelivery}=await import('../src/caller-delivery.ts');
const {LocalDocuments}=await import('../src/executor/documents.ts');
const hash=value=>createHash('sha256').update(value).digest('hex');

test('source delivery verification fingerprints the executing TypeScript and shared modules',async()=>{
  const original=Buffer.from('three-page source fixture'),sourceId='sha256:'+hash(original);
  const source={sourceId,bytes:original.length,references:[{path:'input.pdf'}]};
  const contract={format:'zelos.caller-output.v1',resultFile:'caller-result.json',
    sources:[{path:'input.pdf',sha256:hash(original),kind:'pdf',pageCount:3}],
    resultSchema:{type:'object',required:['count'],additionalProperties:false,properties:{count:{const:3}}}};
  const result=Buffer.from(JSON.stringify({schemaVersion:contract.format,sourceId,scope:{kind:'pdf',pageCount:3},data:{count:3},attachments:[]}));
  const files=new Map([['input.pdf',original],['deliverables/caller-result.json',result]]);
  const report=await verifyCallerDelivery(contract,source,'input.pdf','deliverables',async name=>{
    assert.ok(files.has(name));const bytes=files.get(name);return {bytes,info:{hash:hash(bytes),size:bytes.length}};
  });
  const code=await Promise.all(['caller-delivery.ts','caller-delivery-contract.ts','caller-delivery-template.mjs','a2a-contract.ts','delivery-path.ts']
    .map(name=>readFile(new URL('../src/'+name,import.meta.url))));
  assert.equal(report.delivery_valid,true);assert.equal(report.verifierChecksum,hash(Buffer.concat(code)));
  assert.equal(report.result_json_sha256,hash(result));assert.equal(report.files.length,2);
});

test('source document workers generate and read actual Office files with an isolated loader', {timeout:60000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-source-documents-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const documents=new LocalDocuments(root),signal=new AbortController().signal;
  for(const [kind,tool] of [['docx','create_document'],['xlsx','create_spreadsheet'],['pptx','create_presentation']]){
    const args=officeInputs[kind],generated=await documents.execute(tool,args,signal);
    assert.equal(generated.bytes.subarray(0,2).toString(),'PK');
    const read=await documents.execute('read_file',{},signal,{bytes:generated.bytes,name:args.path});
    assert.match(read.document.content,/12800/);
    if(kind==='xlsx'){
      const preview=await documents.execute('preview_spreadsheet',{},signal,{bytes:generated.bytes,name:args.path});
      assert.ok(preview.workbook.sheets.length>=2);
    }
  }
  assert.deepEqual(await readdir(join(root,'document-inputs')),[]);
});
