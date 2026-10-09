import { randomUUID } from 'node:crypto';
import type { ModelRegistry, ToolDefinition } from '@earendil-works/pi-coding-agent';
import type { AgentExecution } from './agent-execution.js';
import { ToolExecutionUncertainError } from './agent-execution.js';

export type PluginModelHost = {
 execution?: AgentExecution;
 runId?:string;
 wrap?:(tool:ToolDefinition)=>ToolDefinition;
 emit: (type:string,data:any)=>Promise<void>;
 usage: (id:string,model:any,value:any)=>Promise<string|void>;
 save: (id:string,name:string,value:any)=>Promise<unknown>;
 image: (name:string,data:Buffer)=>Promise<string>;
 readImage: (id:string)=>Promise<Buffer>;
 clean: (value:any)=>any;
};
/** Resolve identity on the host. A plugin may supply sampling options, never
 * an alternative authenticated endpoint or another account's credentials. */
export async function pluginModelCall(registry:ModelRegistry,method:string,args:any[],signal:AbortSignal,update:(value:any)=>Promise<void>,ctx:any,host:PluginModelHost) {
 const type=method==='classify'?'classifier':method==='generateImages'?'image':'chat';
 const requested=args[0],model=registry.getModelOfType(type,requested?.provider,requested?.id);
 if(!model)throw Error('模型已不可用，请刷新模型目录');
 const id='plugin-model-'+randomUUID(),name=type==='chat'?'model_complete':type==='image'?'model_generate_images':'model_classify';
 const options=Object.fromEntries(Object.entries(args[2]||{}).filter(([key])=>['maxTokens','temperature','topP','topK','samplingParams','reasoning','thinkingLevel','thinkingBudgets','effort','seed','transport','cacheRetention','sessionId','timeoutMs','maxRetryDelayMs','onPayload','onResponse','onProviderStreamEvent'].includes(key)));
 const startedAt=Date.now(),runId=host.execution?.state.runId||host.runId;
 let archived:unknown;
 if(!runId||!host.execution&&!host.wrap)throw Error('插件模型调用缺少宿主运行归属');
 await host.emit('tool_start',{id,name,label:model.name||model.id,runId,startedAt,args:{model:`${model.provider}/${model.id}`}});
 try {
  const definition:ToolDefinition={name,label:'插件模型调用',description:'',parameters:{type:'object',properties:{}},execute:async()=>{
   signal.throwIfAborted();let result:any;
   const callOptions={...options,signal,maxRetries:0};
   if(method==='stream'||method==='streamSimple'){
    const stream=(registry[method] as any)(model,args[1],callOptions);
    for await(const event of stream)await update(host.clean(event));
    result=await stream.result();
   }else result=await (registry as any)[method](model,args[1],callOptions);
   // Archive returned bytes before accounting or materializing workspace
   // images. A later failure remains inspectable without another paid call.
   try{archived=await host.save(id,name,{content:result.output||result.content||[],details:{modelResult:host.clean(result)}});}
   catch{throw new ToolExecutionUncertainError('模型已返回，但结果归档失败；请核对供应商记录，不能自动重复请求');}
   const actual=registry.getModelOfType(type,result.provider||model.provider,result.model||model.id)||model;
   if(result.usage)try{const {zelosBillingId:_existing,...usage}=result.usage;const billingId=await host.usage(id,actual,usage);if(billingId)result.usage={...usage,zelosBillingId:billingId};}catch{throw new ToolExecutionUncertainError('模型已返回结果，但用量保存失败，请核对记录后再继续');}
   if(result.stopReason==='aborted'||result.stopReason==='error'&&/timeout|network|fetch failed|connection/i.test(result.errorMessage||''))throw new ToolExecutionUncertainError('模型请求结果未确认，请核对供应商记录后再继续');
   const saved=host.clean(result);
   try{for(const [index,part]of (saved.output||[]).entries())if(part.type==='image'&&part.data){const ext=({'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif'} as Record<string,string>)[part.mimeType]||'bin';part.fileId=await host.image(`plugin-image-${id}-${index}.${ext}`,Buffer.from(part.data,'base64'));delete part.data;}}
   catch{throw new ToolExecutionUncertainError('模型已返回结果，但图片保存未完成，请核对已有成果，不能自动重复生成');}
   return {content:[{type:'text',text:result.errorMessage||'模型调用完成'}],details:{modelResult:saved},isError:result.stopReason==='error'||result.stopReason==='aborted'};
  }};
  const receipt=await (host.wrap?host.wrap(definition):host.execution!.wrap(definition,false,true)).execute(id,{provider:model.provider,model:model.id,context:args[1]},signal,undefined,ctx);
  const value=structuredClone((receipt.details as any)?.modelResult);if(!value)throw Error('模型请求尚未获得允许或结果待核对');
  const saved=await host.save(id,name,receipt);
  await host.emit('tool_end',{id,name,runId,durationMs:Date.now()-startedAt,error:!!receipt.isError,result:saved,summary:receipt.isError?value.errorMessage:'模型调用完成'});
  for(const part of value.output||[])if(part.fileId)part.data=(await host.readImage(part.fileId)).toString('base64');
  return value;
 }catch(error){await host.emit('tool_end',{id,name,runId,error:true,result:archived,durationMs:Date.now()-startedAt,summary:host.clean((error as Error).message)});throw error;}
}
