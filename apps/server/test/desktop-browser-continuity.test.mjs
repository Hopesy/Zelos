import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {browserElectron} from './helpers/browser-electron.mjs';

const cyclePause=Number(process.env.ZELOS_BROWSER_SOAK_INTERVAL_MS||0);
assert.ok(Number.isInteger(cyclePause)&&cyclePause>=0&&cyclePause<=30000,'soak interval must be 0–30000 ms');
test('Chromium continuity: nested input, persisted login and bounded page lifecycle',{timeout:180000+20*cyclePause},async t=>{
  const root=await mkdtemp(join(tmpdir(),'zelos-browser-continuity-'));
  const artifacts=process.env.ZELOS_TEST_ARTIFACTS||root;await mkdir(artifacts,{recursive:true});
  const scope={origin:'http://continuity.test',ownerId:randomUUID(),taskId:randomUUID(),workspaceId:randomUUID()};
  let origin;
  const server=createServer((req,res)=>{
    if(req.url==='/login'){res.writeHead(302,{'Set-Cookie':'fixture_session=authenticated; HttpOnly; SameSite=Lax; Max-Age=3600; Path=/','Location':'/account'});res.end();return;}
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    if(req.url==='/account'){res.end(`<title>Account</title><h1>${req.headers.cookie?.includes('fixture_session=authenticated')?'Signed in fixture account':'Signed out'}</h1>`);return;}
    if(req.url==='/nested'){res.end(`<title>Nested</title><label>Nested name <input></label><button onclick="document.querySelector('output').textContent=document.querySelector('input').value">Save nested</button><output></output>`);return;}
    if(req.url==='/frames'){res.end(`<title>Frames</title><div style="height:120px">Frame navigation</div><iframe title="Same origin" src="/nested" style="margin-left:180px;width:700px;height:300px"></iframe>`);return;}
    if(req.url==='/cross'){res.end(`<title>Cross origin</title><div style="height:120px">Frame navigation</div><iframe title="Cross origin" src="${origin.replace('127.0.0.1','localhost')}/nested" style="margin-left:180px;width:700px;height:300px"></iframe>`);return;}
    if(req.url==='/cross-nested'){res.end(`<title>Nested cross origin</title><iframe title="Cross origin" src="${origin.replace('127.0.0.1','localhost')}/frames" style="margin:80px;width:1000px;height:600px;transform:scale(.85) rotate(3deg)"></iframe>`);return;}
    if(req.url==='/shadow'){res.end(`<title>Shadow</title><section id="host"></section><script>const r=document.querySelector('#host').attachShadow({mode:'open'});r.innerHTML='<label>Shadow name <input></label><button>Save shadow</button><output></output>';r.querySelector('button').onclick=()=>r.querySelector('output').textContent=r.querySelector('input').value;</script>`);return;}
    res.end('<title>Login fixture</title><a href="/login">Sign in fixture account</a>');
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));origin=`http://127.0.0.1:${server.address().port}`;
  let browser=await browserElectron(join(root,'profile'));
  const execute=args=>browser.call('execute',scope,args);
  const inspect=(pageId,expression)=>browser.call('inspect',scope,{pageId,expression});
  const target=(observed,role,name)=>{const match=observed.tree.match(new RegExp(`(e\\d+) ${role} "${name}`));assert.ok(match,observed.tree);return match[1];};
  try{
    await t.test('wrapped inline links click a real text fragment and retain overlay protection',async()=>{
      const page=(await execute({action:'open',url:origin})).page;
      await inspect(page.pageId,`document.body.innerHTML='<div style="font:20px Arial;line-height:40px;width:200px;padding-left:150px;box-sizing:content-box"><a href="#clicked" style="overflow-wrap:anywhere">Wrapped download link proof</a></div>'`);
      const geometry=(await inspect(page.pageId,`(()=>{const a=document.querySelector('a'),r=a.getBoundingClientRect();return {parts:a.getClientRects().length,centerHit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===a};})()`)).value;
      assert.ok(geometry.parts>1);assert.equal(geometry.centerHit,false);
      let observed=await execute({action:'observe',pageId:page.pageId});
      await execute({action:'click',pageId:page.pageId,observation:observed.observation,target:target(observed,'link','Wrapped download')});
      assert.equal((await inspect(page.pageId,'location.hash')).value,'#clicked');
      await inspect(page.pageId,`location.hash='';const cover=document.createElement('div');cover.style='position:fixed;inset:0;z-index:99999';document.body.append(cover)`);
      observed=await execute({action:'observe',pageId:page.pageId});
      await assert.rejects(execute({action:'click',pageId:page.pageId,observation:observed.observation,target:target(observed,'link','Wrapped download')}),/遮挡/);
      assert.equal((await inspect(page.pageId,'location.hash')).value,'');
      await execute({action:'close',pageId:page.pageId});
    });
    await t.test('same-origin frame elements support observed fill and native click',async()=>{
      const page=(await execute({action:'open',url:origin+'/frames'})).page;
      let observed=await execute({action:'observe',pageId:page.pageId});
      await execute({action:'fill',pageId:page.pageId,observation:observed.observation,target:target(observed,'textbox','Nested name'),text:'frame proof'});
      observed=await execute({action:'observe',pageId:page.pageId});
      await execute({action:'click',pageId:page.pageId,observation:observed.observation,target:target(observed,'button','Save nested')});
      assert.equal((await inspect(page.pageId,'document.querySelector("iframe").contentDocument.querySelector("output").textContent')).value,'frame proof');
      await execute({action:'close',pageId:page.pageId});
    });
    await t.test('shadow mutations invalidate old observations before interaction',async()=>{
      const page=(await execute({action:'open',url:origin+'/shadow'})).page;
      const observed=await execute({action:'observe',pageId:page.pageId});
      const input=target(observed,'textbox','Shadow name');
      await inspect(page.pageId,'document.querySelector("#host").shadowRoot.querySelector("input").setAttribute("aria-label","Renamed field")');
      await assert.rejects(execute({action:'fill',pageId:page.pageId,observation:observed.observation,target:input,text:'stale'}),/重新 observe/);
      const fresh=await execute({action:'observe',pageId:page.pageId});
      await execute({action:'fill',pageId:page.pageId,observation:fresh.observation,target:target(fresh,'textbox','Renamed field'),text:'shadow proof'});
      assert.equal((await inspect(page.pageId,'document.querySelector("#host").shadowRoot.querySelector("input").value')).value,'shadow proof');
      await execute({action:'close',pageId:page.pageId});
    });
    await t.test('cross-origin frames retain native element identity and click coordinates',async()=>{
      for(const route of ['/cross','/cross-nested']){
      const page=(await execute({action:'open',url:origin+route})).page;
      let observed=await execute({action:'observe',pageId:page.pageId});
      assert.deepEqual(observed.unavailableFrames,[]);
      await execute({action:'fill',pageId:page.pageId,observation:observed.observation,target:target(observed,'textbox','Nested name'),text:'cross origin proof'});
      observed=await execute({action:'observe',pageId:page.pageId});
      await execute({action:'click',pageId:page.pageId,observation:observed.observation,target:target(observed,'button','Save nested')});
      assert.match((await execute({action:'observe',pageId:page.pageId})).tree,/cross origin proof/);
      await execute({action:'close',pageId:page.pageId});
      }
    });
    await t.test('parent overlay prevents a click into an otherwise visible iframe button',async()=>{
      const page=(await execute({action:'open',url:origin+'/frames'})).page;
      await inspect(page.pageId,`(()=>{const overlay=document.createElement('button');overlay.textContent='Overlay';overlay.style='position:fixed;inset:0;z-index:99999';overlay.onclick=()=>document.title='unexpected overlay click';document.body.append(overlay);})()`);
      const observed=await execute({action:'observe',pageId:page.pageId});
      await assert.rejects(execute({action:'click',pageId:page.pageId,observation:observed.observation,target:target(observed,'button','Save nested')}),/遮挡|重新观察/);
      assert.equal((await inspect(page.pageId,'document.title')).value,'Frames');
      await execute({action:'close',pageId:page.pageId});
    });
    await t.test('HTTP-only login survives Electron restart and remains account scoped',async()=>{
      let page=(await execute({action:'open',url:origin})).page;
      const observed=await execute({action:'observe',pageId:page.pageId});
      await execute({action:'click',pageId:page.pageId,observation:observed.observation,target:target(observed,'link','Sign in fixture account')});
      // Observe the click's completed redirect before issuing another navigation.
      let login;for(let n=0;n<100;n++){login=await execute({action:'observe',pageId:page.pageId});if(/Signed in fixture account/.test(login.tree))break;await delay(20);}
      assert.match(login.tree,/Signed in fixture account/);
      await execute({action:'navigate',pageId:page.pageId,url:origin+'/account'});
      assert.match((await execute({action:'observe',pageId:page.pageId})).tree,/Signed in fixture account/);
      assert.equal((await inspect(page.pageId,'document.cookie')).value,'');
      await browser.stop();browser=await browserElectron(join(root,'profile'));
      page=(await execute({action:'open',url:origin+'/account'})).page;
      assert.match((await execute({action:'observe',pageId:page.pageId})).tree,/Signed in fixture account/);
      const foreign={...scope,ownerId:randomUUID()},foreignPage=(await browser.call('execute',foreign,{action:'open',url:origin+'/account'})).page;
      assert.match((await browser.call('execute',foreign,{action:'observe',pageId:foreignPage.pageId})).tree,/Signed out/);
      await browser.call('clear',foreign);await browser.call('clear',scope);
    });
    await t.test('twenty four-page cycles retain no task pages after release',async()=>{
      await browser.call('clear',scope);
      const samples=[];
      for(let cycle=0;cycle<20;cycle++){
        for(let index=0;index<4;index++){
          const page=(await execute({action:'open',url:origin+'/account'})).page;
          assert.match((await execute({action:'observe',pageId:page.pageId})).tree,/Signed in fixture account/);
        }
        await browser.call('clear',scope);
        const metrics=await browser.call('metrics',scope);assert.equal(metrics.pages.length,0);
        samples.push({cycle,at:new Date().toISOString(),metrics});
        await writeFile(join(artifacts,'browser-continuity-cycles.json'),JSON.stringify(samples,null,2));
        if(cyclePause)await delay(cyclePause);
      }
      await writeFile(join(artifacts,'browser-continuity-cycles.json'),JSON.stringify(samples,null,2));
    });
  }finally{await browser.stop();server.closeAllConnections();await new Promise(done=>server.close(done));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
});
