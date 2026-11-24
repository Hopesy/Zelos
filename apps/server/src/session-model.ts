import type {ModelConfig} from './models.js';
import {resolveModelPricing} from './model-pricing.js';
import {harnessModelScope} from './harness-settings.js';
import {defaultThinkingLevel} from './agent-policy.js';
import {requireThinkingLevel,selectableThinkingLevels} from './model-capabilities.js';

export const sessionModelProvider=(config:ModelConfig)=>config.selectedProvider||config.accountProvider||'zelos';
export const storedThinkingLevel=(native:string|undefined,fallback:string=defaultThinkingLevel)=>['low','medium','high','xhigh','max'].includes(native||'')?native!:['low','medium','high','xhigh','max'].includes(fallback)?fallback:defaultThinkingLevel;
export function selectedModelConfig(base:ModelConfig,model:any,thinking?:string):ModelConfig{
 const configured=base.runtimeBase||{...base},provider=model.provider;
 const preference=configured.options?.harness?.modelThinkingLevels?.[provider+'/'+model.id]||configured.options?.harness?.modelThinkingLevels?.[model.id];
 const levels=selectableThinkingLevels(model);
 let thinkingLevel=(['low','medium','high','xhigh','max'].includes(thinking||'')?thinking:preference||configured.options?.thinkingLevel||defaultThinkingLevel) as NonNullable<ModelConfig['options']>['thinkingLevel'];
 if(!thinking&&!preference&&levels.length&&!levels.includes(thinkingLevel))thinkingLevel=levels.at(-1)! as typeof thinkingLevel;
 requireThinkingLevel(model,thinkingLevel);
 return {...configured,model:model.id,selectedProvider:provider,runtimeBase:configured,pricing:resolveModelPricing({model:model.id},model),
  options:{...configured.options!,reasoning:model.reasoning!==false,thinkingLevel,contextWindow:model.contextWindow||configured.options?.contextWindow,
   vision:configured.options?.vision!==false&&model.input?.includes('image')!==false}};
}

/** Model metadata only: provider request configuration and credentials never
 * enter the persisted conversation catalog. */
export async function sessionModelCatalog(runtime:any,settings:any){
 const available=new Set((await runtime.getAvailable()).map((model:any)=>model.provider+'\0'+model.id));
 const registered=new Set(runtime.getRegisteredProviderIds()),all=runtime.getModels().filter((model:any)=>available.has(model.provider+'\0'+model.id)||registered.has(model.provider)),resolved=harnessModelScope(all,settings),scope=resolved.scopedModels.length?new Set(resolved.scopedModels.map(({model})=>model.provider+'\0'+model.id)):undefined;
 const order=new Map(resolved.scopedModels.map(({model},index)=>[model.provider+'\0'+model.id,index]));
 all.sort((a:any,b:any)=>(order.get(a.provider+'\0'+a.id)??Infinity)-(order.get(b.provider+'\0'+b.id)??Infinity));
 return {diagnostics:resolved.diagnostics,models:all.map((model:any)=>({id:model.id,provider:model.provider,name:model.name,api:model.api,
  contextWindow:model.contextWindow,maxTokens:model.maxTokens,input:model.input,reasoning:model.reasoning,cost:model.cost,thinkingLevelMap:model.thinkingLevelMap,thinkingLevels:selectableThinkingLevels(model),
  available:available.has(model.provider+'\0'+model.id),preferred:!scope||scope.has(model.provider+'\0'+model.id)})),
  providers:runtime.getProviders().filter((provider:any)=>provider.id!=='zelos'&&provider.id!=='azure-openai-responses'&&(provider.auth?.oauth||provider.auth?.apiKey?.login)).map((provider:any)=>({id:provider.id,name:provider.name||provider.id,oauth:!!provider.auth?.oauth,oauthLabel:provider.auth?.oauth?.loginLabel,apiKey:!!provider.auth?.apiKey?.login})),updatedAt:new Date().toISOString()};
}
