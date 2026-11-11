import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { sqliteCatalog } from './sqlite-catalog.mjs';
import { SqliteCompiler, quote, parseSql, typeOf } from './sqlite-sql.mjs';
import { canonical, registerFunctions } from './sqlite-functions.mjs';
import { StorageEmergencyReserve } from './storage-emergency.mjs';
import { storageWriteError } from './storage-errors.mjs';
const lit=value=>"'"+String(value).replaceAll("'","''")+"'";
const sequenceKey=(scope,table,column)=>scope+'__'+table+'.'+column;
// Reviewed additive transition. Unknown schema identities still require an
// explicit migration; the transaction enclosing initializeScope owns rollback.
const compatibleMigrations=[{
  version:1,from:'c28c33128baabc5b212da1fb6d634627fb9dd6038e72a7ff5275a290e23548a6',
  to:'005d8b1fe3a8c06fcee581d63884c59c9e7f54864cf705c13862e2af579643aa',
  tables:['pi_package_cleanup','service_accounts','model_profiles','task_model_bindings','service_resource_profiles','task_resource_bindings','a2a_activity'],
},{
  version:1,from:'3a4e257e73379f5923e1e36f34968a0711c52938e2a940bf6ee2893c82f321fa',
  to:'005d8b1fe3a8c06fcee581d63884c59c9e7f54864cf705c13862e2af579643aa',
  tables:['service_accounts','model_profiles','task_model_bindings','service_resource_profiles','task_resource_bindings','a2a_activity'],
},{
  version:1,from:'ac5bb5a20cbe2883c134dd84ca56b67748c192ce33eb4b846257de9ef0620a22',
  to:'005d8b1fe3a8c06fcee581d63884c59c9e7f54864cf705c13862e2af579643aa',
  tables:['model_profiles','task_model_bindings','service_resource_profiles','task_resource_bindings','a2a_activity'],
},{version:1,from:'755036548e82d940c80b8a355cf9fb92e1813934ab4d00bbaeb700f976385414',to:'005d8b1fe3a8c06fcee581d63884c59c9e7f54864cf705c13862e2af579643aa',tables:['service_resource_profiles','task_resource_bindings','a2a_activity']},{version:1,from:'f54b9e24c0460daa37b4aef06be5652611a36c66dcd2b3ac0dd9773a7eb4741f',to:'005d8b1fe3a8c06fcee581d63884c59c9e7f54864cf705c13862e2af579643aa',tables:['a2a_activity']}];
compatibleMigrations.push({version:1,from:'005d8b1fe3a8c06fcee581d63884c59c9e7f54864cf705c13862e2af579643aa',to:'35954ea3bd775dcdd26ad8324cb2fd9584caac92cb2b7481602fd8aada5990dc',tables:['execution_releases']});
compatibleMigrations.push({version:1,from:'35954ea3bd775dcdd26ad8324cb2fd9584caac92cb2b7481602fd8aada5990dc',to:'b1e80da5e370ea4bed5cd44681cdb41873ef129a75113bfab5df563be643d7c1',tables:[],columns:[
 {table:'execution_calls',name:'run_id',type:'TEXT',definition:'TEXT'},
 {table:'execution_releases',name:'requested',type:'BIGINT',definition:'BIGINT NOT NULL DEFAULT (1) CHECK (requested IN (0,1))'},
]});
compatibleMigrations.push({version:1,from:'b1e80da5e370ea4bed5cd44681cdb41873ef129a75113bfab5df563be643d7c1',to:'6eaa429b0896bed6ebd2e1393ffd83beb304efbfd6be9d815357c5371756bc18',tables:[],columns:[
 {table:'tasks',name:'execution_released_run_id',type:'TEXT',definition:'TEXT'},
]});
compatibleMigrations.push({version:1,from:'6eaa429b0896bed6ebd2e1393ffd83beb304efbfd6be9d815357c5371756bc18',to:'d6d103d9dc8a9308140c9d693e94232d3ce63b0df6a73fafa4fff6a6f6ef9955',tables:['task_file_references']});
export class SqliteDatabase {
  constructor(file,{readOnly=false}={}) {
    this.emergency=file!==':memory:'?new StorageEmergencyReserve(file+'.emergency-reserve'):null;
    try {
    if(!readOnly)this.emergency?.initialize();
    this.file=file;this.db=new DatabaseSync(file,{readOnly,enableForeignKeyConstraints:true,timeout:5000});
    this.chain=Promise.resolve();this.scope='public';this.transactionTime=null;this.compilers=new Map();
    registerFunctions(this.db,()=>this.transactionTime||new Date().toISOString());
    this.db.function('pg_nextval',key=>{const row=this.db.prepare('UPDATE _zelos_sequences SET value=value+1 WHERE name=? RETURNING value').get(key);if(!row)throw Error('Missing local sequence');return row.value;});
    this.db.exec('PRAGMA trusted_schema=ON; PRAGMA busy_timeout=5000;');
    if(!readOnly){this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
      this.db.exec('CREATE TABLE IF NOT EXISTS _zelos_scopes(name TEXT PRIMARY KEY,version INTEGER NOT NULL,source_hash TEXT NOT NULL); CREATE TABLE IF NOT EXISTS _zelos_sequences(name TEXT PRIMARY KEY,value INTEGER NOT NULL);');}
    this.waitReady=Promise.resolve();
    } catch(error) { try{this.db?.close();}catch{} throw this.storageFailure(error); }
  }
  storageFailure(error){return this.emergency?.handle(error)||storageWriteError(error);}
  compiler(scope=this.scope){if(!this.compilers.has(scope))this.compilers.set(scope,new SqliteCompiler(scope));return this.compilers.get(scope);}
  async transaction(callback){const run=this.chain.then(async()=>{
    let aborted;
    const guarded=async run=>{if(aborted)throw aborted;try{return await run();}catch(error){if(!this.db.isTransaction)aborted=error;throw error;}};
    try{this.emergency?.maintain();this.db.exec('BEGIN IMMEDIATE');this.transactionTime=new Date().toISOString();
      const value=await callback({query:(sql,params)=>guarded(()=>this.queryDirect(sql,params)),exec:sql=>guarded(()=>this.execDirect(sql))});
      if(aborted)throw aborted;this.db.exec('COMMIT');return value;}
    catch(error){try{if(this.db.isTransaction)this.db.exec('ROLLBACK');}catch{}throw this.storageFailure(error);}finally{this.transactionTime=null;}
  });this.chain=run.catch(()=>{});return run;}
  query(sql,params=[]){return this.transaction(tx=>tx.query(sql,params));}
  exec(sql){return this.transaction(tx=>tx.exec(sql));}
  initializeScope(scope){
    if(!/^(public|cli_[a-f0-9]{32})$/.test(scope))throw Error('Invalid SQLite scope');
    const current=this.db.prepare('SELECT * FROM _zelos_scopes WHERE name=?').get(scope);
    if(current){
      if(current.version===sqliteCatalog.version&&current.source_hash===sqliteCatalog.sourceHash)return;
      let source=current.source_hash;const seen=new Set();
      while(source!==sqliteCatalog.sourceHash){
        const migration=compatibleMigrations.find(item=>item.version===current.version&&item.version===sqliteCatalog.version&&item.from===source);
        if(!migration||seen.has(source)||seen.size>=8)throw Error('SQLite schema version requires an explicit compatible migration');
        seen.add(source);this.createCatalogTables(scope,migration.tables);
        for(const column of migration.columns||[]){
          const table=this.compiler(scope).physical(column.table);
          const existing=this.db.prepare('PRAGMA table_info('+quote(table)+')').all().find(item=>item.name===column.name);
          // Earlier steps create new tables from the current catalog. Verify
          // existing additive columns and leave their values intact.
          if(existing){if(existing.type!==column.type)throw Error('SQLite additive column type mismatch');}
          else this.db.exec('ALTER TABLE '+quote(table)+' ADD COLUMN '+quote(column.name)+' '+column.definition);
        }
        source=migration.to;
      }
      this.db.prepare('UPDATE _zelos_scopes SET version=?,source_hash=? WHERE name=?').run(sqliteCatalog.version,sqliteCatalog.sourceHash,scope);
      return;
    }
    this.createCatalogTables(scope,Object.keys(sqliteCatalog.tables));
    const compiler=this.compiler(scope);
    this.db.prepare('INSERT INTO _zelos_scopes VALUES(?,?,?)').run(scope,sqliteCatalog.version,sqliteCatalog.sourceHash);
    // New schemas start after these idempotent historical PostgreSQL transitions.
    this.db.prepare('INSERT INTO '+quote(compiler.physical('harness_schema'))+'(id,version) VALUES(1,1)').run();
    this.db.prepare('INSERT INTO '+quote(compiler.physical('schema_migrations'))+'(id) VALUES(?)').run('vision-default-on-v1');
  }
  createCatalogTables(scope,names){
    const compiler=this.compiler(scope);
    for(const name of names){
      const table=sqliteCatalog.tables[name];
      const columns=table.columns.map(column=>{
        const type=typeOf(column.type),serial=column.default?.startsWith('nextval('),physical=compiler.physical(name);
        let sql=quote(column.name)+' '+(column.type==='ARRAY'?'TEXT':type==='json'||type==='timestamp'||type==='text'||type==='numeric'?'TEXT':type==='boolean'||/int/.test(column.type)?'BIGINT':'REAL');
        if(!column.nullable)sql+=' NOT NULL';
        if(serial){const key=sequenceKey(scope,name,column.name);this.db.prepare('INSERT OR IGNORE INTO _zelos_sequences VALUES(?,0)').run(key);sql+=' DEFAULT (pg_nextval('+lit(key)+'))';}
        else if(column.default!==null)sql+=' DEFAULT ('+(column.type==='ARRAY'&&column.default==="'{}'::text[]"?"'[]'":compiler.expression(column.default,name))+')';
        if(type==='json')sql+=' CHECK ('+quote(column.name)+' IS NULL OR json_valid('+quote(column.name)+'))';
        if(type==='boolean')sql+=' CHECK ('+quote(column.name)+' IN (0,1))';
        return sql;
      });
      for(const constraint of table.constraints){const definition=constraint.definition;
        if(constraint.type==='n')continue;
        if(constraint.type==='p'||constraint.type==='u')columns.push('CONSTRAINT '+quote(constraint.name)+' '+definition);
        else if(constraint.type==='c')columns.push('CONSTRAINT '+quote(constraint.name)+' CHECK ('+compiler.expression(definition.replace(/^CHECK\s*\(/,'').replace(/\)$/,''),name)+')');
        else if(constraint.type==='f')columns.push('CONSTRAINT '+quote(constraint.name)+' '+definition.replace(/REFERENCES (?:public\.)?([\w"]+)/,(_,target)=>'REFERENCES '+quote(compiler.physical(target.replaceAll('"','')))));
        else throw Error('Unsupported catalog constraint: '+constraint.type);
      }
      this.db.exec('CREATE TABLE '+quote(compiler.physical(name))+' ('+columns.join(',')+')');
    }
    for(const name of names)for(const index of sqliteCatalog.tables[name].indexes){
      const [ast]=parseSql(index.definition),ctx=compiler.context();compiler.bind(ctx,name,compiler.tableColumns(name));
      const expressions=ast.expressions.map(x=>compiler.expr(x.expression,ctx).sql+(x.order?' '+x.order:'')).join(',');
      this.db.exec('CREATE '+(ast.unique?'UNIQUE ':'')+'INDEX '+quote(scope+'__'+index.name)+' ON '+quote(compiler.physical(name))+' ('+expressions+')'+(ast.where?' WHERE '+compiler.expr(ast.where,ctx).sql:''));
    }
  }
  async execDirect(sql){
    if(createHash('sha256').update(sql.replaceAll('\r\n','\n')).digest('hex')===sqliteCatalog.sourceHash){this.initializeScope(this.scope);return [];}
    const schema=sql.match(/^\s*(?:CREATE SCHEMA IF NOT EXISTS|SET LOCAL search_path TO)\s+"?(public|cli_[a-f0-9]{32})"?\s*;?$/i);
    if(schema){this.scope=schema[1];this.initializeScope(this.scope);return [];}
    try{const result=[];for(const statement of parseSql(sql))result.push(this.executeAst(statement,[]));return result;}catch(error){throw this.storageFailure(error);}
  }
  async queryDirect(sql,params=[]){
    try{
      if(/\bto_regclass\('harness_schema'\)/i.test(sql))return {rows:[{name:this.db.prepare('SELECT name FROM _zelos_scopes WHERE name=?').get(this.scope)?'harness_schema':null}]};
      if(/\bFROM pg_namespace\b/i.test(sql))return {rows:this.db.prepare("SELECT name AS nspname FROM _zelos_scopes WHERE name LIKE 'cli_%'").all()};
      if(/\bFROM information_schema\.columns\b/i.test(sql))return {rows:Object.entries(sqliteCatalog.tables).filter(([name])=>!['harness_schema','schema_migrations'].includes(name)).flatMap(([table_name,t])=>t.columns.map((c,i)=>({table_name,column_name:c.name,data_type:c.type,ordinal_position:i+1})))};
      if(/^\s*SELECT setval\(/i.test(sql)){
        for(const [table,column]of [['events','id'],['audit_log','id'],['assistant_events','sequence']]){const max=this.db.prepare('SELECT max('+quote(column)+') AS n FROM '+quote(this.compiler().physical(table))).get().n||0;this.db.prepare('UPDATE _zelos_sequences SET value=? WHERE name=?').run(max,sequenceKey(this.scope,table,column));}
        return {rows:[{setval:1}]};
      }
      const parsed=parseSql(sql);if(parsed.length!==1)throw Error('SQLite query requires one statement');return this.executeAst(parsed[0],params);
    }catch(error){if(process.env.ZELOS_SQLITE_TRACE==='1'){error.message+='\nSQLite query: '+sql;process.stderr.write(error.stack+'\n');}throw this.normalizeError(error);}
  }
  executeAst(ast,params){
    const compiler=this.compiler();
    // The main schema is generated atomically; these two guard statements are
    // retained by Database for compatibility with older PostgreSQL databases.
    if(ast.type==='create table'&&ast.name?.name==='harness_schema')return {rows:[]};
    const result=compiler.statement(ast),statement=this.db.prepare(result.sql);
    statement.setAllowUnknownNamedParameters(true);statement.setReadBigInts(true);
    const bindings=Object.fromEntries(params.map((value,i)=>['$'+(i+1),value===undefined||value===null?null:value instanceof Date?value.toISOString():typeof value==='boolean'?Number(value):typeof value==='object'&&!ArrayBuffer.isView(value)?canonical(value):value]));
    const columns=statement.columns();
    if(!columns.length){const value=statement.run(bindings);return {rows:[],affectedRows:Number(value.changes)};}
    const rows=statement.all(bindings).map(row=>Object.fromEntries(Object.entries(row).map(([name,value])=>{
      const type=result.columns.find(c=>c.name===name)?.type;
      return [name,value===null?null:type==='json'||type==='array'?JSON.parse(value):type==='boolean'?Boolean(value):type==='timestamp'?new Date(value):type==='numeric'?String(value):typeof value==='bigint'?Number(value):value];
    })));
    return {rows};
  }
  normalizeError(error){const map={1555:'23505',2067:'23505',787:'23503',275:'23514',1299:'23502',5:'SQLITE_BUSY'};if(map[error.errcode])error.code=map[error.errcode];return this.storageFailure(error);}
  async close(){await this.chain;try{this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');}catch(error){throw this.storageFailure(error);}finally{this.db.close();}}
}
