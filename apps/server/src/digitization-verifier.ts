import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {SkillRuntime,skillRuntimeManifest} from './skill-runtime.js';
import {verificationRequest,verificationReport} from './delivery-verification.js';

/** The digitization plugin owns its verifier and private runtime. */
export async function verifyLocalDigitization(root:string,raw:unknown,signal:AbortSignal){
  const request=verificationRequest.parse(raw);
  if(request.contract!=='zelos.digitized-drawing.v1')throw Error('数字化核验需要 zelos.digitized-drawing.v1 合同');
  const state=await mkdtemp(join(tmpdir(),'zelos-skill-verifier-')),runtime=new SkillRuntime(state);
  try {
    const result=await runtime.execute(root,{id:randomUUID(),taskId:randomUUID(),args:{skill:'digitize-drawing',command:'verify',args:request}},signal);
    return {...verificationReport.parse(result.value),verifierChecksum:(await skillRuntimeManifest('digitize-drawing')).checksum};
  }finally{await runtime.close();await rm(state,{recursive:true,force:true});}
}
