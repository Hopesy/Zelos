import {randomUUID} from 'node:crypto';
import {pluginEventStream} from './plugin-event-stream.mjs';

type Host={invoke:(message:any,ctx:any,update?:(value:any)=>void,signal?:AbortSignal)=>Promise<any>;context:()=>any};
/** Registry lifetime is the native session lifetime. Existing account providers
 * cannot be replaced by a remote adapter and expose their credentials to it. */
export function pluginRegistrations(host:Host){
 const registered=new Map<string,{catalog:any;provider:any}>(),routes=new Set<string>(),callbacks=new Map<string,{functions:Map<string,Function>;signal?:AbortSignal}>();let revision=-1;let currentRegistry:any;let currentRoutes:any[]=[];
 async function call(id:string,path:string[],args:any[],virtual?:string,stream=false,update?:(value:any)=>void){
  const token=randomUUID(),functions=new Map<string,Function>(),signals:AbortSignal[]=[],callback={functions,signal:undefined as AbortSignal|undefined};callbacks.set(token,callback);
  const encode=(value:any,key?:string):any=>{
   if(value instanceof AbortSignal){signals.push(value);return {$zelosSignal:true};}
   if(typeof value==='function'){if(key==='getDeviceId')return {$zelosHostValue:value()};const id=randomUUID();functions.set(id,value);return {$zelosHostCallback:id};}
   if(Array.isArray(value))return value.map(item=>encode(item));
   if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([name,item])=>[name,encode(item,name)]));
   return value;
  };
  try{const encoded=args.map(value=>encode(value));callback.signal=signals.length?AbortSignal.any(signals):undefined;const result=await host.invoke({type:'provider',provider:id,model:virtual,virtual:virtual!==undefined,path,args:encoded,stream,token},host.context(),update,callback.signal);
   if(result.catalog&&registered.has(id))registered.get(id)!.catalog=result.catalog;
   return result.value;
  }finally{callbacks.delete(token);}
 }
 function native(catalog:any){
  const id=catalog.definition.id,record={catalog,provider:undefined as any};
  const revive=(value:any,path:string[]=[]):any=>{
   if(value?.$zelosAdapter){
    const method=path.at(-1);
    if(method==='getModels')return ()=>record.catalog.models;
    if(method==='getAllModels')return ()=>record.catalog.allModels;
    if(method==='filterModels')return (models:any[])=>models.filter(model=>(record.catalog.filteredModels||record.catalog.models).some((item:any)=>item.id===model.id));
    if(method==='filterAllModels')return (models:any[])=>models.filter(model=>(record.catalog.filteredAllModels||record.catalog.allModels).some((item:any)=>item.id===model.id&&item.type===model.type));
    if(['stream','streamSimple','fetchDeferred'].includes(method!))return (...args:any[])=>pluginEventStream((update:any)=>call(id,path,args,undefined,true,update));
    return (...args:any[])=>call(id,path,args);
   }
   if(Array.isArray(value))return value.map((item,index)=>revive(item,[...path,String(index)]));
   if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,revive(item,[...path,key])]));
   return value;
  };
  record.provider=revive(catalog.definition);return record;
 }
 return {
  async callback(token:string,id:string,args:any[]){const entry=callbacks.get(token),fn=entry?.functions.get(id);if(!fn)throw Error('供应商回调已失效');
   const revive=(value:any):any=>value?.$zelosSignal?entry!.signal:Array.isArray(value)?value.map(revive):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,revive(item)])):value;
   return fn(...args.map(revive));},
  sync(next:any,registry:any){
   if(!next||next.revision===revision&&currentRegistry===registry)return;
   for(const entry of next.providers){const id=entry.definition.id;if(registry.getProvider(id)&&!registered.has(id))throw Error(`插件供应商 ${id} 与账号供应商重名，请使用独立的供应商名称`);}
   for(const {definition}of next.virtual)if(registry.find?.(definition.provider,definition.id)&&!routes.has(definition.provider+'\0'+definition.id))throw Error('插件路由不能覆盖已有模型：'+definition.provider+'/'+definition.id);
   const previous=new Map(registered),previousRoutes=[...currentRoutes];
   const installRoute=(definition:any)=>registry.registerVirtualModel({...definition,route:(request:any)=>call(definition.provider,['route'],[request],definition.id)});
   try{
   const ids=new Set<string>(next.providers.map((item:any)=>item.definition.id));for(const id of registered.keys())if(!ids.has(id)){registry.unregisterProvider(id);registered.delete(id);}
   for(const entry of next.providers){const record=native(entry);registry.registerProvider(record.provider);registered.set(entry.definition.id,record);}
   const names=new Set<string>(next.virtual.map((item:any)=>item.definition.provider+'\0'+item.definition.id));
   for(const key of routes)if(!names.has(key)){const [provider,id]=key.split('\0');registry.unregisterVirtualModel(provider,id);routes.delete(key);}
   for(const {definition}of next.virtual){installRoute(definition);routes.add(definition.provider+'\0'+definition.id);}
   currentRoutes=next.virtual.map((item:any)=>item.definition);
   revision=next.revision;currentRegistry=registry;
   }catch(error){
    for(const id of new Set([...registered.keys(),...next.providers.map((item:any)=>item.definition.id)]))registry.unregisterProvider(id);
    for(const key of new Set([...routes,...next.virtual.map((item:any)=>item.definition.provider+'\0'+item.definition.id)])){const [provider,id]=key.split('\0');registry.unregisterVirtualModel(provider,id);}
    registered.clear();routes.clear();for(const [id,record]of previous){registry.registerProvider(record.provider);registered.set(id,record);}for(const definition of previousRoutes){installRoute(definition);routes.add(definition.provider+'\0'+definition.id);}currentRoutes=previousRoutes;throw error;
   }
  },
  clear(registry:any){for(const id of registered.keys())registry.unregisterProvider(id);for(const key of routes){const [provider,id]=key.split('\0');registry.unregisterVirtualModel(provider,id);}registered.clear();routes.clear();currentRoutes=[];revision=-1;callbacks.clear();},
 };
}
