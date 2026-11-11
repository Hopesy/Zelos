import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rename,rmdir,unlink} from 'node:fs/promises';
import fs from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {EventEmitter} from 'node:events';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createRequire,syncBuiltinESMExports} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {BrowserStorage} from '../dist/storage-browser.mjs';
import {listExecutionStorage} from '../dist/storage-execution.mjs';
import {browserElectron} from './helpers/browser-electron.mjs';
const {BrowserHost}=createRequire(import.meta.url)('../../desktop/main/browser-host.cjs');

async function fixture(){
 assert.ok(process.env.ZELOS_TEST_TEMP);const home=await mkdtemp(join(process.env.ZELOS_TEST_TEMP,'bd-'));
 await mkdir(join(home,'state'));await writeFile(join(home,'state','layout.json'),JSON.stringify({version:3,scope:'local'}));
 await writeFile(join(home,'settings.json'),JSON.stringify({storage:{cleanup:{enabled:false},budget:{limits:{taskMiB:1}}}}));
 const scope={origin:'http://browser.fixture',ownerId:randomUUID(),workspaceId:randomUUID(),taskId:randomUUID()},storage=new BrowserStorage(home);
 return {home,scope,storage,records:()=>listExecutionStorage(home,{kind:'browser-download'})};
}
test('concurrent declared downloads reserve independently and retained files stay charged until cleanup',async()=>{
 const f=await fixture(),page=await f.storage.prepare(f.scope,'a'.repeat(64));
 try{
  const ids=[randomUUID(),randomUUID()],results=await Promise.allSettled(ids.map(id=>page.admit(id,700000,()=>{})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.find(r=>r.status==='rejected').reason.code,'STORAGE_BUDGET_EXCEEDED');
  const rejected=ids[results.findIndex(r=>r.status==='rejected')];
  // Chromium may finish an initial chunk even while admission is pending.
  await writeFile(join(page.directory,rejected,'payload.crdownload'),'initial bytes');
  await page.discard(rejected);assert.ok(!(await readdir(page.directory)).includes(rejected));
  const index=results.findIndex(r=>r.status==='fulfilled'),guard=results[index].value;await writeFile(guard.path,Buffer.alloc(700000,7));await guard.complete();
  assert.equal((await page.read(ids[index])).length,700000);assert.equal((await f.records()).length,1);
  await assert.rejects(page.admit(randomUUID(),400000,()=>{}),{code:'STORAGE_BUDGET_EXCEEDED'});
 }finally{await page.finish(async()=>{});}
 assert.equal((await f.records()).length,0);
 const next=await f.storage.prepare(f.scope,'a'.repeat(64));try{await next.admit(randomUUID(),900000,()=>{});}finally{await next.finish(async()=>{});}
});

test('strong-kill recovery reclaims completed and partial downloads after Windows producer proof, preserving other profiles',{skip:process.platform!=='win32',timeout:45000},async t=>{
 const f=await fixture();await writeFile(join(f.home,'settings.json'),JSON.stringify({storage:{cleanup:{enabled:false},budget:{limits:{taskMiB:4}}}}));
 const server=createServer((req,res)=>{
  if(req.url==='/small'){res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="small.bin"','Content-Length':20000});res.end(Buffer.alloc(20000,7));return;}
  if(req.url==='/slow'){res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="slow.bin"'});const timer=setInterval(()=>res.write(Buffer.alloc(4096,5)),80);res.on('close',()=>clearInterval(timer));return;}
  res.end('<title>Crash recovery</title><a href="/small">Small</a><a href="/slow">Slow</a>');
 });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close();});
 const url='http://127.0.0.1:'+server.address().port;let browser,orphan,foreign;
 const waitFor=async fn=>{for(let i=0;i<100;i++){const value=await fn();if(value)return value;await delay(40);}throw Error('Expected browser state was not reached');};
 try{
  browser=await browserElectron(f.home);const page=(await browser.call('execute',f.scope,{action:'open',url})).page;
  const click=async name=>{const view=await browser.call('execute',f.scope,{action:'observe',pageId:page.pageId});const target=view.tree.match(new RegExp('(e\\d+) link "'+name))[1];await browser.call('execute',f.scope,{action:'click',pageId:page.pageId,observation:view.observation,target});};
  await browser.call('inspect',f.scope,{pageId:page.pageId,expression:'localStorage.setItem("crash-login","saved");document.cookie="crash=saved; Max-Age=3600"'});await browser.call('profile-flush',f.scope);
  await click('Small');await waitFor(async()=>{const list=(await browser.call('execute',f.scope,{action:'downloads',pageId:page.pageId})).downloads;return list[0]?.status==='completed';});
  await click('Slow');await waitFor(async()=>{const list=(await browser.call('execute',f.scope,{action:'downloads',pageId:page.pageId})).downloads;return list[1]?.bytes>0;});
  const before=await f.records();assert.equal(before.length,2);
  await assert.rejects(f.storage.recover(),{code:'STORAGE_OPERATION_BUSY'});assert.equal((await f.records()).length,2);
  await browser.kill();
  const directory=before[0].external.context.directory,saved=directory+'.saved';await rename(directory,saved);await mkdir(directory);await writeFile(join(directory,'sentinel'),'other data');
  await assert.rejects(f.storage.recover(),{code:'STORAGE_ROOT_CHANGED'});assert.equal(await readFile(join(directory,'sentinel'),'utf8'),'other data');
  await unlink(join(directory,'sentinel'));await rmdir(directory);await rename(saved,directory);
  // A real remaining Chromium executable with the exact old user-data path
  // exercises recovery's handle-based termination. A different profile survives.
  const executable=createRequire(new URL('../../desktop/package.json',import.meta.url))('electron');
  const launch=async root=>{const child=spawn(executable,['-e','process.send({ready:true});setInterval(()=>{},1000)','--','--user-data-dir='+root],{env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true,stdio:['ignore','ignore','pipe','ipc']});await once(child,'message');return child;};
  orphan=await launch(f.home);foreign=await launch(f.home+'-foreign');const orphanExit=once(orphan,'exit');
  browser=await browserElectron(f.home);await orphanExit;assert.equal(foreign.exitCode,null);assert.equal((await f.records()).length,0);
  const after=(await browser.call('execute',f.scope,{action:'open',url})).page;
  const login=await browser.call('inspect',f.scope,{pageId:after.pageId,expression:'[localStorage.getItem("crash-login"),document.cookie]'});assert.equal(login.value[0],'saved');assert.match(login.value[1],/crash=saved/);
  for(const record of before)await assert.rejects(readdir(record.external.path),{code:'ENOENT'});
  await browser.call('execute',f.scope,{action:'close',pageId:after.pageId});
 }finally{await browser?.stop();for(const child of [orphan,foreign])if(child?.exitCode===null){const ended=once(child,'exit');child.kill();await ended;}}
});

test('full profile budget covers IndexedDB, CacheStorage and workers, is shared across tasks and retains login on restart',{skip:process.platform!=='win32',timeout:45000},async t=>{
 const f=await fixture();const settings=limit=>JSON.stringify({storage:{cleanup:{enabled:false},budget:{limits:{browserProfileMiB:limit}}}});await writeFile(join(f.home,'settings.json'),settings(2));
 const server=createServer((req,res)=>{
  if(req.url==='/worker.js'){res.setHeader('Content-Type','application/javascript');res.end('self.addEventListener("install",e=>self.skipWaiting());self.addEventListener("activate",e=>e.waitUntil(clients.claim()));');return;}
  res.setHeader('Content-Type','text/html');res.end('<title>Profile budget</title><h1>Persistent browser data</h1>');
 });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close();});const url='http://127.0.0.1:'+server.address().port;let browser;
 try{
  browser=await browserElectron(f.home);const first=(await browser.call('execute',f.scope,{action:'open',url})).page;
  await browser.call('inspect',f.scope,{pageId:first.pageId,expression:`(async()=>{
   localStorage.setItem('profile-login','retained');document.cookie='profile=retained; Max-Age=3600';
   await navigator.serviceWorker.register('/worker.js');await navigator.serviceWorker.ready;
   await new Promise((resolve,reject)=>{const r=indexedDB.open('proof',1);r.onupgradeneeded=()=>r.result.createObjectStore('items');r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction('items','readwrite');tx.objectStore('items').put('retained','key');tx.oncomplete=()=>{db.close();resolve();};};});
   const cache=await caches.open('proof');await cache.put('/retained',new Response('retained'));return true;
  })()`});
  const other={...f.scope,taskId:randomUUID(),workspaceId:randomUUID()};const second=(await browser.call('execute',other,{action:'open',url})).page;
  let profiles=await listExecutionStorage(f.home,{kind:'browser-profile'});assert.equal(profiles.length,1);assert.deepEqual(profiles[0].scope,{ownerId:f.scope.ownerId});
  await browser.call('execute',f.scope,{action:'close',pageId:first.pageId});assert.equal((await browser.call('execute',other,{action:'list'})).pages.length,1);
  await browser.call('profile-flush',other);
  // Use actual web storage APIs, with incompressible bytes. The profile sampler
  // must stop every page sharing that profile and retain the persistent files.
  await browser.call('inspect',other,{pageId:second.pageId,expression:`(async()=>{const bytes=new Uint8Array(3*1024*1024);for(let i=0;i<bytes.length;i+=65536)crypto.getRandomValues(bytes.subarray(i,i+65536));const cache=await caches.open('budget-growth');await cache.put('/large',new Response(bytes));return true;})()`});
  for(let i=0;i<100&&(await browser.call('execute',other,{action:'list'})).pages.length;i++)await delay(50);
  assert.equal((await browser.call('execute',other,{action:'list'})).pages.length,0);
  for(let i=0;i<100&&!browser.events.some(event=>event.closed&&event.page?.pageId===second.pageId);i++)await delay(50);
  assert.ok(browser.events.some(event=>event.closed&&event.page?.pageId===second.pageId),'profile shutdown must publish its confirmed close');
  const stats=await browser.call('profile-stats',other);assert.equal(stats[0].failure,'STORAGE_BUDGET_EXCEEDED');assert.equal(stats[0].workers,0);
  await assert.rejects(browser.call('execute',other,{action:'open',url}),{code:'STORAGE_BUDGET_EXCEEDED'});
  await browser.stop();await writeFile(join(f.home,'settings.json'),settings(8));browser=await browserElectron(f.home);
  const restored=(await browser.call('execute',f.scope,{action:'open',url})).page;
  const values=await browser.call('inspect',f.scope,{pageId:restored.pageId,expression:`(async()=>[localStorage.getItem('profile-login'),document.cookie,await (await (await caches.open('proof')).match('/retained')).text(),await new Promise((resolve,reject)=>{const r=indexedDB.open('proof');r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,q=db.transaction('items').objectStore('items').get('key');q.onsuccess=()=>{resolve(q.result);db.close();};};})])()`});
  assert.equal(values.value[0],'retained');assert.match(values.value[1],/profile=retained/);assert.equal(values.value[2],'retained');assert.equal(values.value[3],'retained');
  await browser.call('execute',f.scope,{action:'close',pageId:restored.pageId});
 }finally{await browser?.stop();}
});

test('completed downloads verify declared size and retain the confirmed file identity',async()=>{
 const f=await fixture(),page=await f.storage.prepare(f.scope,'b'.repeat(64));
 try{
  const short=await page.admit(randomUUID(),20,()=>{});await writeFile(short.path,'short');await assert.rejects(short.complete(),{code:'STORAGE_WRITE_LIMIT'});
  const id=randomUUID();await mkdir(join(page.directory,id));await writeFile(join(page.directory,id,'payload'),'original');
  const guard=await page.admit(id,8,()=>{});await guard.complete();
  await rename(guard.path,guard.path+'.saved');await writeFile(guard.path,'replaced');await unlink(guard.path+'.saved');await assert.rejects(page.read(id),{code:'STORAGE_ROOT_CHANGED'});
 }finally{await page.finish(async()=>{});}
 assert.equal((await f.records()).length,0);
});

test('profile file-count and shared account budgets include all retained profile contents',async()=>{
 const f=await fixture();await writeFile(join(f.home,'settings.json'),JSON.stringify({storage:{budget:{limits:{browserProfileFiles:2}}}}));
 let violation;const guard=await f.storage.prepareProfile(f.scope,'c'.repeat(64),error=>{violation=error;});
 try{for(const name of ['a','b','c'])await writeFile(join(guard.path,name),'data');await assert.rejects(guard.check(),{code:'STORAGE_BUDGET_EXCEEDED'});await delay(0);assert.equal(violation.code,'STORAGE_BUDGET_EXCEEDED');}finally{await f.storage.dispose();}
 const account=await fixture();await writeFile(join(account.home,'settings.json'),JSON.stringify({storage:{budget:{limits:{accountMiB:1}}}}));
 for(const profile of ['d'.repeat(64),'e'.repeat(64)]){const path=account.storage.profilePath(profile);await mkdir(path,{recursive:true});await writeFile(join(path,'retained'),Buffer.alloc(600000));}
 try{await account.storage.prepareProfile(account.scope,'d'.repeat(64),()=>{});await assert.rejects(account.storage.prepareProfile(account.scope,'e'.repeat(64),()=>{}),{code:'STORAGE_BUDGET_EXCEEDED'});}finally{await account.storage.dispose();}
});

test('clear and dispose wait for pending profile creation and dispose detaches late listeners',async()=>{
 for(const method of ['clear','dispose']){
  const f=await fixture(),session=new EventEmitter();let unblock,entered;
  const enteredCache=new Promise(resolve=>entered=resolve),cache=new Promise(resolve=>unblock=resolve);
  session.clearCache=async()=>{entered();await cache;};session.clearCodeCaches=async()=>{};
  session.setPermissionRequestHandler=session.setPermissionCheckHandler=()=>{};session.webRequest={onBeforeRequest:()=>{}};
  const host=new BrowserHost({session:{fromPartition:()=>session},dataRoot:f.home});
  const opening=assert.rejects(host.create(f.scope),/撤销/);await enteredCache;
  let finished=false;const closing=host[method]().then(()=>finished=true);
  try{await delay(10);assert.equal(finished,false);}finally{unblock();await opening;await closing;await host.dispose();}
  assert.equal(session.listenerCount('will-download'),0);assert.equal(host.profiles.size,0);assert.equal(host.closingPages.size,0);
 }
});

test('failed cache cleanup remains retryable and preserves the profile session',async()=>{
 const f=await fixture(),session=new EventEmitter();let clears=0;
 session.clearCache=async()=>{if(++clears===2)throw Error('cache busy');};session.clearCodeCaches=async()=>{};
 session.setPermissionRequestHandler=session.setPermissionCheckHandler=()=>{};session.webRequest={onBeforeRequest:()=>{}};
 const host=new BrowserHost({session:{fromPartition:()=>session},dataRoot:f.home}),profile=await host.profileSession(f.scope,'default');
 const contents=new EventEmitter();let destroyed=false;
 contents.isDestroyed=()=>destroyed;contents.close=()=>{destroyed=true;contents.emit('destroyed');};
 const page={id:randomUUID(),scope:f.scope,profileState:profile,cdp:{dispose:()=>{}},view:{webContents:contents},downloads:new Map(),queue:Promise.resolve(),storage:{finish:async proof=>proof()}};
 host.pages.set(page.id,page);
 try{
  await assert.rejects(host.close(page),/cache busy/);assert.equal(host.closingPages.size,1);assert.equal(profile.cleaning,undefined);
  assert.equal(await host.profileSession(f.scope,'default'),profile);await host.clear();assert.equal(host.closingPages.size,0);assert.equal(clears,3);
 }finally{await host.dispose();}
 assert.equal(session.listenerCount('will-download'),0);
});

test('first profile cache cleanup can retry without duplicate reservations',async()=>{
 const f=await fixture(),session=new EventEmitter();let count=0;
 session.clearCache=async()=>{if(++count===1)throw Error('cache initially busy');};session.clearCodeCaches=async()=>{};
 session.setPermissionRequestHandler=session.setPermissionCheckHandler=()=>{};session.webRequest={onBeforeRequest:()=>{}};
 const host=new BrowserHost({session:{fromPartition:()=>session},dataRoot:f.home});
 try{await assert.rejects(host.profileSession(f.scope,'default'),/initially busy/);await host.profileSession(f.scope,'default');assert.equal((await listExecutionStorage(f.home,{kind:'browser-profile'})).length,process.platform==='win32'?1:0);assert.equal(count,2);}finally{await host.dispose();}
});
test('download cleanup waits for producer proof and protects a replaced private directory',async()=>{
 const f=await fixture(),page=await f.storage.prepare(f.scope,'a'.repeat(64)),id=randomUUID(),guard=await page.admit(id,50,()=>{});await writeFile(guard.path,'original');
 await assert.rejects(page.finish(async()=>{throw Error('download active');}),/download active/);assert.equal(await readFile(guard.path,'utf8'),'original');assert.equal((await f.records()).length,1);
 const saved=page.directory+'.saved';await rename(page.directory,saved);await mkdir(page.directory);await writeFile(join(page.directory,'sentinel'),'foreign');
 await assert.rejects(page.finish(async()=>{}),{code:'STORAGE_ROOT_CHANGED'});assert.equal(await readFile(join(page.directory,'sentinel'),'utf8'),'foreign');
 await unlink(join(page.directory,'sentinel'));await rmdir(page.directory);await rename(saved,page.directory);await page.finish(async()=>{});await page.finish(async()=>{});
 assert.equal((await f.records()).length,0);assert.equal(f.storage.pending.size,0);
});

test('page cleanup waits for a native directory deletion to become visible after producer stop',async()=>{
 const f=await fixture(),page=await f.storage.prepare(f.scope,'a'.repeat(64)),pending=join(page.directory,'native-delete-pending');
 await mkdir(pending);
 const released=delay(80).then(()=>rmdir(pending));
 try{await page.finish(async()=>{});}finally{await released;}
 await assert.rejects(readdir(page.directory),{code:'ENOENT'});assert.equal(f.storage.pending.size,0);
});

test('page cleanup retries preserve a substituted directory and its sentinel',async t=>{
 const f=await fixture(),page=await f.storage.prepare(f.scope,'a'.repeat(64)),pending=join(page.directory,'native-delete-pending'),saved=page.directory+'.original';
 await mkdir(pending);
 const original=fs.rmdir;let replaced=false;
 const mocked=t.mock.method(fs,'rmdir',async(path,...args)=>{
  if(path===page.directory&&!replaced){replaced=true;await rename(page.directory,saved);await mkdir(page.directory);await writeFile(join(page.directory,'sentinel'),'foreign');throw Object.assign(Error('native deletion pending'),{code:'ENOTEMPTY'});}
  return original(path,...args);
 });syncBuiltinESMExports();
 try{await assert.rejects(page.finish(async()=>{}),{code:'STORAGE_ROOT_CHANGED'});}finally{mocked.mock.restore();syncBuiltinESMExports();}
 assert.equal(await readFile(join(page.directory,'sentinel'),'utf8'),'foreign');assert.equal(f.storage.pending.size,1);
 await unlink(join(page.directory,'sentinel'));await rmdir(page.directory);await rename(saved,page.directory);await rmdir(pending);await page.finish(async()=>{});
});

test('real Chromium downloads enforce early known-size admission, unknown growth, page-close cleanup and preserve login storage',{timeout:90000},async t=>{
 const f=await fixture();const server=createServer((req,res)=>{
  if(req.url.startsWith('/file/')){
   const kind=req.url.slice(6),total=kind==='known'?700000:kind==='small'?20000:kind==='oversized'?64*1024*1024+1:1400000;
   res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="sample.bin"',...(['known','oversized'].includes(kind)?{'Content-Length':total}:{})});
   let sent=0;const timer=setInterval(()=>{const n=Math.min(64000,total-sent);res.write(Buffer.alloc(n,8));sent+=n;if(sent===total){clearInterval(timer);res.end();}},50);res.on('close',()=>clearInterval(timer));return;
  }
  if(req.url==='/cached.js'){res.writeHead(200,{'Content-Type':'application/javascript','Cache-Control':'public,max-age=86400'});res.end('window.cacheProof=true;'+' '.repeat(10000));return;}
  res.writeHead(200,{'Content-Type':'text/html'});res.end('<title>Download budget</title><script src="/cached.js"></script><a href="/file/known">Known</a><a href="/file/grow">Unknown</a><a href="/file/small">Small</a><a href="/file/oversized">Oversized</a>');
 });await new Promise(done=>server.listen(0,'127.0.0.1',done));
 t.after(()=>{server.closeAllConnections();server.close();});
 const legacy=join(f.home,'Partitions','zelos-browser-'+createHash('sha256').update(JSON.stringify([f.scope.origin,f.scope.ownerId,'default'])).digest('hex'));await mkdir(legacy,{recursive:true});
 const url='http://127.0.0.1:'+server.address().port;let browser=await browserElectron(f.home),page;
 const execute=args=>browser.call('execute',f.scope,args);
 const click=async label=>{const view=await execute({action:'observe',pageId:page.pageId});const target=view.tree.match(new RegExp('(e\\d+) link "'+label))[1];await execute({action:'click',pageId:page.pageId,observation:view.observation,target});};
 const finished=async count=>{for(let n=0;n<180;n++){const list=(await execute({action:'downloads',pageId:page.pageId})).downloads;if(list.length>=count&&list.every(x=>x.status!=='progressing'))return list;await delay(40);}throw Error('download did not settle');};
 try{
  page=(await execute({action:'open',url})).page;
  await browser.call('inspect',f.scope,{pageId:page.pageId,expression:'localStorage.setItem("login-proof","kept");document.cookie="login=kept; Max-Age=3600"'});
  await click('Known');let list=await finished(1);assert.equal(list[0].status,'completed');assert.equal((await f.records()).length,1);
  await click('Known');list=await finished(2);assert.equal(list[1].status,'cancelled');assert.equal(list[1].error.code,'STORAGE_BUDGET_EXCEEDED');
  assert.equal((await execute({action:'save_download',pageId:page.pageId,downloadId:list[0].id})).download.bytes.length,Buffer.alloc(700000).toString('base64').length);
  await execute({action:'close',pageId:page.pageId});assert.equal((await f.records()).length,0);
  page=(await execute({action:'open',url})).page;await click('Unknown');list=await finished(1);assert.equal(list[0].status,'cancelled');assert.match(list[0].error.code,/STORAGE_/);assert.equal((await f.records()).length,0);
  await click('Oversized');list=await finished(2);assert.equal(list[1].status,'cancelled');assert.equal(list[1].error.code,'STORAGE_WRITE_LIMIT');assert.equal((await f.records()).length,0);
  await click('Small');list=await finished(3);assert.equal(list[2].status,'completed');
  await click('Unknown');await execute({action:'close',pageId:page.pageId});assert.equal((await f.records()).length,0);
  const stats=await browser.call('profile-stats',f.scope);assert.ok(stats.every(x=>x.cacheBytes<65536));assert.equal(stats[0].storagePath,legacy);
  await browser.stop();browser=await browserElectron(f.home);page=(await execute({action:'open',url})).page;
  const login=await browser.call('inspect',f.scope,{pageId:page.pageId,expression:'[localStorage.getItem("login-proof"),document.cookie]'});assert.equal(login.value[0],'kept');assert.match(login.value[1],/login=kept/);
  await execute({action:'close',pageId:page.pageId});assert.equal((await f.records()).length,0);
 }finally{await browser.stop();server.closeAllConnections();await new Promise(done=>server.close(done));}
});
