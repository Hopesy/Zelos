const {app,BrowserWindow}=require('electron');
const {readFileSync,writeFileSync,mkdirSync}=require('node:fs');
const {join}=require('node:path');
const assert=require('node:assert/strict');
const output=join(__dirname,'../../../logs/scene-sync-20261011');mkdirSync(join(output,'profile'),{recursive:true});
app.setPath('userData',join(output,'profile'));app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
 const runtime=JSON.parse(readFileSync(process.argv[2],'utf8'));
 const win=new BrowserWindow({width:1280,height:900,show:false,webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,backgroundThrottling:false}});
 const evaluate=code=>win.webContents.executeJavaScript(code),delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const errors=[],checks=[];win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message);});
 const wait=async code=>{for(let i=0;i<160;i++){if(await evaluate(`Boolean(${code})`))return;await delay(80);}throw Error('Timed out: '+code+'\n'+await evaluate('document.body.innerText'));};
 const click=selector=>evaluate(`document.querySelector(${JSON.stringify(selector)}).click();void 0`);
 const navigate=path=>evaluate(`location.hash=${JSON.stringify(path)};void 0`);
 const fill=(selector,value)=>evaluate(`{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));}void 0`);
 const snap=async name=>{await delay(150);writeFileSync(join(output,name+'.png'),(await win.webContents.capturePage()).toPNG());};
 const names=()=>evaluate("[...document.querySelectorAll('.suggestion-chip')].map(e=>e.textContent.trim())");
 try {
  await win.loadURL(runtime.fixtureUrl);await wait("document.querySelector('.suggestion-chip')");
  await evaluate("window.z=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('zelos');void 0");
  const shortcuts=[];
  for(const [mode,count] of [['office',6],['code',2],['design',2]]){
   await click('#scene-tab-'+mode);await wait(`document.querySelectorAll('.suggestion-chip').length===${count}`);shortcuts.push(...await names());
  }
  await navigate('/market/experts');await wait("document.querySelectorAll('.expert-scene-card').length===10");
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.expert-scene-name')].map(e=>e.textContent.trim())"),shortcuts);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.nav-item.selected > svg')).color===getComputedStyle(document.querySelector('.nav-item.selected')).color"),true);
  checks.push('All three shortcut categories match the extension center catalog; navigation selection stays neutral.');
  const catalog=await evaluate("fetch('/api/task-scenes').then(r=>r.json())");
  const extra=catalog.find(s=>!shortcuts.includes(s.name));
  await fill('[aria-label="搜索场景或成果"]',extra.name);await wait("document.querySelectorAll('.expert-scene-card').length===1");
  await click('[aria-label="收藏'+extra.name+'"]');await wait(`z.sceneFavorites.includes(${JSON.stringify(extra.id)})`);
  await click('[aria-label="清空搜索"]');await wait("document.querySelectorAll('.expert-scene-card').length===11");
  assert.equal(await evaluate("document.querySelector('.expert-scene-name').textContent.trim()"),extra.name);
  await navigate('/');await wait("document.querySelector('.suggestion-chip')");await click('#scene-tab-'+extra.mode);
  await wait(`document.querySelector('.suggestion-chip')?.textContent.trim()===${JSON.stringify(extra.name)}`);await snap('favorite-shortcuts');
  await click('.scene-favorites-filter button');await wait("document.querySelectorAll('.suggestion-chip').length===1");
  await click('.suggestion-chip');await wait("document.querySelector('.scene-template-card')");
  await click('[aria-label="取消收藏'+extra.name+'"]');await wait('z.sceneFavorites.length===0');
  await click('.scene-suggestions-heading > button');await wait("document.querySelector('.scene-favorites-empty')");
  await navigate('/market/experts');await wait("document.querySelectorAll('.expert-scene-card').length===10");
  checks.push('A scene found through search becomes the first shortcut after favoriting; removing it in the composer also updates the center.');
  await fill('[aria-label="搜索场景或成果"]',extra.name);await wait("document.querySelectorAll('.expert-scene-card').length===1");await click('.expert-scene-card');
  await wait(`document.querySelector('.composer-scene')?.textContent.includes(${JSON.stringify(extra.name)})`);
  await wait(`document.querySelector('.template-textarea')?.value.includes(${JSON.stringify(extra.templates[0].prompt)})`);
  assert.equal(await evaluate("document.querySelectorAll('.scene-template-card').length"),extra.templates.length);
  assert.deepEqual(await(await fetch(runtime.controlUrl+'/__state')).json(),[]);
  checks.push('Search-only scenes still open with their complete templates and original prompt; choosing scenes never submits a task.');
  await snap('search-scene-selected');assert.deepEqual(errors,[]);
  writeFileSync(join(output,'checks.json'),JSON.stringify({checks,errors},null,2));console.log(JSON.stringify({ok:true,checks,output}));
 }catch(error){await snap('failure');throw error;}finally{win.destroy();app.quit();}
}).catch(error=>{console.error(error.stack);app.exit(1);});
