import { storage } from './storage.js';
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, type OnModuleDestroy } from '@nestjs/common';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { Database } from './database.js';
import { Config } from './config.js';
import { redactModelSecrets } from './model-headers.js';
import { nativeModelCatalog } from './model-capabilities.js';
import { accountProviderBoundary } from './model-provider-boundary.js';
import { modelCatalogStore } from './model-catalog-store.js';
import {closeEnterpriseWorkers} from './model-enterprise.js';
import {enterpriseCredential,enterpriseLogin,vertexCredentialKey} from './model-enterprise.js';
import {registerLlamaProvider} from './llama-native.js';

export type ModelCredentialStore = NonNullable<NonNullable<Parameters<typeof ModelRuntime.create>[0]>['credentials']>;
export function isolateModelAuth(runtime:ModelRuntime,processStorage?:any) {
  for(const provider of runtime.getProviders()){
    const auth=provider.auth,original=auth?.apiKey;if(!original)continue;
    runtime.registerNativeProvider({...accountProviderBoundary(provider,{},processStorage),auth:{...auth,apiKey:{...original,
      login:enterpriseLogin(provider.id,original.login),
      check:async input=>input.credential?{type:'api_key',source:'stored'}:undefined,
      resolve:async input=>{
        if(!input.credential)return;
        const credential=enterpriseCredential(provider.id,input.credential);
        if(provider.id==='amazon-bedrock'&&credential.env?.AWS_ACCESS_KEY_ID)return {auth:{},env:credential.env,source:'account IAM credentials'};
        if(provider.id==='google-vertex'&&credential.env?.[vertexCredentialKey])return {auth:{apiKey:'gcp-vertex-credentials'},env:credential.env,source:'account Google Cloud credentials'};
        return original.resolve({...input,credential,ctx:{env:async()=>undefined,fileExists:async()=>false}});
      },
    }}});
  }
}
type Credential = NonNullable<Awaited<ReturnType<ModelCredentialStore['read']>>>;
type Interaction = Parameters<ModelRuntime['login']>[2];
type Prompt = Parameters<Interaction['prompt']>[0];
type Flow = { id:string; owner:string; provider:string; status:'pending'|'completed'|'failed'|'cancelled';
  controller:AbortController; expiresAt:number; timer:NodeJS.Timeout; events:Parameters<Interaction['notify']>[0][];
  prompt?:Prompt & {id:string}; answer?:(text:string)=>void; error?:string; secrets:string[]; done?:Promise<void> };

/** Built-in Pi auth, backed by encrypted account-scoped credentials. No personal
 * Pi auth.json, ambient server keys, credentials files or shell key resolvers. */
@Injectable()
export class ModelAccounts implements OnModuleDestroy {
  private flows=new Map<string,Flow>();
  private changed=new Set<(owner:string)=>void>();
  constructor(@Inject(Database) private db:Database,@Inject(Config) private config:Config){}
  onChanged(listener:(owner:string)=>void){this.changed.add(listener);return()=>this.changed.delete(listener);}
  private change(owner:string){for(const listener of this.changed)listener(owner);}
  configurationChanged(owner:string){this.change(owner);}
  async onModuleDestroy(){for(const flow of this.flows.values())flow.controller.abort();await Promise.allSettled([...this.flows.values()].map(flow=>flow.done));for(const flow of this.flows.values())clearTimeout(flow.timer);await closeEnterpriseWorkers();}
  credentials(owner:string,secrets:string[]=[]):ModelCredentialStore {
    const remember=(value:Credential|undefined)=>{if(value){const parts=[...['key','access','refresh'].map(key=>(value as any)[key]),...Object.values((value as any).env||{})];try{const json=JSON.parse((value as any).env?.[vertexCredentialKey]||'{}');for(const key of ['private_key','client_secret','refresh_token'])if(json[key])parts.push(json[key]);}catch{}for(const text of parts){if(typeof text==='string'&&text&&!secrets.includes(text))secrets.push(text);}secrets.sort((a,b)=>b.length-a.length);}return value;};
    const decode=(row:any)=>remember(row?.secret?JSON.parse(this.config.decrypt(row.secret)):undefined);
    return {
      read:async(provider,options)=>{options?.signal?.throwIfAborted();return decode(await this.db.one('SELECT secret FROM model_credentials WHERE owner_id=$1 AND provider=$2',[owner,provider]));},
      list:async options=>{options?.signal?.throwIfAborted();return this.db.rows('SELECT provider AS "providerId",kind AS type FROM model_credentials WHERE owner_id=$1 ORDER BY provider',[owner]);},
      modify:async(provider,fn,options)=>this.db.transaction(async tx=>{
        options?.signal?.throwIfAborted();await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
        const row=(await tx.query('SELECT secret FROM model_credentials WHERE owner_id=$1 AND provider=$2',[owner,provider])).rows[0];
        const current=decode(row);let next=await fn(current);options?.signal?.throwIfAborted();
        if(next){next=enterpriseCredential(provider,next) as Credential;remember(next);await tx.query(`INSERT INTO model_credentials(owner_id,provider,kind,secret) VALUES($1,$2,$3,$4)
          ON CONFLICT(owner_id,provider) DO UPDATE SET kind=$3,secret=$4,revision=model_credentials.revision+1,updated=now()`,[owner,provider,next.type,this.config.encrypt(JSON.stringify(next))]);}
        return next||current;
      }),
      delete:async(provider,options)=>{await this.db.transaction(async tx=>{options?.signal?.throwIfAborted();await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);await tx.query('DELETE FROM model_credentials WHERE owner_id=$1 AND provider=$2',[owner,provider]);
        await tx.query(`UPDATE tasks SET model_catalog=jsonb_set(model_catalog,'{models}',
          (SELECT COALESCE(jsonb_agg(CASE WHEN item->>'provider'=$2 THEN item||'{"available":false}'::jsonb ELSE item END ORDER BY ord),'[]'::jsonb)
           FROM jsonb_array_elements(model_catalog->'models') WITH ORDINALITY AS entries(item,ord)))
          WHERE owner_id=$1 AND jsonb_typeof(model_catalog->'models')='array'`,[owner,provider]);
      });this.change(owner);},
    };
  }
  async runtime(owner:string,secrets:string[]=[]){
    const runtime=await ModelRuntime.create({credentials:this.credentials(owner,secrets),modelsPath:null,modelsStore:modelCatalogStore(storage.userPath(this.config.dataDir,owner,'model-accounts','catalog.json')),allowModelNetwork:false,refreshOnCreate:false});
    registerLlamaProvider(runtime);isolateModelAuth(runtime,{home:this.config.dataDir,ownerId:owner});await runtime.refresh({allowNetwork:false});return runtime;
  }
  async list(owner:string,sessionProviders:{id:string;name:string;oauth?:boolean;apiKey?:boolean;oauthLabel?:string}[]=[],ready=false){
    const runtime=await nativeModelCatalog(),saved=await this.credentials(owner).list();
    const providers=runtime.getProviders().filter(provider=>provider.id!=='azure-openai-responses'&&(provider.id==='llama.cpp'||['chat','image','classifier'].some(type=>runtime.getModelsOfType(type as 'chat',provider.id).length))&& (provider.auth?.oauth||provider.auth?.apiKey?.login)).map(provider=>({id:provider.id,name:provider.name,
      capabilities: ['chat','image','classifier'].filter(type=>runtime.getModelsOfType(type as 'chat',provider.id).length),
      methods:[...(provider.auth?.oauth?[{type:'oauth',label:provider.auth.oauth.loginLabel||'浏览器登录'}]:[]),...(provider.auth?.apiKey?.login?[{type:'api_key',label:'使用 API Key'}]:[])],
      connected:saved.some(item=>item.providerId===provider.id),authType:saved.find(item=>item.providerId===provider.id)?.type,
    }));
    // Runtime registrations also include built-in auth wrappers and our custom
    // endpoint. Only new supplier IDs belong to the current session's extensions.
    const known=new Set([...runtime.getProviders().map(provider=>provider.id),'zelos']);
    const additional=sessionProviders.filter(provider=>{
      if(known.has(provider.id)||!provider.oauth&&!provider.apiKey)return false;
      known.add(provider.id);return true;
    }).map(provider=>({id:provider.id,name:provider.name,session:true,ready,
      methods:[...(provider.oauth?[{type:'oauth',label:provider.oauthLabel||'浏览器登录'}]:[]),...(provider.apiKey?[{type:'api_key',label:'使用 API Key'}]:[])],
      connected:saved.some(item=>item.providerId===provider.id),authType:saved.find(item=>item.providerId===provider.id)?.type,
    }));
    return [...providers,...additional];
  }
  async models(owner:string,provider:string){const runtime=await this.runtime(owner);if(!runtime.getProvider(provider))throw new NotFoundException('模型供应商不存在');return ['chat','image','classifier'].flatMap(type=>runtime.getModelsOfType(type as 'chat',provider).map(model=>({id:model.id,name:model.name,api:model.api,type})));}
  async refreshModels(owner:string,provider:string){
    const secrets:string[]=[],runtime=await this.runtime(owner,secrets);if(!runtime.getProvider(provider))throw new NotFoundException('模型供应商不存在');
    const result=await runtime.refresh({providers:[provider],allowNetwork:true,signal:AbortSignal.timeout(30000)});
    return {models:['chat','image','classifier'].flatMap(type=>runtime.getModelsOfType(type as 'chat',provider).map(model=>({id:model.id,name:model.name,api:model.api,type}))),
      warning:result.errors.size?redactModelSecrets([...result.errors.values()].map(error=>error.message).join('；'),secrets):undefined,refreshedAt:new Date().toISOString()};
  }
  async start(owner:string,provider:string,type:'oauth'|'api_key',runtimeOverride?:ModelRuntime,onConnected?:()=>Promise<void>){
    if(provider==='azure-openai-responses')throw new BadRequestException('请在自定义接口中配置 Azure 服务地址和部署名称');
    const secrets:string[]=[],runtime=runtimeOverride||await this.runtime(owner,secrets),entry=runtime.getProvider(provider);
    if(!entry||(type==='oauth'?!entry.auth?.oauth:!entry.auth?.apiKey?.login))throw new BadRequestException('此供应商不支持该登录方式');
    for(const flow of this.flows.values())if(flow.owner===owner&&flow.status==='pending')this.cancel(owner,flow.id);
    const id=randomUUID(),controller=new AbortController();
    const flow:Flow={id,owner,provider,status:'pending',controller,expiresAt:Date.now()+10*60_000,events:[],secrets,timer:setTimeout(()=>this.expire(id),10*60_000)};flow.timer.unref();this.flows.set(id,flow);
    const loginRuntime=runtime;
    const safeUrl=(value:string)=>{const url=new URL(value);if(url.username||url.password||!['https:','http:'].includes(url.protocol)||url.protocol==='http:'&&!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw Error('供应商返回的登录链接无效');return value;};
    flow.done=loginRuntime.login(provider,type,{
      signal:controller.signal,
      notify:event=>{controller.signal.throwIfAborted();if(event.type==='auth_url')safeUrl(event.url);if(event.type==='device_code')safeUrl(event.verificationUri);if(event.type==='info')for(const link of event.links||[])safeUrl(link.url);flow.events=[...flow.events.slice(-19),event];},
      prompt:prompt=>new Promise<string>((accept,reject)=>{
        const signal=AbortSignal.any([controller.signal,...(prompt.signal?[prompt.signal]:[])]),promptId=randomUUID();
        const finish=()=>{signal.removeEventListener('abort',abort);if(flow.prompt?.id===promptId){flow.prompt=undefined;flow.answer=undefined;}};
        const abort=()=>{finish();reject(Error('登录已取消'));};
        if(signal.aborted){abort();return;}
        const {signal:_,...display}=prompt;flow.prompt={...display,id:promptId};
        flow.answer=value=>{if(prompt.type==='secret'||prompt.type==='manual_code')flow.secrets.push(value);finish();accept(value);};
        signal.addEventListener('abort',abort,{once:true});
      }),
    },{getDeviceId:()=>owner}).then(async()=>{controller.signal.throwIfAborted();await onConnected?.();flow.status='completed';flow.events=[];this.change(owner);}).catch(error=>{
      flow.status=controller.signal.aborted?'cancelled':'failed';flow.error=controller.signal.aborted?'登录已取消':redactModelSecrets(error instanceof Error?error.message:'登录失败',flow.secrets).slice(0,350);
      flow.events=[];
    }).finally(()=>{flow.prompt=undefined;flow.answer=undefined;flow.secrets=[];clearTimeout(flow.timer);flow.timer=setTimeout(()=>this.flows.delete(id),10*60_000);flow.timer.unref();});
    return this.state(owner,id);
  }
  private expire(id:string){const flow=this.flows.get(id);if(flow?.status==='pending')flow.controller.abort();else this.flows.delete(id);}
  state(owner:string,id:string){const flow=this.flows.get(id);if(!flow||flow.owner!==owner)throw new NotFoundException('登录流程已失效，请重新开始');return {id:flow.id,provider:flow.provider,status:flow.status,expiresAt:flow.expiresAt,events:flow.events,prompt:flow.prompt,error:flow.error};}
  answer(owner:string,id:string,promptId:string,value:string){const flow=this.flows.get(id);this.state(owner,id);if(!flow?.answer||flow.prompt?.id!==promptId||flow.status!=='pending')throw new ConflictException('此登录步骤已经处理，请刷新后继续');if(flow.prompt.type==='select'&&!flow.prompt.options.some(option=>option.id===value))throw new BadRequestException('请选择有效选项');flow.answer(value);return this.state(owner,id);}
  cancel(owner:string,id:string){this.state(owner,id);const flow=this.flows.get(id)!;if(flow.status==='pending'){flow.controller.abort();flow.status='cancelled';flow.events=[];}return this.state(owner,id);}
  async logout(owner:string,provider:string){for(const flow of this.flows.values())if(flow.owner===owner&&flow.provider===provider&&flow.status==='pending')this.cancel(owner,flow.id);await this.credentials(owner).delete(provider);return {ok:true};}
}
