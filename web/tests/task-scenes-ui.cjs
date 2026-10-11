const {app,BrowserWindow}=require('electron');
const {readFileSync,writeFileSync,mkdirSync}=require('node:fs');
const {join}=require('node:path');
const assert=require('node:assert/strict');
const output=join(__dirname,'../qa/task-scenes-2026-10-03');mkdirSync(output,{recursive:true});
const profile=join(__dirname,'../../desktop/.qa/task-scenes-profile');mkdirSync(profile,{recursive:true});
app.setPath('userData',profile);app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
 const runtime=JSON.parse(readFileSync(process.argv[2],'utf8').trim().split('\n').at(-1));
 const delay=ms=>new Promise(done=>setTimeout(done,ms));
 const win=new BrowserWindow({width:1320,height:900,show:false,webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,backgroundThrottling:false}});
 const errors=[],checks=[];
 win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
 const evaluate=code=>win.webContents.executeJavaScript(code);
 const wait=async expression=>{for(let n=0;n<180;n++){if(await evaluate(`Boolean(${expression})`))return;await delay(80);}throw Error('Timed out: '+expression+' '+await evaluate('document.body.innerText'));};
 const click=selector=>evaluate(`document.querySelector(${JSON.stringify(selector)}).click();void 0`);
 const textClick=(selector,text)=>evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.includes(${JSON.stringify(text)})).click();void 0`);
 const fill=value=>evaluate(`{const input=document.querySelector('.template-textarea');input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));}void 0`);
 const hover=index=>evaluate(`document.querySelectorAll('.scene-template-card')[${index}].dispatchEvent(new MouseEvent('mouseenter'));void 0`);
 const leave=()=>evaluate("document.querySelector('.scene-scroll-track').dispatchEvent(new MouseEvent('mouseleave'));void 0");
 const draft=()=>evaluate("document.querySelector('.template-textarea').value");
 const capture=async name=>{win.webContents.invalidate();await delay(150);writeFileSync(join(output,name+'.png'),(await win.webContents.capturePage()).toPNG());};
 const state=async()=>await(await fetch(runtime.controlUrl+'/__state')).json();
 try {
  await win.loadURL(runtime.fixtureUrl);await wait("document.querySelector('.suggestion-chip')");
  win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  for(const [id,count] of [['office',6],['code',2],['design',2]]) {
   await click('#scene-tab-'+id);await wait(`document.querySelectorAll('.suggestion-chip').length===${count}`);
  }
  await click('#scene-tab-office');await textClick('.suggestion-chip','文档处理');
  await wait("document.querySelectorAll('.scene-template-card').length===4");
  assert.equal(await draft(),'');await hover(0);await wait("document.querySelector('.template-preview')");
  assert.equal(await draft(),'');assert.equal(await evaluate("document.querySelector('.send-button').disabled"),true);
  await leave();await wait("!document.querySelector('.template-preview')");
  checks.push('The same 10 default scenes appear across shortcut categories; selecting an optional scene or previewing an empty draft never enables sending.');

  const original='只处理附件第二页，保留此行与末尾空格。  ';
  await fill(original);await hover(0);await wait("document.querySelector('.template-preview')");
  const preview=await evaluate("document.querySelector('.template-preview').textContent");
  assert.ok(preview.startsWith(original));assert.equal(await draft(),original);
  assert.notEqual(await evaluate("getComputedStyle(document.querySelector('.preview-text')).color"),await evaluate("getComputedStyle(document.querySelector('.template-preview')).color"));
  await capture('document-preview');await leave();assert.equal(await draft(),original);
  await evaluate("{const input=document.querySelector('.template-textarea');input.focus();input.setSelectionRange(input.value.length,input.value.length);}void 0");
  await win.webContents.insertText('临时输入');assert.equal(await draft(),original+'临时输入');
  await hover(1);await leave();win.webContents.undo();await wait(`document.querySelector('.template-textarea').value===${JSON.stringify(original)}`);
  await click('.scene-template-card');await wait("!document.querySelector('.template-preview')");
  assert.equal(await draft(),preview);assert.equal(await evaluate("document.activeElement.className"),'template-textarea');
  const committed=await draft();await click('.scene-template-card');assert.equal(await draft(),committed);
  assert.deepEqual(await state(),[]);
  checks.push('Preview is gray and separate from real text and native undo; clicking appends exactly the preview without losing whitespace, repeated clicks do not duplicate it or submit a task.');

  await click('#scene-tab-code');await wait("document.querySelectorAll('.suggestion-chip').length===2");assert.equal(await draft(),'');
  await textClick('.suggestion-chip','日常开发');await fill('修复登录按钮');
  await click('#scene-tab-office');await wait("document.querySelectorAll('.scene-template-card').length===4");assert.equal(await draft(),committed);
  await click('#scene-tab-code');assert.equal(await draft(),'修复登录按钮');
  await click('#scene-tab-office');await click('[aria-label="查看场景关联插件"]');await wait("document.querySelector('.scene-plugin-ready')");
  assert.ok(await evaluate("document.querySelector('.scene-plugin-ready').textContent.includes('文档处理')"));
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));void 0");await wait("!document.querySelector('.scene-plugins')");
  await click('[aria-label="移除场景 文档处理"]');await wait("document.querySelectorAll('.suggestion-chip').length===6");assert.equal(await draft(),committed);
  await textClick('.suggestion-chip','金融服务');await wait("document.querySelectorAll('.scene-template-card').length===5");
  await click('[aria-label="查看场景关联插件"]');await wait("document.querySelector('.scene-plugins')");
  assert.ok(await evaluate("document.querySelector('.scene-plugins').textContent.includes('尚未启用')"));
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));void 0");
  await wait("!document.querySelector('.scene-plugins')");await delay(150);
  checks.push('Mode changes restore each draft and category, removing a category keeps text, and plugin status reflects enabled skills instead of claiming missing plugins are installed.');

  await fill('');await evaluate("document.querySelector('.scene-template-card').focus();void 0");await wait("document.querySelector('.template-preview')");
  const first=await evaluate("document.querySelector('.preview-text').textContent");
  await evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));void 0");
  assert.notEqual(await evaluate("document.querySelector('.preview-text').textContent"),first);
  await evaluate("document.activeElement.click();void 0");await wait("!document.querySelector('.template-preview')");
  assert.ok((await draft()).includes('DCF'));await capture('finance-template');
  win.setContentSize(390,844);await evaluate("document.documentElement.classList.add('dark');void 0");await delay(200);
  assert.ok(await evaluate("document.querySelector('.home-page').scrollWidth<=document.querySelector('.home-page').clientWidth+1"));
  const order=await evaluate("[...document.querySelectorAll('.scene-template-card')].map(e=>e.textContent)");
  await click('[aria-label="向右浏览"]');await wait("document.querySelector('.scene-scroll-track').scrollLeft>0");
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.scene-template-card')].map(e=>e.textContent)"),order);
  await evaluate("{const e=document.querySelector('.scene-scroll-track');e.scrollLeft=e.scrollWidth;}void 0");await wait("!document.querySelector('[aria-label=\"向右浏览\"]')");
  await capture('finance-mobile-dark');
  checks.push('Keyboard preview/apply and real horizontal scrolling work without reordering cards; the narrow dark layout stays inside the viewport.');

  win.setContentSize(1320,900);await evaluate("document.documentElement.classList.remove('dark');void 0");
  // A failed request must preserve the user's edited text and scene for retry.
  await fill('我的最终需求：仅比较两家公司，不生成估值。');
  await evaluate("window.__sceneFetch=window.fetch;window.fetch=(input,options)=>String(input)==='/api/tasks'&&options?.method==='POST'?Promise.resolve(new Response(JSON.stringify({message:'场景测试：暂时不可用'}),{status:503,headers:{'Content-Type':'application/json'}})):window.__sceneFetch(input,options);void 0");
  await click('.send-button');await wait("!document.querySelector('.send-button').disabled");assert.equal(await draft(),'我的最终需求：仅比较两家公司，不生成估值。');
  assert.deepEqual(await state(),[]);
  await evaluate("window.fetch=window.__sceneFetch;void 0");await hover(4);await wait("document.querySelector('.template-preview')");
  await click('.send-button');await wait("location.hash.startsWith('#/task/')");
  const tasks=await state();assert.equal(tasks.length,1);assert.equal(tasks[0].prompt,'我的最终需求：仅比较两家公司，不生成估值。');assert.equal(tasks[0].scene_context.id,'finance');assert.equal(tasks[0].scene_context.templateId,'dcf');
  assert.ok(await evaluate("document.querySelector('.task-header')?.textContent.includes('金融服务') || document.body.textContent.includes('金融服务')"));
  checks.push('Failed submission preserves the draft; retry sends only edited text (never a hovered preview) and persists the scene/template for the conversation.');

  await evaluate("location.hash='/';void 0");await wait("document.querySelector('.template-textarea')");
  assert.equal(await evaluate("document.querySelector('#scene-tab-cloud')"),null);
  const cloudId=await evaluate("(()=>{const s=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('zelos');const id=s.workspaces.find(w=>w.is_default).id;s.workspaces.push({id:'offline-local-fixture',name:'离线本地项目',execution_target:'desktop',online:false,created:new Date().toISOString()});s.setComposerWorkspace('offline-local-fixture');return id;})()");
  await click('a[href="#/cloud"]');await wait("document.querySelector('.cloud-assistant-page .composer textarea')");
  assert.equal(await evaluate("document.querySelector('.workspace-current-name').textContent"),'默认工作空间');
  assert.equal(await evaluate("document.querySelector('a[href=\"#/cloud\"]').classList.contains('selected')"),true);
  await evaluate("{const e=document.querySelector('.composer textarea');e.value='云端任务验收';e.dispatchEvent(new Event('input',{bubbles:true}));}void 0");
  await click('[aria-label="选择工作空间"]');await wait("document.querySelector('.workspace-options')");assert.doesNotMatch(await evaluate("document.querySelector('.workspace-popover').textContent"),/离线本地项目|打开本地文件夹/);
  win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});await wait("!document.querySelector('.workspace-popover')");
  await capture('cloud-assistant');win.setContentSize(390,844);await delay(150);assert.equal(await evaluate('document.documentElement.scrollWidth>innerWidth+1'),false);await capture('cloud-assistant-narrow');win.setContentSize(1320,900);
  await click('.send-button');await wait("location.hash.startsWith('#/task/')");const cloudTasks=await state();assert.equal(cloudTasks.at(-1).prompt,'云端任务验收');assert.equal(cloudTasks.at(-1).workspace_id,cloudId);assert.equal(cloudTasks.at(-1).scene_context,null);
  await wait("document.querySelector('a[href=\"#/cloud\"]').classList.contains('selected')");
  await click('a[href="#/cloud"]');await wait("document.querySelector('.cloud-history')?.textContent.includes('云端任务验收')");
  await textClick('.cloud-filters button','已结束');await wait("!document.querySelector('.cloud-task-row')");
  await textClick('.cloud-filters button','进行中');await wait("document.querySelector('.cloud-task-row')");
  const reload=new Promise(done=>win.webContents.once('did-finish-load',done));win.reload();await reload;await wait("document.querySelector('.cloud-history')?.textContent.includes('云端任务验收')");
  assert.equal(await evaluate("document.querySelectorAll('.cloud-task-row .task-actions-trigger').length>0"),true);
  checks.push('Cloud assistant is a first-class sidebar page with complete Composer controls, cloud-only submission, filtered task history and management. Cloud tasks retain sidebar selection and survive reload; narrow layout fits.');
  await evaluate("location.hash='/';void 0");await wait("document.querySelector('.template-textarea')");
  await click('#scene-tab-office');await textClick('.suggestion-chip','文档处理');await fill('账号内的未发送草稿');
  // Use the same store action as the real account menu, exercising watchers and the remount.
  await evaluate("document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('zelos').signOut();void 0");
  await wait("!document.querySelector('.composer-scene') && document.querySelector('.template-textarea')?.value===''");
  await click('#scene-tab-code');assert.equal(await draft(),'');await click('#scene-tab-office');assert.equal(await draft(),'');
  await textClick('.suggestion-chip','金融服务');await hover(0);await wait("document.querySelector('.template-preview')");assert.equal(await draft(),'');
  checks.push('Logout clears all mode drafts and scene selections; guests can still browse and preview templates.');
  // Only the intentionally injected 503 may be logged by Chromium.
  assert.deepEqual(errors.filter(message=>!message.includes('503')),[]);
  console.log(JSON.stringify({ok:true,checks,output}));writeFileSync(join(output,'checks.json'),JSON.stringify({checks},null,2));
 } catch(error) {await capture('failure');throw error;}
 finally {win.destroy();await fetch(runtime.controlUrl+'/__stop',{method:'POST'});app.quit();}
}).catch(error=>{console.error(error.stack);app.exit(1)});
