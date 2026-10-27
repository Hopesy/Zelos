import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile,readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {SkillRuntime,skillRuntimeManifest} from '../dist/skill-runtime.js';
import {logicalMount,relativeExecutionPath} from '../dist/execution-layout.mjs';
import {executionRequest} from '../dist/managed-execution.mjs';
import {pdfFixture} from './document-fixtures.mjs';
test('isolated broker runs the skill without a Docker socket or Python in the application',async()=>{
 const data=process.env.DATA_DIR,ownerId=randomUUID(),taskId=randomUUID(),root=join(data,'workspaces',ownerId,taskId);
 await mkdir(root,{recursive:true});await writeFile(join(root,'original.pdf'),pdfFixture('Skill runtime broker regression'));
 const runtime=new SkillRuntime(join(data,'skill-host'),{privateRoot:join(data,'skill-runs'),mount:async(path,target,readOnly)=>logicalMount(relativeExecutionPath(data,path),target,readOnly)});
 const run=(command,args)=>runtime.execute(root,{id:randomUUID(),taskId,ownerId,args:{skill:'digitize-drawing',command,args}},new AbortController().signal);
 try{
  const doctor=await run('doctor',{});assert.equal(doctor.value.ready,true);assert.match(doctor.value.python,/^\/opt\/skill\//);
  const prepare=await run('prepare',{source:'original.pdf',output:'prepared'});assert.equal(prepare.event,'digitization_receipt');assert.ok(prepare.receipt.files['prepared/input-manifest.json']);
  const manifest=await skillRuntimeManifest('digitize-drawing');assert.equal(prepare.receipt.toolchainChecksum,manifest.checksum);
  await assert.rejects(executionRequest({action:'image',skillImage:'zelos-skill-unapproved:'+'a'.repeat(16)}),/not installed/);
  const records=await readdir(join(data,'skill-host/skill-runs'));assert.equal(records.filter(name=>name.endsWith('.json')).length,2);
 }finally{await runtime.close();}
});
