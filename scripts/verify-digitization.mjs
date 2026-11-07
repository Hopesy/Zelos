// Run after the normal server build and private runtime preparation.
import {spawnSync} from 'node:child_process';
import {resolve,join} from 'node:path';
const runtime=resolve('apps/server/dist/skill-runtimes/digitize-drawing');
const run=(file,args)=>{
  const result=spawnSync(file,args,{stdio:'inherit',windowsHide:true,env:{...process.env,PYTHONUTF8:'1',ZELOS_SKILL_NODE:process.execPath,ZELOS_DIGITIZE_TEST_RUNTIME:runtime}});
  if(result.error)throw result.error;if(result.status!==0)throw Error(file+' exited '+result.status);
};
run(process.execPath,['--test','--test-concurrency=1','apps/server/test/digitization-documents.verify.mjs','apps/server/test/digitization-runtime.test.mjs','apps/server/test/digitize-delivery.test.mjs']);
const python=join(runtime,'.venv',process.platform==='win32'?'python.exe':'bin/python');
for(const test of ['digitize-drawing','digitize-documents'])run(python,['-B',`tests/tooling/${test}.test.py`]);
