import {randomUUID} from 'node:crypto';
import {SkillRuntime,skillRuntimeManifest} from './skill-runtime.js';
import {verificationRequest,verificationReport} from './delivery-verification.js';
import {privateProcessStorage} from './plugin-storage.mjs';

/** The digitization plugin owns its verifier and private runtime. */
export async function verifyLocalDigitization(root:string,raw:unknown,signal:AbortSignal,options:{runtime?:SkillRuntime;scope?:{id:string;taskId:string;workspaceId?:string;shellSandbox?:'windows-mxc';settingsVersion?:string;environment?:{[key:string]:string}};storage?:any}={}){
  const request=verificationRequest.parse(raw);
  if(request.contract!=='zelos.digitized-drawing.v1')throw Error('数字化核验需要 zelos.digitized-drawing.v1 合同');
  const selected=options.runtime?undefined:privateProcessStorage(options.storage),runtime=options.runtime||new SkillRuntime(selected!.stateDir,undefined,selected!.processes);
  try {
    const result=await runtime.execute(root,{...(options.scope||{id:randomUUID(),taskId:randomUUID()}),args:{skill:'digitize-drawing',command:'verify',args:request}},signal);
    return {...verificationReport.parse(result.value),verifierChecksum:(await skillRuntimeManifest('digitize-drawing')).checksum};
  }finally{if(!options.runtime)await runtime.close();}
}
