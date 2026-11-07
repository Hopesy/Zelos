import 'reflect-metadata';
import { mkdir, readdir, lstat, stat, readFile, writeFile, rename, rm, rmdir, cp, realpath } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { resolve, join, relative, dirname, basename, isAbsolute } from 'node:path';
import { createHash, randomUUID, createDecipheriv } from 'node:crypto';
import { createRequire } from 'node:module';
import type { PGlite } from '@electric-sql/pglite';
import {importBuiltinDependency} from './builtin-capabilities.mjs';
import {capabilityCache} from './capability-artifacts.mjs';
import { Pool } from 'pg';
import lockfile from 'proper-lockfile';
import { databaseSchema, type Sql } from './database.js';
import { storage, atomicFile, putObject } from './storage.js';
import { publishSkill, readSkill, writePluginIndex } from './resource-files.js';
import { skillChecksum } from './skill-bundle.js';
import { storeReceipt, loadReceipt, putContent, getContent } from './executor/content-store.js';
const require=createRequire(import.meta.url), models=require('../model-configuration.cjs');
const credentialStore=require('../credential-store.cjs');
const exists=async(path:string)=>lstat(path).then(()=>true,(e:NodeJS.ErrnoException)=>{if(e.code==='ENOENT')return false;throw e;});
const quote=(name:string)=>'"'+name.replaceAll('"','""')+'"';
const digest=async(path:string)=>{const hash=createHash('sha256');for await(const bytes of createReadStream(path))hash.update(bytes);return hash.digest('hex');};
const plain=(value:any):any=>value instanceof Date?value.toISOString():Array.isArray(value)?value.map(plain):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,plain(value[key])])):value;
const rowHash=(rows:any[])=>createHash('sha256').update(rows.map(row=>JSON.stringify(plain(row))).sort().join('\n')).digest('hex');

export async function inspectStorage(root:string){
  root=resolve(root);const groups:any[]=[];
  async function size(path:string):Promise<{bytes:number;files:number;links:number}>{
    const sum={bytes:0,files:0,links:0},pending=[path];
    while(pending.length)await Promise.all(pending.splice(0,32).map(async file=>{
      const info=await lstat(file);if(info.isSymbolicLink())sum.links++;
      else if(info.isFile()){sum.bytes+=info.size;sum.files++;}
      else if(info.isDirectory())for(const name of await readdir(file))pending.push(join(file,name));
    }));return sum;
  }
  for(const name of await readdir(root)){const path=join(root,name);groups.push({name,...await size(path)});}
  return{root,layout:storage.readLayout(root),groups:groups.sort((a,b)=>b.bytes-a.bytes),bytes:groups.reduce((sum,item)=>sum+item.bytes,0),files:groups.reduce((sum,item)=>sum+item.files,0)};
}
export async function backupStorage(root:string,destination:string,onProgress:(value:any)=>void=()=>{}){
  root=await realpath(resolve(root));destination=resolve(destination);
  if(storage.inside(root,destination)||storage.inside(destination,root))throw Error('备份目标请放在运行目录外');
  if(await exists(destination))throw Error('备份目标已存在，请选择新目录');
  if(process.env.DATABASE_URL)throw Error('云端请同时备份 PostgreSQL 与 AgentHome 数据卷，详见 docs/design/storage-layout.md');
  const lock=storage.servicePath(root,'lock');await mkdir(dirname(lock),{recursive:true});
  const release=await lockfile.lock(root,{lockfilePath:lock,stale:30000,retries:0});
  try{const verified=await copyVerified(root,destination,onProgress);await atomicFile(join(destination,'state','backups','snapshot.json'),{version:1,originalRoot:root,createdAt:new Date().toISOString(),...verified});return{status:'completed',root,destination,...verified};}
  finally{await release();}
}

/** Copies into a sibling stage. All original bytes stay untouched until cutover. */
export async function copyVerified(source:string,target:string,onProgress:(value:any)=>void){
  let files=0,bytes=0;let last=Date.now();
  const pending=[{from:source,to:target}];
  const copy=async({from,to}:{from:string;to:string})=>{
    if(storage.inside(target,from))return;
    if(storage.inside(source,target)&&/^state[\\/]backups[\\/]layout-v2-/.test(relative(source,from)))return;
    const info=await lstat(from);
    if(info.isDirectory()){
      await mkdir(to,{recursive:true,mode:0o700});
      for(const name of await readdir(from))if(!['.zelos.lock','.database-start.lock','database-broker.json','database.sock','.configuration.lock','.resources.lock'].includes(name)&&!/^[a-f0-9-]{36}\.lock$/.test(name))pending.push({from:join(from,name),to:join(to,name)});
    }else if(info.isSymbolicLink())await cp(from,to,{verbatimSymlinks:true,errorOnExist:true,force:false});
    else if(info.isFile()){
      await cp(from,to,{errorOnExist:true,force:false,preserveTimestamps:true});
      if(await digest(from)!==await digest(to))throw Error('迁移副本哈希校验失败：'+relative(source,from));
      const after=await stat(from);if(after.size!==info.size||after.mtimeMs!==info.mtimeMs)throw Error('迁移源仍在写入，请关闭对应应用后重试');
      files++;bytes+=info.size;
      if(Date.now()-last>5000){onProgress({phase:'copy',files,bytes});last=Date.now();}
    }else throw Error('迁移源包含特殊文件：'+relative(source,from));
  };
  while(pending.length){const results=await Promise.allSettled(pending.splice(0,8).map(copy));const failed=results.find(result=>result.status==='rejected');if(failed?.status==='rejected')throw failed.reason;}
  return{files,bytes};
}
async function relocate(stage:string,from:string,to:string){
  if(from===to||!await exists(from))return;
  if(!storage.inside(stage,from)||!storage.inside(stage,to))throw Error('迁移路径超出暂存目录');
  await mkdir(dirname(to),{recursive:true});
  if(!await exists(to)){await rename(from,to);return;}
  const info=await lstat(from);
  if(info.isDirectory()&&(await lstat(to)).isDirectory()){
    for(const name of await readdir(from))await relocate(stage,join(from,name),join(to,name));
    await rmdir(from);
  }else if(info.isFile()&&(await lstat(to)).isFile()&&await digest(from)===await digest(to))await rm(from);
  else throw Error('迁移目标存在不同内容：'+relative(stage,to));
}
async function checkForeignKeys(db:Sql){
  const constraints=(await db.query(`SELECT c.conname,c.conrelid::regclass::text AS child,c.confrelid::regclass::text AS parent,
    array(SELECT attname::text FROM unnest(c.conkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num ORDER BY ord) AS keys,
    array(SELECT attname::text FROM unnest(c.confkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num ORDER BY ord) AS refs
    FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE c.contype='f' AND n.nspname=current_schema()`)).rows;
  for(const item of constraints){
    const child=item.child.split('.').map(quote).join('.'),parent=item.parent.split('.').map(quote).join('.');
    const where=item.keys.map((key:string)=>`a.${quote(key)} IS NOT NULL`).join(' AND '),match=item.keys.map((key:string,i:number)=>`a.${quote(key)}=b.${quote(item.refs[i])}`).join(' AND ');
    if((await db.query(`SELECT 1 FROM ${child} a WHERE ${where} AND NOT EXISTS(SELECT 1 FROM ${parent} b WHERE ${match}) LIMIT 1`)).rows.length)throw Error('历史关系校验失败：'+item.conname);
  }
}
async function importDatabase(source:PGlite,target:PGlite,schema:string){
  await source.exec(databaseSchema);await target.exec(`CREATE SCHEMA IF NOT EXISTS ${quote(schema)}`);
  const columns=(await source.query<any>("SELECT table_name,column_name,data_type FROM information_schema.columns WHERE table_schema='public' AND table_name NOT IN ('harness_schema','schema_migrations') ORDER BY table_name,ordinal_position")).rows;
  const tables=[...new Set(columns.map(row=>row.table_name))] as string[],counts:any[]=[];
  await target.transaction(async tx=>{
    await tx.exec(`SET LOCAL search_path TO ${quote(schema)}`);await tx.exec(databaseSchema);
    await tx.exec('SET LOCAL session_replication_role=replica');
    for(const table of tables){
      const fields=columns.filter(row=>row.table_name===table),rows=(await source.query<any>(`SELECT * FROM ${quote(table)}`)).rows;
      if((await tx.query(`SELECT 1 FROM ${quote(table)} LIMIT 1`)).rows.length)throw Error('历史数据库导入目标已有数据：'+schema+'.'+table);
      for(const row of rows)await tx.query(`INSERT INTO ${quote(table)}(${fields.map(field=>quote(field.column_name)).join(',')}) VALUES(${fields.map((_,i)=>'$'+(i+1)).join(',')})`,fields.map(field=>row[field.column_name]!==null&&['jsonb','json'].includes(field.data_type)?JSON.stringify(row[field.column_name]):row[field.column_name]));
      const copied=(await tx.query<any>(`SELECT * FROM ${quote(table)}`)).rows;
      if(rows.length!==copied.length||rowHash(rows)!==rowHash(copied))throw Error('历史数据库回读校验失败：'+table);
      counts.push({table,rows:rows.length,sha256:rowHash(rows)});
    }
    await tx.exec('SET LOCAL session_replication_role=origin');await checkForeignKeys(tx);
    for(const [table,column]of [['events','id'],['audit_log','id'],['assistant_events','sequence']])await tx.query(`SELECT setval(pg_get_serial_sequence($1,$2),GREATEST(COALESCE((SELECT max(${quote(column!)}) FROM ${quote(table!)}),0),1),EXISTS(SELECT 1 FROM ${quote(table!)}))`,[table,column]);
  });return counts;
}

async function compactExecutors(root:string,onProgress:(value:any)=>void){
  const base=storage.localPath(root,'executor'),results:{executor:string;receipts:number;snapshots:number}[]=[];
  if(!await exists(base))return results;
  for(const entry of await readdir(base,{withFileTypes:true})){
    if(!entry.isDirectory())continue;const state=join(base,entry.name);let receipts=0,snapshots=0;
    const receiptDir=join(state,'receipts');if(await exists(receiptDir))for(const name of await readdir(receiptDir))if(name.endsWith('.json')){
      const file=join(receiptDir,name),value=JSON.parse(await readFile(file,'utf8'));if(value.storageVersion===2){await loadReceipt(state,value);continue;}
      const next=await storeReceipt(state,value);if(next!==value){if(rowHash([await loadReceipt(state,next)])!==rowHash([value]))throw Error('回执对象回读失败');await atomicFile(file,next);receipts++;}
    }
    const walk=async(directory:string)=>{if(!await exists(directory))return;for(const name of await readdir(directory)){const file=join(directory,name),info=await lstat(file);if(info.isSymbolicLink())throw Error('执行快照包含链接');if(info.isDirectory())await walk(file);else if(/^[a-f0-9]{64}$/.test(name)){
      const bytes=await readFile(file);let old;try{old=bytes.length<512?JSON.parse(bytes.toString('utf8')):undefined;}catch{}
      if(old?.storageVersion===2){await getContent(state,old);continue;}
      if(createHash('sha256').update(bytes).digest('hex')!==name)throw Error('历史快照内容与摘要不符');const object=await putContent(state,bytes);
      if(!(await getContent(state,object)).equals(bytes))throw Error('快照对象回读失败');await atomicFile(file,{storageVersion:2,...object});snapshots++;
    }}};
    await walk(join(state,'artifact-snapshots'));results.push({executor:entry.name,receipts,snapshots});onProgress({phase:'compact-executor',executor:entry.name,receipts,snapshots});
  }return results;
}

async function migrateInstanceFiles(stage:string,finalRoot:string,sourceData:string,db:Sql,report:any,scope:string){
  const pathMap=new Map<string,string>();
  const final=(path:string)=>join(finalRoot,relative(stage,path));
  const physical=(path:string)=>storage.inside(finalRoot,path)?join(stage,relative(finalRoot,path)):path;
  const move=async(from:string,to:string)=>{if(await exists(from)){pathMap.set(final(from),final(to));await relocate(stage,from,to);}};
  const tasks=(await db.query('SELECT * FROM tasks ORDER BY created')).rows;
  for(const task of tasks){
    // Resolve against the target layout, not the source's old absolute session path.
    const directory=storage.session(stage,{...task,session_path:undefined});
    await move(join(sourceData,'runtime',task.owner_id,task.id),directory);
    const workspaceId=task.workspace_id||task.id;
    await move(join(sourceData,'workspaces',task.owner_id,workspaceId),storage.workspace(stage,task.owner_id,workspaceId));
    if(task.session_path){
      const old=physical(task.session_path),target=join(directory,basename(task.session_path));
      if(!await exists(target)&&await exists(old))await move(old,target);
      if(!await exists(target))throw Error('历史会话文件缺失：'+task.id);
      await db.query('UPDATE tasks SET session_path=$2 WHERE id=$1',[task.id,final(target)]);
    }
    await atomicFile(join(directory,'task.json'),{version:1,id:task.id,ownerId:task.owner_id,parentTaskId:task.parent_task_id||null,projectId:storage.projectId(task),status:task.status,sessionFile:task.session_path?basename(task.session_path):null});
  }
  const spaces=(await db.query('SELECT * FROM workspace_catalog')).rows;
  for(const space of spaces){
    const directory=join(storage.account(stage,space.owner_id),'projects',space.id);
    await move(join(sourceData,'workspaces',space.owner_id,space.id),storage.workspace(stage,space.owner_id,space.id));
    await atomicFile(join(directory,'project.json'),{version:1,id:space.id,name:space.name,source:space.execution_target,deviceId:space.device_id||null});
  }
  const users=(await db.query('SELECT id FROM users')).rows;
  for(const {id:owner}of users){
    for(const area of ['model-accounts','skill-import'])await move(join(sourceData,'runtime',owner,area),storage.userPath(stage,owner,area));
    for(const area of ['connectors','checkpoints','browser-profiles','browser-downloads'])await move(join(sourceData,area,owner),storage.userPath(stage,owner,area));
    await move(join(sourceData,'plugins',owner,'_account'),storage.userPath(stage,owner,'plugins'));
    await move(join(sourceData,'plugins',owner,'_personal'),storage.userPath(stage,owner,'personalPlugins'));
    const legacy=join(sourceData,'plugins',owner);
    if(await exists(legacy))for(const entry of await readdir(legacy,{withFileTypes:true}))if(entry.isDirectory()&&entry.name!=='_account'&&entry.name!=='_personal')await move(join(legacy,entry.name),join(storage.account(stage,owner),'plugins','workspaces',storage.segment(entry.name)));
  }
  let fileCount=0;
  for(const file of (await db.query('SELECT * FROM files WHERE device_id IS NULL')).rows){
    const source=physical(file.path);
    if(!await exists(source))throw Error('历史文件缺失：'+file.id);
    const value=await putObject(stage,file.owner_id,await readFile(source));
    if(file.content_hash&&file.content_hash!==value.hash)throw Error('历史文件哈希与记录不符：'+file.id);
    await db.query('UPDATE files SET path=$2,content_hash=$3 WHERE id=$1',[file.id,final(value.path),value.hash]);fileCount++;
  }
  for(const share of (await db.query('SELECT id,path FROM artifact_shares')).rows){const target=storage.servicePath(stage,'shares',share.id);await move(physical(share.path),target);if(!await exists(target))throw Error('分享文件缺失：'+share.id);await db.query('UPDATE artifact_shares SET path=$2 WHERE id=$1',[share.id,final(target)]);}
  for(const asset of (await db.query('SELECT a.id,a.data,t.owner_id FROM tool_result_assets a JOIN tool_results r ON r.id=a.result_id JOIN tasks t ON t.id=r.task_id WHERE a.object_hash IS NULL')).rows){
    const value=await putObject(stage,asset.owner_id,Buffer.from(asset.data,'base64'));
    await db.query("UPDATE tool_result_assets SET object_hash=$2,data='' WHERE id=$1",[asset.id,value.hash]);
  }
  for(const skill of (await db.query("SELECT * FROM skills WHERE package_files<>'[]'::jsonb")).rows){
    const home=storage.account(stage,skill.owner_id);
    if(await exists(join(home,'skills',skill.name))){if(skillChecksum(await readSkill(home,skill.name))!==skillChecksum(skill.package_files))throw Error('同名技能内容冲突：'+skill.name);}
    else await publishSkill(home,skill.name,skill.package_files,async()=>{});
    await db.query("UPDATE skills SET package_path=$2,package_checksum=$3,package_files='[]'::jsonb WHERE id=$1",[skill.id,skill.name,skillChecksum(skill.package_files)]);
  }
  for(const {id:owner}of users)await writePluginIndex(storage.account(stage,owner),(await db.query("SELECT * FROM pi_packages WHERE owner_id=$1 AND scope='account'",[owner])).rows);
  const rewrite=(value:string)=>{
    for(const [from,to]of [...pathMap].sort((a,b)=>b[0].length-a[0].length))if(storage.inside(from,value))return join(to,relative(from,value));
    return value;
  };
  for(const item of (await db.query('SELECT name,root FROM cloud_environments')).rows){
    const target=rewrite(item.root);if(target!==item.root)await db.query("UPDATE cloud_environments SET root=$2,state='sleeping',busy=false,preview_port=NULL WHERE name=$1",[item.name,target]);
  }
  // Rewrite only Pi headers; user text and tool payloads retain their original bytes.
  for(const task of tasks){const directory=storage.session(stage,{...task,session_path:undefined});if(!await exists(directory))continue;
    for(const name of await readdir(directory))if(name.endsWith('.jsonl')){
      const path=join(directory,name),before=await readFile(path,'utf8');let changed=false;
      const lines=before.split('\n').map(line=>{if(!line.trim())return line;let entry;try{entry=JSON.parse(line);}catch{return line;}if(entry.type!=='session')return line;
        for(const key of ['cwd','parentSession'])if(typeof entry[key]==='string'){const next=rewrite(entry[key]);if(next!==entry[key]){entry[key]=next;changed=true;}}
        return changed&&entry.type==='session'?JSON.stringify(entry):line;});
      if(changed)await writeFile(path,lines.join('\n'),{mode:0o600});
    }
  }
  report.instances.push({scope,tasks:tasks.length,files:fileCount,paths:Object.fromEntries(pathMap)});
}

export async function exportAccountConfiguration(root:string,db:Sql,secret:Buffer){
  const decrypt=(value:string)=>{const raw=Buffer.from(value,'base64'),cipher=createDecipheriv('aes-256-gcm',secret,raw.subarray(0,12));cipher.setAuthTag(raw.subarray(12,28));return Buffer.concat([cipher.update(raw.subarray(28)),cipher.final()]).toString('utf8');};
  const users=(await db.query('SELECT id,settings FROM users')).rows;
  for(const user of users){
    const home=storage.account(root,user.id),cloud=storage.readLayout(root)?.scope==='accounts',key=cloud?secret:undefined;
    const row=(await db.query('SELECT * FROM models WHERE user_id=$1',[user.id])).rows[0];
    if(row?.model&&(row.api_key||row.account_provider)&&(!await exists(join(home,'models.json'))||cloud))models.write(home,{model:{provider:row.provider,model:row.model,modelIds:row.model_ids,baseUrl:row.base_url,options:row.options,accountProvider:row.account_provider||undefined,apiKey:row.api_key?decrypt(row.api_key):'',headers:row.request_headers?JSON.parse(decrypt(row.request_headers)):{}},subtaskModel:user.settings?.subtaskModel||null},{source:'service',ownerId:user.id,secret:key});
    if(cloud)await atomicFile(join(home,'settings.json'),{version:1,...user.settings,desktop:{},server:{}});
    for(const credential of (await db.query('SELECT provider,kind,secret FROM model_credentials WHERE owner_id=$1',[user.id])).rows)credentialStore.put(home,'provider:'+credential.provider,JSON.parse(decrypt(credential.secret)),key);
    const connections=[];
    for(const connector of (await db.query('SELECT * FROM mcp_servers WHERE owner_id=$1 AND extension_task_id IS NULL',[user.id])).rows){
      const credentialRef='mcp:'+connector.id;credentialStore.put(home,credentialRef,JSON.parse(decrypt(connector.connection)),key);
      connections.push({id:connector.id,name:connector.name,transport:connector.transport,target:connector.target,enabled:connector.enabled,timeoutMs:connector.timeout_ms,credentialRef});
    }
    await atomicFile(join(home,'mcp.json'),{version:1,mcpServers:{},connections});
    const memory=(await db.query('SELECT id,project_id,content,enabled FROM memories WHERE owner_id=$1',[user.id])).rows;
    for(const entry of memory)await atomicFile(join(home,'projects',entry.project_id||'_default','memory',entry.id+'.json'),{version:1,...entry});
  }
}

export async function migrateCloudStorage(root:string,options:{databaseUrl:string;secret?:Buffer;dryRun?:boolean;onProgress?:(value:any)=>void}){
  root=await realpath(resolve(root));const marker=join(root,'state','migration-active.json');
  const pending=await exists(marker)?JSON.parse(await readFile(marker,'utf8')):null;
  if(storage.unified(root)&&!pending)return{status:'current',root,layout:storage.readLayout(root)};
  if(options.dryRun)return{status:'planned',scope:'accounts',...await inspectStorage(root)};
  const progress=options.onProgress||(()=>{}),id=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8);
  const backup=join(root,'state','backups','layout-v2-'+id),source=join(backup,'source');
  const pool=new Pool({connectionString:options.databaseUrl,max:1}),client=await pool.connect();let unlock:(()=>Promise<void>)|undefined,transaction=false,backedUp=false,commitAttempted=false;
  const report:any={version:2,scope:'accounts',root,backup,instances:[],status:'preparing',startedAt:new Date().toISOString()};
  try{
    if(!(await client.query('SELECT pg_try_advisory_lock(739128) AS acquired')).rows[0].acquired)throw Error('Zelos 服务正在使用数据库，请先停止应用容器');
    unlock=await lockfile.lock(root,{lockfilePath:join(root,'.zelos.lock'),stale:30000,retries:0});
    if(pending){
      if(!storage.inside(join(root,'state','backups'),pending.backup))throw Error('迁移恢复目录校验失败');
      const committed=pending.id&&(await client.query("SELECT id FROM schema_migrations WHERE id=$1",['storage-layout-v2:'+pending.id])).rows.length;
      if(committed){const saved=JSON.parse(await readFile(join(pending.backup,'report.json'),'utf8'));saved.status='completed';saved.completedAt=new Date().toISOString();await atomicFile(join(root,'state','migrations','layout-v2.json'),saved);await rm(marker);return saved;}
      if(pending.copyComplete)await restoreCloudFiles(root,join(pending.backup,'source'));
      await rm(marker,{force:true});
    }
    await atomicFile(marker,{id,status:'migrating',backup,startedAt:report.startedAt});
    report.copy=await copyVerified(root,source,progress);backedUp=true;
    await atomicFile(marker,{id,status:'migrating',backup,copyComplete:true,startedAt:report.startedAt});
    const key=options.secret||Buffer.from((await readFile(join(root,'.encryption-key'),'utf8')).trim(),'base64');
    if(key.length!==32)throw Error('云端凭据主密钥无效');
    const tables=(await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name")).rows;
    const data:any={version:1,tables:{}};for(const row of tables)data.tables[row.table_name]=(await client.query('SELECT * FROM '+quote(row.table_name))).rows;
    await atomicFile(join(backup,'database.json'),data);
    await client.query('BEGIN');transaction=true;await client.query(databaseSchema);
    await atomicFile(join(root,'state','layout.json'),{version:2,scope:'accounts',migratedAt:new Date().toISOString()});
    await relocate(root,join(root,'.encryption-key'),storage.servicePath(root,'key'));
    for(const area of ['shares','local-previews','office-previews','project-preview-cache','project-preview-manifests','skill-host','skill-runs','skill-verifiers'])await relocate(root,join(root,area),storage.servicePath(root,area));
    await migrateInstanceFiles(root,root,root,client,report,'public');
    await exportAccountConfiguration(root,client,key);await checkForeignKeys(client);
    await atomicFile(join(backup,'report.json'),report);
    await client.query('INSERT INTO schema_migrations(id) VALUES($1)',['storage-layout-v2:'+id]);
    commitAttempted=true;await client.query('COMMIT');transaction=false;
    report.status='completed';report.completedAt=new Date().toISOString();
    await atomicFile(join(root,'state','migrations','layout-v2.json'),report);await rm(marker);
    progress({phase:'completed',root,backup});return report;
  }catch(error:any){
    if(transaction&&!commitAttempted)await client.query('ROLLBACK');
    if(backedUp&&!commitAttempted)await restoreCloudFiles(root,source);
    report.status=commitAttempted?'finalization-pending':'failed';report.error=error.message;await atomicFile(join(backup,'failure.json'),report);
    if(!commitAttempted)await rm(marker,{force:true});throw error;
  }finally{await unlock?.();await client.query('SELECT pg_advisory_unlock(739128)').catch(()=>{});client.release();await pool.end();}
}
async function restoreCloudFiles(root:string,source:string){
  if(!storage.inside(join(root,'state','backups'),source))throw Error('迁移恢复路径校验失败');
  for(const area of ['accounts','projects','objects','cache']){
    const target=join(root,area);if(!await exists(join(source,area))&&await exists(target)&&storage.inside(root,target))await rm(target,{recursive:true});
  }
  await cp(source,root,{recursive:true,force:true,verbatimSymlinks:true});await rm(join(root,'state','layout.json'),{force:true});
}

export async function migrateStorage(root:string,options:{dryRun?:boolean;onProgress?:(value:any)=>void}={}){
  root=await realpath(resolve(root));const progress=options.onProgress||(()=>{});
  if(storage.unified(root))return{status:'current',root,layout:storage.readLayout(root)};
  const sourceData=await exists(join(root,'data','postgres'))||await exists(join(root,'data','.encryption-key'))?join(root,'data'):root;
  const cliRoot=await exists(join(root,'cli','sessions'))?join(root,'cli'):root;
  const sessions:any[]=[];
  if(await exists(join(cliRoot,'sessions')))for(const id of await readdir(join(cliRoot,'sessions')))if(/^[a-f0-9-]{36}$/.test(id)&&await exists(join(cliRoot,'sessions',id,'session.json')))sessions.push({id,path:join(cliRoot,'sessions',id)});
  if(options.dryRun)return{status:'planned',sourceData,cliSessions:sessions.length,backup:'Sibling directory retained at cutover',...await inspectStorage(root)};
  if(process.env.DATABASE_URL)throw Error('云端迁移请使用 storage migrate --cloud；先完成服务停写与数据库快照');
  const {PGlite}=await importBuiltinDependency('legacy-storage','@electric-sql/pglite',{cache:capabilityCache(root)}) as typeof import('@electric-sql/pglite');
  const release:((()=>Promise<void>))[]=[];
  const id=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8),stage=join(dirname(root),'.'+basename(root)+'-migration-'+id),backup=join(dirname(root),basename(root)+'-backup-'+id);
  const report:any={version:2,startedAt:new Date().toISOString(),root,backup,stage,instances:[],status:'preparing'};
  const activeMarker=join(root,'state','migration-active.json');let marked=false;
  let database:PGlite|undefined;
  try{
    if(await exists(sourceData))release.push(await lockfile.lock(sourceData,{lockfilePath:join(sourceData,'.zelos.lock'),stale:30000,retries:0}));
    for(const session of sessions)release.push(await lockfile.lock(session.path,{stale:30000,retries:0}));
    await atomicFile(activeMarker,{version:2,status:'migrating',stage,backup,startedAt:report.startedAt});marked=true;
    report.copy=await copyVerified(root,stage,progress);
    const sourceInStage=join(stage,relative(root,sourceData)),cliInStage=join(stage,relative(root,cliRoot));
    // Capture v1 encrypted model settings before moving its key.
    const saved=await exists(join(stage,'models.json'))?models.read(stage):undefined;
    await atomicFile(join(stage,'state','layout.json'),{version:2,scope:'local',migratedAt:new Date().toISOString()});
    await relocate(stage,join(sourceInStage,'postgres'),storage.servicePath(stage,'postgres'));
    await relocate(stage,join(sourceInStage,'.encryption-key'),storage.servicePath(stage,'key'));
    for(const [from,area]of [['runtime/models.key','modelsKey'],['runtime/desktop-session.json','desktopSession'],['executor.json','executorConfig'],['executor','executor'],['office-engine','office'],['artifacts','artifacts'],['migration.json','migration']] as const)await relocate(stage,join(stage,from),storage.localPath(stage,area));
    await relocate(stage,join(stage,'backups'),join(stage,'state','backups'));
    for(const area of ['shares','local-previews','office-previews','project-preview-cache','project-preview-manifests','skill-host','skill-runs','skill-verifiers'])await relocate(stage,join(sourceInStage,area),storage.servicePath(stage,area));
    database=new PGlite(storage.servicePath(stage,'postgres'));await database.exec(databaseSchema);
    await migrateInstanceFiles(stage,root,sourceInStage,database,report,'public');
    if(await exists(storage.servicePath(stage,'key')))await exportAccountConfiguration(stage,database,Buffer.from((await readFile(storage.servicePath(stage,'key'),'utf8')).trim(),'base64'));
    for(const entry of sessions){
      progress({phase:'import-session',session:entry.id});
      const old=join(cliInStage,'sessions',entry.id),meta=JSON.parse(await readFile(join(old,'session.json'),'utf8')),schema='cli_'+entry.id.replaceAll('-','');
      if(await exists(join(old,'data','postgres'))){
        const source=new PGlite(join(old,'data','postgres'));
        try{report.instances.push({scope:schema,verification:await importDatabase(source,database,schema)});}finally{await source.close();}
        await relocate(stage,join(old,'data','.encryption-key'),join(stage,'state','auth','scopes',schema+'.key'));
        await database.transaction(async tx=>{await tx.exec(`SET LOCAL search_path TO ${quote(schema)}`);await migrateInstanceFiles(stage,root,join(old,'data'),tx,report,schema);});
      }
      const directory=join(stage,'projects',meta.workspaceId,'sessions',entry.id);
      await mkdir(directory,{recursive:true});await atomicFile(join(directory,'session.json'),meta);
      const legacyHash=createHash('sha256').update(process.platform==='win32'?meta.cwd.toLowerCase():meta.cwd).digest('hex');
      const executor=storage.localPath(stage,'executor','cli-'+(await exists(join(old,'executor'))?entry.id:legacyHash));
      await atomicFile(join(stage,'state','cli-sessions',entry.id+'.json'),{version:2,directory:relative(stage,directory),schema,executorDirectory:relative(stage,executor),source:entry.path});
      await relocate(stage,join(old,'executor'),executor);
      await relocate(stage,join(cliInStage,'executors',legacyHash),executor);
    }
    await checkForeignKeys(database);await database.close();database=undefined;
    if(saved)models.write(stage,saved,{source:saved.source||'migration',origin:saved.origin,ownerId:saved.ownerId});
    report.executors=await compactExecutors(stage,progress);
    // Remaining legacy files are retained with provenance. Database copies are
    // removed from the stage only after their imported rows have been checked.
    for(const entry of sessions){const dir=join(cliInStage,'sessions',entry.id,'data','postgres');if(await exists(dir)&&storage.inside(stage,dir))await rm(dir,{recursive:true});}
    for(const area of ['runtime-tools','runtime'])if(await exists(join(stage,area)))await relocate(stage,join(stage,area),join(stage,'cache','legacy-tools',area));
    for(const area of ['cli','data'])if(await exists(join(stage,area)))await relocate(stage,join(stage,area),join(stage,'state','legacy',area));
    const settingsFile=join(stage,'settings.json');if(await exists(settingsFile)){const value=JSON.parse(await readFile(settingsFile,'utf8'));if(value.server?.dataDir&&storage.inside(root,resolve(root,value.server.dataDir)))value.server.dataDir=root;await atomicFile(settingsFile,value);}
    const envFile=join(stage,'.env');if(await exists(envFile)){const value=await readFile(envFile,'utf8');await writeFile(envFile,value.replace(/^DATA_DIR\s*=.*$/gm,'DATA_DIR='+JSON.stringify(root.replaceAll('\\','/'))),{mode:0o600});}
    report.status='completed';report.completedAt=new Date().toISOString();
    await atomicFile(join(stage,'state','migrations','layout-v2.json'),report);
    await rm(join(stage,'state','migration-active.json'),{force:true});await rm(activeMarker,{force:true});marked=false;
    while(release.length)await release.pop()!();
    if(!storage.inside(dirname(root),stage)||!storage.inside(dirname(root),backup)||stage===root||backup===root)throw Error('迁移切换路径校验失败');
    await rename(root,backup);
    try{await rename(stage,root);}catch(error){await rename(backup,root);throw error;}
    progress({phase:'completed',root,backup});return report;
  }catch(error:any){report.status='failed';report.error=error.message;if(await exists(stage))await atomicFile(join(stage,'state','migrations','layout-v2.json'),report);throw error;}
  finally{await database?.close();if(marked)await rm(activeMarker,{force:true});while(release.length)await release.pop()!();}
}
