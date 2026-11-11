import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve,relative,isAbsolute} from 'node:path';import {randomUUID} from 'node:crypto';import {spawn} from 'node:child_process';import {once} from 'node:events';import {setTimeout as delay} from 'node:timers/promises';
import './helpers/no-container-bootstrap.mjs';
import {fileURLToPath} from 'node:url';

test('checkpoint APIs use real cloud and WebSocket local files, keep owner isolation, and serialize workspace jobs',{timeout:90000},async t=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-checkpoint-api-')),local=join(directory,'workspace');await mkdir(local);
 Object.assign(process.env,{DATA_DIR:join(directory,'data'),ZELOS_HOME:join(directory,'data'),DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',AGENT_MODEL:'',AGENT_API_KEY:''});
 const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{DeviceExecution}=await import('../dist/device-execution.js'),{taskWorkspaceRoot}=await import('../dist/workspace-catalog.js'),{TasksService}=await import('../dist/tasks.js'),{FileCheckpointService}=await import('../dist/file-checkpoints-api.js');
 let app=await createApp(true),server=app.getHttpAdapter().getInstance(),db=app.get(Database),devices=app.get(DeviceExecution),worker,cookie;
 await app.listen(0,'127.0.0.1');const origin=await app.getUrl();
 const api=async(method,path,payload,expected=200,auth=cookie)=>{const response=await server.inject({method,url:'/api'+path,payload,headers:auth?{cookie:auth}:{}});assert.equal(response.statusCode,expected,response.body.slice(0,600));return response;};
 const wait=async(fn)=>{for(let n=0;n<1000;n++){const result=await fn();if(result)return result;await delay(20);}throw Error('Timed out');};
 const operation=async(id,request)=>{const response=(await api('POST',`/tasks/${id}/checkpoints`,{...request,idempotencyKey:request.idempotencyKey||randomUUID()},201)).json();return wait(async()=>{const current=(await api('GET',`/tasks/${id}/checkpoints/status`)).json();return current.id===response.id&&current.status!=='running'&&current;});};
 try{
  const account=(await api('POST','/auth/register',{email:'checkpoint@test.example',password:'Checkpoints-test-2026',name:'Checkpoints'},201));cookie=account.headers['set-cookie'].split(';')[0];const owner=account.json().id;
  const other=await api('POST','/auth/register',{email:'other-checkpoint@test.example',password:'Checkpoints-test-2026',name:'Other'},201,''),otherCookie=other.headers['set-cookie'].split(';')[0];
  const device=await devices.register(owner,{name:'Checkpoint local',platform:process.platform}),workspace=await devices.bind(owner,device.id,{id:randomUUID(),name:'Checkpoint local'});
  worker=spawn(process.execPath,[fileURLToPath(new URL('../dist/executor/worker.js',import.meta.url))],{stdio:['ignore','ignore','pipe','ipc'],windowsHide:true,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}});worker.stderr.resume();worker.send({type:'start',settings:{origin,token:device.token,ownerId:owner,userHome:process.env.DATA_DIR,stateDir:join(process.env.DATA_DIR,'state','executor'),grants:[{id:workspace.id,root:local,name:'Checkpoint local'}]}});await wait(()=>devices.online(device.id));
  const cloudId=randomUUID();await db.query('INSERT INTO workspace_catalog(id,owner_id,name) VALUES($1,$2,$3)',[cloudId,owner,'Checkpoint cloud']);
  for(const target of ['cloud','local'])await t.test(target,async()=>{
   const task={id:randomUUID(),owner_id:owner,workspace_id:target==='local'?workspace.id:cloudId};await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status) VALUES($1,$2,$3,'Checkpoint','Checkpoint','completed')",[task.id,owner,task.workspace_id]);
   const root=target==='local'?local:taskWorkspaceRoot(process.env.DATA_DIR,task);await mkdir(root,{recursive:true});await writeFile(join(root,'page.html'),'before');
   await api('GET',`/tasks/${task.id}/checkpoints`,undefined,404,otherCookie);
   const key=randomUUID(),saved=await operation(task.id,{action:'capture',label:'修改之前',idempotencyKey:key});assert.equal(saved.status,'completed',saved.error);assert.equal(saved.result.files,1);
   const repeated=(await api('POST',`/tasks/${task.id}/checkpoints`,{action:'capture',label:'修改之前',idempotencyKey:key},201)).json();assert.equal(repeated.status,'completed');
   await api('POST',`/tasks/${task.id}/checkpoints`,{action:'capture',label:'different',idempotencyKey:key},409);
   await writeFile(join(root,'page.html'),'after');await writeFile(join(root,'new.txt'),'added');const preview=await operation(task.id,{action:'preview',checkpointId:saved.result.id});assert.equal(preview.status,'completed',preview.error);assert.equal(preview.result.changes.length,2);
   const restored=await operation(task.id,{action:'restore',checkpointId:saved.result.id,version:preview.result.version});assert.equal(restored.status,'completed',restored.error);assert.equal(await readFile(join(root,'page.html'),'utf8'),'before');await assert.rejects(readFile(join(root,'new.txt')),/ENOENT/);
   const list=(await api('GET',`/tasks/${task.id}/checkpoints`)).json();assert.equal(list.checkpoints.length,2);assert.ok(list.checkpoints.some(item=>item.id===restored.result.undo.id));
   const stale=await operation(task.id,{action:'preview',checkpointId:restored.result.undo.id});await writeFile(join(root,'page.html'),'manual');const refused=await operation(task.id,{action:'restore',checkpointId:restored.result.undo.id,version:stale.result.version});assert.equal(refused.status,'failed');assert.match(refused.error,/已变化/);assert.equal(await readFile(join(root,'page.html'),'utf8'),'manual');
   await db.query("UPDATE tasks SET status='running' WHERE id=$1",[task.id]);await api('POST',`/tasks/${task.id}/checkpoints`,{action:'capture',idempotencyKey:randomUUID()},409);await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[task.id]);
  });
  await t.test('legacy isolated subtasks retain their history identity and charge the parent workspace',async()=>{
   const parent=randomUUID(),id=randomUUID();await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES($1,$2,'Legacy parent','Legacy parent','completed')",[parent,owner]);
   await db.query("INSERT INTO tasks(id,owner_id,parent_task_id,subtask_spec,title,prompt,status) VALUES($1,$2,$3,$4,'Legacy child','Legacy child','completed')",[id,owner,parent,JSON.stringify({workspace:'isolated',inputFiles:[],workspaceLayout:2})]);
   const task=await db.one('SELECT * FROM tasks WHERE id=$1',[id]),root=taskWorkspaceRoot(process.env.DATA_DIR,task);await mkdir(root,{recursive:true});await writeFile(join(root,'legacy.txt'),'before');
   const saved=await operation(id,{action:'capture',label:'legacy'});assert.equal(saved.status,'completed',JSON.stringify(saved));await writeFile(join(root,'legacy.txt'),'after');
   const preview=await operation(id,{action:'preview',checkpointId:saved.result.id}),restored=await operation(id,{action:'restore',checkpointId:saved.result.id,version:preview.result.version});
   assert.equal(restored.status,'completed',JSON.stringify(restored));assert.equal(await readFile(join(root,'legacy.txt'),'utf8'),'before');
  });
  await t.test('server and desktop reject checkpoint quota before copying and report the storage code',async()=>{
   const settingsPath=join(process.env.DATA_DIR,'settings.json'),original=await readFile(settingsPath,'utf8').catch(error=>{if(error.code!=='ENOENT')throw error;return '{}';});
   await writeFile(settingsPath,JSON.stringify({...JSON.parse(original),storage:{cleanup:{enabled:false},budget:{limits:{taskMiB:1}}}}));
   try{for(const target of ['cloud','local']){
    const task={id:randomUUID(),owner_id:owner,workspace_id:target==='local'?workspace.id:cloudId};await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status) VALUES($1,$2,$3,'Quota','Quota','completed')",[task.id,owner,task.workspace_id]);
    const root=target==='local'?local:taskWorkspaceRoot(process.env.DATA_DIR,task),path=join(root,'quota.bin');await writeFile(path,Buffer.alloc(1100000,9));
    try{const denied=await operation(task.id,{action:'capture',label:'quota'});assert.equal(denied.status,'failed');assert.equal(denied.errorCode,'STORAGE_BUDGET_EXCEEDED',JSON.stringify(denied));assert.equal((await readFile(path)).length,1100000);}
    finally{await rm(path);}
   }}finally{await writeFile(settingsPath,original);}
  });
  await t.test('a running checkpoint blocks task start and deletion until its I/O has finished',async()=>{
   const first=randomUUID(),queued=randomUUID();for(const id of [first,queued])await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status) VALUES($1,$2,$3,'Lock','Lock','completed')",[id,owner,cloudId]);
   const service=app.get(FileCheckpointService),engine=service.engine.bind(service);let release;const gate=new Promise(done=>release=done);service.engine=async(task,args,signal)=>{if(args.action==='capture')await gate;return engine(task,args,signal);};
   try{await api('POST',`/tasks/${first}/checkpoints`,{action:'capture',label:'锁测试',idempotencyKey:randomUUID()},201);await db.query("UPDATE tasks SET status='queued' WHERE id=$1",[queued]);await app.get(TasksService).tick();assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[queued])).status,'queued');await api('DELETE','/tasks/'+first,undefined,400);assert.ok(await db.one('SELECT id FROM tasks WHERE id=$1',[first]));await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[queued]);}finally{release();service.engine=engine;await wait(async()=>((await api('GET',`/tasks/${first}/checkpoints/status`)).json().status==='completed'));}
  });
  await t.test('cloud checkpoint history remains usable after encrypted backup is restored to a new directory',async()=>{
   const task=await db.one("SELECT * FROM tasks WHERE workspace_id=$1 AND title='Checkpoint'",[cloudId]);
   if(worker&&worker.exitCode===null){const exited=once(worker,'exit');worker.kill();await exited;}
   await app.close();const {createBackup,restoreBackup}=await import('../dist/backup.js'),archive=await createBackup(process.env.DATA_DIR,'','Checkpoint-backup-2026');process.env.DATA_DIR=join(directory,'restored');process.env.ZELOS_HOME=process.env.DATA_DIR;await restoreBackup(archive,'Checkpoint-backup-2026',process.env.DATA_DIR,'');
   app=await createApp(true);server=app.getHttpAdapter().getInstance();db=app.get(Database);
   const login=await api('POST','/auth/login',{email:'checkpoint@test.example',password:'Checkpoints-test-2026'},201,'');cookie=login.headers['set-cookie'].split(';')[0];
   const list=(await api('GET',`/tasks/${task.id}/checkpoints`)).json(),saved=list.checkpoints.find(item=>item.label==='修改之前');assert.ok(saved);
   const preview=await operation(task.id,{action:'preview',checkpointId:saved.id});assert.equal(preview.status,'completed',preview.error);
   const restored=await operation(task.id,{action:'restore',checkpointId:saved.id,version:preview.result.version});assert.equal(restored.status,'completed',restored.error);
   assert.equal(await readFile(join(taskWorkspaceRoot(process.env.DATA_DIR,task),'page.html'),'utf8'),'before');
  });
 }finally{if(worker&&worker.exitCode===null&&!worker.signalCode){const exited=once(worker,'exit');worker.kill();await exited;}await app.close();const inside=relative(resolve(tmpdir()),resolve(directory));assert.ok(inside.startsWith('zelos-checkpoint-api-')&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
