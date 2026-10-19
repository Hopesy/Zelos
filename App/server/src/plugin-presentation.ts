import type {AgentSession} from '@earendil-works/pi-coding-agent';

type Presenter = (message:any,streaming:boolean)=>Promise<any>;
const presenters=new WeakMap<AgentSession,Presenter>();
export function bindPluginPresentation(session:AgentSession,presenter?:Presenter){if(presenter)presenters.set(session,presenter);else presenters.delete(session);}
export async function presentPluginMessage(session:AgentSession,message:any,streaming:boolean){return presenters.get(session)?.(message,streaming);}
