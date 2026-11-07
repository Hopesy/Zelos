const {app,BrowserWindow}=require('electron');
const {readFileSync,writeFileSync,mkdirSync}=require('node:fs');
const {join}=require('node:path');
const assert=require('node:assert/strict');
const output=join(__dirname,'../../../logs/terminal-scene-ui');mkdirSync(output,{recursive:true});
app.setPath('userData',join(output,'profile'));app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
 const runtime=JSON.parse(readFileSync(process.argv[2],'utf8').trim().split('\n').at(-1));
 const delay=ms=>new Promise(done=>setTimeout(done,ms));
 const win=new BrowserWindow({width:1280,height:900,show:false,webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,backgroundThrottling:false}});
 const errors=[],checks=[];win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
 const evaluate=code=>win.webContents.executeJavaScript(code);
 const wait=async expression=>{for(let n=0;n<200;n++){if(await evaluate(`Boolean(${expression})`))return;await delay(75);}throw Error('Timed out: '+expression+' '+await evaluate('document.body.innerText'));};
 const click=async selector=>{await wait(`document.querySelector(${JSON.stringify(selector)})`);return evaluate(`document.querySelector(${JSON.stringify(selector)}).click();void 0`);};
 const textClick=async(selector,text)=>{await wait(`[...document.querySelectorAll(${JSON.stringify(selector)})].some(e=>e.textContent.includes(${JSON.stringify(text)}))`);return evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.includes(${JSON.stringify(text)})).click();void 0`);};
 const fill=value=>evaluate(`{const input=document.querySelector('[aria-label="任务内容"]');input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));}void 0`);
 const draft=()=>evaluate("document.querySelector('[aria-label=\"任务内容\"]').value");
 const state=async()=>await(await fetch(runtime.controlUrl+'/__state')).json();
 const capture=async name=>{win.webContents.invalidate();await delay(150);writeFileSync(join(output,name+'.png'),(await win.webContents.capturePage()).toPNG());};
 try {
  await win.loadURL(runtime.fixtureUrl);await wait("document.querySelector('.suggestion-chip')");await click('#scene-tab-office');await wait("document.querySelectorAll('.suggestion-chip').length===9");
  await textClick('.suggestion-chip','图纸识别');await wait("document.querySelectorAll('.scene-template-card').length===3");
  assert.match(await draft(),/端子排/);assert.deepEqual(await state(),[]);
  const initialDraft=await draft();
  await click('[aria-label="收藏图纸识别"]');await wait("document.querySelector('[aria-label=\"取消收藏图纸识别\"]')?.getAttribute('aria-pressed')==='true'");
  assert.equal(await draft(),initialDraft);assert.deepEqual(await state(),[]);
  await textClick('.scene-suggestions-heading button','全部场景');await click('.scene-favorites-filter button');
  await wait("document.querySelectorAll('.suggestion-chip').length===1 && document.querySelector('.suggestion-chip').textContent.includes('图纸识别')");
  await capture('homepage-favorites');await textClick('.suggestion-chip','图纸识别');
  checks.push('Homepage star saves a favorite without changing the draft or creating a task, and the favorites filter shows the saved scene.');
  await textClick('.scene-template-card','筛选图纸');assert.match(await draft(),/只做筛选/);assert.doesNotMatch(await draft(),/交付经过校验的 JSON/);
  await click('[aria-label="查看场景关联插件"]');await wait("document.querySelector('.scene-plugins')");
  assert.match(await evaluate("document.querySelector('.scene-plugins').textContent"),/自动加载：端子排识别/);
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));void 0");await wait("!document.querySelector('.scene-plugins')");
  await evaluate("{const e=document.querySelector('.composer input[type=file]'),d=new DataTransfer();d.items.add(new File(['0\\nSECTION\\n2\\nHEADER\\n0\\nENDSEC\\n0\\nEOF\\n'],'scene-input.dxf',{type:'application/dxf'}));e.files=d.files;e.dispatchEvent(new Event('change',{bubbles:true}));}void 0");
  await wait("document.querySelector('.attachment-chip')?.textContent.includes('scene-input.dxf')");
  await fill('只筛选上传的图纸，并保留未能识别的项。');await capture('drawing-scene');await click('.send-button');await wait("location.hash.startsWith('#/task/')");
  let tasks=await state();assert.equal(tasks.length,1);assert.equal(tasks[0].scene_context.id,'drawings');assert.equal(tasks[0].scene_context.templateId,'screen');assert.deepEqual(tasks[0].scene_context.requiredSkills,['extract-terminal-strip-drawings']);assert.equal(tasks[0].file_ids.length,1);assert.equal(tasks[0].permission_mode,'default');assert.equal(tasks[0].prompt,'只筛选上传的图纸，并保留未能识别的项。');
  checks.push('Homepage scene loads its editable default, switches untouched templates without stacking contradictory requests, accepts CAD attachment and preserves edited text, permission and scene identity.');

  await evaluate("location.hash='/market/experts';void 0");await wait("document.querySelector('#scene-title-drawings')");
  await wait("document.querySelector('[aria-label=\"取消收藏图纸识别\"]')");
  await textClick('.scene-list-filter button','我的收藏');await wait("document.querySelectorAll('.expert-scene-card').length===1");
  await capture('scene-favorites');
  await click('[aria-label="取消收藏图纸识别"]');await wait("!document.querySelector('.expert-scene-card') && document.body.innerText.includes('还没有收藏场景')");
  assert.ok(await evaluate("location.hash.includes('/market/experts')"));assert.equal((await state()).length,1);
  await textClick('.scene-list-filter button','浏览场景');await click('[aria-label="收藏图纸识别"]');
  await wait("document.querySelector('[aria-label=\"取消收藏图纸识别\"]')");win.reload();
  await wait("document.querySelector('[aria-label=\"取消收藏图纸识别\"]')");
  assert.deepEqual(await evaluate("fetch('/api/auth/me').then(r=>r.json()).then(u=>u.settings.sceneFavorites)"),['drawings']);
  checks.push('Scene gallery shares homepage favorites, canceling leaves an empty favorites view without navigation, and favorites persist after reload.');
  await click('[aria-labelledby="scene-title-drawings"]');await wait("document.querySelector('.composer-scene')?.textContent.includes('图纸识别')");
  assert.match(await draft(),/端子排/);assert.equal(await evaluate("Boolean(document.querySelector('.composer input[type=file]'))"),true);assert.equal((await state()).length,1);
  await capture('scene-card-entry');
  checks.push('Scene card opens the full composer with file/model/workspace controls; clicking a card never creates a task.');

  await click('[aria-label="移除场景 图纸识别"]');await click('#scene-tab-code');await fill('保留我的说明。');
  await click('[aria-label="添加上下文"]');await textClick('.context-menu button','场景');await wait("document.querySelector('.context-choices')");
  await textClick('.context-choices button','图纸识别');await wait("document.querySelector('.composer-scene')?.textContent.includes('图纸识别')");
  assert.ok((await draft()).startsWith('保留我的说明。'));
  await click('.send-button');await wait("location.hash.startsWith('#/task/')");tasks=await state();assert.equal(tasks.length,2);assert.equal(tasks.at(-1).scene_context.id,'drawings');assert.equal(tasks.at(-1).scene_context.templateId,'recognize');
  checks.push('The context picker sends real scene metadata and keeps an existing draft even when changing between code and office modes.');

  // Stop only this isolated queued fixture task, then exercise the real follow-up API from the UI.
  await evaluate(`fetch('/api/tasks/${tasks.at(-1).id}/cancel',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).then(r=>{if(!r.ok)throw Error(r.status);});`);
  win.reload();await wait("document.querySelector('[aria-label=\"添加上下文\"]') && !document.querySelector('[aria-label=\"任务内容\"]').disabled");
  await click('[aria-label="添加上下文"]');await textClick('.context-menu button','场景');await wait("document.querySelector('.context-choices')");
  await textClick('.context-choices button','文档处理');await wait("document.querySelector('.composer-scene')?.textContent.includes('文档处理')");
  await fill('改为整理文档，不识别图纸。');await click('.send-button');
  for(let n=0;n<100;n++){tasks=await state();if(tasks.at(-1).scene_context.id==='documents')break;await delay(75);}
  assert.equal(tasks.at(-1).scene_context.id,'documents');assert.equal(tasks.length,2);
  checks.push('An idle conversation can switch scene on the next message without creating another task.');

  await evaluate("location.hash='/?scene=drawings';void 0");await wait("document.querySelector('.template-textarea') && document.querySelector('.composer-scene')");
  win.setContentSize(390,844);await delay(150);assert.equal(await evaluate('document.documentElement.scrollWidth>innerWidth+1'),false);await capture('drawing-scene-narrow');
  await evaluate("document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('zelos').signOut();void 0");
  await wait("!document.querySelector('.composer-scene') && document.querySelector('.template-textarea')?.value===''");
  assert.deepEqual(await evaluate("[...document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('zelos').sceneFavorites]"),[]);
  assert.deepEqual(errors,[]);checks.push('Narrow layout fits and logout clears scene and draft.');
  writeFileSync(join(output,'checks.json'),JSON.stringify({ok:true,checks},null,2));console.log(JSON.stringify({ok:true,checks,output}));
 } catch(error){writeFileSync(join(output,'failure.txt'),error.stack+'\n'+JSON.stringify({checks,errors}));await capture('failure');throw error;}
 finally{win.destroy();await fetch(runtime.controlUrl+'/__stop',{method:'POST'});app.quit();}
}).catch(error=>{console.error(error.stack);app.exit(1)});
