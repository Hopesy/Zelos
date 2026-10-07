import {SessionManager} from '@earendil-works/pi-coding-agent';
const allowed=new Set(['appendCustomEntry','appendMessage','appendCustomMessageEntry','appendLabelChange','appendSessionInfo','appendThinkingLevelChange','appendModelChange']);
/** Validate with the native public writer, then preserve the worker's native
 * entry ID on the authoritative manager. Pi 1.0.2 has no public append-with-ID
 * API; this small pinned adapter avoids dangling references in extension data. */
export function appendPluginEntry(manager:SessionManager,method:string,args:any[],id?:string){
  if(!allowed.has(method))throw Error('插件会话准备操作无效');
  if(!id)return (manager as any)[method](...args);
  if(!/^[a-f0-9-]{8,36}$/.test(id)||manager.getEntry(id))throw Error('插件会话节点标识冲突');
  const mirror=SessionManager.inMemory(manager.getCwd(),undefined,[manager.getHeader()!,...manager.getEntries()]);
  if(manager.getLeafId())mirror.branch(manager.getLeafId()!);else mirror.resetLeaf();
  const generated=(mirror as any)[method](...args),entry={...mirror.getEntry(generated)!,id};
  const target=manager as any;
  if(typeof target._appendEntry!=='function'||typeof target._buildIndex!=='function')throw Error('当前 Pi SDK 不支持插件节点写入适配');
  target._appendEntry(entry);
  if(method==='appendLabelChange')target._buildIndex();
  return id;
}
