import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,createHash,randomBytes,scryptSync,createCipheriv} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {setTimeout as delay} from 'node:timers/promises';
import {LocalPlugins} from '../dist/executor/plugins.js';
import {validatePackageBundle} from '../dist/plugin-bundle.mjs';

test('account packages install without a space, share cloud/local configuration, migrate and recover',{timeout:180000},async t=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-account-packages-'));
 if(process.env.ZELOS_TEST_STORAGE_V2){await mkdir(join(root,'state'));await writeFile(join(root,'state','layout.json'),JSON.stringify({version:2,scope:'accounts'}));}
 Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1'});
 const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{PluginPackages}=await import('../dist/plugin-packages.js'),{DeviceExecution}=await import('../dist/device-execution.js');
 const app=await createApp(true),db=app.get(Database),plugins=app.get(PluginPackages),devices=app.get(DeviceExecution),http=app.getHttpAdapter().getInstance();
 const response=await http.inject({method:'POST',url:'/api/auth/register',payload:{name:'Account packages',email:'account@fixture.test',password:randomUUID()}});
 assert.equal(response.statusCode,201);const owner=response.json().id,cookie=response.headers['set-cookie'].split(';')[0];
 const other=await http.inject({method:'POST',url:'/api/auth/register',payload:{name:'Other',email:'other@fixture.test',password:randomUUID()}}),otherCookie=other.headers['set-cookie'].split(';')[0];
 const api=async(method,url,body,status=method==='GET'?200:201,auth=cookie)=>{const res=await http.inject({method,url:'/api'+url,headers:{cookie:auth},payload:body});assert.equal(res.statusCode,status,res.body);return res.json();};
 const settled=async(status='completed')=>{for(let i=0;i<1000;i++){const value=await api('GET','/plugins');if(value.operation.status!=='running'){assert.equal(value.operation.status,status,value.operation.error);return value;}await delay(25);}throw Error('Package operation timed out');};
 const change=async value=>{await api('POST','/plugins',{...value,idempotencyKey:randomUUID()});return settled();};
 const bundle=(value='shared')=>({entry:'shared.ts',files:[{path:'shared.ts',data:Buffer.from(`export default pi=>pi.registerCommand('shared',{handler:(_args,ctx)=>({value:${JSON.stringify(value)},cwd:ctx.cwd})});`).toString('base64')}]});
 const spaces=[],executors=new Map(),roots=new Map();let item;
 try{
  await t.test('account installation has no workspace prerequisite',async()=>{
   await db.query('DELETE FROM workspace_catalog WHERE owner_id=$1',[owner]);
   await api('POST','/plugins',{action:'install',source:'local:invalid',bundle:{entry:'.',files:[{path:'../outside.ts',data:'eA=='}]},idempotencyKey:randomUUID()},400);
   const result=await change({action:'install',source:'local:shared.ts',bundle:bundle()});item=result.packages[0];assert.ok(item);assert.equal(item.enabled,true);
   assert.equal((await api('GET','/plugins',undefined,200,otherCookie)).packages.length,0);
   await api('POST','/plugins',{action:'enable',id:item.id,enabled:false,idempotencyKey:randomUUID()},404,otherCookie);
   for(let n=0;n<2;n++){const id=randomUUID();spaces.push(id);await db.query("INSERT INTO workspace_catalog(id,owner_id,name) VALUES($1,$2,$3)",[id,owner,'Cloud '+n]);}
   for(const workspace of spaces){const task={id:randomUUID(),owner_id:owner,workspace_id:workspace},rows=await plugins.enabled(task);assert.equal(rows[0].id,item.id);const connection=await plugins.prepare(task,rows,new AbortController().signal);try{assert.deepEqual(connection.catalog.errors,[]);assert.deepEqual(await connection.request({type:'command',extension:0,name:'shared',args:''}),{value:'shared',cwd:'/work'});}finally{await connection.release();}}
  });
  await t.test('the same package prepares on local hosts and retains each task cwd',async()=>{
   const originalOnline=devices.online.bind(devices);devices.online=id=>executors.has(id)||originalOnline(id);
   devices.call=async(_owner,call,signal,update)=>{const space=await db.one('SELECT device_id FROM workspace_catalog WHERE id=$1',[call.workspaceId]);return executors.get(space.device_id).execute(call,roots.get(call.workspaceId),signal||new AbortController().signal,update||(()=>{}));};
   for(let n=0;n<2;n++){
    const device=await devices.register(owner,{name:'Local '+n,platform:process.platform}),workspace=randomUUID(),work=join(root,'cwd-'+n);await mkdir(work);roots.set(workspace,work);executors.set(device.id,new LocalPlugins(join(root,'executor-'+n)));
    await db.query("INSERT INTO workspace_catalog(id,owner_id,name,execution_target,device_id) VALUES($1,$2,$3,'desktop',$4)",[workspace,owner,'Local '+n,device.id]);spaces.push(workspace);
    const task={id:randomUUID(),owner_id:owner,workspace_id:workspace},connection=await plugins.prepare(task,await plugins.enabled(task),new AbortController().signal);
    try{assert.deepEqual(connection.catalog.errors,[]);assert.deepEqual(await connection.request({type:'command',extension:0,name:'shared',args:''}),{value:'shared',cwd:work});}finally{await connection.release();}
   }
   assert.equal((await api('GET','/plugins')).packages.length,1);assert.equal((await db.rows('SELECT * FROM pi_package_deployments WHERE package_id=$1',[item.id])).length,3);
  });
  await t.test('toggle and resource selection apply in every space',async()=>{
   await change({action:'enable',id:item.id,enabled:false});for(const workspace of spaces)assert.equal((await plugins.enabled({owner_id:owner,workspace_id:workspace})).length,0);
   await change({action:'configure',id:item.id,filters:{extensions:[]}});await change({action:'enable',id:item.id,enabled:true});
   for(const workspace of spaces){const task={id:randomUUID(),owner_id:owner,workspace_id:workspace},connection=await plugins.prepare(task,await plugins.enabled(task),new AbortController().signal);assert.equal(connection.catalog.extensions.length,0);await connection.release();}
   await change({action:'configure',id:item.id,filters:{}});
  });
  await t.test('failed update retains the previous revision; successful import replaces it everywhere',async()=>{
   await api('POST','/plugins',{action:'install',source:item.source,bundle:{entry:'.',files:[{path:'package.json',data:Buffer.from('invalid-json').toString('base64')}]},idempotencyKey:randomUUID()});await settled('failed');
   assert.equal((await api('GET','/plugins')).packages[0].revision,item.revision);
   const updated=await change({action:'install',source:item.source,bundle:bundle('updated')});assert.equal(updated.packages.length,1);assert.notEqual(updated.packages[0].revision,item.revision);item=updated.packages[0];
   for(const workspace of [spaces[0],spaces[2]]){const task={id:randomUUID(),owner_id:owner,workspace_id:workspace},connection=await plugins.prepare(task,await plugins.enabled(task),new AbortController().signal);assert.equal((await connection.request({type:'command',extension:0,name:'shared',args:''})).value,'updated');await connection.release();}
  });
  await t.test('old duplicates migrate once and no longer disappear with their space',async()=>{
   const source='local:legacy.ts',ids=[randomUUID(),randomUUID()];
   for(let n=0;n<2;n++){
    const revision=randomUUID(),directory=join(root,'plugins',owner,spaces[n],ids[n],revision);await mkdir(join(directory,'local'),{recursive:true});await writeFile(join(directory,'local','legacy.ts'),`export default pi=>pi.registerCommand('legacy',{handler:()=>${n}});`);await writeFile(join(directory,'settings.json'),JSON.stringify({packages:[`/plugins/${ids[n]}/${revision}/local/legacy.ts`]}));
    await db.query("INSERT INTO pi_packages(id,owner_id,workspace_id,source,revision,updated) VALUES($1,$2,$3,$4,$5,$6)",[ids[n],owner,spaces[n],source,revision,new Date(2025+n,0,1)]);
   }
   let value=await api('GET','/plugins');assert.equal(value.packages.filter(row=>row.source===source).length,1);assert.equal(value.packages.find(row=>row.source===source).id,ids[1]);
   const workspace=spaces[2],task={id:randomUUID(),owner_id:owner,workspace_id:workspace},connection=await plugins.prepare(task,await plugins.enabled(task),new AbortController().signal);const index=connection.catalog.extensions.findIndex(ext=>ext.commands.some(cmd=>cmd.name==='legacy'));assert.ok(index>=0);assert.equal(await connection.request({type:'command',extension:index,name:'legacy',args:''}),1);await connection.release();
   await db.query('DELETE FROM workspace_catalog WHERE id=$1',[spaces[1]]);assert.ok((await api('GET','/plugins')).packages.some(row=>row.id===ids[1]));
   await change({action:'remove',id:ids[1]});assert.ok(!(await api('GET','/plugins')).packages.some(row=>row.source===source));
  });
  await t.test('imported dependency manifests install for each host',async()=>{
   const files={
    'package.json':JSON.stringify({name:'dependency-fixture',version:'1.0.0',type:'module',dependencies:{'is-number':'7.0.0'},pi:{extensions:['index.ts']}}),
    'index.ts':"import isNumber from 'is-number';export default pi=>pi.registerCommand('dependency',{handler:()=>isNumber(42)});",
   };
   const result=await change({action:'install',source:'local:dependency-fixture',bundle:{entry:'.',files:Object.entries(files).map(([path,data])=>({path,data:Buffer.from(data).toString('base64')}))}}),id=result.packages.find(row=>row.source==='local:dependency-fixture').id;
   for(const workspace of [spaces[0],spaces[2]]){const task={id:randomUUID(),owner_id:owner,workspace_id:workspace},connection=await plugins.prepare(task,await plugins.enabled(task),new AbortController().signal);assert.deepEqual(connection.catalog.errors,[]);const index=connection.catalog.extensions.findIndex(ext=>ext.commands.some(cmd=>cmd.name==='dependency'));assert.ok(index>=0);assert.equal(await connection.request({type:'command',extension:index,name:'dependency',args:''}),true);await connection.release();}
   await change({action:'remove',id});
  });
  await t.test('account lock, cancellation and idempotency preserve configuration',async()=>{
   const invoke=devices.call.bind(devices);devices.call=async(owner,call,signal,update)=>{if(call.tool==='plugin_install'&&call.args.source==='npm:cancel-fixture')await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));return invoke(owner,call,signal,update);};
   const input={action:'install',source:'npm:cancel-fixture',idempotencyKey:randomUUID()},operation=await api('POST','/plugins',input);assert.equal((await api('POST','/plugins',input)).id,operation.id);
   await api('POST','/plugins',{...input,source:'npm:other'},409);
   const {requireActiveWorkspace}=await import('../dist/workspace-lifecycle.js');await assert.rejects(requireActiveWorkspace(db,owner,spaces[0]),/扩展包/);
   await api('POST','/plugins/cancel',{id:operation.id},409,otherCookie);await delay(50);await api('POST','/plugins/cancel',{id:operation.id});await settled('interrupted');devices.call=invoke;
   assert.equal((await api('GET','/plugins')).packages.length,1);
   await change({action:'remove',id:item.id});assert.equal((await api('GET','/plugins')).packages.length,0);assert.equal((await db.rows('SELECT * FROM pi_package_deployments WHERE package_id=$1',[item.id])).length,0);
  });
 }finally{await Promise.allSettled([...executors.values()].map(value=>value.close()));await app.close();await rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:100});}
});

test('backup preserves account sources, restores older schemas and resets environment caches',{timeout:60000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-package-backup-')),data=join(root,'data'),restored=join(root,'restored');
 Object.assign(process.env,{DATA_DIR:data,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true'});
 const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{createBackup,inspectBackup,restoreBackup}=await import('../dist/backup.js'),{PluginPackages}=await import('../dist/plugin-packages.js');
 let app=await createApp(true);try{
  const registered=await app.getHttpAdapter().getInstance().inject({method:'POST',url:'/api/auth/register',payload:{name:'Backup',email:'backup@fixture.test',password:randomUUID()}}),owner=registered.json().id,db=app.get(Database),id=randomUUID(),revision=randomUUID(),bundle={entry:'sample.ts',files:[{path:'sample.ts',data:Buffer.from('export default pi=>{};').toString('base64')}]};
  await db.query("INSERT INTO pi_packages(id,owner_id,source,revision,scope,execution_target,bundle) VALUES($1,$2,'local:sample.ts',$3,'account','account',$4)",[id,owner,revision,JSON.stringify(bundle)]);
  await db.query("INSERT INTO pi_package_deployments(package_id,environment,revision) VALUES($1,'cloud',$2)",[id,revision]);
  await db.query("INSERT INTO pi_package_state(owner_id,operation,runtimes) VALUES($1,$2,$3)",[owner,JSON.stringify({status:'completed'}),JSON.stringify({cloud:{version:1}})]);
  const device=randomUUID();
  await db.query("INSERT INTO execution_devices(id,owner_id,name,platform,token_hash) VALUES($1,$2,'Offline','test',$3)",[device,owner,randomUUID()]);
  await db.query('INSERT INTO pi_package_cleanup(owner_id,device_id,package_id) VALUES($1,$2,$3)',[owner,device,randomUUID()]);
  await db.query('INSERT INTO execution_releases(id,owner_id,device_id,workspace_id,task_id,run_id) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),owner,device,randomUUID(),randomUUID(),randomUUID()]);
  assert.equal((await app.get(PluginPackages).list(owner)).packages.find(item=>item.id===id).enabled,true);
  await app.close();app=null;
  const archive=await createBackup(data,'','Package-backup-2026'),decoded=await inspectBackup(archive,'Package-backup-2026');
  assert.deepEqual(decoded.rows.pi_packages[0].bundle,bundle);assert.deepEqual(decoded.rows.pi_package_deployments,[]);assert.deepEqual(decoded.rows.pi_package_state[0].operation,{});
  assert.deepEqual(decoded.rows.pi_package_cleanup,[]);
  assert.deepEqual(decoded.rows.execution_releases,[]);
  process.env.DATA_DIR=restored;await restoreBackup(archive,'Package-backup-2026',restored,'');app=await createApp(true);
  assert.equal((await app.get(PluginPackages).list(owner)).packages.find(item=>item.id===id).enabled,false);
  const row=await app.get(Database).one('SELECT * FROM pi_packages WHERE id=$1',[id]);assert.equal(row.scope,'account');assert.equal(row.enabled,false);assert.equal(row.metadata.restoreRequired,true);assert.deepEqual(row.bundle,bundle);
  await app.close();app=null;
  // Re-encode an archive with the previous release's schema, exercising the
  // real encrypted restore path instead of only checking migration constants.
  const removed={workspace_catalog:['instructions'],projects:['legacy_document_id'],mcp_servers:['account_migrated','legacy_scope']};
  decoded.schema=decoded.schema.filter(column=>column.table_name!=='pi_package_cleanup');delete decoded.rows.pi_package_cleanup;
  decoded.schema=decoded.schema.filter(column=>column.table_name!=='execution_releases');delete decoded.rows.execution_releases;
  decoded.schema=decoded.schema.filter(column=>column.table_name!=='service_accounts');delete decoded.rows.service_accounts;
  for(const table of ['model_profiles','task_model_bindings','service_resource_profiles','task_resource_bindings']){decoded.schema=decoded.schema.filter(column=>column.table_name!==table);delete decoded.rows[table];}
  decoded.schema=decoded.schema.filter(column=>!removed[column.table_name]?.includes(column.column_name));
  for(const [table,columns]of Object.entries(removed))for(const record of decoded.rows[table])for(const column of columns)delete record[column];
  const magic=Buffer.from('ZELOS_BACKUP_1\n'),salt=randomBytes(16),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',scryptSync('Package-backup-2026',salt,32),iv);cipher.setAAD(magic);
  const body=Buffer.concat([cipher.update(gzipSync(Buffer.from(JSON.stringify(decoded)))),cipher.final()]);
  const previous=Buffer.concat([magic,salt,iv,cipher.getAuthTag(),body]),legacyRoot=join(root,'previous');process.env.DATA_DIR=legacyRoot;
  await restoreBackup(previous,'Package-backup-2026',legacyRoot,'');app=await createApp(true);
  assert.equal((await app.get(Database).one('SELECT instructions FROM workspace_catalog WHERE owner_id=$1',[owner])).instructions,'');
  assert.equal((await app.get(Database).one('SELECT scope FROM pi_packages WHERE id=$1',[id])).scope,'account');
 }finally{await app?.close();await rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:100});}
});

test('imported packages reject traversal, duplicate paths and missing entry points',()=>{
 const value=path=>({entry:'.',files:[{path,data:'eA=='}]});
 for(const path of ['../escape.ts','/absolute','C:/outside','dir\\outside','a/../../bad','node_modules/escape','.npmrc','dir/NUL'])assert.throws(()=>validatePackageBundle(value(path)));
 assert.throws(()=>validatePackageBundle({entry:'.',files:[{path:'a.ts',data:'eA=='},{path:'A.ts',data:'eA=='}]}));
 assert.throws(()=>validatePackageBundle({entry:'missing.ts',files:[{path:'a.ts',data:'eA=='}]}));
});
