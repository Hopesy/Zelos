import {dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import type {ModelRuntime} from '@earendil-works/pi-coding-agent';
const sdk=dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
export const {LlamaClient,normalizeLlamaServerUrl}=await import(pathToFileURL(resolve(sdk,'extensions/llama/client.js')).href);
export const {HuggingFaceClient}=await import(pathToFileURL(resolve(sdk,'extensions/llama/huggingface.js')).href);
const {createLlamaProvider}=await import(pathToFileURL(resolve(sdk,'extensions/llama/provider.js')).href);
/** The native provider is installed explicitly; its terminal UI is replaced by
 * the authenticated desktop management panel. Never read ambient HF tokens. */
export function llamaServerUrl(value:string){const url=new URL(value);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw Error('请输入不含凭据和查询参数的 HTTP(S) 地址');return normalizeLlamaServerUrl(url.href);}
export function registerLlamaProvider(runtime:ModelRuntime){
 if(runtime.getProvider('llama.cpp'))return;
 const {provider}=createLlamaProvider();
 // Login is account scoped too: never inherit the business server's LLAMA_* env.
 provider.auth.apiKey.login=async(interaction:any)=>{
  const url=llamaServerUrl((await interaction.prompt({type:'text',message:'llama.cpp 服务地址',placeholder:'http://127.0.0.1:8080'})).trim()||'http://127.0.0.1:8080');
  const key=(await interaction.prompt({type:'secret',message:'API Key（可选）',optional:true})).trim();
  await new LlamaClient(url,key||undefined).list({signal:interaction.signal});
  return {type:'api_key',key:key||undefined,env:{LLAMA_BASE_URL:url}};
 };
 runtime.registerNativeProvider(provider);
}
