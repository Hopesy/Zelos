import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,rm,writeFile,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { storage } from '../dist/storage.js';

test('conversation sharing publishes an owner-approved current-branch snapshot with revocation and expiry', {timeout:60000},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-conversation-shares-'));
  Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'',AGENT_API_KEY:'',PI_OFFLINE:'1',PUBLIC_APP_URL:''});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{SessionManager}=await import('@earendil-works/pi-coding-agent');
  const app=await createApp(true),server=app.getHttpAdapter().getInstance(),db=app.get(Database);
  let cookie='',otherCookie='',owner,id,share,token;
  const api=(method,path,payload,as=cookie)=>server.inject({method,url:'/api'+path,payload,headers:{cookie:as}});
  const ok=(response,status=200)=>{assert.equal(response.statusCode,status,response.body);return response.json();};
  try{
    for(const [email,other] of [['share-owner@zelos.test',false],['share-other@zelos.test',true]]){
      const response=await api('POST','/auth/register',{email,password:'Share-fixture-2026',name:'Owner'});const user=ok(response,201);
      const auth=response.cookies.map(c=>`${c.name}=${c.value}`).join('; ');if(other)otherCookie=auth;else{cookie=auth;owner=user.id;}
    }
    id=randomUUID();const root=storage.session(directory,{id,owner_id:owner});await mkdir(root,{recursive:true});const path=join(root,'session.jsonl');
    const native=SessionManager.inMemory(root);
    const assistant=text=>({role:'assistant',content:[{type:'text',text}],api:'openai-completions',provider:'test',model:'fixture',usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:'stop',timestamp:Date.now()});
    native.appendMessage({role:'user',content:'EARLY_USER',timestamp:Date.now()});
    native.appendMessage({...assistant('STAGE'),content:[{type:'thinking',thinking:'PRIVATE_THINKING'},{type:'toolCall',id:'call',name:'bash',arguments:{command:'PRIVATE_COMMAND'}}],stopReason:'toolUse'});
    native.appendMessage({role:'toolResult',toolCallId:'call',toolName:'bash',content:[{type:'text',text:'PRIVATE_RESULT'}],isError:false,timestamp:Date.now()});
    const fork=native.appendMessage(assistant('EARLY_ANSWER'));
    native.appendMessage({role:'user',content:'HIDDEN_BRANCH',timestamp:Date.now()});native.appendMessage(assistant('HIDDEN_ANSWER'));
    native.branch(fork);
    const keep=native.appendMessage({role:'user',content:[{type:'text',text:'CURRENT_USER'},{type:'image',mimeType:'image/png',data:'PRIVATE_IMAGE'}],timestamp:Date.now()});
    native.appendCompaction('PRIVATE_COMPACTION_SUMMARY',keep,1000);
    native.appendMessage(assistant('CURRENT_ANSWER <script>alert(1)</script>'));
    native.appendMessage({role:'user',content:'INTERNAL_CONTINUATION',zelosContinuation:true,timestamp:Date.now()});
    await writeFile(path,[native.getHeader(),...native.getEntries()].map(entry=>JSON.stringify(entry)).join('\n')+'\n');
    const original=await readFile(path);
    await db.query("INSERT INTO tasks(id,owner_id,title,prompt,status,session_path) VALUES($1,$2,'Shared title','Original','completed',$3)",[id,owner,path]);
    await t.test('local service offers preview but never generates an unusable public link',async()=>{
      const list=ok(await api('GET',`/conversations/${id}/shares`));assert.equal(list.available,false);assert.equal(list.shares.length,0);
      assert.equal((await api('POST',`/conversations/${id}/shares`,{days:7,publish:true})).statusCode,400);
      const preview=ok(await api('GET',`/conversations/${id}/share-preview`));
      assert.deepEqual(preview.messages.map(message=>message.content),['EARLY_USER','EARLY_ANSWER','CURRENT_USER','CURRENT_ANSWER <script>alert(1)</script>']);
      assert.doesNotMatch(JSON.stringify(preview),/PRIVATE_|HIDDEN_|INTERNAL_|owner_id|session_path/);
      assert.deepEqual(await readFile(path),original);
    });
    await t.test('creation requires ownership, explicit publication and a settled session',async()=>{
      process.env.PUBLIC_APP_URL='https://zelos.example';
      for(const route of ['shares','share-preview'])assert.equal((await api('GET',`/conversations/${id}/${route}`,undefined,otherCookie)).statusCode,404);
      assert.equal((await api('POST',`/conversations/${id}/shares`,{days:7,publish:true},'')).statusCode,401);
      assert.equal((await api('POST',`/conversations/${id}/shares`,{days:7,publish:true},otherCookie)).statusCode,404);
      for(const payload of [{days:7},{days:365,publish:true}])assert.equal((await api('POST',`/conversations/${id}/shares`,payload)).statusCode,400);
      for(const status of ['queued','running','waiting']){
        await db.query('UPDATE tasks SET status=$2 WHERE id=$1',[id,status]);assert.equal((await api('POST',`/conversations/${id}/shares`,{days:7,publish:true})).statusCode,409);
      }
      await db.query("UPDATE tasks SET status='completed',agent_state=$2 WHERE id=$1",[id,JSON.stringify({contextOperation:{status:'running'}})]);
      assert.equal((await api('POST',`/conversations/${id}/shares`,{days:7,publish:true})).statusCode,409);
      await db.query("UPDATE tasks SET agent_state='{}' WHERE id=$1",[id]);
      share=ok(await api('POST',`/conversations/${id}/shares`,{days:7,publish:true}),201);token=share.url.split('/').at(-1);
      assert.match(share.url,/^https:\/\/zelos.example\/#\/share\/conversation\//);assert.equal(token.length,43);
      assert.equal(ok(await api('GET',`/conversations/${id}/shares`)).shares[0].url,share.url);
    });
    await t.test('public access is immutable and read-only, invalid tokens fail, revoke and expiry remove access',async()=>{
      const response=await api('GET',`/shared-conversations/${token}`,undefined,'');
      const snapshot=ok(response);assert.equal(snapshot.title,'Shared title');assert.equal(response.headers['cache-control'],'no-store');assert.equal(response.headers['referrer-policy'],'no-referrer');
      assert.doesNotMatch(response.body,/PRIVATE_|HIDDEN_|INTERNAL_|owner_id|session_path|token_hash/);
      await api('PATCH',`/tasks/${id}`,{title:'Renamed later'});
      assert.deepEqual(ok(await api('GET',`/shared-conversations/${token}`,undefined,'')),snapshot);
      assert.equal((await api('GET','/shared-conversations/invalid',undefined,'')).statusCode,404);
      assert.equal((await api('DELETE',`/conversation-shares/${share.id}`,undefined,otherCookie)).statusCode,404);
      ok(await api('DELETE',`/conversation-shares/${share.id}`));
      assert.equal((await api('GET',`/shared-conversations/${token}`,undefined,'')).statusCode,410);
      assert.deepEqual((await db.one('SELECT snapshot FROM conversation_shares WHERE id=$1',[share.id])).snapshot,{});
      const expired=ok(await api('POST',`/conversations/${id}/shares`,{days:1,publish:true}),201);
      await db.query("UPDATE conversation_shares SET expires=now()-interval '1 second' WHERE id=$1",[expired.id]);
      assert.equal((await api('GET',`/shared-conversations/${expired.url.split('/').at(-1)}`,undefined,'')).statusCode,410);
      share=ok(await api('POST',`/conversations/${id}/shares`,{days:7,publish:true}),201);
      ok(await api('DELETE',`/tasks/${id}`));
      assert.equal((await api('GET',`/shared-conversations/${share.url.split('/').at(-1)}`,undefined,'')).statusCode,404);
      assert.equal((await db.rows('SELECT id FROM conversation_shares WHERE task_id=$1',[id])).length,0);
    });
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});
