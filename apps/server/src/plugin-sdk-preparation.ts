import type {AgentSession} from '@earendil-works/pi-coding-agent';
type Preparation={arguments:(name:string,args:any,signal?:AbortSignal)=>Promise<void>;loadout:()=>Promise<void>};
const states=new WeakMap<AgentSession,Preparation>();

/** Pi 1.0.2's preparation functions are synchronous. Run remote plugin code at
 * awaited SDK boundaries, then let the native synchronous hooks read its value.
 * The only internal adapter is the nested-call entry, which lacks a public
 * pre-validation hook in this pinned version. No plugin code runs in the host. */
export function installPluginPreparation(session:AgentSession,preparation:Preparation){
  if(states.has(session)){states.set(session,preparation);return;}
  const native=session as any,previousNested=native._executeNestedToolCall;
  if(typeof previousNested!=='function')throw Error('当前 Pi SDK 不支持插件参数准备适配，请更新兼容层');
  states.set(session,preparation);
  native._executeNestedToolCall=async(parent:string,name:string,args:any,options:any)=>{
    await states.get(session)!.arguments(name,args,options?.signal);
    return previousNested.call(session,parent,name,args,options);
  };
  const previous=session.agent.prepareRequest;
  session.agent.prepareRequest=async(request,signal)=>{
    await states.get(session)!.loadout();
    return (await previous?.(request,signal))||undefined;
  };
}
