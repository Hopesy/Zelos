import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, lstat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import {fileURLToPath} from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { openStorageLedger } from '../dist/storage-ledger.mjs';
import { storageLocation } from '../dist/storage-governance.mjs';
const { createExecution } = createRequire(import.meta.url)('../../desktop/runtime/execution.cjs');
const { createStorage } = createRequire(import.meta.url)('../../desktop/main/storage.cjs');

test('local spaces attach to the selected current folder, preserve history and block unsafe handover', {timeout:90000}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),'zelos-local-space-'));
  Object.assign(process.env,{DATA_DIR:join(dir,'cloud'),DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_API_KEY:'',AGENT_MODEL:''});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{DeviceExecution}=await import('../dist/device-execution.js');
  const app=await createApp(true);await app.listen(0,'127.0.0.1');
  const server=app.getHttpAdapter().getInstance(),db=app.get(Database),devices=app.get(DeviceExecution),origin=await app.getUrl();
  let cookie='';const runtimes=[];
  const api=async(method,path,payload,auth=cookie)=>{const res=await server.inject({method,url:'/api'+path,payload,headers:auth?{cookie:auth}:{}});return {status:res.statusCode,data:res.json(),cookie:res.headers['set-cookie']?.split(';')[0]};};
  const wait=async predicate=>{for(let n=0;n<100;n++){if(await predicate())return;await delay(30);}throw Error('Grant did not settle');};
  try {
    const owner=await api('POST','/auth/register',{email:'local@zelos.test',name:'Owner',password:randomUUID()});cookie=owner.cookie;
    const other=await api('POST','/auth/register',{email:'other@zelos.test',name:'Other',password:randomUUID()},'');
    const make=async name=>{
      const profile=join(dir,name),folder=join(profile,'folder');await mkdir(folder,{recursive:true});
      await writeFile(join(folder,'keep.txt'),name);
      let cancel=false;
      const storage=createStorage({home:profile,userHome:profile,read:()=>({}),write:()=>{},dialog:{},win:()=>undefined,shell:{}});
      const execution=createExecution({storage,dataRoot:profile,resources:join(dir,'resources'),development:{node:process.execPath,service:fileURLToPath(new URL('../',import.meta.url))},origin:()=>origin,log:()=>{},win:()=>({webContents:{session:{fetch:(url,options)=>fetch(url,{...options,headers:{...options.headers,cookie}})}}}),dialog:{showOpenDialog:async()=>({canceled:cancel,filePaths:cancel?[]:[folder]})}});
      runtimes.push(execution);await execution.connect(true);
      assert.equal(execution.status().online,true);assert.equal(execution.status().ownerId,owner.data.id);
      assert.deepEqual(execution.status().workspaceIds,[]);
      return {execution,folder,cancel:value=>cancel=value};
    };
    const first=await make('first'),second=await make('second');
    const space=await first.execution.chooseWorkspace(),taskId=randomUUID();
    const originalId=first.execution.status().deviceId,newId=second.execution.status().deviceId;
    await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status) VALUES($1,$2,$3,'History','test','completed')",[taskId,owner.data.id,space.id]);
    const result=await devices.call(owner.data.id,{id:randomUUID(),taskId,runId:randomUUID(),workspaceId:space.id,tool:'read',args:{path:'keep.txt'}});
    assert.match(JSON.stringify(result),/first/);
    if(process.platform==='win32'){
      const runId=randomUUID();
      await db.query("UPDATE tasks SET status='waiting',agent_state=$2 WHERE id=$1",[taskId,JSON.stringify({runId})]);
      await writeFile(join(first.folder,'background.cjs'),"require('child_process').spawn(process.execPath,['-e',\"require('fs').writeFileSync('writer.pid',String(process.pid));setInterval(()=>{},1000)\"],{detached:true,stdio:'ignore',windowsHide:true}).unref();");
      const request={id:randomUUID(),taskId,runId,workspaceId:space.id,tool:'powershell',authorized:true,args:{command:'node background.cjs'}};
      await devices.call(owner.data.id,request);let writer;
      await wait(async()=>{writer=Number(await readFile(join(first.folder,'writer.pid'),'utf8').catch(()=>0));return !!writer;});process.kill(writer,0);
      const {TasksService}=await import('../dist/tasks.js'),{AgentService}=await import('../dist/agent.js');
      const agent=app.get(AgentService),original=agent.run;
      t.mock.method(agent,'run',async()=>{await db.query('UPDATE tasks SET agent_state=$2 WHERE id=$1',[taskId,JSON.stringify({runId})]);return {outcome:'completed'};});
      try{await app.get(TasksService).execute(await db.one('SELECT * FROM tasks WHERE id=$1',[taskId]),new AbortController());}finally{agent.run=original;}
      await wait(async()=>{try{process.kill(writer,0);return false;}catch(error){assert.equal(error.code,'ESRCH');return (await db.rows('SELECT * FROM execution_releases')).length===0;}});
      assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[taskId])).status,'completed');
      const late={...request,id:randomUUID(),args:{command:'Set-Content late-effect bad'}};
      await assert.rejects(devices.call(owner.data.id,late),/已释放/);await assert.rejects(readFile(join(first.folder,'late-effect')),{code:'ENOENT'});
      await first.execution.stop();
      await devices.enqueueRunRelease(owner.data.id,space.id,taskId,runId);
      await devices.flushExecutionReleases();assert.equal((await db.rows('SELECT * FROM execution_releases')).length,1);
      await first.execution.connect(true);
      await wait(async()=>!(await db.rows('SELECT * FROM execution_releases')).length);
      const tasks=app.get(TasksService),waitingId=randomUUID(),waitingRun=randomUUID();
      await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status,agent_state) VALUES($1,$2,$3,'Waiting','test','waiting',$4)",[waitingId,owner.data.id,space.id,JSON.stringify({runId:waitingRun})]);
      await writeFile(join(first.folder,'writer.pid'),'');
      await devices.call(owner.data.id,{...request,id:randomUUID(),taskId:waitingId,runId:waitingRun});
      await wait(async()=>{writer=Number(await readFile(join(first.folder,'writer.pid'),'utf8'));return !!writer;});process.kill(writer,0);
      await tasks.cancel(owner.data.id,waitingId);
      await wait(async()=>{try{process.kill(writer,0);return false;}catch(error){assert.equal(error.code,'ESRCH');return (await db.rows('SELECT * FROM execution_releases')).length===0;}});
      assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[waitingId])).status,'cancelled');

      // Deletion preserves device cleanup even after its task rows are gone.
      const removedId=randomUUID(),childId=randomUUID(),removedRun=randomUUID(),childRun=randomUUID();
      await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status,agent_state) VALUES($1,$2,$3,'Remove','test','waiting',$4)",[removedId,owner.data.id,space.id,JSON.stringify({runId:removedRun})]);
      await db.query("INSERT INTO tasks(id,owner_id,workspace_id,parent_task_id,title,prompt,status,agent_state) VALUES($1,$2,$3,$4,'Child','test','waiting',$5)",[childId,owner.data.id,space.id,removedId,JSON.stringify({runId:childRun})]);
      for(const [id,run] of [[removedId,removedRun],[childId,childRun]])await devices.call(owner.data.id,{...request,id:randomUUID(),taskId:id,runId:run,tool:'read',args:{path:'keep.txt'}});
      await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[childId]);
      await first.execution.stop();await wait(()=>!devices.online(originalId));
      await tasks.remove(owner.data.id,removedId);await devices.flushExecutionReleases();
      assert.equal((await db.rows('SELECT * FROM tasks WHERE id=$1 OR id=$2',[removedId,childId])).length,0);
      assert.deepEqual((await db.rows('SELECT run_id FROM execution_releases')).map(row=>row.run_id).sort(),[removedRun,childRun].sort());
      await first.execution.connect(true);await wait(async()=>!(await db.rows('SELECT * FROM execution_releases')).length);

      const failedId=randomUUID(),cancelledChild=randomUUID(),coordinationId=randomUUID(),failedRun=randomUUID(),cancelledRun=randomUUID();
      await db.query("INSERT INTO tasks(id,owner_id,workspace_id,coordination_id,title,prompt,status,agent_state) VALUES($1,$2,$3,$4,'Failed parent','test','waiting',$5)",[failedId,owner.data.id,space.id,coordinationId,JSON.stringify({runId:failedRun})]);
      await db.query("INSERT INTO tasks(id,owner_id,workspace_id,parent_task_id,coordination_id,title,prompt,status,agent_state) VALUES($1,$2,$3,$4,$5,'Waiting child','test','waiting',$6)",[cancelledChild,owner.data.id,space.id,failedId,coordinationId,JSON.stringify({runId:cancelledRun})]);
      for(const [id,run] of [[failedId,failedRun],[cancelledChild,cancelledRun]])await devices.call(owner.data.id,{...request,id:randomUUID(),taskId:id,runId:run,tool:'read',args:{path:'keep.txt'}});
      await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[failedId]);
      await first.execution.stop();await wait(()=>!devices.online(originalId));
      t.mock.method(agent,'run',async()=>{throw Error('fixture parent failure');});
      try{await tasks.execute(await db.one('SELECT * FROM tasks WHERE id=$1',[failedId]),new AbortController());}finally{agent.run=original;}
      assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[cancelledChild])).status,'cancelled');
      assert.deepEqual((await db.rows('SELECT run_id FROM execution_releases')).map(row=>row.run_id).sort(),[failedRun,cancelledRun].sort());
      await first.execution.connect(true);await wait(async()=>!(await db.rows('SELECT * FROM execution_releases')).length);
    }
    const legacyTask=randomUUID(),legacyRun=randomUUID();
    await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status,agent_state) VALUES($1,$2,$3,'Legacy marker','test','waiting',$4)",[legacyTask,owner.data.id,space.id,JSON.stringify({runId:legacyRun})]);
    await devices.call(owner.data.id,{id:randomUUID(),taskId:legacyTask,runId:legacyRun,workspaceId:space.id,tool:'read',args:{path:'keep.txt'}});
    const markerDir=join(dir,'first','executor',originalId,'command-logs',legacyTask);await mkdir(markerDir,{recursive:true});
    const marker=join(markerDir,'.released-'+createHash('sha256').update(JSON.stringify([legacyTask,legacyRun,space.id])).digest('hex')+'.json');
    await writeFile(marker,JSON.stringify({taskId:legacyTask,runId:legacyRun,workspaceId:space.id,released:true}));
    await first.execution.stop();await first.execution.connect(true);
    await wait(async()=>{const task=await db.one('SELECT execution_released_run_id FROM tasks WHERE id=$1',[legacyTask]);return task.execution_released_run_id===legacyRun&&!await lstat(marker).catch(error=>{if(error.code==='ENOENT')return null;throw error;});});
    await assert.rejects(devices.call(owner.data.id,{id:randomUUID(),taskId:legacyTask,runId:legacyRun,workspaceId:space.id,tool:'powershell',authorized:true,args:{command:'Set-Content legacy-late bad'}}),{code:'EXECUTION_RUN_RELEASED'});
    await assert.rejects(readFile(join(first.folder,'legacy-late')),{code:'ENOENT'});
    const ledger=await openStorageLedger((await storageLocation(join(dir,'first'))).directory);
    try{
      const rows=ledger.db.prepare('SELECT r.path AS root,p.scope,p.path,p.exclusive FROM scope_paths p JOIN roots r ON r.id=p.root WHERE p.exclusive=1').all();
      // Both authenticated workers now bind their storage during initialization,
      // including the second device before its first tool call. Legacy sibling
      // profiles intentionally share their parent coordinator.
      assert.equal(rows.length,2);
      assert.ok(rows.every(row=>row.scope===JSON.stringify(['account',owner.data.id])));
      assert.deepEqual(rows.map(row=>resolve(row.root,row.path)).sort(),[join(dir,'first','executor',originalId),join(dir,'second','executor',newId)].map(path=>resolve(path)).sort());
    }finally{ledger.close();}
    const attach=`/devices/${newId}/workspaces/${space.id}/attach`;
    assert.equal((await api('GET',`/workspaces/${space.id}`,undefined,other.cookie)).status,404);
    assert.equal((await api('GET','/workspaces/invalid')).status,400);
    assert.equal((await api('POST',attach,{},other.cookie)).status,404);
    const cloud=(await api('GET','/workspaces')).data.find(space=>space.execution_target==='cloud');
    assert.equal((await api('POST',`/devices/${newId}/workspaces/${cloud.id}/attach`,{})).status,400);
    second.cancel(true);assert.equal(await second.execution.chooseWorkspace(space.id),null);
    assert.equal((await devices.target(owner.data.id,space.id)).device_id,originalId);second.cancel(false);
    await db.query("UPDATE tasks SET status='running' WHERE id=$1",[taskId]);
    await assert.rejects(second.execution.chooseWorkspace(space.id),/正在执行/);
    assert.equal((await devices.target(owner.data.id,space.id)).device_id,originalId);
    await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[taskId]);
    let transferTask,transferRun,transferPid;
    if(process.platform==='win32'){
      transferTask=randomUUID();transferRun=randomUUID();
      await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status,agent_state) VALUES($1,$2,$3,'Transfer','test','waiting',$4)",[transferTask,owner.data.id,space.id,JSON.stringify({runId:transferRun})]);
      await writeFile(join(first.folder,'writer.pid'),'');
      await devices.call(owner.data.id,{id:randomUUID(),taskId:transferTask,runId:transferRun,workspaceId:space.id,tool:'powershell',authorized:true,args:{command:'node background.cjs'}});
      await wait(async()=>{transferPid=Number(await readFile(join(first.folder,'writer.pid'),'utf8'));return !!transferPid;});process.kill(transferPid,0);
    }
    const sent=[],originalSend=devices.send;
    // Simulate a lost best-effort revoke; durable release must stop the old Job.
    devices.send=function(device,data){sent.push({device,...data});if(data.type==='revoke-workspace'&&device===originalId)return;return originalSend.call(this,device,data);};
    let attached;
    try{
      attached=await second.execution.chooseWorkspace(space.id);
      if(transferPid){
        await devices.flushExecutionReleases();
        await wait(()=>{try{process.kill(transferPid,0);return false;}catch(error){assert.equal(error.code,'ESRCH');return true;}});
        assert.ok(sent.some(row=>row.type==='release-run'&&row.taskId===transferTask&&row.runId===transferRun&&row.device===originalId));
        assert.equal(sent.some(row=>row.type==='release-run'&&row.taskId===transferTask&&row.device===newId),false);
      }
    }finally{devices.send=originalSend;originalSend.call(devices,originalId,{type:'revoke-workspace',workspaceId:space.id});}
    assert.equal(attached.id,space.id);assert.equal(attached.name,space.name);
    assert.equal((await devices.target(owner.data.id,space.id)).device_id,newId);
    await wait(()=>!first.execution.status().workspaceIds.includes(space.id));
    assert.deepEqual(second.execution.status().workspaceIds,[space.id]);
    assert.equal((await db.one('SELECT workspace_id FROM tasks WHERE id=$1',[taskId])).workspace_id,space.id);
    assert.equal(await readFile(join(first.folder,'keep.txt'),'utf8'),'first');
    assert.equal(await readFile(join(second.folder,'keep.txt'),'utf8'),'second');
    await second.execution.stop();await second.execution.connect(true);
    assert.deepEqual(second.execution.status().workspaceIds,[space.id]);
    assert.equal(second.execution.status().online,true);
    const created=await second.execution.createWorkspace('New local space');
    assert.equal(created.execution_target,'desktop');
    assert.equal(second.execution.status().workspaces.find(item=>item.id===created.id).path,join(dir,'second','Zelos','New local space'));
    assert.equal((await devices.target(owner.data.id,created.id)).device_id,newId);
    assert.equal(await readFile(join(second.folder,'keep.txt'),'utf8'),'second');
  } finally {
    for(const runtime of runtimes)await runtime.stop();await app.close();
    const inside=relative(resolve(tmpdir()),resolve(dir));if(inside.startsWith('zelos-local-space-')&&!inside.startsWith('..')&&!isAbsolute(inside))await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
});
