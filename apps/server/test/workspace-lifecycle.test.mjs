import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

test('workspace lifecycle protects execution, schedules and retained history', { timeout: 60000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zelos-workspace-lifecycle-'));
  Object.assign(process.env, { DATA_DIR: dir, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_API_KEY: '', AGENT_MODEL: '' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { WorkspaceCatalog, taskWorkspaceRoot } = await import('../dist/workspace-catalog.js');
  const { TasksService } = await import('../dist/tasks.js'), { JobsService } = await import('../dist/jobs.js'), { SchedulesService } = await import('../dist/schedules.js'), { ModelsService } = await import('../dist/models.js'), { DeviceExecution } = await import('../dist/device-execution.js');
  let app, db, server, cookie;
  async function boot() { app = await createApp(true); db = app.get(Database); server = app.getHttpAdapter().getInstance(); for (const service of [TasksService, JobsService, SchedulesService]) clearInterval(app.get(service).timer); app.get(ModelsService).require = async () => ({}); }
  const api = (method, path, payload, auth = cookie) => server.inject({ method, url:'/api'+path, payload, headers:auth ? {cookie:auth} : {} });
  const changes = async (space, action, values = {}, auth) => api(action === 'rename' ? 'PATCH' : action === 'trash' ? 'DELETE' : 'POST', `/workspaces/${space.id}${['rename','trash'].includes(action) ? '' : '/'+action}`, { version:space.version,...values },auth);
  const success = response => { assert.ok(response.statusCode < 300,response.body); return response.json(); };
  const state = async id => (await api('GET','/workspaces')).json().find(space => space.id === id);
  try {
    await boot();
    const registration = await api('POST','/auth/register',{email:'workspace-owner@example.test',name:'Owner',password:randomUUID()}); const owner=registration.json().id; cookie=registration.headers['set-cookie'].split(';')[0];
    const other = await api('POST','/auth/register',{email:'workspace-other@example.test',name:'Other',password:randomUUID()},''); const otherCookie=other.headers['set-cookie'].split(';')[0];
    let space = await app.get(WorkspaceCatalog).create(owner,'原始名称',[{path:'keep.txt',bytes:Buffer.from('重要原稿，生命周期操作不得删除。')}]);
    const originalPath = join(taskWorkspaceRoot(dir,{id:space.id,owner_id:owner}),'keep.txt');
    let task, schedule, fileId=randomUUID();
    await t.test('pins are account-scoped, versioned and retained independently of project history', async () => {
      const pin = (body, auth) => api('POST',`/workspaces/${space.id}/pin`,body,auth);
      assert.equal((await pin({version:space.version,pinned:true},otherCookie)).statusCode,404);
      assert.equal((await pin({version:space.version,pinned:'true'})).statusCode,400);
      const previous=space;
      space=success(await pin({version:space.version,pinned:true}));
      assert.ok(space.pinned_at);
      assert.equal((await state(space.id)).pinned_at,space.pinned_at);
      assert.equal((await pin({version:previous.version,pinned:false})).statusCode,409);
      assert.equal(await readFile(originalPath,'utf8'),'重要原稿，生命周期操作不得删除。');
    });
    await t.test('renames retain identity and file paths, reject stale writes and isolate owners', async () => {
      assert.equal((await changes(space,'rename',{name:'侵入'},otherCookie)).statusCode,404);
      assert.equal((await api('GET',`/workspaces/${space.id}/related`,undefined,otherCookie)).statusCode,404);
      for(const name of ['', '  ', 'x'.repeat(81)]) assert.equal((await changes(space,'rename',{name})).statusCode,400);
      const old = space; space=success(await changes(space,'rename',{name:'  网站资料  '})); assert.equal(space.name,'网站资料'); assert.equal(space.id,old.id);
      assert.equal((await changes(old,'archive')).statusCode,409); assert.equal(await readFile(originalPath,'utf8'),'重要原稿，生命周期操作不得删除。');
    });
    await t.test('queued tasks and local or linked workbench jobs block lifecycle changes', async () => {
      task=success(await api('POST','/tasks',{prompt:'保留此对话',workspaceId:space.id}));
      assert.equal((await changes(space,'archive')).statusCode,409); assert.equal((await changes(space,'trash')).statusCode,409);
      await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[task.id]);
      const jobId=randomUUID(); await db.query("INSERT INTO integration_jobs(id,owner_id,kind,task_id) VALUES($1,$2,'pdf',$3)",[jobId,owner,task.id]);
      assert.equal((await changes(space,'archive')).statusCode,409); assert.equal((await state(space.id)).active_jobs,1);
      await db.query("UPDATE integration_jobs SET status='failed' WHERE id=$1",[jobId]);
      await db.query("INSERT INTO files(id,owner_id,task_id,name,path,size,mime) VALUES($1,$2,$3,'keep.txt',$4,$5,'text/plain')",[fileId,owner,task.id,originalPath,Buffer.byteLength(await readFile(originalPath))]);
      schedule=success(await api('POST','/schedules',{name:'定时整理',prompt:'整理文件',frequency:'每天',time:'09:00',timezone:'Asia/Shanghai',enabled:true,workspaceId:space.id}));
      const related=success(await api('GET',`/workspaces/${space.id}/related`)); assert.equal(related.tasks[0].id,task.id); assert.equal(related.schedules[0].id,schedule.id);
      space=success(await changes(space,'archive')); assert.ok(space.archived_at);
      const paused=(await api('GET','/schedules')).json().find(row=>row.id===schedule.id); assert.equal(paused.enabled,false); assert.match(paused.last_error,/归档/);
      await assert.rejects(app.get(JobsService).retry(owner,jobId),/归档/);
      await assert.rejects(app.get(JobsService).create(owner,'pdf',{prompt:'新作业'},task.id),/归档/);
    });
    await t.test('inactive workspaces block all task entry points and scheduler reactivation', async () => {
      const check = async (path,payload) => { const response=await api('POST',path,payload); assert.equal(response.statusCode,409,response.body); assert.match(response.body,/归档/); };
      await check('/tasks',{prompt:'新任务',workspaceId:space.id}); await check(`/tasks/${task.id}/messages`,{prompt:'追问'});
      await check(`/tasks/${task.id}/resume`,{idempotencyKey:randomUUID()}); await check(`/tasks/${task.id}/answer`,{questionId:randomUUID(),answer:'继续'});
      await check(`/tasks/${task.id}/conversation/fork`,{entryId:'entry',prompt:'分支',idempotencyKey:randomUUID()});
      const message=await db.one("SELECT id FROM messages WHERE task_id=$1 AND role='user'",[task.id]);
      await check(`/tasks/${task.id}/conversation/messages/${message.id}/replay`,{action:'edit',prompt:'编辑',idempotencyKey:randomUUID()});
      await assert.rejects(app.get(SchedulesService).toggle(owner,schedule.id,true),/归档/);
      await assert.rejects(app.get(SchedulesService).runNow(owner,schedule.id,randomUUID()),/归档/);
      assert.equal((await api('GET',`/workspaces/${space.id}/capabilities`)).statusCode,409);
      assert.equal((await api('GET',`/tasks/${task.id}`)).statusCode,200); assert.match((await api('GET',`/files/${fileId}/download`)).body,/重要原稿/);
    });
    await t.test('trash and restore retain files, conversations, bindings and paused schedules across restart', async () => {
      assert.equal((await changes(space,'trash',{},otherCookie)).statusCode,404);
      space=success(await changes(space,'trash')); assert.ok(space.deleted_at);
      assert.equal((await api('GET',`/tasks/${task.id}`)).json().workspace_id,space.id); assert.match((await api('GET',`/files/${fileId}/download`)).body,/重要原稿/);
      assert.equal((await api('POST','/tasks',{prompt:'失效页面提交',workspaceId:space.id})).statusCode,409);
      await app.close(); await boot(); const reloaded=await state(space.id); assert.equal(reloaded.version,space.version); assert.ok(reloaded.deleted_at); assert.equal(reloaded.pinned_at,space.pinned_at);
      space=success(await changes(reloaded,'restore')); assert.equal(space.archived_at,null); assert.equal(space.deleted_at,null);
      space=success(await api('POST',`/workspaces/${space.id}/pin`,{version:space.version,pinned:false})); assert.equal(space.pinned_at,null);
      assert.equal((await api('GET','/schedules')).json().find(row=>row.id===schedule.id).enabled,false);
      assert.equal(await readFile(originalPath,'utf8'),'重要原稿，生命周期操作不得删除。');
      const resumed=success(await api('POST',`/tasks/${task.id}/messages`,{prompt:'恢复后继续'})); assert.equal(resumed.status,'queued'); await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[task.id]);
    });
    await t.test('local workspaces obey lifecycle without gaining replacement directory grants', async () => {
      const devices=app.get(DeviceExecution), device=await devices.register(owner,{name:'本机测试',platform:process.platform});
      let local=await devices.bind(owner,device.id,{id:randomUUID(),name:'本机资料'});
      const jobId=randomUUID(); await db.query("INSERT INTO integration_jobs(id,owner_id,kind,request) VALUES($1,$2,'pdf',$3)",[jobId,owner,JSON.stringify({workspaceId:local.id})]);
      assert.equal((await changes(local,'trash')).statusCode,409); await db.query("UPDATE integration_jobs SET status='failed' WHERE id=$1",[jobId]);
      local=success(await changes(local,'trash')); assert.equal(local.device_id,device.id);
      await assert.rejects(app.get(JobsService).retry(owner,jobId),/已移除/);
      await devices.revokeWorkspace(owner,device.id,local.id);
      local=success(await changes(local,'restore')); assert.equal(local.device_id,null);
      await assert.rejects(devices.target(owner,local.id),/撤销/);
    });
    await t.test('concurrent queueing or scheduler enabling cannot bypass archive', async () => {
      for(let i=0;i<3;i++) {
        let race=success(await api('POST','/workspaces',{name:'竞态验证'}));
        const [queued, archived] = await Promise.all([api('POST','/tasks',{prompt:'竞态任务',workspaceId:race.id}),changes(race,'archive')]);
        assert.ok((queued.statusCode===201 && archived.statusCode===409) || (queued.statusCode===409 && archived.statusCode===201),queued.body+' '+archived.body);
        if(queued.statusCode===201) await db.query("UPDATE tasks SET status='cancelled' WHERE id=$1",[queued.json().id]);
      }
      const [toggle,archive]=await Promise.allSettled([app.get(SchedulesService).toggle(owner,schedule.id,true),changes(space,'archive').then(success)]);
      assert.equal(archive.status,'fulfilled'); assert.ok(['fulfilled','rejected'].includes(toggle.status)); space=archive.value;
      assert.equal((await api('GET','/schedules')).json().find(row=>row.id===schedule.id).enabled,false);
    });
    await t.test('cloud creation, device binding and trash restoration share the 100-space limit', async () => {
      const limitOwner=other.json().id, ids=Array.from({length:99},()=>randomUUID());
      await db.transaction(async tx=>{for(const id of ids)await tx.query("INSERT INTO workspace_catalog(id,owner_id,name) VALUES($1,$2,'配额测试')",[id,limitOwner]);});
      let limit=success(await api('POST','/workspaces',{name:'第100个'},otherCookie));
      assert.equal((await api('POST','/workspaces',{name:'超出'},otherCookie)).statusCode,400);
      const devices=app.get(DeviceExecution), device=await devices.register(limitOwner,{name:'测试设备',platform:process.platform});
      await assert.rejects(devices.bind(limitOwner,device.id,{id:randomUUID(),name:'超出'}),/100/);
      limit=success(await changes(limit,'trash',{},otherCookie));
      success(await api('POST','/workspaces',{name:'替代空间'},otherCookie));
      assert.equal((await changes(limit,'restore',{},otherCookie)).statusCode,409);
    });
  } finally { await app?.close(); await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100}); }
});
