import {readFile,readdir,stat,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {parseArgs} from 'node:util';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {registerFunctions} from '../apps/server/dist/sqlite-functions.mjs';
import {localDatabase} from '../apps/server/dist/local-database.mjs';
import models from '../apps/server/model-configuration.cjs';
import layout from '../apps/server/storage-layout.cjs';
const {values}=parseArgs({options:{home:{type:'string'},output:{type:'string'}}});
if(!values.home||!values.output)throw Error('Required: --home <AgentHome> --output <report>');
const root=resolve(values.home),migration=JSON.parse(await readFile(join(root,'state','migrations','layout-v2.json'),'utf8'));
const sqliteMigration=await readFile(join(root,'state','migrations','sqlite-v3.json'),'utf8').then(JSON.parse).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
const configuration=[];
if(sqliteMigration){
  assert.equal(sqliteMigration.status,'completed');
  for(const name of ['.env','container.env','container-deployment.json','mcp.json','models.json','settings.json']){
    const original=await readFile(join(sqliteMigration.backup,name)).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
    if(original){assert.deepEqual(await readFile(join(root,name)),original,'Configuration changed: '+name);configuration.push(name);}
  }
}
const before=models.read(migration.backup),after=models.read(root);
assert.deepEqual(JSON.parse(JSON.stringify(after?.model??null)),JSON.parse(JSON.stringify(before?.model??null)),'Migrated model configuration differs from original');
const scopes=['public'],indexes=[];
for(const name of await readdir(join(root,'state','cli-sessions'))){const index=JSON.parse(await readFile(join(root,'state','cli-sessions',name),'utf8'));if(!layout.inside(root,resolve(root,index.directory)))throw Error('Invalid CLI index');const session=JSON.parse(await readFile(join(root,index.directory,'session.json'),'utf8'));indexes.push({id:session.id,taskId:session.taskId,schema:index.schema});scopes.push(index.schema);}
const proof=[];
for(const scope of scopes){const db=await localDatabase(root,scope);
  try{const tasks=(await db.query('SELECT id,status,session_path FROM tasks')).rows,files=(await db.query('SELECT id,path,content_hash FROM files WHERE device_id IS NULL')).rows;
    for(const task of tasks)if(task.session_path){if(!layout.inside(root,task.session_path))throw Error('Historical session still points outside AgentHome');await stat(task.session_path);}
    for(const file of files){if(!layout.inside(root,file.path))throw Error('Historical file still points outside AgentHome');const digest=createHash('sha256').update(await readFile(file.path)).digest('hex');if(digest!==file.content_hash)throw Error('Historical attachment digest differs: '+file.id);}
    for(const session of indexes.filter(item=>item.schema===scope))if(session.taskId&&!tasks.some(task=>task.id===session.taskId))throw Error('CLI historical task is missing');
    const messages=Number((await db.query('SELECT count(*) AS n FROM messages')).rows[0].n);
    const imported=sqliteMigration?.instances.find(item=>item.scope===scope);
    if(imported){for(const [table,count]of [['tasks',tasks.length],['messages',messages]])assert.equal(count,imported.tables.find(item=>item.table===table).rows,'Historical row count: '+scope+'.'+table);}
    proof.push({scope,tasks:tasks.length,files:files.length,messages});
  }finally{await db.close();}
}
let integrity;
if(sqliteMigration){const db=new DatabaseSync(join(root,'state/state.sqlite'),{readOnly:true});try{registerFunctions(db,()=>new Date().toISOString());integrity=db.prepare('PRAGMA integrity_check').all();assert.deepEqual(integrity.map(r=>r.integrity_check),['ok']);assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);}finally{db.close();}}
const result={root,layout:layout.readLayout(root),backup:sqliteMigration?.backup??migration.backup,modelVerified:true,configuration,integrity,cliSessions:indexes.length,instances:proof,checkedAt:new Date().toISOString()};await writeFile(values.output,JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
