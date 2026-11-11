import {resolve,relative,isAbsolute} from 'node:path';
import {safeStorageDirectory} from './storage-ledger.mjs';
import {inspectStorage} from './storage-inventory.mjs';
import {storageScopeKeys} from './storage-scope.mjs';
const fail=(code,message)=>Object.assign(Error(message),{code});
const inside=(root,path)=>{const p=relative(root,path);return !isAbsolute(p)&&p!=='..'&&!p.startsWith('../')&&!p.startsWith('..\\');};

/** Trusted full inventory. Replaces only its own source plus an explicitly
 * superseded broad root mapping; other host/device paths are retained. */
export async function rebindStorageScope(ledger,rootId,scope,paths,{source='host-rebind',replaceBroad=false}={}){
 ledger.validateScope(scope);if(!scope.ownerId||!Array.isArray(paths)||!paths.length||paths.length>1024||!/^[-a-z0-9]{1,64}$/.test(source))throw fail('STORAGE_INVALID_SCOPE','完整归属清单无效');
 const root=ledger.root(rootId),key=Object.values(storageScopeKeys(scope)).at(-1);
 const wanted=[...new Set(paths.map(path=>{path=resolve(path);if(!inside(root.path,path))throw fail('STORAGE_INVALID_SCOPE','归属目录超出计量根');return relative(root.path,path).replaceAll('\\','/');}))].sort();
 for(const path of wanted)await safeStorageDirectory(resolve(root.path,path));
 const existing=ledger.db.prepare('SELECT * FROM scope_paths WHERE root=? AND scope=?').all(rootId,key);
 const owned=new Set(ledger.db.prepare('SELECT path FROM scope_path_sources WHERE root=? AND scope=? AND source=?').all(rootId,key,source).map(row=>row.path));
 const otherSources=ledger.db.prepare('SELECT * FROM scope_path_sources WHERE root=? AND scope=? AND source<>?').all(rootId,key,source);
 const retained=existing.filter(row=>(!owned.has(row.path)||otherSources.some(item=>item.path===row.path))&&!(replaceBroad&&row.path===''));
 const next=[...new Set([...wanted,...retained.map(row=>row.path)])].sort();
 if(next.length>1024)throw fail('STORAGE_SCOPE_LIMIT','归属目录达到上限');
 const snapshot=ledger.db.prepare('SELECT * FROM usage WHERE root=? AND scope=?').get(rootId,key);
 const unchanged=next.length===existing.length&&next.every(path=>existing.some(row=>row.path===path));
 if(unchanged&&snapshot?.paths_complete===1){return next.map(path=>({scope,relativePath:path}));}
 const shrinking=existing.some(row=>!next.includes(row.path));
 if(source==='service-account'&&!shrinking&&snapshot?.paths_complete!==0){
  // Additive enrollment uses the ordinary live-writer accounting projection.
  // Only removing/replacing old coverage needs an idle complete rebaseline.
  for(let offset=0;offset<next.length;offset+=64)await ledger.registerScopePaths(rootId,next.slice(offset,offset+64).map(path=>({scope,relativePath:path})));
  ledger.transaction(()=>{ledger.root(rootId);ledger.db.prepare('DELETE FROM scope_path_sources WHERE root=? AND scope=? AND source=?').run(rootId,key,source);for(const path of wanted)ledger.db.prepare('INSERT INTO scope_path_sources(root,scope,path,source) VALUES(?,?,?,?)').run(rootId,key,path,source);});
  return next.map(path=>({scope,relativePath:path}));
 }
 const idle=()=>{
  if(ledger.db.prepare("SELECT 1 FROM operations WHERE root=? AND status IN ('held','overdrawn') LIMIT 1").get(rootId)||ledger.db.prepare('SELECT 1 FROM storage_maintenance_locks WHERE root=?').get(rootId)||ledger.db.prepare('SELECT 1 FROM resource_mutations WHERE root=? LIMIT 1').get(rootId))throw fail('STORAGE_ROOT_BUSY','目录归属迁移等待活动写入和维护结束');
 };
 idle();await ledger.volume(root);
 const report=await inspectStorage(root.path,{kind:'development',countLinks:true,collectMetadata:true,maxEntries:200000,timeoutMs:30000});
 if(report.status!=='complete')throw fail('STORAGE_MEASUREMENT_INCOMPLETE','归属迁移需要完整目录计量');
 const seen=new Set();let bytes=0,files=0;
 for(const entry of report.metadataEntries){if(entry.kind!=='file'||!next.some(path=>inside(resolve(root.path,path),resolve(root.path,entry.path))))continue;files++;const identity=entry.identity.endsWith(':0')?entry.path:entry.identity;if(!seen.has(identity)){seen.add(identity);bytes+=entry.bytes;}}
 await ledger.volume(root);
 ledger.transaction(()=>{
  if(ledger.root(rootId).revision!==root.revision)throw fail('STORAGE_MEASUREMENT_CHANGED','归属索引在迁移期间已变化');idle();
  if(ledger.db.prepare('SELECT COUNT(*) AS n FROM scope_paths').get().n-existing.length+next.length>50000)throw fail('STORAGE_SCOPE_LIMIT','存储计量路径登记达到上限');
  ledger.db.prepare('DELETE FROM scope_paths WHERE root=? AND scope=?').run(rootId,key);
  for(const path of next)ledger.db.prepare('INSERT INTO scope_paths(root,scope,path,exclusive) VALUES(?,?,?,?)').run(rootId,key,path,retained.find(row=>row.path===path)?.exclusive||0);
  for(const path of wanted)ledger.db.prepare('INSERT INTO scope_path_sources(root,scope,path,source) VALUES(?,?,?,?)').run(rootId,key,path,source);
  for(const row of otherSources)if(next.includes(row.path))ledger.db.prepare('INSERT INTO scope_path_sources(root,scope,path,source) VALUES(?,?,?,?)').run(rootId,key,row.path,row.source);
  const baseline=ledger.db.prepare('SELECT COALESCE(MAX(seq),0) AS n FROM operations WHERE root=?').get(rootId).n;
  ledger.db.prepare('DELETE FROM usage WHERE root=? AND scope=?').run(rootId,key);
  ledger.db.prepare('INSERT INTO usage(root,scope,bytes,files,measured_at,baseline,paths_complete) VALUES(?,?,?,?,?,?,1)').run(rootId,key,bytes,files,report.completedAt,baseline);
  ledger.db.prepare('UPDATE roots SET revision=revision+1 WHERE id=?').run(rootId);
 });
 return next.map(path=>({scope,relativePath:path}));
}
