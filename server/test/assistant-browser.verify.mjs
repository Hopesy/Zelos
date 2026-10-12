import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
test('isolated browser: real Chromium, network broker, takeover, profiles and files',{timeout:150000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-browser-'));
  Object.assign(process.env,{DATA_DIR:root,DATABASE_URL:'',NODE_ENV:'test',ZELOS_TEST_ALLOW_LOOPBACK:'true',SANDBOX_IMAGE:process.env.VERIFY_BROWSER_IMAGE||process.env.SANDBOX_IMAGE||'zelos-runtime:0.1.0'});
  let writes=0,lastCookie='';
  const web=createServer((req,res)=>{
    if(req.url==='/write'){writes++;res.end('Saved');return;}
    if(req.url==='/download'){res.setHeader('Content-Disposition','attachment; filename="evidence.txt"');res.end('download evidence');return;}
    if(req.url==='/authorize'){res.setHeader('Set-Cookie',['browser_login=fixture; HttpOnly; SameSite=Lax; Path=/; Max-Age=3600','browser_setting=one; Path=/; Max-Age=3600']);res.writeHead(302,{Location:'/'});res.end();return;}
    if(req.url==='/login'){res.setHeader('content-type','text/html');res.end('<title>Sign in</title><input type="password"><button onclick="localStorage.setItem(\'signed-in\',\'yes\');location.href=\'/authorize\'">Continue</button>');return;}
    lastCookie=req.headers.cookie||'';
    res.setHeader('content-type','text/html');res.end('<title>Browser fixture</title><h1>Browser evidence</h1><button onclick="fetch(\'/write\',{method:\'POST\'}).then(()=>this.textContent=\'Saved\')">Save</button><a href="/download">Download</a><p id="status"></p><script>document.querySelector(\'#status\').textContent=localStorage.getItem(\'signed-in\')||\'guest\'</script>');
  });await new Promise(r=>web.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${web.address().port}`;
  const {Config}=await import('../dist/config.js'),{Database}=await import('../dist/database.js'),{AssistantStore}=await import('../dist/assistant-store.js');
  const {AssistantBrowser}=await import('../dist/assistant-browser.js'),{WorkspacesService}=await import('../dist/workspaces.js'),{SandboxService}=await import('../dist/sandbox.js');
  const config=new Config(),db=new Database(config);await db.onModuleInit();
  const owner=randomUUID();await db.query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Browser','unused')",[owner,owner+'@fixture.test']);
  const store=new AssistantStore(db,{resolve:async()=>({model:'fixture'})}),a=await store.initialize(owner);
  await db.query("UPDATE tasks SET status='running',permission_mode='full' WHERE id=$1",[a.main_task_id]);const main=await db.one('SELECT * FROM tasks WHERE id=$1',[a.main_task_id]);
  const child=await store.startTask(main,'child',{title:'Browse',prompt:'Browse'});await db.query("UPDATE tasks SET status='running' WHERE id=$1",[child.id]);const task=await db.one('SELECT * FROM tasks WHERE id=$1',[child.id]);
  const saved=[],files={put:async(owner,name,body,options)=>{saved.push({owner,name,body:body.toString(),options});return{id:randomUUID(),name};}};
  const workspaces=new WorkspacesService(config,new SandboxService(),db),auth={onRevoked:()=>()=>{}};
  let browser=new AssistantBrowser(db,config,workspaces,files,auth),observation;
  try{
    await t.test('model actions need a current observation and all network is brokered',async()=>{
      await assert.rejects(browser.act(owner,{action:'navigate',url},undefined,task),/先重新观察/);
      observation=await browser.act(owner,{action:'observe'},undefined,task);
      observation=await browser.act(owner,{action:'navigate',url,observation:observation.observation},undefined,task);
      assert.match(observation.text,/Browser evidence/);assert.ok(observation.nodes.some(n=>n.name==='Save'));assert.equal(observation.image,undefined);
      const previous=observation.observation;
      observation=await browser.act(owner,{action:'click',target:observation.nodes.find(n=>n.name==='Save').id,observation:previous},undefined,task);
      await delay(300);assert.equal(writes,1);
      await assert.rejects(browser.act(owner,{action:'click',target:'1',observation:previous},undefined,task),/先重新观察/);
    });
    await t.test('human takeover excludes other windows and the agent until explicit hand-back',async()=>{
      const current=await browser.state(owner),lease=await browser.takeover(owner,current.version);
      await assert.rejects(browser.takeover(owner,current.version),/已变化/);
      await assert.rejects(browser.act(owner,{action:'observe'},undefined,task),/用户接管/);
      await assert.rejects(browser.act(owner,{action:'click',x:10,y:10},randomUUID()),/请先接管/);
      const human=await browser.act(owner,{action:'navigate',url:url+'/login'},lease.lease);
      assert.ok(human.image.length>1000);
      await browser.act(owner,{action:'click',x:50,y:16},lease.lease);
      await browser.act(owner,{action:'type',text:'private-password'},lease.lease);
      await browser.act(owner,{action:'key',key:'Tab'},lease.lease);
      await browser.act(owner,{action:'key',key:'Enter'},lease.lease);
      await delay(300);await browser.release(owner,lease.lease);
      await assert.rejects(browser.act(owner,{action:'click',target:'1',observation:observation.observation},undefined,task),/先重新观察/);
      observation=await browser.act(owner,{action:'observe'},undefined,task);assert.match(observation.text,/yes/);assert.ok(!JSON.stringify(observation).includes('private-password'));
      assert.match(lastCookie,/browser_login=fixture/);assert.match(lastCookie,/browser_setting=one/);
    });
    await t.test('model login observation requires human input without a screenshot or field values',async()=>{
      const result=await browser.act(owner,{action:'navigate',url:url+'/login',observation:observation.observation},undefined,task);
      assert.equal(result.needsHuman,true);assert.equal(result.image,undefined);assert.equal((await browser.state(owner)).mode,'human');
      const lease=await browser.takeover(owner,(await browser.state(owner)).version);await browser.act(owner,{action:'navigate',url},lease.lease);await browser.release(owner,lease.lease);
      observation=await browser.act(owner,{action:'observe'},undefined,task);
    });
    await t.test('download integrates with task artifacts and the profile survives service restart',async()=>{
      observation=await browser.act(owner,{action:'click',target:observation.nodes.find(n=>n.name==='Download').id,observation:observation.observation},undefined,task);
      for(let i=0;i<20&&!observation.downloads.length;i++){await delay(100);observation=await browser.act(owner,{action:'observe'},undefined,task);}
      assert.equal(observation.downloads.length,1);
      const result=await browser.act(owner,{action:'download',downloadId:observation.downloads[0].id,observation:observation.observation},undefined,task);
      assert.ok(result.fileId);assert.equal(saved[0].body,'download evidence');assert.equal(saved[0].options.taskId,task.id);
      await browser.onModuleDestroy();browser=new AssistantBrowser(db,config,workspaces,files,auth);
      const lease=await browser.takeover(owner,(await browser.state(owner)).version);await browser.act(owner,{action:'navigate',url},lease.lease);await browser.release(owner,lease.lease);
      observation=await browser.act(owner,{action:'observe'},undefined,task);assert.match(observation.text,/yes/);assert.equal(observation.downloads.length,1);
      const screenshot=await browser.act(owner,{action:'screenshot',observation:observation.observation},undefined,task);assert.ok(screenshot.image.length>1000);observation=screenshot;
    });
    await t.test('a forcibly killed Chromium container can reopen the same profile and cookies',async()=>{
      const runtime=browser.runtimes.get(a.id);assert.ok(runtime);
      await promisify(execFile)('docker',['kill','--signal=KILL',runtime.name],{windowsHide:true});
      for(let i=0;i<80&&(await browser.state(owner)).running;i++)await delay(50);
      assert.equal((await browser.state(owner)).running,false);
      observation=await browser.act(owner,{action:'observe'},undefined,task);
      observation=await browser.act(owner,{action:'navigate',url,observation:observation.observation},undefined,task);
      assert.match(observation.text,/yes/);assert.match(lastCookie,/browser_login=fixture/);
    });
    await t.test('cloud shell cannot read the browser profile; metadata and private networks are rejected',async()=>{
      const {publicAddress,remoteUrl}=await import('../dist/http.js');assert.equal(publicAddress('169.254.169.254'),false);assert.equal(publicAddress('10.0.0.1'),false);assert.equal(publicAddress('::ffff:127.0.0.1'),false);
      await assert.rejects(browser.act(owner,{action:'navigate',url:'file:///profile/Default/Cookies',observation:observation.observation},undefined,task));
      process.env.ZELOS_TEST_ALLOW_LOOPBACK='false';assert.throws(()=>remoteUrl('http://localhost:3000'));
      const result=await workspaces.run(task,{kind:'code',language:'shell',code:'test ! -e /profile && test ! -e /downloads && test ! -e /app/data/browser-profiles'});assert.equal(result.result.exitCode,0);
      await workspaces.stopTask(task);
    });
    await t.test('revoking the service prevents old cookies from being remounted on new authorization',async()=>{
      process.env.ZELOS_TEST_ALLOW_LOOPBACK='true';
      const {revokeAssistantAuthorization}=await import('../dist/assistant-authorization.js');await db.transaction(tx=>revokeAssistantAuthorization(tx,owner));await browser.revoke(owner);
      const lease=await browser.takeover(owner,(await browser.state(owner)).version);await browser.act(owner,{action:'navigate',url},lease.lease);
      assert.ok(!lastCookie.includes('browser_login'));
    });
  }finally{await browser.onModuleDestroy();await workspaces.onApplicationShutdown();await db.onApplicationShutdown();web.closeAllConnections();await new Promise(r=>web.close(r));const path=relative(resolve(tmpdir()),root);assert.ok(path.startsWith('zelos-browser-')&&!isAbsolute(path)&&!path.startsWith('..'));await rm(root,{recursive:true,force:true});}
});
