import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

test('task management persists owner-scoped names and reversible archives without changing execution or files', {timeout:60000}, async t => {
  const directory=await mkdtemp(join(tmpdir(),'zelos-task-management-'));
  Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'',AGENT_API_KEY:'',PI_OFFLINE:'1'});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js');
  const app=await createApp(true),server=app.getHttpAdapter().getInstance(),db=app.get(Database);
  let cookie='';
  const api=(method,path,payload,as=cookie)=>server.inject({method,url:'/api'+path,payload,headers:{cookie:as}});
  try {
    const register=await api('POST','/auth/register',{email:'task-owner@zelos.test',password:'Task-fixture-2026',name:'Owner'});
    assert.equal(register.statusCode,201,register.body);
    cookie=register.cookies.map(c=>`${c.name}=${c.value}`).join('; ');
    const owner=register.json().id;
    const other=await api('POST','/auth/register',{email:'task-other@zelos.test',password:'Task-fixture-2026',name:'Other'});
    const otherCookie=other.cookies.map(c=>`${c.name}=${c.value}`).join('; ');
    const spaces=(await api('GET','/workspaces')).json();
    const workspace=spaces.find(space=>space.is_default).id,id=randomUUID(),fileId=randomUUID(),path=join(directory,'retained.txt');
    await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status,output,agent_state) VALUES($1,$2,$3,'Original','Original prompt','completed','Saved answer',$4)",[id,owner,workspace,JSON.stringify({phase:'completed',turns:2,tokens:42})]);
    await db.query("INSERT INTO messages(id,task_id,role,content) VALUES($1,$2,'assistant','Saved answer')",[randomUUID(),id]);
    await db.query("INSERT INTO events(task_id,type,data) VALUES($1,'state',$2)",[id,JSON.stringify({status:'completed'})]);
    await writeFile(path,'retained artifact');
    await db.query("INSERT INTO files(id,owner_id,task_id,name,path,size,mime,kind) VALUES($1,$2,$3,'retained.txt',$4,17,'text/plain','artifact')",[fileId,owner,id,path]);
    await t.test('rename validation and cross-account access are enforced',async()=>{
      for(const body of [{},{title:' '},{title:'x'.repeat(201)},{title:'ok',status:'running'},{archived:'true'},{pinned:'true'}]) {
        assert.equal((await api('PATCH',`/tasks/${id}`,body)).statusCode,400);
      }
      for(const body of [{title:'Wrong owner'},{archived:true},{pinned:true}]) assert.equal((await api('PATCH',`/tasks/${id}`,body,otherCookie)).statusCode,404);
      assert.equal((await api('DELETE',`/tasks/${id}`,undefined,otherCookie)).statusCode,404);
      assert.equal((await api('PATCH',`/tasks/${id}`,{title:'No auth'},'')).statusCode,401);
      const renamed=await api('PATCH',`/tasks/${id}`,{title:'  New task name  '});
      assert.equal(renamed.statusCode,200,renamed.body);assert.equal(renamed.json().title,'New task name');
      assert.equal(renamed.json().prompt,'Original prompt');assert.equal(renamed.json().output,'Saved answer');
    });
    await t.test('pin persists in list and detail, is idempotent, and unpin preserves execution and project order',async()=>{
      const newer=randomUUID();
      await db.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status) VALUES($1,$2,$3,'Newer','Newer','completed')",[newer,owner,workspace]);
      const pin=await api('PATCH',`/tasks/${id}`,{pinned:true});
      assert.equal(pin.statusCode,200,pin.body);assert.ok(pin.json().pinned_at);
      assert.equal((await api('PATCH',`/tasks/${id}`,{pinned:true})).json().pinned_at,pin.json().pinned_at);
      assert.equal((await api('GET','/tasks')).json()[0].id,id);
      const detail=(await api('GET',`/tasks/${id}`)).json();
      assert.equal(detail.pinned_at,pin.json().pinned_at);assert.equal(detail.status,'completed');assert.equal(detail.agent_state.tokens,42);
      assert.equal((await db.one('SELECT pinned_at FROM workspace_catalog WHERE id=$1',[workspace])).pinned_at,null);
      assert.equal((await api('PATCH',`/tasks/${id}`,{pinned:false})).json().pinned_at,null);
      assert.equal((await api('GET','/tasks')).json()[0].id,id,'unpin returns to latest update order');
    });
    await t.test('latest activity is ordered before the 500-chat limit and pins remain first',async()=>{
      const registered=await api('POST','/auth/register',{email:'history-owner@zelos.test',password:'Task-fixture-2026',name:'History'});
      assert.equal(registered.statusCode,201,registered.body);
      const historyOwner=registered.json().id,historyCookie=registered.cookies.map(c=>`${c.name}=${c.value}`).join('; ');
      const rows=Array.from({length:505},(_,index)=>({id:randomUUID(),created:new Date(Date.UTC(2026,9,15,0,index)).toISOString()}));
      await db.query(`INSERT INTO tasks(id,owner_id,title,prompt,status,created,updated)
        SELECT r.id,$1,'History','History','completed',r.created,r.created
        FROM jsonb_to_recordset($2::jsonb) AS r(id uuid,created timestamptz)`,[historyOwner,JSON.stringify(rows)]);
      const resumed=rows[0].id,pinned=rows[1].id;
      await db.query("UPDATE tasks SET updated='2026-10-16T00:00:00Z' WHERE id=$1",[resumed]);
      await db.query("UPDATE tasks SET pinned_at='2026-10-01T00:00:00Z' WHERE id=$1",[pinned]);
      const response=await api('GET','/tasks',undefined,historyCookie);
      assert.equal(response.statusCode,200,response.body);
      const listed=response.json();
      assert.equal(listed.length,500);
      assert.deepEqual(listed.slice(0,3).map(task=>task.id),[pinned,resumed,rows.at(-1).id]);
      assert.equal(new Date(listed[1].updated).toISOString(),'2026-10-16T00:00:00.000Z');
      assert.ok(listed.every(task=>task.owner_id===historyOwner));
      assert.ok(!(await api('GET','/tasks')).json().some(task=>task.owner_id===historyOwner));
    });
    await t.test('archive and restore preserve the conversation, artifacts and stable archive timestamp',async()=>{
      const response=await api('PATCH',`/tasks/${id}`,{archived:true});
      assert.equal(response.statusCode,200,response.body);assert.ok(response.json().archived_at);
      const again=(await api('PATCH',`/tasks/${id}`,{archived:true})).json();
      assert.equal(again.archived_at,response.json().archived_at);
      const detail=(await api('GET',`/tasks/${id}`)).json();
      assert.equal(detail.messages.length,1);assert.equal(detail.events.length,1);assert.equal(detail.files[0].id,fileId);
      assert.equal(detail.status,'completed');assert.equal(detail.agent_state.tokens,42);
      assert.equal((await api('GET','/tasks')).json().find(task=>task.id===id).archived_at,detail.archived_at);
      assert.ok((await db.one('SELECT archived_at FROM tasks WHERE id=$1',[id])).archived_at);
      const restored=(await api('PATCH',`/tasks/${id}`,{archived:false})).json();
      assert.equal(restored.id,id);assert.equal(restored.archived_at,null);assert.equal(restored.title,'New task name');
    });
    await t.test('list organization does not stop running work, while deletion retains execution guards',async()=>{
      await db.query("UPDATE tasks SET status='running' WHERE id=$1",[id]);
      const updated=(await api('PATCH',`/tasks/${id}`,{archived:true,title:'Running task'})).json();
      assert.equal(updated.status,'running');assert.ok(updated.archived_at);
      assert.equal((await api('DELETE',`/tasks/${id}`)).statusCode,400);
      await db.query("UPDATE tasks SET status='completed' WHERE id=$1",[id]);
      const removed=await api('DELETE',`/tasks/${id}`);
      assert.equal(removed.statusCode,200,removed.body);
      assert.equal((await api('GET',`/tasks/${id}`)).statusCode,404);
      assert.equal((await db.one('SELECT task_id FROM files WHERE id=$1',[fileId])).task_id,null);
      assert.equal(await readFile(path,'utf8'),'retained artifact');
      assert.equal((await db.rows('SELECT id FROM messages WHERE task_id=$1',[id])).length,0);
      assert.equal((await db.rows('SELECT id FROM events WHERE task_id=$1',[id])).length,0);
    });
  } finally { await app.close();await rm(directory,{recursive:true,force:true}); }
});
