import {BadRequestException} from '@nestjs/common';
import {z} from 'zod';
import type {ModelsService,ModelConfig} from './models.js';
import type {Config} from './config.js';
import {modelProviders} from './models.js';
import {contentDigest} from './content-digest.js';
import {resolveModelOptions} from './agent-policy.js';
import {createModelRuntime} from './model-runtime.js';
import {storage} from './storage.js';

const formFields=z.object({model:z.string().trim().min(1).max(200),effort:z.enum(['native','low','medium','high','xhigh','max']),
  outputLimit:z.enum(['native','auto','custom']),maxOutputTokens:z.number().int().min(256).max(65536).nullable().optional(),
  connectionMode:z.enum(['existing','custom']),baseUrl:z.string().max(2000),protocol:z.enum(modelProviders)}).strict();
const draftSchema=formFields.extend({usePurposes:z.boolean().default(true),purposes:z.partialRecord(z.enum(['layout','terminal','topology','review','focused-review','screening','photo','photo-review']),formFields.partial()).default({})});
export const managedConfigurationRequest=z.object({profile:z.string().max(64).optional(),baseProfile:z.string().max(64).optional(),
  basePurposeProfiles:z.record(z.string(),z.string().max(64)).optional(),
  model:z.string().max(200).optional(),protocol:z.enum(modelProviders).optional(),connectionMode:z.enum(['existing','custom']).optional(),
  draft:draftSchema.optional(),apiKey:z.string().max(8192).optional(),requestId:z.string().max(200).optional(),sourceMode:z.enum(['native','custom']).optional()}).strict();

export class ManagedModelConfigurations {
  constructor(private models:ModelsService,private config:Config){}
  async base(owner:string,profile?:string){return profile?this.models.require(owner,undefined,undefined,undefined,undefined,profile):this.models.resolve(owner);}
  async inspect(owner:string,profile?:string){
    const model=await this.base(owner,profile),options=resolveModelOptions(model.options);
    const native=await this.models.resolve(owner);
    return {draft:{model:model.model,effort:options.thinkingLevel,outputLimit:options.outputLimit,maxOutputTokens:options.outputLimit==='custom'?options.maxOutputTokens:null,
      connectionMode:'existing',protocol:model.provider,baseUrl:model.baseUrl,usePurposes:false,purposes:{}},
      native:{model:native.model,effort:native.options?.thinkingLevel},capabilities:await this.capabilities(owner,model.model,model)};
  }
  async capabilities(owner:string,id?:string,base?:ModelConfig,protocol?:ModelConfig['provider'],connectionMode?:string){
    let model=base||await this.models.resolve(owner);
    if(connectionMode==='custom')model={...model,provider:protocol||model.provider,accountProvider:undefined};
    const levels=await this.models.thinkingLevels(owner,{...model,model:id||model.model});
    return {thinkingLevels:levels.levels,outputPolicies:['native','auto','custom'],outputRange:{min:256,max:65536},protocols:modelProviders};
  }
  async convert(owner:string,base:ModelConfig,fields:z.infer<typeof formFields>,apiKey?:string){
    let model={...base,model:fields.model,modelIds:[fields.model],options:resolveModelOptions(base.options)};
    delete model.binding;
    // Keep edited behavior in persisted snapshots while account authentication stays live.
    delete model.runtimeBase;
    if(fields.connectionMode==='custom'){
      let url:URL;try{url=new URL(fields.baseUrl);}catch{throw new BadRequestException('请填写有效模型服务地址');}
      if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw new BadRequestException('模型服务地址格式无效');
      if((fields.protocol!==base.provider||fields.baseUrl.replace(/\/$/,'')!==base.baseUrl.replace(/\/$/,''))&&!apiKey)
        throw new BadRequestException('更换模型服务地址时请填写对应 API Key');
      model={...model,provider:fields.protocol,baseUrl:fields.baseUrl,apiKey:apiKey||base.apiKey,accountProvider:undefined,headers:fields.baseUrl===base.baseUrl&&fields.protocol===base.provider?base.headers:{}};
    }
    if(fields.effort!=='native')model.options={...model.options,thinkingLevel:fields.effort,reasoning:true};
    if(fields.outputLimit!=='native')model.options={...model.options,outputLimit:fields.outputLimit};
    if(fields.outputLimit==='custom'){
      if(!fields.maxOutputTokens)throw new BadRequestException('请输入最大输出 Token');
      model.options={...model.options,maxOutputTokens:fields.maxOutputTokens};
    }
    await this.models.validateThinking(owner,model);return model;
  }
  async pinModel(owner:string,model:ModelConfig){
    const name='xdt-panel-'+contentDigest({owner,provider:model.provider,model:model.model,baseUrl:model.baseUrl,options:model.options,
      accountProvider:model.accountProvider,headers:Object.keys(model.headers||{}).sort()}).slice(0,40);
    const existing=(await this.models.profiles.list(owner)).find(row=>row.name===name);
    const saved=existing?await this.models.profiles.select(owner,name):undefined;
    if(!existing||saved?.model.apiKey!==model.apiKey||contentDigest(saved?.model.headers||{})!==contentDigest(model.headers||{})){
      try{await this.models.profiles.capture(owner,name,existing?.revision||0,model,null);}
      catch(error){const actual=await this.models.profiles.select(owner,name).catch(()=>undefined);if(!actual||actual.model.apiKey!==model.apiKey||contentDigest(actual.model.headers||{})!==contentDigest(model.headers||{}))throw error;}
    }
    return this.models.profiles.pin(owner,name);
  }
  async publish(owner:string,request:z.infer<typeof managedConfigurationRequest>){
    if(!request.draft)throw new BadRequestException('请填写模型配置');
    const base=await this.base(owner,request.baseProfile),prepared:Record<string,ModelConfig>={};
    for(const [purpose,overrides] of Object.entries({default:{},...(request.draft.usePurposes?request.draft.purposes:{})})){
      const source=purpose!=='default'&&request.basePurposeProfiles?.[purpose]?await this.base(owner,request.basePurposeProfiles[purpose]):base;
      prepared[purpose]=await this.convert(owner,source,{...request.draft,...overrides},request.apiKey);
    }
    const published=await this.models.profiles.publish(owner,prepared);
    const selected=Object.fromEntries(Object.entries(published).map(([purpose,value])=>[purpose,value.name]));
    const {default:modelProfile,...purposeProfiles}=selected;
    return {model:'',modelProfile,purposeProfiles,revision:contentDigest(selected)};
  }
  async actualDefault(owner:string){const model=await this.models.resolve(owner);await this.models.validateThinking(owner,model);return this.pinModel(owner,model);}
  async test(owner:string,request:z.infer<typeof managedConfigurationRequest>){
    const base=await this.base(owner,request.sourceMode==='native'?undefined:request.baseProfile);
    const model=request.sourceMode==='native'?base:request.draft?await this.convert(owner,base,request.draft,request.apiKey):base;
    const signal=AbortSignal.timeout(90000),started=Date.now();
    const runtime=await createModelRuntime(model,storage.userPath(this.config.dataDir,owner,'runtime','managed-connection-test'),1024,signal,true,false,{home:this.config.dataDir,ownerId:owner});
    const selected=runtime.getModel(model.accountProvider||'zelos',model.model)!;
    const result=await runtime.completeSimple(selected,{messages:[{role:'user',content:'Reply OK only.',timestamp:Date.now()}]},
      {reasoning:model.options?.thinkingLevel,maxTokens:1024,signal});
    if(['error','aborted'].includes(result.stopReason))throw new BadRequestException('模型测试失败，请检查服务地址、凭据与模型状态');
    return {ok:true,model:model.model,requestOptions:{thinkingLevel:model.options?.thinkingLevel},latencyMs:Date.now()-started};
  }
}
