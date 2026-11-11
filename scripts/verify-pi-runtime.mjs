import {readFile,access} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifyPi} from '../apps/server/scripts/verify-pi.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
export async function runtimeWorkerSources(){
 const docker=await readFile(resolve(root,'packages/execution-runtime/Dockerfile'),'utf8');
 return [...docker.matchAll(/^COPY (apps\/server\/[^\s]+\.(?:mjs|cjs)) /gm)].map(match=>match[1]).sort();
}
export async function verifyPiRuntime(){
 const service=await verifyPi(resolve(root,'apps/server'));
 await verifyPi(resolve(root,'packages/execution-runtime'),{installed:false,reference:service.version});
 const sources=await runtimeWorkerSources(),included=new Set(sources.map(source=>resolve(root,source)));
 for(const source of sources){const path=resolve(root,source),code=await readFile(path,'utf8');
  for(const match of code.matchAll(/(?:from\s*|import\s*\(|require\s*\(|createRequire\(import\.meta\.url\)\s*\()\s*['"](\.{1,2}\/[^'"]+\.(?:mjs|cjs))['"]/g)){
   const dependency=resolve(dirname(path),match[1]);await access(dependency);if(!included.has(dependency))throw Error(`执行镜像缺少插件依赖：${source} → ${match[1]}`);
  }
 }
 return {...service,workerSources:sources};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))console.log(JSON.stringify(await verifyPiRuntime(),null,2));
