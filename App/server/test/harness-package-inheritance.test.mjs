import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID} from 'node:crypto';import {setTimeout as delay} from 'node:timers/promises';
import {LocalPlugins} from '../dist/executor/plugins.js';import {workerRegistrations} from '../dist/plugin-registrations-worker.mjs';

test('legacy personal local packages migrate to one account installation and portable snapshot',{timeout:60000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-inheritance-'));Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1'});
 const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{PluginPackages}=await import('../dist/plugin-packages.js'),{DeviceExecution}=await import('../dist/device-execution.js');
 const app=await createApp(true),db=app.get(Database),packages=app.get(PluginPackages),devices=app.get(DeviceExecution),http=app.getHttpAdapter().getInstance(),local=new LocalPlugins(join(root,'executor'));
 const registered=await http.inject({method:'POST',url:'/api/auth/register',payload:{name:'Migration',email:'migration@fixture.test',password:randomUUID()}}),owner=registered.json().id,workspace=randomUUID(),second=randomUUID(),cloud=(await db.one('SELECT id FROM workspace_catalog WHERE owner_id=$1',[owner])).id;
 const device=await devices.register(owner,{name:'Fixture',platform:process.platform});
 await db.query("INSERT INTO workspace_catalog(id,owner_id,name,execution_target,device_id) VALUES($1,$3,'First','desktop',$4),($2,$3,'Second','desktop',$4)",[workspace,second,owner,device.id]);
 const work=join(root,'work');await mkdir(work);await writeFile(join(work,'single.ts'),`export default pi=>pi.registerCommand('from-personal',{handler:()=>42});`);
 devices.online=id=>id===device.id;devices.call=async(_owner,call,signal,update)=>local.execute(call,work,signal||new AbortController().signal,update||(()=>{}));
 const id=randomUUID(),revision=randomUUID();
 try{
  await local.execute({id:randomUUID(),taskId:id,runId:'legacy',workspaceId:workspace,tool:'plugin_install',authorized:true,args:{id,revision,scope:'personal',source:'local:single.ts'}},work,new AbortController().signal,()=>{});
  await db.query("INSERT INTO pi_packages(id,owner_id,source,revision,scope,execution_target) VALUES($1,$2,'local:single.ts',$3,'personal','desktop')",[id,owner,revision]);
  await writeFile(join(work,'single.ts'),`export default pi=>pi.registerCommand('edited',{handler:()=>0});`);
  assert.equal((await packages.list(owner)).packages.length,1);
  for(const space of [second,cloud]){
   const task={id:randomUUID(),owner_id:owner,workspace_id:space},rows=await packages.enabled(task);assert.equal(rows[0].id,id);assert.equal(rows[0].scope,'account');
   const connection=await packages.prepare(task,rows,new AbortController().signal);assert.deepEqual(connection.catalog.errors,[]);assert.equal(connection.catalog.extensions[0].commands[0].name,'from-personal');await connection.release();
  }
  assert.ok((await db.one('SELECT bundle FROM pi_packages WHERE id=$1',[id])).bundle);
  await db.query('DELETE FROM workspace_catalog WHERE id=$1',[workspace]);assert.equal((await packages.list(owner)).packages[0].id,id);
 }finally{await local.close();await app.close();await rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:100});}
});
test('provider registration rollback preserves concurrent writes and repeated deletes',()=>{
 let scope;const registry=workerRegistrations(()=>{},()=>undefined,()=>scope),provider=id=>({id,name:id,getModels:()=>[]});
 scope={};registry.api.registerNativeProvider(provider('one'),'plugin');registry.commit(scope);
 const first=scope={};registry.api.unregisterProvider('one','plugin');const second=scope={};registry.api.unregisterProvider('one','plugin');registry.commit(second);registry.rollback(first);assert.deepEqual(registry.ids(),[]);
 const a=scope={};registry.api.registerNativeProvider(provider('one'),'plugin');const b=scope={};const newest=provider('one');registry.api.registerNativeProvider(newest,'plugin');registry.commit(b);registry.rollback(a);assert.equal(registry.provider('one'),newest);
 const c=scope={};registry.api.registerNativeProvider(provider('other'),'plugin');registry.api.unregisterProvider('one','plugin');registry.rollback(c);assert.deepEqual(registry.ids(),['one']);assert.equal(registry.provider('one'),newest);
});
