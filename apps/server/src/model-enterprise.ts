import {rm} from './guarded-fs.mjs';
import {tmpdir} from 'node:os';
import {join,resolve,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PluginProcess} from './plugin-process.js';
import {pluginEventStream} from './plugin-event-stream.mjs';
import {privateTemporary} from './private-temporary.js';
import {createHash} from 'node:crypto';

type CachedWorker={worker:PluginProcess;directory:string;active:number;timer?:NodeJS.Timeout};
const cachedWorkers=new Map<string,CachedWorker>();
async function closeWorker(value:CachedWorker){clearTimeout(value.timer);await value.worker.close();const inside=relative(resolve(tmpdir()),value.directory);if(inside.startsWith('zelos-enterprise-')&&!inside.includes('..'))await rm(value.directory,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
export async function closeEnterpriseWorkers(){const values=[...cachedWorkers.values()];cachedWorkers.clear();await Promise.allSettled(values.map(closeWorker));}

export const vertexCredentialKey='ZELOS_VERTEX_CREDENTIAL_JSON';
export function enterpriseCredential(provider:string,value:any){
 if(!['amazon-bedrock','google-vertex'].includes(provider)||value?.type!=='api_key')return value;
 if(value.key){if(provider==='amazon-bedrock'&&value.env?.AWS_REGION&&!/^[-a-z0-9]+$/.test(value.env.AWS_REGION))throw Error('AWS 区域格式无效');return {type:'api_key',key:String(value.key),...(provider==='amazon-bedrock'&&value.env?.AWS_REGION?{env:{AWS_REGION:value.env.AWS_REGION}}:{})};}
 const env=value.env||{};
 if(provider==='amazon-bedrock'){
  if(!env.AWS_ACCESS_KEY_ID||!env.AWS_SECRET_ACCESS_KEY||!/^[-a-z0-9]+$/.test(env.AWS_REGION||''))throw Error('请提供此账号自己的 AWS Access Key、Secret Key 和区域');
  return {type:'api_key',env:{AWS_ACCESS_KEY_ID:String(env.AWS_ACCESS_KEY_ID),AWS_SECRET_ACCESS_KEY:String(env.AWS_SECRET_ACCESS_KEY),AWS_REGION:env.AWS_REGION,...(env.AWS_SESSION_TOKEN?{AWS_SESSION_TOKEN:String(env.AWS_SESSION_TOKEN)}:{})}};
 }
 if(!/^[a-zA-Z0-9:._-]+$/.test(env.GOOGLE_CLOUD_PROJECT||'')||!/^[-a-z0-9]+$/.test(env.GOOGLE_CLOUD_LOCATION||''))throw Error('请提供 Google Cloud 项目和区域');
 let json;try{json=JSON.parse(env[vertexCredentialKey]);}catch{throw Error('请粘贴有效的 Google Cloud 凭据 JSON');}
 const fields=json.type==='service_account'?['type','project_id','private_key_id','private_key','client_email','client_id']:json.type==='authorized_user'?['type','client_id','client_secret','refresh_token','quota_project_id']:[];
 if(!fields.length||json.type==='service_account'&&(!json.private_key||!json.client_email)||json.type==='authorized_user'&&(!json.client_id||!json.client_secret||!json.refresh_token))throw Error('支持服务账号或 gcloud 导出的用户 ADC JSON；外部命令和宿主文件凭据不读取');
 const credentials=Object.fromEntries(fields.filter(key=>typeof json[key]==='string').map(key=>[key,json[key]]));
 credentials.token_uri='https://oauth2.googleapis.com/token';credentials.universe_domain='googleapis.com';
 return {type:'api_key',env:{GOOGLE_CLOUD_PROJECT:env.GOOGLE_CLOUD_PROJECT,GOOGLE_CLOUD_LOCATION:env.GOOGLE_CLOUD_LOCATION,[vertexCredentialKey]:JSON.stringify(credentials)}};
}
export function enterpriseLogin(provider:string,fallback:any){
 if(!['amazon-bedrock','google-vertex'].includes(provider))return fallback;
 return async(interaction:any)=>{
  const ask=async(type:string,message:string,optional=false)=>{interaction.signal.throwIfAborted();const value=await interaction.prompt({type,message,optional});interaction.signal.throwIfAborted();return value;};
  const aws=provider==='amazon-bedrock';
  const method=await interaction.prompt({type:'select',message:aws?'选择 Amazon Bedrock 认证方式':'选择 Google Vertex 认证方式',options:aws?[{id:'bearer-token',label:'Bearer Token'},{id:'iam',label:'AWS IAM / 临时凭据'}]:[{id:'api-key',label:'API Key'},{id:'json',label:'服务账号 / 用户 ADC JSON'}]});
  if(method==='api-key')return {type:'api_key',key:await ask('secret','Google Cloud API Key')};
  if(method==='bearer-token')return {type:'api_key',key:await ask('secret','Bedrock Bearer Token'),env:{AWS_REGION:await ask('text','AWS 区域，例如 us-east-1')}};
  if(aws&&method==='iam')return enterpriseCredential(provider,{type:'api_key',env:{AWS_ACCESS_KEY_ID:await ask('secret','AWS Access Key ID'),AWS_SECRET_ACCESS_KEY:await ask('secret','AWS Secret Access Key'),AWS_SESSION_TOKEN:await ask('secret','AWS Session Token（临时凭据必填，长期密钥可跳过）',true),AWS_REGION:await ask('text','AWS 区域，例如 us-east-1')}});
  if(!aws&&method==='json')return enterpriseCredential(provider,{type:'api_key',env:{GOOGLE_CLOUD_PROJECT:await ask('text','Google Cloud 项目 ID'),GOOGLE_CLOUD_LOCATION:await ask('text','Google Cloud 区域，例如 us-central1'),[vertexCredentialKey]:await ask('secret','粘贴服务账号或用户 ADC 的凭据 JSON')}});
  throw Error('认证方式无效');
 };
}

/** AWS and Google clients consult ambient variables even when scoped values
 * are empty. Use a private process with only this request's account material. */
export function enterpriseStream(method:string,model:any,context:any,options:any={},storage:any={}){
 return pluginEventStream(async(update:(event:any)=>void)=>{
  options.signal?.throwIfAborted();
  if(options.fetch&&options.fetch!==globalThis.fetch)throw Error('此企业云接口不支持自定义 fetch，请使用运行环境的网络代理配置');
  let proxy:string|undefined;if(options.zelosHttpProxy){const url=new URL(options.zelosHttpProxy);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('模型代理地址无效');proxy=url.href;}
  // Native Codex continuation is socket-local. Keep its isolated process for
  // this exact session/auth/network identity, instead of losing the connection
  // between turns. No other account or conversation may reuse the process.
  const cached=model.api==='openai-codex-responses'&&options.sessionId&&['auto','websocket','websocket-cached'].includes(options.transport||'auto');
  const key=cached?createHash('sha256').update(JSON.stringify([storage.home,storage.ownerId,storage.workspaceId,storage.taskId,options.sessionId,model.provider,model.baseUrl,options.apiKey,options.env,proxy,options.zelosHttpIdleTimeoutMs])).digest('hex'):undefined;
  let value=key?cachedWorkers.get(key):undefined;
  if(value?.worker.closed){cachedWorkers.delete(key!);await closeWorker(value);value=undefined;}
  if(!value){const directory=process.platform==='win32'?'':privateTemporary('enterprise'),env:NodeJS.ProcessEnv={...(directory?{HOME:directory,USERPROFILE:directory,APPDATA:directory}:{}),PI_OFFLINE:'1',AWS_EC2_METADATA_DISABLED:'true',ELECTRON_RUN_AS_NODE:'1'};
    if(proxy){env.HTTP_PROXY=env.HTTPS_PROXY=proxy;env.NO_PROXY='';}
    for(const name of ['SystemRoot','SYSTEMROOT','WINDIR','PATH','Path','TEMP','TMP','LANG'])if(process.env[name])env[name]=process.env[name];
    value={worker:new PluginProcess(process.execPath,[fileURLToPath(new URL('./model-enterprise-worker.mjs',import.meta.url))],directory||undefined,env,undefined,false,{...storage,privateHome:true,category:'enterprise'}),directory,active:0};if(key)cachedWorkers.set(key,value);
  }
  clearTimeout(value.timer);value.active++;const {worker}=value;
  // Telemetry spans are process-local handles. Pi 1.4 renamed this option;
  // forwarding a JSON copy loses methods (or fails on cyclic adapter state).
  const callbacks=['onPayload','onResponse','onProviderStreamEvent','transformHeaders'],portable={...options,signal:undefined,fetch:undefined,telemetry:undefined,telemetryContext:undefined};
  for(const key of callbacks)portable[key]=typeof options[key]==='function';
  try{return await worker.request({type:'model',method,model,context,options:portable},options.signal,async call=>{
    if(call.method==='update'){update(call.args[0]);return;}
    if(callbacks.includes(call.method)){const value=await options[call.method]?.(...call.args);return call.method==='onPayload'?{value,mutation:call.args[0]}:value;}
    throw Error('企业模型回调无效');
   });
  }finally{value.active--;if(!key)await closeWorker(value);else if(!value.active){const current=value;current.timer=setTimeout(()=>{if(cachedWorkers.get(key)===current){cachedWorkers.delete(key);void closeWorker(current).catch(()=>{});}},300000);current.timer.unref();}}
 });
}
