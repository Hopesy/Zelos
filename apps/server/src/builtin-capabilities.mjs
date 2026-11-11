import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {isMainThread,workerData} from 'node:worker_threads';
import {externalProcessResources,hostProcessResources} from './storage-resource-lifecycle.mjs';

export const builtinCapabilityLabels=Object.freeze({cad:'ReCAD 图纸',ocr:'OCR 文字识别',documents:'PDF / Office 文档','pdf-connector':'RePDF 文档','legacy-storage':'历史数据库兼容'});

// The release owns this descriptor; project settings cannot replace its refs.
const descriptor=new URL('./builtin-capabilities.json',import.meta.url);
/** @param {string} name
 * @param {{signal?:AbortSignal,progress?:(value:any)=>void,cache?:string,registry?:string|URL,use?:import('./storage-resource-lifecycle.mjs').StorageResourceUse}} options */
export async function prepareBuiltinCapability(name,{signal,progress,cache,registry=descriptor,use=externalProcessResources}={}){
  signal?.throwIfAborted();
  if(!Object.hasOwn(builtinCapabilityLabels,name))throw Error('未知的内置能力：'+name);
  // Only the host passes these roots to its own workers, after preparation.
  // In particular, nested document workers share the executor's cache root.
  if(!isMainThread&&Object.hasOwn(workerData?.builtinRuntimes||{},name))return workerData.builtinRuntimes[name];
  const text=await readFile(registry,'utf8').catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  if(text===null)return null; // Source execution resolves its installed dependencies.
  if(text.length>65536)throw Error('内置能力目录超过大小限制');
  const catalog=JSON.parse(text);
  if(catalog.schema!==1||!catalog.capabilities||!catalog.capabilities[name])throw Error('内置能力目录缺少 '+name);
  const {prepareCapability}=await import('./capability-artifacts.mjs');
  const directory=cache||process.env.ZELOS_CAPABILITY_CACHE||join(process.env.ZELOS_HOME||process.env.ZELOS_USER_DATA||join(homedir(),'.zelos'),'cache','capabilities');
  try{return (await prepareCapability(catalog.capabilities[name],directory,signal,progress,{use})).runtime;}
  catch(error){signal?.throwIfAborted();throw Error(`${builtinCapabilityLabels[name]}运行环境准备失败：${error.message}`,{cause:error});}
}

export async function builtinCapabilityRequire(name,options={}){
  const runtime=await prepareBuiltinCapability(name,{use:hostProcessResources,...options});
  return createRequire(runtime?join(runtime,'package.json'):import.meta.url);
}

/** Resolve within the verified capability closure; retain Node's package exports. */
export async function importBuiltinDependency(name,specifier,options={}){
  const require=await builtinCapabilityRequire(name,options);
  return import(pathToFileURL(require.resolve(specifier)).href);
}
