import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID} from 'node:crypto';import {setTimeout as delay} from 'node:timers/promises';
import {LocalPlugins} from '../dist/executor/plugins.js';import {workerRegistrations} from '../dist/plugin-registrations-worker.mjs';

test('personal packages inherit within execution environment, project shadows win and workspace filters restore',{timeout:60000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-inheritance-'));Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1'});
 const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{PluginPackages}=await import('../dist/plugin-packages.js'),{DeviceExecution}=await import('../dist/device-execution.js');const app=await createApp(true),db=app.get(Database),packages=app.get(PluginPackages),devices=app.get(DeviceExecution),http=app.getHttpAdapter().getInstance(),local=new LocalPlugins(join(root,'executor'));
 const registered=await http.inject({method:'POST',url:'/api/auth/register',payload:{name:'Inheritance',email:'inheritance@fixture.test',password:randomUUID()}}),owner=registered.json().id,workspace=randomUUID(),second=randomUUID(),cloud=(await db.one('SELECT id FROM workspace_catalog WHERE owner_id=$1',[owner])).id;
 await db.query("INSERT INTO workspace_catalog(id,owner_id,name,execution_target) VALUES($1,$3,'First','desktop'),($2,$3,'Second','desktop')",[workspace,second,owner]);
 const work=join(root,'work');await mkdir(work);await writeFile(join(work,'single.ts'),`export default pi=>pi.registerCommand('from-personal',{handler:()=>42});`);
 devices.call=async(_owner,call,signal)=>local.execute(call,work,signal||new AbortController().signal,()=>{});
 const wait=async()=>{for(let i=0;i<400;i++){const result=await packages.list(owner,workspace);if(result.operation.status!=='running'){assert.equal(result.operation.status,'completed',result.operation.error);return result;}await delay(20);}throw Error('operation timed out');};
 try{
  await packages.change(owner,workspace,{action:'install',scope:'personal',source:'local:single.ts',idempotencyKey:randomUUID()});let list=await wait();const item=list.packages[0];assert.equal(item.inherited,true);
  let inherited=await packages.enabled({owner_id:owner,workspace_id:second});assert.equal(inherited[0].id,item.id);assert.equal((await packages.enabled({owner_id:owner,workspace_id:cloud})).length,0);
  // The native loader reads the shared immutable single-file snapshot from a different space.
  await writeFile(join(work,'single.ts'),`export default pi=>pi.registerCommand('edited',{handler:()=>0});`);
  const task={id:randomUUID(),owner_id:owner,workspace_id:second},connection=await packages.prepare(task,inherited,new AbortController().signal);assert.equal(connection.catalog.errors.length,0);assert.equal(connection.catalog.extensions[0].commands[0].name,'from-personal');await connection.release();
  await packages.override(owner,second,{id:item.id,enabled:false});assert.equal((await packages.enabled(task)).length,0);assert.equal((await packages.enabled({owner_id:owner,workspace_id:workspace})).length,1);
  await packages.override(owner,second,{id:item.id,enabled:null,filters:{autoload:false,extensions:[]}});inherited=await packages.enabled(task);assert.deepEqual(inherited[0].filters,{autoload:false,extensions:[]});
  await packages.override(owner,second,{id:item.id,filters:null});assert.deepEqual((await packages.enabled(task))[0].filters,{});
  const project=randomUUID();await db.query('INSERT INTO pi_packages(id,owner_id,workspace_id,source,revision,enabled) VALUES($1,$2,$3,$4,$5,false)',[project,owner,second,item.source,randomUUID()]);assert.equal((await packages.enabled(task)).length,0);assert.equal((await packages.list(owner,second)).packages.find(p=>p.id===item.id).shadowed,true);await db.query('DELETE FROM pi_packages WHERE id=$1',[project]);
  await assert.rejects(packages.override('another-owner',second,{id:item.id,enabled:false}),/不存在/);
  await assert.rejects(packages.change(owner,workspace,{action:'install',scope:'personal',source:'local:single.ts',installation:{development:true},idempotencyKey:randomUUID()}),/开发模式/);
  // A personal operation blocks every space from starting against changing code.
  await db.query('UPDATE workspace_catalog SET plugin_operation=$2 WHERE id=$1',[workspace,JSON.stringify({status:'running',scope:'personal'})]);const {requireActiveWorkspace}=await import('../dist/workspace-lifecycle.js');await assert.rejects(requireActiveWorkspace(db,owner,second),/个人插件/);await db.query("UPDATE workspace_catalog SET plugin_operation='{}' WHERE id=$1",[workspace]);
  await packages.change(owner,workspace,{action:'remove',id:item.id,idempotencyKey:randomUUID()});await wait();assert.equal((await packages.enabled(task)).length,0);assert.equal((await db.rows('SELECT * FROM pi_package_overrides WHERE package_id=$1',[item.id])).length,0);
  // Personal cloud packages are mounted into the real isolated worker, not the
  // desktop executor or the installation directory of the originating space.
  const cloudPackage=randomUUID(),revision=randomUUID(),install=join(root,'plugins',owner,'_personal',cloudPackage,revision),cloudPath='/personal-plugins/'+cloudPackage+'/'+revision;
  await mkdir(join(install,'local'),{recursive:true});await writeFile(join(install,'settings.json'),JSON.stringify({packages:[cloudPath+'/local/single.ts']}));await writeFile(join(install,'local/single.ts'),`export default pi=>pi.registerCommand('personal-cloud',{handler:()=>42});`);
  await db.query("INSERT INTO pi_packages(id,owner_id,workspace_id,source,revision,scope,execution_target,enabled) VALUES($1,$2,NULL,'local:cloud.ts',$3,'personal','cloud',true)",[cloudPackage,owner,revision]);
  const cloudTask={id:randomUUID(),owner_id:owner,workspace_id:cloud},cloudConnection=await packages.prepare(cloudTask,await packages.enabled(cloudTask),new AbortController().signal);assert.deepEqual(cloudConnection.catalog.errors,[]);assert.equal(cloudConnection.catalog.extensions[0].commands[0].name,'personal-cloud');assert.equal(cloudConnection.catalog.compatibility.target,'cloud');await cloudConnection.release();
 }finally{await local.close();await app.close();await rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:100});}
});

test('provider registration rollback preserves concurrent writes and repeated deletes',()=>{
 let scope;const registry=workerRegistrations(()=>{},()=>undefined,()=>scope),provider=id=>({id,name:id,getModels:()=>[]});
 scope={};registry.api.registerNativeProvider(provider('one'),'plugin');registry.commit(scope);
 const first=scope={};registry.api.unregisterProvider('one','plugin');const second=scope={};registry.api.unregisterProvider('one','plugin');registry.commit(second);registry.rollback(first);assert.deepEqual(registry.ids(),[]);
 const a=scope={};registry.api.registerNativeProvider(provider('one'),'plugin');const b=scope={};const newest=provider('one');registry.api.registerNativeProvider(newest,'plugin');registry.commit(b);registry.rollback(a);assert.equal(registry.provider('one'),newest);
 const c=scope={};registry.api.registerNativeProvider(provider('other'),'plugin');registry.api.unregisterProvider('one','plugin');registry.rollback(c);assert.deepEqual(registry.ids(),['one']);assert.equal(registry.provider('one'),newest);
});
