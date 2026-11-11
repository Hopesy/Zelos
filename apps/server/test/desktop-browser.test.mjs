import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {browserElectron} from './helpers/browser-electron.mjs';
import {LocalExecutor} from '../dist/executor/local.js';
import {browserArguments,browserPermission} from '../dist/browser-tools.js';
import {permissionScope} from '../dist/tool-permissions.js';

test('browser schemas and permissions separate observation, interaction, script and files',()=>{
  assert.equal(browserPermission({action:'observe'}),'observe');assert.equal(browserPermission({action:'evaluate'}),'script');
  assert.notEqual(permissionScope('browser',{action:'observe'}),permissionScope('browser',{action:'click'}));
  assert.notEqual(permissionScope('browser',{action:'click'}),permissionScope('browser',{action:'upload'}));
  assert.notEqual(permissionScope('browser',{action:'open',profile:'a'}),permissionScope('browser',{action:'open',profile:'b'}));
  for(const value of [{action:'fill',text:'x'},{action:'evaluate'},{action:'navigate',url:'https://example.test',taskId:randomUUID()},{action:'scroll',observation:randomUUID(),delta:9000}])assert.equal(browserArguments.safeParse(value).success,false);
});

test('real Electron pages preserve tasks, leases, observations and durable executor downloads',{timeout:120000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'zelos-browser-')),root=join(dir,'workspace');await mkdir(root);
  const artifacts=process.env.ZELOS_TEST_ARTIFACTS||dir;await mkdir(artifacts,{recursive:true});
  const server=createServer((req,res)=>{
    if(req.url==='/download'){res.writeHead(200,{'Content-Disposition':'attachment; filename="proof.txt"','Content-Type':'text/plain'});res.end('browser-delivery-proof');return;}
    res.writeHead(200,{'Content-Type':'text/html'});res.end(`<!doctype html><title>Browser proof</title><style>body{font:20px Arial;padding:30px}input,button{font:inherit;padding:12px}</style><h1>Task browser</h1><label>Name <input id="name"></label><button id="submit" onclick="document.querySelector('#result').textContent=document.querySelector('#name').value">Submit</button><p id="result"></p><input type="file" id="file" aria-label="Attachment"><a href="/download">Download proof</a><script>window.inputEvents=0;document.querySelector('#name').addEventListener('input',()=>window.inputEvents++);</script>`);
  });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`,scope={origin:'http://zelos.test',ownerId:randomUUID(),taskId:randomUUID(),workspaceId:randomUUID()};
  const browser=await browserElectron(join(dir,'profile'));
  const execute=(args,signal)=>browser.call('execute',scope,args,signal);
  const inspect=(pageId,expression)=>browser.call('inspect',scope,{pageId,expression});
  let page;
  try{
    await t.test('AX observation, native controlled input and click work in background',async()=>{
      page=(await execute({action:'open',url:origin})).page;
      const observed=await execute({action:'observe',pageId:page.pageId});assert.match(observed.tree,/textbox "Name/);assert.ok(observed.observation);
      const target=observed.tree.match(/(e\d+) textbox "Name/)[1];
      await execute({action:'fill',pageId:page.pageId,observation:observed.observation,target,text:'Preserved value'});
      assert.equal((await inspect(page.pageId,'document.querySelector("#name").value')).value,'Preserved value');
      assert.equal((await inspect(page.pageId,'window.inputEvents')).value,1);
      const next=await execute({action:'observe',pageId:page.pageId});
      await execute({action:'click',pageId:page.pageId,observation:next.observation,target:next.tree.match(/(e\d+) button "Submit/)[1]});
      assert.equal((await inspect(page.pageId,'document.querySelector("#result").textContent')).value,'Preserved value');
    });
    await t.test('showing another tab preserves connected target and renderer reload preserves DOM',async()=>{
      t.diagnostic('opening second page');
      const another=(await execute({action:'open',url:origin})).page;
      t.diagnostic('displaying retained page');
      await browser.call('display',scope,{pageId:page.pageId,bounds:{x:400,y:120,width:700,height:650},token:'first'});
      assert.equal((await execute({action:'observe'})).page.pageId,another.pageId);
      t.diagnostic('checking display token');
      await browser.call('hide',scope,{pageId:page.pageId,token:'stale'});assert.equal((await inspect(page.pageId,'1')).shown,true);
      await browser.call('reload',scope);assert.equal((await inspect(page.pageId,'document.querySelector("#name").value')).value,'Preserved value');
      t.diagnostic('capturing retained page');
      const shot=await execute({action:'screenshot',pageId:page.pageId});assert.ok(Buffer.from(shot.image,'base64').length>1000);
      await execute({action:'close',pageId:another.pageId});
    });
    await t.test('task and profile isolation, page quotas and explicit cleanup',async()=>{
      const other={...scope,taskId:randomUUID()};await assert.rejects(browser.call('execute',other,{action:'observe',pageId:page.pageId}),/此任务/);
      await inspect(page.pageId,'localStorage.setItem("profile-proof","one")');
      const isolated=(await execute({action:'open',profile:'isolated',url:origin})).page;
      assert.equal((await inspect(isolated.pageId,'localStorage.getItem("profile-proof")')).value,null);
      const foreign={...scope,ownerId:randomUUID()},foreignPage=(await browser.call('execute',foreign,{action:'open',url:origin})).page;
      assert.equal((await browser.call('inspect',foreign,{pageId:foreignPage.pageId,expression:'localStorage.getItem("profile-proof")'})).value,null);
      await browser.call('clear',foreign);
      const many=await Promise.allSettled(Array.from({length:8},()=>execute({action:'open'})));assert.equal(many.filter(x=>x.status==='fulfilled').length,4);
      assert.equal((await execute({action:'list'})).pages.length,6);
      for(const item of (await execute({action:'list'})).pages)if(item.pageId!==page.pageId)await execute({action:'close',pageId:item.pageId});
    });
    await t.test('human lease blocks agent actions and release invalidates observations',async()=>{
      const observed=await execute({action:'observe',pageId:page.pageId});
      const lease=await browser.call('takeover',scope,{pageId:page.pageId,version:observed.page.version});
      await assert.rejects(execute({action:'observe',pageId:page.pageId}),/接管/);
      await assert.rejects(browser.call('release',scope,{pageId:page.pageId,lease:'wrong'}),/接管已转移/);
      await browser.call('release',scope,{pageId:page.pageId,lease:lease.lease});
      await assert.rejects(execute({action:'fill',pageId:page.pageId,observation:observed.observation,target:'e1',text:'stale'}),/重新 observe/);
      const current=await execute({action:'observe',pageId:page.pageId});await inspect(page.pageId,'document.body.append(document.createElement("p"))');
      await assert.rejects(execute({action:'click',pageId:page.pageId,observation:current.observation,target:'e1'}),/重新 observe/);
    });
    await t.test('cancellation detaches CDP and requires observation before continuing',async()=>{
      const observation=await execute({action:'observe',pageId:page.pageId}),controller=new AbortController();
      const pending=execute({action:'evaluate',pageId:page.pageId,observation:observation.observation,expression:'new Promise(()=>{})'},controller.signal);
      const timer=setTimeout(()=>controller.abort(),200);try{await assert.rejects(pending,/中断/);}finally{clearTimeout(timer);}
      assert.ok((await execute({action:'observe',pageId:page.pageId})).observation);
    });
    await t.test('download crosses LocalExecutor once, snapshots output and replays its receipt',async()=>{
      const grant={id:scope.workspaceId,root,name:'browser'},executor=new LocalExecutor(join(dir,'state'),[grant],async call=>call.authorized===true,{browser:(request,signal)=>browser.call('execute',{...scope,...request},request.args,signal)});
      try{
        const observed=await execute({action:'observe',pageId:page.pageId});
        await execute({action:'click',pageId:page.pageId,observation:observed.observation,target:observed.tree.match(/(e\d+) link "Download proof/)[1]});
        let download,downloads;const deadline=Date.now()+12000;
        do{downloads=(await execute({action:'downloads',pageId:page.pageId})).downloads;download=downloads.find(item=>item.status==='completed');
          const failed=downloads.find(item=>!['progressing','completed'].includes(item.status));assert.equal(failed,undefined,JSON.stringify(downloads));
          if(download)break;await delay(30);
        }while(Date.now()<deadline);
        assert.ok(download,JSON.stringify(downloads));
        const call={version:2,id:randomUUID(),taskId:scope.taskId,runId:'browser-run',workspaceId:scope.workspaceId,tool:'browser',args:{action:'save_download',pageId:page.pageId,downloadId:download.id},authorized:true,deadline:null};
        const first=await executor.execute(call);assert.equal(first.status,'completed',first.error?.message);
        assert.equal(await readFile(join(root,first.result.localFile.path),'utf8'),'browser-delivery-proof');
        assert.deepEqual((await executor.execute(call)).result,first.result);
        const upload=join(root,'upload.txt');await writeFile(upload,'upload-proof');
        const snapshot=await execute({action:'observe',pageId:page.pageId});
        const uploaded=await executor.execute({...call,id:randomUUID(),args:{action:'upload',pageId:page.pageId,path:'upload.txt',observation:snapshot.observation,target:snapshot.tree.match(/(e\d+) button "Attachment/)[1]}});
        assert.equal(uploaded.status,'completed',uploaded.error?.message);
        assert.equal((await inspect(page.pageId,'document.querySelector("#file").files[0].name')).value,'upload.txt');
      }finally{await executor.close();}
    });
    await t.test('protocol guards, memory diagnostics and owner cleanup',async()=>{
      await assert.rejects(execute({action:'navigate',pageId:page.pageId,url:'file:///C:/Windows/win.ini'}),/HTTP/);
      const metrics=await browser.call('metrics',scope);assert.equal(metrics.pages.length,1);assert.ok(metrics.processes.some(item=>item.type==='Tab'));
      await writeFile(join(artifacts,'browser-native-metrics.json'),JSON.stringify(metrics,null,2));
      await browser.call('clear',scope);assert.equal((await execute({action:'list'})).pages.length,0);
    });
    await t.test('embedded service port changes preserve the logical account browser profile',async()=>{
      await browser.call('profile-namespace',scope,{value:'embedded-fixture-home'});
      const first={...scope,origin:'http://127.0.0.1:41001'},second={...scope,origin:'http://127.0.0.1:41002'};
      const a=(await browser.call('execute',first,{action:'open',url:origin})).page;
      await browser.call('inspect',first,{pageId:a.pageId,expression:'localStorage.setItem("embedded-profile","persisted")'});
      const b=(await browser.call('execute',second,{action:'open',url:origin})).page;
      assert.equal((await browser.call('inspect',second,{pageId:b.pageId,expression:'localStorage.getItem("embedded-profile")'})).value,'persisted');
      await browser.call('clear',scope);
    });
    await t.test('repeated four-page runs release pages and CDP targets after every cycle',async()=>{
      const samples=[];
      for(let cycle=0;cycle<8;cycle++){
        const pages=[];
        for(let index=0;index<4;index++)pages.push((await execute({action:'open',url:origin})).page);
        for(const current of pages){const observed=await execute({action:'observe',pageId:current.pageId});assert.ok(observed.observation);}
        await browser.call('clear',scope);
        assert.equal((await execute({action:'list'})).pages.length,0);
        const metrics=await browser.call('metrics',scope);assert.equal(metrics.pages.length,0);samples.push({cycle,metrics});
      }
      await writeFile(join(artifacts,'browser-lifecycle-cycles.json'),JSON.stringify(samples,null,2));
    });
  }finally{await browser.stop();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
});
