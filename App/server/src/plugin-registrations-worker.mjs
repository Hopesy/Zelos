import {dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {access} from 'node:fs/promises';
const sdk=dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
const {composeModelProvider,validateExtensionProvider}=await import(pathToFileURL(resolve(sdk,'core/provider-composer.js')).href);
const {ModelConfig}=await import(pathToFileURL(resolve(sdk,'core/model-config.js')).href);
const emptyConfig=await ModelConfig.load(undefined);

/** Functions stay with approved extension code. The host gets declarative
 * catalogs and calls adapters over the same cancellable session pipe. */
export function workerRegistrations(host,currentSignal,transaction=()=>undefined){
 const providers=new Map(),virtual=new Map(),configs=new Map(),versions=new WeakMap();let revision=0;
 const mutate=(map,key,value)=>{const previous=map.get(key),had=map.has(key),scope=transaction();let stamps=versions.get(map);if(!stamps){stamps=new Map();versions.set(map,stamps);}const before=stamps.get(key),stamp=Symbol();stamps.set(key,stamp);value===undefined?map.delete(key):map.set(key,value);revision++;
  if(scope)(scope.registrationUndo||=[]).push(()=>{if(stamps.get(key)!==stamp)return;had?map.set(key,previous):map.delete(key);before===undefined?stamps.delete(key):stamps.set(key,before);revision++;});};
 const checkOwner=(map,key,path)=>{const previous=map.get(key);if(previous&&path!==undefined&&previous.path!==path)throw Error(`注册 ${key} 已由另一插件提供`);};
 const register=(provider,path)=>{checkOwner(providers,provider.id,path);mutate(providers,provider.id,{provider,path});};
 const api={
  registerProvider(name,config,path){validateExtensionProvider(name,undefined,undefined,config);register(composeModelProvider(name,undefined,emptyConfig,config),path);mutate(configs,name,config);},
  registerNativeProvider(provider,path){register(provider,path);},
  unregisterProvider(name,path){checkOwner(providers,name,path);mutate(providers,name,undefined);mutate(configs,name,undefined);},
  registerVirtualModel(definition,path){const key=definition.provider+'\0'+definition.id;checkOwner(virtual,key,path);mutate(virtual,key,{definition,path});},
  unregisterVirtualModel(provider,id,path){const key=provider+'\0'+id;checkOwner(virtual,key,path);mutate(virtual,key,undefined);},
 };
 const shape=(value,path=[])=>{
  if(typeof value==='function')return {$zelosAdapter:path};
  if(Array.isArray(value))return value.map((item,index)=>shape(item,[...path,String(index)]));
  if(value&&typeof value==='object'){const keys=new Set(Object.keys(value));for(let proto=Object.getPrototypeOf(value);proto&&proto!==Object.prototype;proto=Object.getPrototypeOf(proto))for(const key of Object.getOwnPropertyNames(proto))if(key!=='constructor'&&typeof value[key]==='function')keys.add(key);return Object.fromEntries([...keys].map(key=>[key,shape(value[key],[...path,key])]));}
  return value;
 };
 const providerSnapshot=({provider,path},credential)=>{
  const all=provider.getAllModels?.()||provider.getModels();
  return {path,definition:shape(provider),models:provider.getModels(),allModels:all,
   filteredModels:provider.filterModels?.(provider.getModels(),credential),filteredAllModels:provider.filterAllModels?.(all,credential)};
 };
 const snapshot=()=>({revision,providers:[...providers.values()].map(value=>providerSnapshot(value)),virtual:[...virtual.values()].map(({definition,path})=>({path,definition:shape(definition)}))});
 async function invoke(message){
  const entry=message.virtual?virtual.get(message.provider+'\0'+message.model):providers.get(message.provider);
  if(!entry)throw Error('插件供应商或路由已移除');
  let target=message.virtual?entry.definition:entry.provider,owner;
  for(const part of message.path){owner=target;target=target?.[part];}
  if(typeof target!=='function')throw Error('插件适配器已变化');
  const revive=value=>{
   if(value?.$zelosSignal)return currentSignal();
   if(value?.$zelosHostCallback)return (...args)=>host('provider.callback',[message.token,value.$zelosHostCallback,JSON.parse(JSON.stringify(args,(_key,value)=>value instanceof AbortSignal?{$zelosSignal:true}:value))]);
   if(value?.$zelosHostValue!==undefined)return ()=>value.$zelosHostValue;
   if(Array.isArray(value))return value.map(revive);
   if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,revive(item)]));
   return value;
  };
  const args=message.args.map(revive);
  if(message.path.includes('auth')&&args[0]?.ctx)args[0].ctx={env:async name=>process.env[name],fileExists:async path=>{try{await access(path);return true;}catch{return false;}}};
  // Refresh publication's synchronous mutation runs in its owning worker only
  // after the host accepts persistence for the current refresh generation.
  if(message.path.at(-1)==='refreshModels'&&args[0]?.publish){const publish=args[0].publish;args[0].publish=async value=>{const accepted=await publish({...value,update:undefined});if(accepted)value.update?.();return accepted;};}
  const result=await target.apply(owner,args);let value=result;
  if(message.stream){for await(const event of result)await host('update',[event]);value=await result.result();}
  const credential=message.path.includes('auth')?args[0]?.credential||args[0]:args[0]?.credential;
  return {value,...(message.virtual?{}:{catalog:providerSnapshot(entry,credential)})};
 }
 return {api,snapshot,invoke,rollback:scope=>{for(const undo of (scope.registrationUndo||[]).reverse())undo();scope.registrationUndo=[];},commit:scope=>{scope.registrationUndo=[];},ids:()=>[...providers.keys()],provider:name=>providers.get(name)?.provider,config:name=>configs.get(name)};
}
