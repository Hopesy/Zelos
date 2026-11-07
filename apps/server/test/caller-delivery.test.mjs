import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {callerDeliveryContract} from '../dist/caller-delivery-contract.js';
import {verifyCallerDelivery,callerInventoryProblem} from '../dist/caller-delivery.js';
import {buildProjectOutput,projectOutputArchive} from '../dist/project-output.js';
import JSZip from 'jszip';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function fixture(){
  const original=Buffer.from('original bytes'),sourceId='sha256:'+sha(original),fileId=randomUUID();
  const contract=callerDeliveryContract.parse({format:'zelos.caller-output.v1',sources:[{fileId,sha256:sha(original),kind:'pdf',pageCount:3}],
    resultSchema:{type:'object',required:['pages'],additionalProperties:false,properties:{pages:{type:'array',minItems:3,maxItems:3,uniqueItems:true,items:{type:'integer',minimum:1,maximum:3}}}}});
  const source={sourceId,sha256:sha(original),bytes:original.length,references:[{fileId}],scope:'whole-original',disposition:'process'};
  const output={schemaVersion:contract.format,sourceId,scope:{kind:'pdf',pageCount:3},data:{pages:[1,2,3]},attachments:[{path:'evidence.txt',bytes:8,sha256:sha('evidence')}]};
  const contents=new Map([['input/original.pdf',original],['deliverables/evidence.txt',Buffer.from('evidence')]]);
  const read=async path=>{const bytes=path==='deliverables/caller-result.json'?Buffer.from(JSON.stringify(output)):contents.get(path);if(!bytes)throw Error('missing '+path);return {bytes,info:{size:bytes.length,hash:sha(bytes)}};};
  return {contract,source,output,contents,read,verify:()=>verifyCallerDelivery(contract,source,'input/original.pdf','deliverables',read)};
}

test('caller data schema, complete scope and immutable source are independently checked',async()=>{
  const f=fixture(),report=await f.verify();
  assert.equal(report.delivery_valid,true);assert.equal(report.scope.pageCount,3);assert.equal(report.scope.scopeBasis,'caller-declared');
  assert.equal(report.recognition_accuracy_verified,false);assert.equal(report.scope.businessValidation,'receiver-required');assert.equal(report.files.length,3);
  f.output.data.pages=[1,2];await assert.rejects(f.verify,/Schema/);
  f.output.data.pages=[1,2,3];f.output.scope.pageCount=2;await assert.rejects(f.verify,/页范围/);
  f.output.scope.pageCount=3;f.output.sourceId='sha256:'+'0'.repeat(64);await assert.rejects(f.verify,/身份/);
  f.output.sourceId=f.source.sourceId;f.contents.set('input/original.pdf',Buffer.from('modified'));await assert.rejects(f.verify,/原件字节/);
});

test('attachment bytes, duplicate paths, traversal and remote schema references are rejected',async()=>{
  const f=fixture();f.contents.set('deliverables/evidence.txt',Buffer.from('tampered'));await assert.rejects(f.verify,/摘要或大小/);
  f.contents.set('deliverables/evidence.txt',Buffer.from('evidence'));f.output.attachments.push({...f.output.attachments[0],path:'EVIDENCE.txt'});await assert.rejects(f.verify,/路径重复/);
  f.output.attachments=[{...f.output.attachments[0],path:'../outside.txt'}];await assert.rejects(f.verify,/attachments/);
  f.output.attachments=[];f.contract.resultSchema={$ref:'https://example.invalid/schema.json'};await assert.rejects(f.verify,/Schema/);
});

test('every caller original must remain classified in the inventory, aliases share one scope',()=>{
  const {contract,source}=fixture();assert.match(callerInventoryProblem(contract,{}),/登记/);
  const parent={project_sources:{sources:[source]}};assert.equal(callerInventoryProblem(contract,parent),null);
  source.disposition='reference';assert.match(callerInventoryProblem(contract,parent),/process/);
  source.disposition='excluded';assert.equal(callerInventoryProblem(contract,parent),null);
  const alias={...contract.sources[0],fileId:randomUUID()};callerDeliveryContract.parse({...contract,sources:[...contract.sources,alias]});
  assert.throws(()=>callerDeliveryContract.parse({...contract,sources:[...contract.sources,{...alias,pageCount:2}]}),/冲突/);
  assert.throws(()=>callerDeliveryContract.parse({...contract,sources:[...contract.sources,...contract.sources]}),/重复/);
  for(const resultFile of ['../result.json','CON.json','a..b.json'])assert.throws(()=>callerDeliveryContract.parse({...contract,resultFile}));
});

test('caller output uses the standard immutable manifest, checksums and ZIP without a spreadsheet dependency',async()=>{
  const f=fixture(),report=await f.verify(),taskId=randomUUID(),projectTaskId=randomUUID(),bytes=new Map();
  const files=await Promise.all(report.files.map(async item=>{const id=randomUUID();bytes.set(id,(await f.read(item.path)).bytes);
    return {id,path:item.path,name:item.path.split('/').at(-1),sha256:item.sha256,bytes:item.size_bytes,version:1};}));
  const delivery={schemaVersion:'zelos.drawing-delivery.v1',sourceId:f.source.sourceId,taskId,executionEpoch:0,deliveryStatus:'verified',reviewStatus:'pending',recognitionAccuracyVerified:false,
    resultSha256:report.result_json_sha256,scope:report.scope,verifierChecksum:report.verifierChecksum,files,warnings:[],verifiedAt:new Date().toISOString()};
  const archive={schemaVersion:'zelos.project-archive.v1',projectTaskId,executionStatus:'completed',deliveryStatus:'complete',reviewStatus:'pending',recognitionAccuracyVerified:false,
    sourceManifest:{schemaVersion:'zelos.project-sources.v1',revision:1,sources:[f.source]},run:null,relations:{schemaVersion:'zelos.project-relations.v1',revision:0,reviewStatus:'pending',relations:[]},
    entries:[{...f.source,taskId,executionStatus:'completed',deliveryStatus:'verified',reviewStatus:'pending',delivery}],
    files:files.map(file=>({path:'drawings/'+f.source.sha256+'/'+file.path,fileId:file.id,sourceId:f.source.sourceId,taskId,version:file.version,sha256:file.sha256,bytes:file.bytes,role:file.sha256===delivery.resultSha256?'result':'evidence'}))};
  const output=buildProjectOutput(archive);assert.equal(output.drawings[0].format,f.contract.format);assert.equal(output.drawings[0].spreadsheet,undefined);
  const chunks=[];for await(const chunk of projectOutputArchive(output,async file=>bytes.get(file.fileId)))chunks.push(chunk);
  const zip=await JSZip.loadAsync(Buffer.concat(chunks));assert.deepEqual(JSON.parse(await zip.file(output.manifestPath).async('string')),output);
  assert.deepEqual(JSON.parse(await zip.file(output.revisionDirectory+'/'+output.drawings[0].result).async('string')),f.output);
  assert.throws(()=>buildProjectOutput({...archive,files:archive.files.filter(file=>file.role!=='result')}),/缺少必需成果/);
});
