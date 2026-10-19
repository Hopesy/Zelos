import type {AgentSession} from '@earendil-works/pi-coding-agent';
import {assertEventData} from './plugin-wire.mjs';
/** One bus belongs to one native session. Remote ports are replaced on lease
 * rebinding, so a background notification never closes over an earlier run. */
export class HarnessEventBus {
 private listeners=new Map<string,Set<(value:any)=>void>>();private ports=new Map<string,(channel:string,value:any)=>Promise<void>>();
 emit(channel:string,value:unknown,origin?:string){
  if(this.ports.size)assertEventData(value);
  for(const listener of this.listeners.get(channel)||[])void Promise.resolve().then(()=>listener(value)).catch(error=>console.error('Plugin event handler:',channel,error.message));
  for(const [id,port]of this.ports)if(id!==origin)void port(channel,value).catch(error=>console.error('Plugin event bridge:',channel,error.message));
 }
 on(channel:string,listener:(value:any)=>void){const listeners=this.listeners.get(channel)||new Set();listeners.add(listener);this.listeners.set(channel,listeners);return ()=>{listeners.delete(listener);if(!listeners.size)this.listeners.delete(channel);};}
 port(id:string,callback:(channel:string,value:any)=>Promise<void>){this.ports.set(id,callback);return ()=>{if(this.ports.get(id)===callback)this.ports.delete(id);};}
 clear(){this.listeners.clear();this.ports.clear();}
}
const buses=new WeakMap<AgentSession,HarnessEventBus>();
export function sessionEventBus(session:AgentSession,bus?:HarnessEventBus){if(bus)buses.set(session,bus);let current=buses.get(session);if(!current){current=new HarnessEventBus();buses.set(session,current);}return current;}
