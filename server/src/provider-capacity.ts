import type {AgentSession} from '@earendil-works/pi-coding-agent';
import type {ModelConfig} from './models.js';
import {modelConnectionKey} from './model-specifications.js';
import {sessionModelProvider} from './session-model.js';
export type CapacityIdentity={taskId:string;connection:string;provider:string;model:string};
export const capacityIdentity=(taskId:string,config:ModelConfig):CapacityIdentity=>({taskId,connection:modelConnectionKey(config.runtimeBase||config),provider:sessionModelProvider(config),model:config.model});
export function savedContextWindow(branch:any[],identity:CapacityIdentity|undefined,window:number){
 if(!identity)return window;
 const entry=branch.findLast(entry=>entry.type==='custom'&&entry.customType==='zelos:provider-capacity'&&Object.entries(identity).every(([key,value])=>entry.data?.[key]===value));
 const limit=entry?.data?.contextWindow;return Number.isSafeInteger(limit)&&limit>=256?Math.min(window,limit):window;
}
export function reportedContextWindow(error:string){
 const match=/(?:maximum context length is|maximum context window(?: is| size is)?|context window limit(?: is|:)?)\s*([\d,]+)\s*tokens/i.exec(error)||/prompt is too long:\s*[\d,]+\s*tokens\s*>\s*([\d,]+)\s*maximum/i.exec(error);
 const value=match?Number(match[1].replaceAll(',','')):0;return Number.isSafeInteger(value)&&value>=256&&value<=100_000_000?value:undefined;
}
export function applyReportedCapacity(session:AgentSession,limit:number,model=session.model){
 if(!model||!Number.isSafeInteger(limit)||limit<256||limit>=model.contextWindow)return false;
 model.contextWindow=limit;
 const settings=session.settingsManager.getCompactionSettings(model);
 session.settingsManager.applyOverrides({compaction:{modelOverrides:{[`${model.provider}/${model.id}`]:{reserveTokens:Math.min(settings.reserveTokens,Math.floor(limit/3)),keepRecentTokens:Math.min(settings.keepRecentTokens,Math.floor(limit/3))}}}});
 return true;
}
export function restoreReportedCapacities(session:AgentSession,taskId:string,config:ModelConfig){
 const connection=modelConnectionKey(config.runtimeBase||config);
 for(const entry of session.sessionManager.getBranch())if(entry.type==='custom'&&entry.customType==='zelos:provider-capacity'){
  const value=entry.data as any;if(value?.taskId!==taskId||value.connection!==connection)continue;
  const selected=session.model,model=selected&&selected.provider===value.provider&&selected.id===value.model?selected:session.modelRuntime.getPhysicalModel(value.provider,value.model);
  if(model)applyReportedCapacity(session,value.contextWindow,model);
 }
}
