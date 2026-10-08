const {app,BrowserWindow}=require('electron');
const {readFileSync,mkdirSync,writeFileSync}=require('node:fs');
const {join}=require('node:path'),assert=require('node:assert/strict');
const output=join(__dirname,'../qa/product-simplification-2026-10-08');mkdirSync(output,{recursive:true});
app.setPath('userData',join(__dirname,'../../desktop/.qa/simplification'));app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
 const runtime=JSON.parse(readFileSync(process.argv[2],'utf8')),errors=[],checks=[];
 const win=new BrowserWindow({width:1180,height:860,show:false,webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,backgroundThrottling:false}});
 const evaluate=source=>win.webContents.executeJavaScript(source);
 const run=(fn,...args)=>evaluate('('+fn.toString()+')('+args.map(value=>JSON.stringify(value)).join(',')+')');
 win.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});
 const wait=async source=>{for(let i=0;i<250;i++){if(await evaluate('Boolean('+source+')'))return;await new Promise(done=>setTimeout(done,60));}throw Error('Timed out: '+source+'\n'+await evaluate('document.body.innerText'));};
 const click=selector=>run(selector=>document.querySelector(selector).click(),selector);
 const button=label=>run(label=>{const el=[...document.querySelectorAll('button')].find(el=>el.getClientRects().length&&el.textContent.trim()===label);if(!el)throw Error('Button not found: '+label);el.click();},label);
 const input=(selector,value)=>run((selector,value)=>{const e=document.querySelector(selector);e.value=value;e.dispatchEvent(new Event('input',{bubbles:true}));},selector,value);
 const route=async path=>{await run(path=>{location.hash='#'+path;},path);};
 const snapshot=async name=>{await new Promise(done=>setTimeout(done,180));writeFileSync(join(output,name+'.png'),(await win.webContents.capturePage()).toPNG());};
 const close=async()=>{await run(()=>{const buttons=[...document.querySelectorAll('[role=dialog] button')];const el=buttons.find(e=>e.getAttribute('aria-label')==='关闭')||buttons.find(e=>e.getAttribute('data-slot')==='dialog-close')||buttons.find(e=>e.textContent.trim()==='Close');if(el)el.click();else document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));});await wait("!document.querySelector('[role=dialog]')");};
 const api=(method,path,payload)=>run(async(method,path,payload)=>{const r=await fetch('/api'+path,{method,headers:{'Content-Type':'application/json'},...(payload===undefined?{}:{body:JSON.stringify(payload)})});const value=await r.json();if(!r.ok)throw Error(JSON.stringify(value));return value;},method,path,payload);
 const fits=async()=>assert.equal(await evaluate('document.documentElement.scrollWidth>innerWidth+1'),false);
 try{
  await win.loadURL(runtime.fixtureUrl);await wait("document.querySelector('#model-tab-connection')");
  assert.doesNotMatch(await evaluate("document.querySelector('.settings-nav').innerText"),/MCP 工具|智能体|记忆与进化/);
  await click('#model-tab-generation');assert.equal(await evaluate("document.querySelector('.model-capabilities').getClientRects().length"),0);await snapshot('model-reply');
  await click('#model-tab-advanced');assert.equal(await evaluate("document.querySelector('.runtime-settings').open"),false);await click('.runtime-settings>summary');
  await input('[aria-label="高级运行参数 JSON"]','{"httpIdleTimeoutMs":150000}');await click('.model-actions button[type=submit]');await wait("document.querySelector('.model-actions button[type=submit]').disabled");
  assert.equal((await api('GET','/models')).options.harness.httpIdleTimeoutMs,150000);checks.push('Model defaults remain concise and developer parameters still save.');
  await input('[aria-label="高级运行参数 JSON"]','{');assert.equal(await evaluate("document.querySelector('[aria-label=\"高级运行参数 JSON\"]').checkValidity()"),false);await click('.runtime-settings [aria-label="恢复系统默认运行参数"]');assert.equal(await evaluate("document.querySelector('[aria-label=\"高级运行参数 JSON\"]').checkValidity()"),true);

  await route('/market/connectors');await wait("document.querySelector('.plugin-views')");
  await button('我的连接器');await wait("document.querySelector('.mcp-card')");
  assert.doesNotMatch(await evaluate("document.querySelector('.mcp-settings').innerText"),/工作空间策略|全部工作空间|云端连接|测试连接/);
  await snapshot('connectors');await button('设置');await wait("document.querySelector('.mcp-form')");
  assert.equal(await evaluate("document.querySelector('.mcp-form .mcp-oauth-options').open"),false);assert.equal(await evaluate("document.querySelector('.mcp-form').querySelectorAll('select[required]').length"),0);await snapshot('connector-edit');await close();checks.push('One connector management entry and a compact optional advanced form.');

  await route('/market/extensions');await wait("document.querySelector('.package-name')");
  assert.equal(await evaluate("document.querySelector('.package-install-panel')?.getClientRects().length||0"),0);
  assert.equal(await evaluate("document.querySelector('.package-row-actions [title=配置资源]')"),null);
  await snapshot('extensions');await button('添加扩展包');await wait("document.querySelector('.package-install-panel')");await snapshot('extension-add');await close();
  await button('开发者工具');await wait("document.querySelector('.package-developer-resources')");await run(()=>document.querySelector('.package-developer-resources>div>button').click());await input('[aria-label="包内资源规则"]','{"skills":[]}');await button('保存资源选择');await wait("!document.querySelector('.package-resource-editor')");await close();checks.push('Install and developer resource rules are available without occupying the extension list.');

  const project=await api('POST','/projects',{title:'研究资料',description:'相关对话'});
  await run(async()=>{await document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('zelos').refresh();});
  await route('/workspaces');await wait("document.querySelector('.space-card')");await button('详情');await wait("document.querySelector('.space-detail-tabs')");
  assert.doesNotMatch(await evaluate("document.querySelector('.space-detail-tabs').innerText"),/文件/);
  await button('工作指令');await input('.space-instructions textarea','图表使用中文标注。');await button('保存');await wait("document.querySelector('.detail-notice')");assert.equal((await api('GET','/workspaces/'+runtime.workspaceId)).instructions,'图表使用中文标注。');await snapshot('workspace-instructions');await close();await snapshot('workspaces');checks.push('Workspace details save instructions through the versioned API.');

  await route('/projects/'+project.id);await wait("document.querySelector('.collection-detail')");assert.doesNotMatch(await evaluate("document.querySelector('.collection-detail').innerText"),/发布留言|负责人|动态|计划看板/);await snapshot('collection');
  await click('[aria-label="添加上下文"]');await button('工具');await wait("document.querySelector('.context-picker')");const before=await evaluate('location.hash');await run(()=>document.querySelector('.context-choices button').click());await wait("!document.querySelector('.context-picker')");assert.equal(await evaluate('location.hash'),before);assert.match(await evaluate("document.querySelector('.composer textarea').value"),/转换我提供的文件/);checks.push('A shortcut adds to the current draft without leaving the conversation.');
  assert.doesNotMatch(await evaluate("document.querySelector('.collection-detail nav')?.innerText || ''"),/文件/);
  await route('/library');await wait("location.hash==='#/'&&document.querySelector('.home-page')");
  assert.equal(await evaluate("document.querySelectorAll('a[href=\"#/library\"],a[href=\"#/artifacts\"]').length"),0);
  await route('/artifacts');await wait("location.hash==='#/'&&document.querySelector('.home-page')");
  checks.push('The file page, sidebar entries and workspace/project file tabs are removed; old links return to the home page.');

  await route('/task/'+runtime.simplifyTaskId);await wait("document.querySelector('.resource-load-warning')");
  await wait("document.querySelector('.conversation-page .task-actions-trigger')");
  assert.equal(await evaluate("document.querySelectorAll('.conversation-page .input-queue,.conversation-page .receipt-review,.composer .resources-trigger').length"),0);
  await button('查看原因');await wait("document.querySelector('.resources-diagnostic')?.textContent.includes('验收用加载异常')");await snapshot('resource-diagnostics');await close();
  await click('.conversation-page .task-actions-trigger');await run(()=>[...document.querySelectorAll('[role=menuitem]')].find(el=>el.textContent.includes('执行记录')).click());
  await wait("document.querySelector('.conversation-records .input-queue')&&document.querySelector('.conversation-records .receipt-review')");await run(()=>document.querySelectorAll('.conversation-records details').forEach(el=>el.open=true));await snapshot('execution-records');
  assert.match(await evaluate("document.querySelector('.conversation-records').innerText"),/已处理的补充要求/);await close();checks.push('Completed queues and receipts move to history while resource errors retain an actionable notice.');
  const skill=await api('POST','/skills',{name:'review-notes',instructions:'核对材料中的数字与来源。',kind:'skill'});await run(skill=>document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('zelos').userSkills.push(skill),skill);
  await click('[aria-label="添加上下文"]');await button('技能');await wait("document.querySelector('.context-choices')?.textContent.includes('review-notes')");await run(()=>document.querySelector('.context-choices button').click());await wait("document.querySelector('.composer textarea').value.includes('review-notes')");
  await click('[aria-label="添加上下文"]');await button('连接器');await wait("document.querySelector('.context-choices')?.textContent.includes('工具策略验收')");await run(()=>document.querySelector('.context-choices button').click());await wait("document.querySelector('.composer textarea').value.includes('工具策略验收')");assert.equal(await evaluate('location.hash'), '#/task/'+runtime.simplifyTaskId);checks.push('Skills and MCP selections append to the current conversation draft.');
  const fileSearch=await api('GET','/search?q=cloud-search-result.md&type='+encodeURIComponent('产物'));
  assert.equal(fileSearch.items[0].path,'/task/'+runtime.simplifyTaskId+'?file='+runtime.simplifyFileId);
  await route(fileSearch.items[0].path);await wait("document.querySelector('.artifact-panel')?.textContent.includes('任务内的文件预览仍然可用')");
  checks.push('Searching an artifact opens its real preview inside the owning conversation, without a standalone file page.');
  await route('/market/experts');await wait("document.querySelector('.expert-scene-card')");assert.equal(await evaluate("document.querySelectorAll('.expert-scene-card').length"),9);await snapshot('scenes');
  win.setSize(430,860);await run(()=>{document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('zelos').settings.theme='dark';});
  for(const [path,selector,name] of [['/workspaces','.space-card','workspaces-mobile'],['/market/extensions','.extension-packages','extensions-mobile'],['/projects/'+project.id,'.collection-detail','collection-mobile']]){
   await route(path);await wait('document.querySelector('+JSON.stringify(selector)+')');await fits();await snapshot(name);
  }
  assert.deepEqual(errors,[]);writeFileSync(join(output,'result.json'),JSON.stringify({checks,errors},null,2));console.log(JSON.stringify({ok:true,checks,output}));win.destroy();app.exit(0);
 }catch(error){await snapshot('failure');writeFileSync(join(output,'failure.txt'),String(error.stack)+'\n'+await evaluate('document.body.innerText')+'\n'+JSON.stringify(errors));throw error;}
}).catch(error=>{console.error(error);app.exit(1);});
