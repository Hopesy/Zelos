import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {resolve,join,relative} from 'node:path';
import {lstat,readdir} from 'node:fs/promises';
import {safeStorageDirectory,openStorageLedger} from './storage-ledger.mjs';
import {storageLocation} from './storage-governance.mjs';
import {resolveStorageBudget} from './storage-budget.mjs';
import {rebindStorageScope} from './storage-scope-rebinding.mjs';
const layout=createRequire(import.meta.url)('../storage-layout.cjs'),sources=new Map();
const key=path=>process.platform==='win32'?resolve(path).toLowerCase():resolve(path);
const fail=()=>Object.assign(Error('账号项目归属索引需要核对'),{code:'STORAGE_SCOPE_CONFLICT'});
const isCliSessionSchema=()=>process.env.NODE_ENV==='cli'&&/^cli_[a-f0-9]{32}$/.test(process.env.ZELOS_LOCAL_SCHEMA||'');
export function cliStorageOwnerId(home){
 return 'cli-'+createHash('sha256').update(key(home)).digest('hex');
}
export function storageAccountOwner(home,owner){
 return isCliSessionSchema()?cliStorageOwnerId(home):owner;
}
/** Application database supplies authoritative IDs; caller/tool paths are never accepted. */
export function bindStorageAccountSource(home,query){const name=key(home);sources.set(name,query);return()=>{if(sources.get(name)===query)sources.delete(name);};}
export async function accountStorageMeasurements(home,owner,{workspaceId}={}){
 const cliMode=isCliSessionSchema();owner=storageAccountOwner(home,owner);
 layout.segment(owner);const location=await storageLocation(home),policy=resolveStorageBudget(location.settings,{ownerId:owner});
 const account=layout.account(home,owner);await safeStorageDirectory(account,{create:true});
 if(layout.readLayout(home)?.scope==='accounts')return [{scope:{ownerId:owner},relativePath:relative(location.root,account)}];
 const ledger=await openStorageLedger(location.directory);
 try{
  const root=await ledger.registerAccountingRoot(location.root,{instanceId:location.instanceId,policy});
  const query=sources.get(key(home)),rawRows=query?await query():[];
  if(!Array.isArray(rawRows)||rawRows.length>10000)throw fail();
  const rows=cliMode?rawRows.map(row=>({...row,owner_id:owner})):[...rawRows];
  if(workspaceId)rows.push({id:workspaceId,owner_id:owner});
  for(const row of rows){layout.segment(row.id);layout.segment(row.owner_id);}
  ledger.transaction(()=>{
   for(const row of rows){const old=ledger.db.prepare('SELECT owner FROM storage_owner_projects WHERE root=? AND project=?').get(root.id,row.id);if(old&&old.owner!==row.owner_id)throw fail();ledger.db.prepare('INSERT INTO storage_owner_projects(root,project,owner) VALUES(?,?,?) ON CONFLICT DO NOTHING').run(root.id,row.id,row.owner_id);}
   if(ledger.db.prepare('SELECT COUNT(*) AS n FROM storage_owner_projects').get().n>20000)throw fail();
  });
  const unified=layout.unified(home),anchor=join(home,unified?'objects':'uploads',owner);await safeStorageDirectory(anchor,{create:true});
  const paths=[anchor],add=async path=>{const stat=await lstat(path).catch(error=>{if(error.code==='ENOENT')return null;throw error;});if(stat){await safeStorageDirectory(path);paths.push(path);}};
  if(unified){
   const projects=join(home,'projects'),entries=await readdir(projects,{withFileTypes:true}).catch(error=>{if(error.code==='ENOENT')return [];throw error;});if(entries.length>2048)throw fail();
   const owners=new Map(ledger.db.prepare('SELECT project,owner FROM storage_owner_projects WHERE root=?').all(root.id).map(row=>[row.project,row.owner]));
   for(const entry of entries){if(owners.has(entry.name)&&owners.get(entry.name)!==owner)continue;await add(join(projects,entry.name));}
   // Shared local user resources remain charged to each account that can use
   // them; database/control/configuration overhead stays at the instance level.
   for(const path of ['plugins','skills','state/runtime','state/uploads','state/connectors','state/checkpoints','state/browsers','cache/downloads','cache/models','cache/skill-import'])await add(join(home,path));
  }else for(const area of ['workspaces','runtime','plugins','uploads','connectors','checkpoints','browser-profiles','browser-downloads','objects'])await add(join(home,area,owner));
  await rebindStorageScope(ledger,root.id,{ownerId:owner},paths,{source:'service-account',replaceBroad:true});
  // The measurement engine expands this scope using the complete persisted
  // catalog; admission needs one representative path, even with many projects.
  return [{scope:{ownerId:owner},relativePath:relative(location.root,anchor)}];
 }finally{ledger.close();}
}
