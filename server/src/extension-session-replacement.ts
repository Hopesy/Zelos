import type { AgentSession,SessionManager,SessionStartEvent } from '@earendil-works/pi-coding-agent';
type ReplacedSessionContext=ReturnType<AgentSession['createReplacedSessionContext']>;
export type Replacement = {kind:'new';options?:Parameters<ReplacedSessionContext['newSession']>[0]}
  | {kind:'fork';entryId:string;options?:Parameters<ReplacedSessionContext['fork']>[1]}
  | {kind:'resume';path:string;options?:Parameters<ReplacedSessionContext['switchSession']>[1]};
export type SessionEntryHost={manager:SessionManager;event:SessionStartEvent;run:(ctx:ReplacedSessionContext)=>Promise<void>;preserve?:any;failure?:string};
export type ReplacementHost=(task:any,entry:SessionEntryHost)=>Promise<void>;
