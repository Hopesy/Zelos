import {chromium} from 'playwright-core';
import {createInterface} from 'node:readline';
import {browserProxy} from './browser-proxy.mjs';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile,mkdir,readdir,lstat,unlink} from 'node:fs/promises';
const send=value=>process.stdout.write(JSON.stringify(value)+'\n');
const downloads=new Map();
const attached=new WeakSet();
let context,page,chooser,proxy;
async function boot(){
  await mkdir('/profile',{recursive:true});await mkdir('/downloads',{recursive:true});
  // The host has exclusively claimed this profile and removed the previous
  // container. Chromium's old hostname/socket links survive a forced crash;
  // remove only these known links, never the profile or credential files.
  for(const name of ['SingletonLock','SingletonSocket','SingletonCookie']){
    const path='/profile/'+name,stat=await lstat(path).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
    if(stat){if(!stat.isSymbolicLink())throw Error('Unexpected browser profile lock');await unlink(path);}
  }
  for(const name of await readdir('/downloads'))if(/^[a-f0-9-]{36}\.json$/.test(name)){try{const entry=JSON.parse(await readFile('/downloads/'+name,'utf8'));downloads.set(name.slice(0,-5),{path:'/downloads/'+name.slice(0,-5),name:String(entry.name).slice(0,180)});}catch{}}
  proxy=await browserProxy(send);
  context=await chromium.launchPersistentContext('/profile',{executablePath:'/usr/bin/chromium',headless:true,proxy:{server:`http://127.0.0.1:${proxy.port}`,bypass:'<-loopback>'},viewport:{width:1280,height:800},acceptDownloads:true,downloadsPath:'/downloads',serviceWorkers:'block',args:['--no-sandbox','--disable-dev-shm-usage','--disable-quic','--disable-background-networking','--disable-extensions','--force-webrtc-ip-handling-policy=disable_non_proxied_udp']});
  await context.routeWebSocket('**/*',socket=>socket.close());
  const attach=p=>{page=p;if(attached.has(p))return;attached.add(p);p.on('close',()=>{if(page===p)page=context.pages().find(value=>!value.isClosed());});p.on('filechooser',value=>{chooser=value;});p.on('download',async d=>{try{const id=randomUUID(),path='/downloads/'+id,name=d.suggestedFilename();await d.saveAs(path);await writeFile(path+'.json',JSON.stringify({name}));downloads.set(id,{path,name});}catch{}});};
  context.on('page',attach);page=context.pages()[0]||await context.newPage();attach(page);
  send({type:'ready'});
}
async function sensitive(){
  return /\/(login|signin|sign-in|verify|challenge)(\/|\?|$)/i.test(page.url())||await page.locator('input[type=password]:visible,input[autocomplete=one-time-code]:visible,input[name*=otp i]:visible,input[name*=verification i]:visible,input[name*=totp i]:visible').count()>0;
}
async function observe(human){
  const url=page.url();
  if(!human&&await sensitive())return {needsHuman:true,message:'此页面需要登录或验证，请由用户接管完成。'};
  const result={url:human?url:url.split(/[?#]/)[0],title:await page.title(),downloads:[...downloads].map(([id,d])=>({id,name:d.name}))};
  if(human)return {...result,image:(await page.screenshot({type:'jpeg',quality:75})).toString('base64'),width:1280,height:800};
  const nodes=await page.locator('body').evaluate(body=>{
    const all=[...body.querySelectorAll('a,button,input,textarea,select,[role=button]')].filter(e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height).slice(0,250);
    return all.map((e,i)=>{const id=String(i+1);e.setAttribute('data-zelos-target',id);return{id,role:e.getAttribute('role')||e.tagName.toLowerCase(),name:(e.getAttribute('aria-label')||e.innerText||e.getAttribute('placeholder')||'').slice(0,300),type:e.getAttribute('type')||''};});
  });
  // Form values are deliberately excluded from the model's observation.
  const text=await page.locator('body').evaluate(body=>{const clone=body.cloneNode(true);clone.querySelectorAll('input,textarea,script,style').forEach(e=>e.remove());return(clone.innerText||clone.textContent||'').slice(0,24000);});
  return {...result,text,nodes};
}
async function command(value){
  if(!page||page.isClosed())page=await context.newPage();
  const {action,human}=value;
  if(!human&&action!=='observe'&&await sensitive())return {needsHuman:true,message:'请用户先完成登录或验证。'};
  if(action==='observe')return observe(human);
  if(action==='screenshot'){const state=await observe(human);if(state.needsHuman)return state;return {...state,image:(await page.screenshot({type:'jpeg',quality:75})).toString('base64')};}
  if(action==='navigate'){const url=new URL(value.url);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('Only HTTP(S) navigation is allowed');await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:30000}).catch(e=>{if(!String(e).includes('Download is starting'))throw e;});}
  else if(action==='click'){
    if(human)await page.mouse.click(value.x,value.y);
    else await page.locator(`[data-zelos-target="${value.target}"]`).click({timeout:10000});
  }else if(action==='type'){
    if(human)await page.keyboard.insertText(value.text);
    else{const locator=page.locator(`[data-zelos-target="${value.target}"]`);if(await locator.getAttribute('type')==='password')throw Error('Human input required');await locator.fill(value.text,{timeout:10000});}
  }else if(action==='key'){if(!human)throw Error('Human input required');await page.keyboard.press(value.key);}
  else if(action==='scroll')await page.mouse.wheel(0,value.delta);
  else if(action==='upload'){const file={name:value.name,mimeType:value.mime,buffer:Buffer.from(value.body,'base64')};if(human){if(!chooser)throw Error('Choose a file input first');await chooser.setFiles(file);chooser=undefined;}else await page.locator(`[data-zelos-target="${value.target}"]`).setInputFiles(file);}
  else if(action==='download'){const file=downloads.get(value.downloadId);if(!file)throw Error('Download not found');const body=await readFile(file.path);if(body.length>32*1024*1024)throw Error('Download too large');return {name:file.name,body:body.toString('base64')};}
  else throw Error('Unsupported browser action');
  return observe(human);
}
let chain=Promise.resolve();
createInterface({input:process.stdin}).on('line',line=>{
  let value;try{value=JSON.parse(line);}catch{return;}
  if(value.type?.startsWith('tunnel-')){proxy?.receive(value);return;}
  chain=chain.then(async()=>{try{send({type:'result',id:value.id,result:await command(value)});}catch(error){send({type:'result',id:value.id,error:String(error.message).slice(0,500)});}});
});
process.stdin.on('end',()=>void context?.close().finally(()=>process.exit()));
process.on('SIGTERM',()=>void context?.close().finally(()=>process.exit()));
await boot();
