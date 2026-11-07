import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {databaseSchema} from '../dist/database.js';
import {A2AActivity} from '../dist/a2a-activity.js';

test('PostgreSQL engine: bounded feed discovery preserves bigint identities and late commits',async()=>{
  const db=new PGlite();
  try{
    await db.exec(databaseSchema);
    await db.exec("INSERT INTO users(id,email,name,password_hash) VALUES('owner','sql@test','Owner','hash'); INSERT INTO tasks(id,owner_id,title,prompt,status) VALUES('root','owner','Root','SQL','completed'); INSERT INTO a2a_credentials(id,owner_id,name,token_hash) VALUES('cred','owner','Service','hash'); INSERT INTO a2a_tasks(task_id,owner_id,credential_id,context_id,request) VALUES('root','owner','cred','context','{}')");
    // PostgreSQL operators, locking SELECTs and bigint casts execute on the real
    // engine here. Concurrent server transactions are a separate deployment check.
    const adapter={query:db.query.bind(db),rows:async(...args)=>(await db.query(...args)).rows,one:async(...args)=>(await db.query(...args)).rows[0],transaction:fn=>db.transaction(fn)};
    const service=new A2AActivity(adapter,{resolveTask:async()=>({apiKey:''})},{task:async()=>undefined},{decrypt:v=>v});
    await db.exec("INSERT INTO events(id,task_id,type,data) SELECT 9007199254740993+n,'root','tool_end','{\"id\":\"call\",\"name\":\"read\"}'::jsonb FROM generate_series(1,205) AS n");
    const first=await service.list('owner','root',undefined,'200');assert.equal(first.items.length,200);assert.equal(first.items[0].eventId,'9007199254740994');assert.equal(first.hasMore,true);
    const second=await service.list('owner','root',first.nextCursor,'200');assert.equal(second.items.length,5);assert.equal(second.hasMore,false);
    await db.exec("INSERT INTO events(id,task_id,type,data) VALUES(9007199254740993,'root','tool_end','{\"id\":\"late\",\"name\":\"read\"}')");
    const late=await service.list('owner','root',second.nextCursor);assert.equal(late.items[0].eventId,'9007199254740993');assert.equal(late.items[0].sequence,'206');
    assert.deepEqual((await service.list('owner','root',second.nextCursor)).items,late.items);
  }finally{await db.close();}
});
