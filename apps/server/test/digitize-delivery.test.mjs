import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join,relative,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {verifyLocalDigitization} from '../dist/digitization-verifier.js';
import {verificationRequest} from '../dist/delivery-verification.js';

test('digital host verification uses its independent SkillRuntime and host contract',async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-digital-host-'));
  t.after(async()=>{const path=relative(tmpdir(),root);assert.ok(path.startsWith('zelos-digital-host-')&&!isAbsolute(path));await rm(root,{recursive:true,force:true});});
  const bytes=Buffer.from('incomplete source fixture');
  await writeFile(join(root,'original.png'),bytes);
  await mkdir(join(root,'deliverables'));await mkdir(join(root,'scripts'));
  await writeFile(join(root,'scripts/verify_delivery.py'),'raise RuntimeError("untrusted task verifier executed")');
  const request={contract:'zelos.digitized-drawing.v1',directory:'deliverables',sourcePath:'original.png',
    sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,visualImageHashes:[]};
  const report=await verifyLocalDigitization(root,request,new AbortController().signal);
  assert.equal(report.delivery_valid,false);
  assert.equal(report.scope.contract,request.contract);
  assert.match(report.errors.join('\n'),/digitization-result.json/);
  assert.doesNotMatch(report.errors.join('\n'),/untrusted|terminal-result/);
  assert.match(report.verifierChecksum,/^[a-f0-9]{64}$/);
  const {contract,...undeclared}=request;
  assert.throws(()=>verificationRequest.parse(undeclared),/缺少核验合同/);
  assert.throws(()=>verificationRequest.parse({...request,contract:'task-controlled-verifier'}));
});
