import { AsyncLocalStorage } from 'node:async_hooks';
import { createJiti } from 'jiti';

// pi-code publishes TypeScript extensions. Import only its hook primitives;
// discovery, accounts, permissions and execution targets belong to the host.
const jiti=createJiti(import.meta.url,{interopDefault:false});
type Module=Record<string,(...args:any[])=>any>;
const [matcher,decisions,runners,agents]=await Promise.all([
  'hooks/matcher.ts','hooks/decisions.ts','hooks/runners.ts','internal/agent-run.ts',
].map(path=>jiti.import<Module>('pi-code/extensions/'+path)));
export const piHookMatchers=matcher!;
export const piHookDecisions=decisions!;
export const piHookRunners=runners!;
export const hookEvaluation=new AsyncLocalStorage<{runAgent:(request:any)=>Promise<string>}>();
agents!.setAgentRunner!(async(request:any)=>{
  const context=hookEvaluation.getStore();
  if(!context)throw Error('Agent hook 缺少当前任务执行上下文');
  return context.runAgent(request);
});
