import { mkdir, readdir, readFile, rename, rm, realpath, lstat } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import lockfile from 'proper-lockfile';
import type { PGlite } from '@electric-sql/pglite';
import {importBuiltinDependency} from './builtin-capabilities.mjs';
import {capabilityCache} from './capability-artifacts.mjs';
import { storage, atomicFile } from './storage.js';
import { copyVerified, migrateStorage } from './storage-migration.js';
import { SqliteDatabase } from './sqlite-database.mjs';
import { sqliteCatalog } from './sqlite-catalog.mjs';
import { canonical, timestamp } from './sqlite-functions.mjs';
const quote=(s:string)=>'"'+s.replaceAll('"','""')+'"';
const hash=(rows:any[])=>createHash('sha256').update(rows.map(row=>canonical(row)).sort().join('\n')).digest('hex');
const exists=(file:string)=>lstat(file).then(()=>true,(e:any)=>{if(e.code==='ENOENT')return false;throw e;});

/** Offline, verified conversion. The original home becomes the complete rollback backup. */
export async function migrateSqliteStorage(root:string,options:{dryRun?:boolean;onProgress?:(value:any)=>void}={}){
  root=await realpath(resolve(root));const progress=options.onProgress||(()=>{});
  if(process.env.DATABASE_URL)throw Error('SQLite 迁移适用于本地 AgentHome；云端继续使用 PostgreSQL');
  if(!storage.unified(root)){
    const legacy=await migrateStorage(root,options);
    if(options.dryRun)return {...legacy,next:'SQLite v3'};
  }
  const layout=storage.readLayout(root);
  if(layout?.scope!=='local')throw Error('请选择 scope=local 的本地 AgentHome');
  if(layout.version===3)return {status:'current',root,layout};
  if(options.dryRun)return {status:'planned',root,from:'PGlite',to:'SQLite',backup:'完整原目录保留为同级备份',database:join(root,'state','state.sqlite')};
  const {PGlite}=await importBuiltinDependency('legacy-storage','@electric-sql/pglite',{cache:capabilityCache(root)}) as typeof import('@electric-sql/pglite');
  const id=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8);
  const stage=join(dirname(root),basename(root)+'-sqlite-stage-'+id),backup=join(dirname(root),basename(root)+'-backup-sqlite-'+id);
  const marker=join(root,'state','migration-active.json');
  const report:any={version:3,status:'preparing',root,stage,backup,startedAt:new Date().toISOString(),instances:[]};
  const releases:Array<()=>Promise<void>>=[];let source:PGlite|undefined,target:SqliteDatabase|undefined,marked=false,cutover=false;
  try{
    releases.push(await lockfile.lock(join(root,'state'),{lockfilePath:join(root,'state','.database-start.lock'),stale:30000,retries:0}));
    releases.push(await lockfile.lock(root,{lockfilePath:storage.servicePath(root,'lock'),stale:30000,retries:0}));
    if(await exists(marker))throw Error('存在待处理迁移记录：'+marker);
    await atomicFile(marker,{version:3,status:'migrating',stage,backup,startedAt:report.startedAt});marked=true;
    report.copy=await copyVerified(root,stage,progress);
    source=new PGlite(join(stage,'state','postgres'));await source.waitReady;
    target=new SqliteDatabase(join(stage,'state','state.sqlite'));
    const namespaces=(await source.query<any>("SELECT nspname FROM pg_namespace WHERE nspname='public' OR nspname LIKE 'cli_%' ORDER BY nspname")).rows.map(r=>r.nspname);
    for(const scope of namespaces){
      if(!/^(public|cli_[a-f0-9]{32})$/.test(scope))throw Error('历史数据库范围异常：'+scope);
      const tables=(await source.query<any>("SELECT table_name FROM information_schema.tables WHERE table_schema=$1 AND table_type='BASE TABLE' ORDER BY table_name",[scope])).rows.map(r=>r.table_name);
      // Older CLI scopes predate the optional harness version marker. Their
      // business schema is identical; initialize the current empty marker.
      const missing=Object.keys(sqliteCatalog.tables).filter(name=>!tables.includes(name));
      const extra=tables.filter(name=>!(name in sqliteCatalog.tables));
      if(extra.length||missing.some(name=>name!=='harness_schema'))throw Error('历史表结构与 SQLite 版本不一致：'+scope+'；缺少 '+missing.join(',')+'；额外 '+extra.join(','));
      // Desktop releases once persisted file favorites. Preserve that metadata
      // and fill the historical default only in copies of scopes predating it.
      await source.exec('ALTER TABLE '+quote(scope)+'.files ADD COLUMN IF NOT EXISTS starred boolean NOT NULL DEFAULT false');
      const proof:any[]=[];
      await target.transaction(async()=>{
        target!.initializeScope(scope);target!.db.exec('PRAGMA defer_foreign_keys=ON');
        for(const name of ['harness_schema','schema_migrations'])if(tables.includes(name))target!.db.exec('DELETE FROM '+quote(scope+'__'+name));
        for(const table of tables){
          const fields=(sqliteCatalog.tables as any)[table].columns;
          const original=(await source!.query<any>('SELECT column_name,data_type FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 ORDER BY ordinal_position',[scope,table])).rows;
          const columnOrder=(a:any,b:any)=>a.column_name.localeCompare(b.column_name);
          if(canonical(original.sort(columnOrder))!==canonical(fields.map((c:any)=>({column_name:c.name,data_type:c.type})).sort(columnOrder)))throw Error('历史列结构不一致：'+scope+'.'+table);
          const projection=fields.map((c:any)=>c.type==='timestamp with time zone'?`to_char(${quote(c.name)} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ${quote(c.name)}`:c.type==='bigint'||c.type==='numeric'?`${quote(c.name)}::text AS ${quote(c.name)}`:quote(c.name)).join(',');
          const rows=(await source!.query<any>('SELECT '+projection+' FROM '+quote(scope)+'.'+quote(table))).rows;
          const normalize=(row:any)=>Object.fromEntries(fields.map((c:any)=>{const v=row[c.name];return [c.name,v===null?null:c.type==='jsonb'||c.type==='json'||c.type==='ARRAY'?canonical(v):c.type==='boolean'?Number(v):c.type==='timestamp with time zone'?timestamp(v):c.type==='bigint'||c.type==='numeric'?String(v):v];}));
          const expected=rows.map(normalize),insert=target!.db.prepare('INSERT INTO '+quote(scope+'__'+table)+'('+fields.map((c:any)=>quote(c.name)).join(',')+') VALUES('+fields.map(()=>'?').join(',')+')');
          for(const row of expected)insert.run(...fields.map((c:any)=>c.type==='bigint'&&row[c.name]!==null?BigInt(row[c.name]):row[c.name]));
          const statement=target!.db.prepare('SELECT * FROM '+quote(scope+'__'+table));statement.setReadBigInts(true);
          const actual=statement.all().map((row:any)=>Object.fromEntries(fields.map((c:any)=>[c.name,row[c.name]===null?null:c.type==='bigint'||c.type==='numeric'?String(row[c.name]):typeof row[c.name]==='bigint'?Number(row[c.name]):row[c.name]])));
          if(expected.length!==actual.length||hash(expected)!==hash(actual))throw Error('SQLite 数据回读校验失败：'+scope+'.'+table);
          proof.push({table,rows:rows.length,sha256:hash(expected)});
        }
        for(const [table,column]of [['events','id'],['audit_log','id'],['assistant_events','sequence']]){
          const name=(await source!.query<any>('SELECT pg_get_serial_sequence($1,$2) AS name',[quote(scope)+'.'+quote(table!),column])).rows[0].name;
          const sequence=(await source!.query<any>('SELECT last_value::text,is_called FROM '+name)).rows[0];
          target!.db.prepare('UPDATE _zelos_sequences SET value=? WHERE name=?').run(BigInt(sequence.last_value)-(sequence.is_called?0n:1n),scope+'__'+table+'.'+column);
        }
        if(target!.db.prepare('PRAGMA foreign_key_check').all().length)throw Error('SQLite 历史关联校验失败：'+scope);
      });
      report.instances.push({scope,tables:proof});progress({phase:'sqlite-verified',scope,rows:proof.reduce((n,r)=>n+r.rows,0)});
    }
    report.integrity=target.db.prepare('PRAGMA integrity_check').all();
    if(report.integrity.length!==1||report.integrity[0].integrity_check!=='ok')throw Error('SQLite 完整性校验失败');
    await target.close();target=undefined;await source.close();source=undefined;
    // Only discard the checked stage's PostgreSQL copy. Original files become backup at cutover.
    const old=resolve(stage,'state','postgres');if(!storage.inside(stage,old)||old===stage)throw Error('暂存清理路径校验失败');await rm(old,{recursive:true});
    await atomicFile(join(stage,'state','layout.json'),{...layout,version:3,database:'sqlite',migratedToSqliteAt:new Date().toISOString()});
    report.status='completed';report.completedAt=new Date().toISOString();await atomicFile(join(stage,'state','migrations','sqlite-v3.json'),report);
    await rm(join(stage,'state','migration-active.json'),{force:true});
    while(releases.length)await releases.pop()!();
    if(!storage.inside(dirname(root),stage)||!storage.inside(dirname(root),backup)||stage===root||backup===root)throw Error('迁移切换路径校验失败');
    await rename(root,backup);
    try{await rename(stage,root);}catch(error){await rename(backup,root);throw error;}
    cutover=true;marked=false;await rm(join(backup,'state','migration-active.json'),{force:true});
    progress({phase:'completed',root,backup});return report;
  }catch(error:any){report.status=cutover?'finalization-pending':'failed';report.error=error.message;if(await exists(stage))await atomicFile(join(stage,'state','migrations','sqlite-v3.json'),report);throw error;}
  finally{await target?.close();await source?.close();if(marked)await rm(marker,{force:true});while(releases.length)await releases.pop()!();}
}
