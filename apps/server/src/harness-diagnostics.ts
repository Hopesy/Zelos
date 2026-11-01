import { VERSION } from '@earendil-works/pi-coding-agent';
import { loadPiInternal } from './pi/compatibility.mjs';
import type {AgentSession} from '@earendil-works/pi-coding-agent';
import {readFile} from './guarded-fs.mjs';
import {capabilityCatalog} from './capability-catalog.js';
import type {NativeToolMetadata} from './agent-native-extensions.js';

const cacheStats = await loadPiInternal('cacheStats');
const reasons:Record<string,string>={
 'waiting for first request':'等待首次模型请求','cache warming disabled':'缓存预热已关闭','conversation context changed':'上下文已变化，等待下一次请求建立缓存',
 'cache economics unavailable':'缺少缓存价格或提示长度，无法评估预热收益','request cannot be replayed safely':'当前请求不能安全地作为预热请求重放',
 'cache lifetime unavailable':'模型未提供缓存有效期','cache retention disabled':'当前请求未启用缓存保留','agent run settled':'回答已结束，当前模式仅在回答期间预热',
 '30-minute idle safety limit reached':'空闲预热窗口已结束','one-hour safety limit reached':'本次缓存预热窗口已结束','stopped by extension':'插件决定停止预热',
 'expected savings below threshold':'预计节省不足以覆盖预热成本','cache refresh deadline missed':'已错过本次缓存刷新时间','inactive':'当前没有预热请求',
};
export function cacheDiagnostics(session:Pick<AgentSession,'cacheWarmingStatus'|'settingsManager'>){
 const status=session.cacheWarmingStatus,decision=status?.decision;
 return {mode:session.settingsManager.getCacheWarmingMode(),state:status?.state||'inactive',reason:status?.reason,
  reasonText:status?.reason?(reasons[status.reason]||'当前没有可继续预热的缓存'):undefined,nextWarmAt:status?.nextWarmAt,
  extensionOverride:!!status?.extensionOverride,decision:decision?{phase:decision.phase,action:decision.action,warmCost:decision.warmCost,missCost:decision.missCost,
   continuationProbability:decision.continuationProbability,expectedSavings:decision.expectedSavings,economicsAvailable:decision.economicsAvailable}:undefined};
}
export function sessionDiagnostics(session:AgentSession,metadata?:Map<string,NativeToolMetadata>){
 const settings=session.settingsManager.getSettings(),pick=(keys:string[])=>Object.fromEntries(keys.filter(key=>(settings as any)[key]!==undefined).map(key=>[key,(settings as any)[key]]));
 let waste;let statisticsError;try{waste=cacheStats.computeCacheWaste(session.sessionManager.getEntries(),session.modelRuntime);}catch{statisticsError='历史用量数据不完整，缓存统计暂不可用';}
 return {sessionId:session.sessionId,model:session.model?{provider:session.model.provider,id:session.model.id,thinkingLevel:session.thinkingLevel}:undefined,
  cache:{...cacheDiagnostics(session),waste,statisticsError},tools:session.getAllTools().map(tool=>({name:tool.name,exposure:tool.exposure})),activeTools:session.getActiveToolNames(),
  capabilities:capabilityCatalog(session,metadata),compaction:session.settingsManager.getCompactionSettings(session.model),
  settings:pick(['transport','httpIdleTimeoutMs','websocketConnectTimeoutMs','compaction','branchSummary','retry','thinkingBudgets','codemode','defaultTools','images','enableSkillCommands','showCacheMissNotices']),
  flags:[...session.extensionRunner.getFlagValues().keys()],
  resources:{skills:session.resourceLoader.getSkills().skills.map(skill=>skill.name),prompts:session.resourceLoader.getPrompts().prompts.map(prompt=>prompt.name),extensions:session.extensionRunner.getRegisteredCommands().map(command=>command.invocationName)},
 };
}
export function cacheMissNotice(session:AgentSession,message:any){
 if(!session.settingsManager.getShowCacheMissNotices())return;
 let miss;try{miss=cacheStats.detectCacheMiss(session.sessionManager.getEntries(),message,session.modelRuntime);}catch{return;}
 if(!miss||miss.missedTokens<20000&&miss.missedCost<0.1)return;
 const reason=miss.modelChanged?'切换模型后出现缓存未命中':miss.idleMs>=cacheStats.CACHE_TTL_MS?`空闲 ${Math.round(miss.idleMs/60000)} 分钟后出现缓存未命中`:'本次请求出现缓存未命中';
 return {message:`${reason}：${miss.missedTokens.toLocaleString('zh-CN')} 个已有提示 token 被重新计费${miss.missedCost>=0.01?`，额外费用约 $${miss.missedCost.toFixed(2)}`:''}。`,level:'info',cacheMiss:miss};
}
let versions:Promise<{sdk:string;app:string;node:string;platform:string;arch:string}>|undefined;
export function harnessVersions(){return versions ||= (async()=>({
 sdk:VERSION,
 app:JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8')).version,node:process.version,platform:process.platform,arch:process.arch,
 }))();}
