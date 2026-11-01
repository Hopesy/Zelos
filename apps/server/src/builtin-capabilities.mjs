import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {homedir} from 'node:os';

// The release owns this descriptor; project settings cannot replace its refs.
const descriptor=new URL('./builtin-capabilities.json',import.meta.url);
/** @param {string} name
 * @param {{signal?:AbortSignal,progress?:(value:any)=>void,cache?:string,registry?:string|URL}} options */
export async function prepareBuiltinCapability(name,{signal,progress,cache,registry=descriptor}={}){
  signal?.throwIfAborted();
  const text=await readFile(registry,'utf8').catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  if(text===null)return null; // Source/full deployments keep their installed dependencies.
  if(text.length>65536)throw Error('内置能力目录超过大小限制');
  const catalog=JSON.parse(text);
  if(catalog.schema!==1||!catalog.capabilities||!['cad','ocr'].includes(name)||!catalog.capabilities[name])throw Error('内置能力目录缺少 '+name);
  const {prepareCapability}=await import('./capability-artifacts.mjs');
  const directory=cache||process.env.ZELOS_CAPABILITY_CACHE||join(process.env.ZELOS_HOME||process.env.ZELOS_USER_DATA||join(homedir(),'.zelos'),'cache','capabilities');
  try{return (await prepareCapability(catalog.capabilities[name],directory,signal,progress)).runtime;}
  catch(error){signal?.throwIfAborted();throw Error(`${name==='cad'?'CAD 图纸':'OCR 文字识别'}运行环境准备失败：${error.message}`,{cause:error});}
}
