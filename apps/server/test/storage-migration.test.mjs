import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, createHash, randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { databaseSchema } from '../dist/database.js';
import { migrateStorage } from '../dist/storage-migration.js';
import runtime from '../runtime-home.cjs';
import models from '../model-configuration.cjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

test('verified migration combines historical databases, rebases sessions and keeps a recoverable original', {timeout:120000}, async t=>{
  const parent=await mkdtemp(join(tmpdir(),'zelos-migration-')),home=join(parent,'home');await mkdir(home);
  t.after(()=>rm(parent,{recursive:true,force:true,maxRetries:10,retryDelay:300}));
  const owner=randomUUID(),workspace=randomUUID(),task=randomUUID(),cliId=randomUUID(),cliOwner=randomUUID(),cliWorkspace=randomUUID();
  runtime.atomicJson(join(home,'settings.json'),{version:1,server:{dataDir:'data'},desktop:{}});
  models.write(home,{model:{provider:'openai-completions',baseUrl:'https://models.example',model:'fixture',apiKey:'private-fixture'}});
  const seed=async(data,ownerId,workspaceId,taskId)=>{
    await mkdir(data,{recursive:true});await writeFile(join(data,'.encryption-key'),randomBytes(32).toString('base64'));
    const db=new PGlite(join(data,'postgres'));await db.exec(databaseSchema);
    const native=join(data,'runtime',ownerId,taskId,'native.jsonl'),cwd=join(data,'workspaces',ownerId,workspaceId);await mkdir(cwd,{recursive:true});await mkdir(join(native,'..'),{recursive:true});
    await writeFile(native,JSON.stringify({type:'session',id:taskId,cwd})+'\n');await writeFile(join(cwd,'evidence.txt'),'original-evidence');
    await db.query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Test','test')",[ownerId,ownerId+'@test.local']);
    await db.query("INSERT INTO workspace_catalog(id,owner_id,name) VALUES($1,$2,'Workspace')",[workspaceId,ownerId]);
    await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status,session_path) VALUES($1,$2,$3,'Task','Test','completed',$4)",[taskId,ownerId,workspaceId,native]);
    const bytes=Buffer.from('shared attachment'),hash=createHash('sha256').update(bytes).digest('hex');
    for(let i=0;i<2;i++){const id=randomUUID(),path=join(data,'uploads',ownerId,id);await mkdir(join(path,'..'),{recursive:true});await writeFile(path,bytes);
      await db.query('INSERT INTO files(id,owner_id,task_id,name,path,size,content_hash) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,ownerId,taskId,'file-'+i,path,bytes.length,hash]);}
    await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'message',$2)",[taskId,JSON.stringify({text:'Preserved original message'})]);
    await db.close();return native;
  };
  const original=await seed(join(home,'data'),owner,workspace,task);
  const cli=join(home,'cli','sessions',cliId);await mkdir(cli,{recursive:true});
  await seed(join(cli,'data'),cliOwner,cliWorkspace,cliId);
  const metadata={version:1,id:cliId,ownerId:cliOwner,workspaceId:cliWorkspace,deviceId:randomUUID(),taskId:cliId,cwd:join(parent,'removed-project'),skills:[join(parent,'removed-skill')],config:join(parent,'removed-profile.json'),userResources:true,cursor:1,created:new Date().toISOString()};
  await writeFile(join(cli,'session.json'),JSON.stringify(metadata));
  assert.equal((await migrateStorage(home,{dryRun:true})).cliSessions,1);
  assert.equal(await stat(join(home,'state','layout.json')).catch(()=>null),null);
  const report=await migrateStorage(home);
  assert.equal(report.status,'completed');assert.equal(models.read(home).model.apiKey,'private-fixture');
  assert.equal(await readFile(join(report.backup,'data','runtime',owner,task,'native.jsonl'),'utf8'),JSON.stringify({type:'session',id:task,cwd:join(home,'data','workspaces',owner,workspace)})+'\n');
  const db=new PGlite(join(home,'state','postgres'));
  try{
    const saved=(await db.query('SELECT session_path FROM tasks WHERE id=$1',[task])).rows[0];
    assert.ok(saved.session_path.includes(join('projects',workspace,'sessions',task)));
    const header=JSON.parse((await readFile(saved.session_path,'utf8')).trim());assert.equal(header.cwd,join(home,'projects',workspace,'workspace'));
    const files=(await db.query('SELECT id,path,content_hash FROM files')).rows;assert.equal(files.length,2);assert.equal(files[0].path,files[1].path);assert.equal(await readFile(files[0].path,'utf8'),'shared attachment');
    await db.exec('SET search_path TO "cli_'+cliId.replaceAll('-','')+'"');
    assert.equal((await db.query('SELECT id FROM tasks')).rows[0].id,cliId);
    assert.equal((await db.query('SELECT data FROM events')).rows[0].data.text,'Preserved original message');
  }finally{await db.close();}
  const index=JSON.parse(await readFile(join(home,'state','cli-sessions',cliId+'.json'),'utf8'));
  assert.deepEqual(JSON.parse(await readFile(join(home,index.directory,'session.json'),'utf8')),metadata);
  const status=await promisify(execFile)(process.execPath,[fileURLToPath(new URL('../cli-entry.mjs',import.meta.url)),'status',cliId,'--json','--home',home],{env:{...process.env,ZELOS_HOME:home,DATABASE_URL:'',DATA_DIR:home},windowsHide:true});
  const record=JSON.parse(status.stdout.trim());assert.equal(record.status,'completed');assert.equal(record.workspace_available,false);
  await new Promise(done=>setTimeout(done,2500));
  assert.equal((await migrateStorage(home)).status,'current');
});
