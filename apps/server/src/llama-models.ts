import {BadRequestException,ConflictException,Inject,Injectable,type OnApplicationBootstrap,type OnModuleDestroy} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {Database} from './database.js';
import {ModelAccounts} from './model-accounts.js';
import {HuggingFaceClient,LlamaClient,llamaServerUrl} from './llama-native.js';
import {redactModelSecrets} from './model-headers.js';

type Request={action:'load'|'unload'|'download';model:string;replace?:boolean;gatedAccepted?:boolean;idempotencyKey:string};
type Operation=Request&{id:string;status:'running'|'completed'|'failed'|'cancelled'|'interrupted';started:string;finished?:string;progress?:{message:string;ratio?:number;detail?:string};error?:string;warning?:string};
const hfCredential='zelos:huggingface';
@Injectable()
export class LlamaModels implements OnApplicationBootstrap,OnModuleDestroy{
 private locks=new Map<string,Promise<unknown>>();
 private active=new Map<string,{controller:AbortController;done:Promise<void>;operation:Operation}>();
 constructor(@Inject(Database) private db:Database,@Inject(ModelAccounts) private accounts:ModelAccounts){}
 async onApplicationBootstrap(){await this.db.query(`UPDATE llama_operations SET operation=operation||$1::jsonb WHERE operation->>'status'='running'`,[JSON.stringify({status:'interrupted',finished:new Date().toISOString(),error:'应用已重启。请刷新服务状态后重试；未自动重复执行。'})]);}
 async onModuleDestroy(){for(const value of this.active.values())value.controller.abort();await Promise.allSettled([...this.active.values()].map(value=>value.done));}
 private async locked<T>(owner:string,fn:()=>Promise<T>):Promise<T>{const previous=this.locks.get(owner)||Promise.resolve();const next=previous.catch(()=>{}).then(fn);this.locks.set(owner,next);try{return await next;}finally{if(this.locks.get(owner)===next)this.locks.delete(owner);}}
 private async connection(owner:string){const secret=await this.accounts.credentials(owner).read('llama.cpp');if(secret?.type!=='api_key'||!secret.env?.LLAMA_BASE_URL)throw new BadRequestException('请先连接 llama.cpp 服务');return {client:new LlamaClient(llamaServerUrl(secret.env.LLAMA_BASE_URL),secret.key),secret};}
 private async save(owner:string,operation:Operation){await this.db.query(`INSERT INTO llama_operations(owner_id,operation) VALUES($1,$2) ON CONFLICT(owner_id) DO UPDATE SET operation=$2`,[owner,JSON.stringify(operation)]);}
 async state(owner:string,refresh=false){
  const stored=await this.accounts.credentials(owner).read('llama.cpp'),hf=await this.accounts.credentials(owner).read(hfCredential);
  const active=this.active.get(owner),operation=active?{...active.operation,status:'running'}:(await this.db.one('SELECT operation FROM llama_operations WHERE owner_id=$1',[owner]))?.operation||null;
  const value={connected:stored?.type==='api_key'&&Boolean(stored.env?.LLAMA_BASE_URL),url:stored?.type==='api_key'?stored.env?.LLAMA_BASE_URL||'':'',hasKey:stored?.type==='api_key'&&Boolean(stored.key),hasHfToken:Boolean(hf),operation};
  if(!value.connected||!refresh)return value;
  try{const {client}=await this.connection(owner);return {...value,models:await client.list({reload:true})};}catch(error){return {...value,error:redactModelSecrets(error instanceof Error?error.message:'服务连接失败',stored?.type==='api_key'?[stored.key||'']:[])};}
 }
 async connect(owner:string,value:{url:string;apiKey?:string;hfToken?:string}){return this.locked(owner,async()=>{
  if(this.active.has(owner))throw new ConflictException('请等待当前模型操作结束，或先取消');
  let url:string;try{url=llamaServerUrl(value.url);}catch(error){throw new BadRequestException((error as Error).message);}
  const store=this.accounts.credentials(owner),previous=await store.read('llama.cpp');
  const key=value.apiKey|| (previous?.type==='api_key'&&previous.env?.LLAMA_BASE_URL===url?previous.key:undefined);
  try{await new LlamaClient(url,key).list();}catch(error){throw new BadRequestException(redactModelSecrets((error as Error).message,[key||'']));}
  await store.modify('llama.cpp',async()=>({type:'api_key',key,env:{LLAMA_BASE_URL:url}}));
  if(value.hfToken!==undefined){if(value.hfToken)await store.modify(hfCredential,async()=>({type:'api_key',key:value.hfToken}));else await store.delete(hfCredential);}
  const refreshed=await this.accounts.refreshModels(owner,'llama.cpp');this.accounts.configurationChanged(owner);
  return {...await this.state(owner,true),warning:refreshed.warning};
 });}
 async disconnect(owner:string){return this.locked(owner,async()=>{if(this.active.has(owner))throw new ConflictException('请先取消当前模型操作');await this.accounts.logout(owner,'llama.cpp');await this.accounts.credentials(owner).delete(hfCredential);return this.state(owner);});}
 private async hf(owner:string){const value=await this.accounts.credentials(owner).read(hfCredential);return {client:new HuggingFaceClient(value?.type==='api_key'?value.key:undefined),token:value?.type==='api_key'?value.key:undefined};}
 async search(owner:string,query:string){const {client,token}=await this.hf(owner);try{return await client.search(query);}catch(error){throw new BadRequestException(redactModelSecrets((error as Error).message,[token||'']));}}
 async details(owner:string,id:string){const {client,token}=await this.hf(owner);try{return await client.details(id);}catch(error){throw new BadRequestException(redactModelSecrets((error as Error).message,[token||'']));}}
 async start(owner:string,request:Request){return this.locked(owner,async()=>{
  const prior=this.active.get(owner)?.operation||(await this.db.one('SELECT operation FROM llama_operations WHERE owner_id=$1',[owner]))?.operation;
  if(prior?.idempotencyKey===request.idempotencyKey){if(prior.action!==request.action||prior.model!==request.model||Boolean(prior.replace)!==Boolean(request.replace))throw new ConflictException('操作标识已被其他请求使用');return prior;}
  if(this.active.has(owner))throw new ConflictException('已有模型操作正在进行');
  const {client,secret}=await this.connection(owner);
  if(request.action==='download'){
   const match=/^([\w.-]+\/[\w.-]+):([\w.-]+)$/.exec(request.model);if(!match)throw new BadRequestException('请选择仓库和量化版本');
   const detail=await this.details(owner,match[1]!);if(!detail.quantizations.some((q:any)=>q.name===match[2]))throw new BadRequestException('量化版本已变化，请刷新仓库');
   if(detail.gated&&!request.gatedAccepted)throw new BadRequestException('此仓库需要先接受 Hugging Face 条款，并为模型服务配置访问权限');
  }
  const catalog=await client.list(),existing=catalog.find((item:any)=>item.id===request.model);
  if(request.action!=='download'&&!existing)throw new BadRequestException('模型不存在，请刷新列表');
  const previous=request.action==='load'&&request.replace?catalog.filter((item:any)=>item.id!==request.model&&['loaded','sleeping'].includes(item.status.value)).map((item:any)=>item.id):[];
  const operation:Operation={...request,id:randomUUID(),status:'running',started:new Date().toISOString()},controller=new AbortController();
  await this.save(owner,operation);
  const state={controller,operation,done:Promise.resolve()};this.active.set(owner,state);
  state.done=this.execute(owner,client,operation,controller,previous,[secret.key||'']);void state.done.catch(error=>console.error('llama operation persistence:',redactModelSecrets((error as Error).message,[secret.key||''])));return {...operation};
 });}
 private async execute(owner:string,client:InstanceType<typeof LlamaClient>,operation:Operation,controller:AbortController,previous:string[],secrets:string[]){
  let persist=Promise.resolve(),lastSaved=0;const progress=(value:any)=>{operation.progress={message:String(value.message||''),...(Number.isFinite(value.ratio)?{ratio:Math.max(0,Math.min(1,value.ratio))}:{}),...(value.detail?{detail:redactModelSecrets(String(value.detail),secrets)}:{})};if(Date.now()-lastSaved>500){lastSaved=Date.now();const snapshot=structuredClone(operation);persist=persist.catch(()=>{}).then(()=>this.save(owner,snapshot));}};
  const unloaded:string[]=[];
  try{
   for(const id of previous){progress({message:'正在释放其他模型'});await client.unloadAndWait(id,controller.signal);unloaded.push(id);}
   if(operation.action==='load')await client.loadAndWait(operation.model,progress,controller.signal);
   else if(operation.action==='download')await client.downloadAndWait(operation.model,progress,controller.signal);
   else await client.unloadAndWait(operation.model,controller.signal);
   controller.signal.throwIfAborted();operation.status='completed';
  }catch(error){
   operation.status=controller.signal.aborted?'cancelled':'failed';operation.error=controller.signal.aborted?'操作已取消':redactModelSecrets((error as Error).message,secrets).slice(0,1000);
   const restoration:string[]=[];
   if(operation.action!=='unload')try{await client.unloadAndWait(operation.model,AbortSignal.timeout(60000));}catch(error){restoration.push('停止当前模型失败：'+(error as Error).message);}
   for(const id of unloaded)try{await client.loadAndWait(id,()=>{},AbortSignal.timeout(60000));}catch(error){restoration.push(`恢复 ${id} 失败：`+(error as Error).message);}
   if(restoration.length)operation.warning=redactModelSecrets(restoration.join('；'),secrets).slice(0,1000);
  }finally{
   try{const refreshed=await this.accounts.refreshModels(owner,'llama.cpp');if(refreshed.warning)operation.warning=[operation.warning,refreshed.warning].filter(Boolean).join('；');this.accounts.configurationChanged(owner);}catch(error){operation.warning=redactModelSecrets((error as Error).message,secrets).slice(0,1000);}
   operation.finished=new Date().toISOString();await persist.catch(()=>{});try{await this.save(owner,operation);}finally{this.active.delete(owner);}
  }
 }
 async cancel(owner:string,id:string){const value=this.active.get(owner);if(!value||value.operation.id!==id)throw new ConflictException('操作已结束，请刷新状态');value.controller.abort();value.operation.progress={message:'正在取消并恢复模型…'};return {...value.operation,status:'running',progress:value.operation.progress};}
}
