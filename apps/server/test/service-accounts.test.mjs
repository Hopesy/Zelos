import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { mkdtemp,readFile,rm,stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,relative,resolve,isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ClientFactory,JsonRpcTransportFactory } from '@a2a-js/sdk/client';
import { SendMessageRequest,GetTaskRequest,TaskState } from '@a2a-js/sdk';

const exec=promisify(execFile),cli=fileURLToPath(new URL('../dist/service-accounts-cli.js',import.meta.url));
async function cleanup(root) {
  const inside=relative(resolve(tmpdir()),resolve(root));
  assert.ok(inside.startsWith('zelos-service-')&&!inside.startsWith('..')&&!isAbsolute(inside));
  await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});
}
test('operator CLI, HTTP account/model/file isolation, token rotation, restart and backup',{timeout:120000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-service-')),data=join(root,'data');
  const env={...process.env,DATA_DIR:data,ZELOS_HOME:join(root,'home'),DATABASE_URL:'',NODE_ENV:'test',
    ALLOW_REGISTRATION:'false',PI_OFFLINE:'1',AGENT_MODEL:'',AGENT_API_KEY:''};
  Object.assign(process.env,env);
  const run=async(...args)=>{
    const value=await exec(process.execPath,[cli,...args],{env,maxBuffer:1024*1024});
    assert.doesNotMatch(value.stdout,/zelos_a2a_|password|token_hash/);
    return JSON.parse(value.stdout);
  };
  let app,base;
  try {
    const secrets={};
    for(const name of ['xdterminal-service','xdtrace-service']) {
      const file=join(root,name+'.json'),result=await run('ensure',name,'--out',file);
      secrets[name]=JSON.parse(await readFile(file,'utf8'));
      assert.equal(result.result.createdNow,true);
      assert.equal(secrets[name].email,name+'@service.zelos.invalid');
      assert.match(secrets[name].credential.token,/^zelos_a2a_/);
      if(process.platform!=='win32')assert.equal((await stat(file)).mode&0o777,0o600);
      const repeat=await run('ensure',name,'--out',file);
      assert.equal(repeat.result.createdNow,false);
      assert.equal(repeat.result.owner_id,secrets[name].ownerId);
      assert.equal((await run('list',name)).result[0].credentials.length,1);
    }
    await assert.rejects(run('ensure','rollback-service','--out',join(root,'xdterminal-service.json')),/EEXIST/);
    await assert.rejects(run('ensure','internal-service','--out',join(data,'credentials.json')),/DATA_DIR/);
    assert.equal((await run('list')).result.length,2,'failed exports roll back new accounts');
    const a=secrets['xdterminal-service'],b=secrets['xdtrace-service'];
    const {createApp}=await import('../dist/app.js');
    const {Database}=await import('../dist/database.js');
    const {AgentService}=await import('../dist/agent.js');
    const {ServiceAccounts}=await import('../dist/service-accounts.js');
    const observed=[];
    const start=async()=>{
      app=await createApp(true);
      app.get(AgentService).run=async(task,signal,emit)=>{observed.push(task);await emit('assistant',{text:'fixture complete'});return {outcome:'completed'};};
      await app.listen(0,'127.0.0.1');base=await app.getUrl();process.env.A2A_PUBLIC_URL=base;
    };
    await start();
    const http=async(method,path,body,headers={})=>{
      const res=await fetch(base+path,{method,headers:{...(body===undefined?{}:{'content-type':'application/json'}),...headers},body:body===undefined?undefined:JSON.stringify(body)});
      return {status:res.status,data:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0]};
    };
    const auth=token=>async(url,init={})=>{const headers=new Headers(init.headers);headers.set('authorization','Bearer '+token);return fetch(url,{...init,headers});};
    const client=token=>new ClientFactory({transports:[new JsonRpcTransportFactory({fetchImpl:auth(token)})]}).createFromUrl(base);
    const login=async(account)=>{
      const response=await http('POST','/api/auth/login',{email:account.email,password:account.password});
      assert.equal(response.status,201,JSON.stringify(response.data));return response.cookie;
    };
    const cookies=[await login(a),await login(b)];
    for(const [i,cookie] of cookies.entries()){
      const response=await http('POST','/api/models',{provider:'openai-completions',baseUrl:'http://127.0.0.1:1/v1',model:'fixture-'+i,apiKey:'fixture-key-'+i},{cookie});
      assert.equal(response.status,201,JSON.stringify(response.data));
      assert.equal((await http('GET','/api/models',undefined,{cookie})).data.model,'fixture-'+i);
    }
    assert.equal((await http('POST','/api/auth/register',{email:'closed@test.example',password:'StrongPassword-2026'})).status,403);
    const accounts=new ServiceAccounts(app.get(Database));
    const concurrent=await Promise.all([accounts.ensure('xdterminal-service',async()=>assert.fail('existing account exports no secrets')),
      accounts.ensure('xdterminal-service',async()=>assert.fail('existing account exports no secrets'))]);
    assert.ok(concurrent.every(value=>!value.createdNow&&value.owner_id===a.ownerId));
    await assert.rejects(accounts.issue('xdterminal-service','failed-export',async()=>{throw Error('fixture disk error');}),/fixture disk error/);
    assert.equal((await accounts.list('xdterminal-service'))[0].credentials.length,1);
    await assert.rejects(accounts.ensure('export-failed',async()=>{throw Error('fixture disk error');}),/fixture disk error/);
    assert.equal(await app.get(Database).one("SELECT id FROM users WHERE email='export-failed@service.zelos.invalid'"),undefined);
    await app.get(Database).query('INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,$4)',[randomUUID(),'collision@service.zelos.invalid','Existing','unused']);
    await assert.rejects(accounts.ensure('collision',async()=>assert.fail('collision must preserve existing account')),/服务邮箱/);
    await assert.rejects(accounts.revoke('xdterminal-service',b.credential.id),/凭证不存在/);
    const ca=await client(a.credential.token),cb=await client(b.credential.token);
    const submit=async(c)=>c.sendMessage(SendMessageRequest.fromJSON({message:{messageId:randomUUID(),role:'ROLE_USER',parts:[{text:'account fixture'},{data:{type:'zelos.task.v1'}}]},configuration:{returnImmediately:true,historyLength:0}}));
    const [ta,tb]=await Promise.all([submit(ca),submit(cb)]);
    const get=(c,id)=>c.getTask(GetTaskRequest.fromJSON({id,historyLength:0}));
    for(const [c,task] of [[ca,ta],[cb,tb]]){
      let status;for(let i=0;i<200;i++){status=(await get(c,task.id)).status.state;if(status===TaskState.TASK_STATE_COMPLETED)break;await delay(25);}
      assert.equal(status,TaskState.TASK_STATE_COMPLETED);
    }
    assert.equal(observed.find(task=>task.id===ta.id).model,'fixture-0');
    assert.equal(observed.find(task=>task.id===tb.id).model,'fixture-1');
    await assert.rejects(get(ca,tb.id));await assert.rejects(get(cb,ta.id));
    const form=new FormData();form.append('file',new Blob(['service input']),'input.txt');
    const uploadResponse=await auth(a.credential.token)(base+'/api/a2a/files',{method:'POST',body:form});
    assert.equal(uploadResponse.status,201);const upload=await uploadResponse.json();
    assert.equal(await (await auth(a.credential.token)(upload.url)).text(),'service input');
    assert.equal((await auth(b.credential.token)(upload.url)).status,404);
    await app.close();app=null;
    const rotationFile=join(root,'rotated.json');
    await run('issue','xdterminal-service','--name','rotation-1','--out',rotationFile,'--permission','full');
    const rotated=JSON.parse(await readFile(rotationFile,'utf8'));
    assert.equal(rotated.password,undefined);
    assert.equal((await run('list','xdterminal-service')).result[0].credentials.length,2);
    await start();
    assert.equal((await get(await client(rotated.credential.token),ta.id)).id,ta.id);
    assert.equal((await get(await client(a.credential.token),ta.id)).id,ta.id);
    assert.equal((await http('GET','/api/models',undefined,{cookie:await login(a)})).data.model,'fixture-0');
    await app.close();app=null;
    await run('revoke','xdterminal-service','--credential',a.credential.id);
    await run('revoke','xdterminal-service','--credential',a.credential.id);
    await start();
    assert.equal((await get(await client(rotated.credential.token),ta.id)).id,ta.id);
    assert.equal((await http('POST','/api/a2a',{jsonrpc:'2.0',id:1,method:'GetTask',params:{id:ta.id}},{authorization:'Bearer '+a.credential.token,'A2A-Version':'1.0'})).status,401);
    await app.close();app=null;
    const {createBackup,inspectBackup,restoreBackup}=await import('../dist/backup.js');
    const archive=await createBackup(data,'','Service-backup-passphrase-2026'),bundle=await inspectBackup(archive,'Service-backup-passphrase-2026');
    assert.equal(bundle.rows.service_accounts.length,2);
    const restored=join(root,'restored');process.env.DATA_DIR=restored;
    await restoreBackup(archive,'Service-backup-passphrase-2026',restored,'');
    env.DATA_DIR=restored;
    assert.equal((await run('list','xdterminal-service')).result[0].owner_id,a.ownerId);
    assert.ok((await run('list','xdterminal-service')).result[0].credentials.every(c=>c.revoked));
    await run('issue','xdterminal-service','--name','restored','--out',join(root,'restored-token.json'));
    assert.equal((await run('list','xdterminal-service')).result[0].credentials.filter(c=>!c.revoked).length,1);
  }finally{await app?.close();await cleanup(root);}
});

test('CLI help and invalid invocations avoid implicit runtime initialization',async()=>{
  const env={...process.env};delete env.DATA_DIR;
  assert.match((await exec(process.execPath,[cli,'--help'],{env})).stdout,/离线服务账号管理/);
  await assert.rejects(exec(process.execPath,[cli,'list'],{env}),/绝对路径 DATA_DIR/);
  await assert.rejects(exec(process.execPath,[cli,'list','--permission','full'],{env}),/参数不匹配/);
});
