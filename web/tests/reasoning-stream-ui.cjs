const {app,BrowserWindow}=require('electron');
const {join}=require('node:path');
const {mkdirSync,writeFileSync}=require('node:fs');
const assert=require('node:assert/strict');
const output=join(__dirname,'../qa/reply-layout-2026-10-07');mkdirSync(output,{recursive:true});
app.setPath('userData',join(__dirname,'../../desktop/.qa/reasoning-stream-profile'));app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
  const win=new BrowserWindow({width:1000,height:800,show:false,webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,backgroundThrottling:false}});
  const evaluate=code=>win.webContents.executeJavaScript(code),delay=ms=>new Promise(r=>setTimeout(r,ms));
  const errors=[];win.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message)});
  async function load(){await win.loadURL(process.argv[2]);for(let n=0;n<160;n++){if(await evaluate('Boolean(window.audit && document.querySelector(".reasoning-block"))'))return;await delay(50);}throw Error('Reasoning fixture did not load');}
  await load();
  await evaluate(`audit.thinking('Closed reasoning paragraph.\\n\\n'.repeat(12000));void 0`);await delay(100);
  assert.equal(await evaluate(`document.querySelectorAll('.reasoning-content .markdown-body').length`),0,'collapsed reasoning does not parse or mount long Markdown');
  await evaluate(`audit.thinking('Closed reasoning updated.\\n\\n'.repeat(12000));void 0`);await delay(100);
  assert.equal(await evaluate(`document.querySelectorAll('.reasoning-content .markdown-body').length`),0,'streaming updates remain lazy while collapsed');
  await load();
  const initial='A completed paragraph stays in place.\n\n'+Array.from({length:20},(_,n)=>'Completed reasoning paragraph '+n+'. '+ 'Context remains visible and readable. '.repeat(4)).join('\n\n')+'\n\nConsidering **constraints** and ';
  await evaluate(`audit.thinking(${JSON.stringify(initial)});void 0`);await delay(100);
  const beforeExpand=await evaluate(`document.querySelector('.conversation-scroll').scrollTop`);
  await evaluate(`document.querySelector('.reasoning-block summary').click();void 0`);await delay(120);
  const afterExpand=await evaluate(`document.querySelector('.conversation-scroll').scrollTop`);
  await evaluate(`{
    const details=document.querySelector('.reasoning-block'),process=document.querySelector('.reply-process'),p=details.querySelector('p');
    const range=document.createRange();range.setStart(p.firstChild,0);range.setEnd(p.firstChild,11);getSelection().removeAllRanges();getSelection().addRange(range);
    audit.before={details,process,p};audit.metrics={detailsReplaced:0,paragraphReplaced:0,closedFrames:0,removedParagraphs:0,maxScrollJump:0,frames:0};
    let top=document.querySelector('.conversation-scroll').scrollTop;
    const observer=new MutationObserver(records=>{for(const record of records)for(const node of record.removedNodes)if(node===p||node.contains?.(p))audit.metrics.removedParagraphs++;});observer.observe(document.querySelector('.assistant-message'),{childList:true,subtree:true});audit.observer=observer;
    function sample(){const next=document.querySelector('.reasoning-block');audit.metrics.frames++;if(next!==details)audit.metrics.detailsReplaced++;if(next?.querySelector('p')!==p)audit.metrics.paragraphReplaced++;if(!next?.open||!process.open)audit.metrics.closedFrames++;const current=document.querySelector('.conversation-scroll').scrollTop;audit.metrics.maxScrollJump=Math.max(audit.metrics.maxScrollJump,Math.abs(current-top));top=current;audit.raf=requestAnimationFrame(sample);}audit.raf=requestAnimationFrame(sample);
  }void 0`);
  for(let n=1;n<=40;n++){await evaluate(`audit.thinking(${JSON.stringify(initial+'next detail '.repeat(n))});void 0`);await delay(55);}
  let formatted=initial+'next detail '.repeat(40);
  for(const chunk of ['\n\n##',' A heading','\n\n-',' A list item','\n- More **','details','**','\n\n```','js\n','const value = ','1;\n','```']){formatted+=chunk;await evaluate(`audit.thinking(${JSON.stringify(formatted)});void 0`);await delay(65);}
  const thinking=await evaluate('({...audit.metrics})');
  for(let n=1;n<=30;n++){await evaluate(`audit.answer(${JSON.stringify('Response content. '.repeat(n))});void 0`);await delay(55);}
  const answering=await evaluate('({...audit.metrics})');
  assert.equal(await evaluate('getSelection().toString()'),'A completed');
  await evaluate('cancelAnimationFrame(audit.raf);audit.observer.disconnect();void 0');
  writeFileSync(join(output,'expanded.png'),(await win.webContents.capturePage()).toPNG());
  await evaluate('audit.finish();void 0');await delay(100);
  const inspectedStaysOpenAtCompletion=await evaluate(`document.querySelector('.reply-process').open&&document.querySelector('.reasoning-block').open&&document.querySelector('.reasoning-block')===audit.before.details`);

  await load();
  await evaluate(`audit.thinking('Short reasoning.');audit.answer('First response.');void 0`);await delay(100);
  await evaluate(`document.querySelector('.reply-process > summary').click();void 0`);await delay(80);
  const manualCloseBefore=await evaluate('document.querySelector(".reply-process").open');
  await evaluate(`audit.answer('Response content extended after the user closes the process.');void 0`);await delay(150);
  const manualCloseAfter=await evaluate('document.querySelector(".reply-process").open');
  // Keyboard activation produces a click with detail=0. An offscreen window
  // cannot receive OS keystrokes, so exercise that activation without focus theft.
  await evaluate(`{const summary=document.querySelector('.reply-process > summary');summary.focus();summary.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,detail:0}));}void 0`);await delay(100);
  const keyboardClickReopened=await evaluate('document.querySelector(".reply-process").open');
  await evaluate('audit.finish();void 0');await delay(100);
  const manualOpenAtCompletion=await evaluate('document.querySelector(".reply-process").open');

  await load();await evaluate(`audit.thinking('Uninspected reasoning.');audit.answer('Complete response.');void 0`);await delay(100);await evaluate('audit.finish();void 0');await delay(100);
  const untouchedAutoClosed=await evaluate('!document.querySelector(".reply-process").open');

  await load();
  await evaluate(`audit.thinking('先检查字号与段落间距，再核对思考和工具块的衔接。');audit.answer(${JSON.stringify('## 更紧凑的回复排版\n\n正文调整为 14px，段落与块之间保持清晰、自然的间距。\n\n第二段文字与上一段连续衔接，流式输出时也保持一致的节奏。\n\n- 保留标题层次与列表结构\n- 思考箭头在悬停或键盘聚焦时显示\n\n```js\nconst message = "Hello, Zelos";\nconsole.log(message);\n```\n\n| 项目 | 调整 |\n| --- | --- |\n| 正文 | 14px |\n| 段落间距 | 10px |\n\n> 引用仍然保持清楚的层级。')});void 0`);await delay(200);
  const layout=await evaluate(`(()=>{const root=document.querySelector('.assistant-message > .reply-content'),body=root.querySelector('.markdown-body');return {font:getComputedStyle(body).fontSize,lineHeight:getComputedStyle(body).lineHeight,paragraphGap:getComputedStyle(body.querySelector('p')).marginBottom,headingFont:getComputedStyle(body.querySelector('h2')).fontSize,codeGap:getComputedStyle(body.querySelector('.code-block')).marginTop,arrow:getComputedStyle(document.querySelector('.reasoning-chevron')).opacity,processArrow:getComputedStyle(document.querySelector('.reply-process > summary > svg')).opacity};})()`);
  assert.equal(layout.font,'14px');assert.equal(layout.lineHeight,'24.5px');assert.equal(layout.paragraphGap,'10px');assert.equal(layout.headingFont,'18px');assert.equal(layout.codeGap,'12px');assert.equal(layout.arrow,'0');assert.equal(layout.processArrow,'0');
  writeFileSync(join(output,'compact-reply.png'),(await win.webContents.capturePage()).toPNG());
  const summaryPoint=await evaluate(`(()=>{const r=document.querySelector('.reasoning-block summary').getBoundingClientRect();return {x:Math.round(r.x+8),y:Math.round(r.y+r.height/2)}})()`);
  win.webContents.sendInputEvent({type:'mouseMove',...summaryPoint});await delay(220);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.reasoning-chevron')).opacity`),'1');
  win.webContents.sendInputEvent({type:'mouseMove',x:950,y:750});await delay(220);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.reasoning-chevron')).opacity`),'0');
  win.webContents.debugger.attach('1.3');await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  await evaluate(`document.querySelector('.reply-process > summary').focus();void 0`);
  await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await delay(220);
  assert.equal(await evaluate(`document.activeElement===document.querySelector('.reasoning-block summary')`),true);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.reasoning-chevron')).opacity`),'1');
  await evaluate(`document.querySelector('.reasoning-block summary').click();document.activeElement.blur();document.documentElement.classList.add('dark');void 0`);await delay(220);
  writeFileSync(join(output,'compact-reply-dark-expanded.png'),(await win.webContents.capturePage()).toPNG());

  await load();await evaluate(`audit.thinking('Scroll verification.');audit.answer(${JSON.stringify('A response paragraph.\n\n'.repeat(60))});void 0`);await delay(150);
  const followingBeforeInspect=await evaluate(`(()=>{const e=document.querySelector('.conversation-scroll');return e.scrollHeight-e.clientHeight-e.scrollTop<2&&e.scrollTop>0})()`);
  await evaluate(`document.querySelector('.reasoning-block summary').click();void 0`);await delay(80);
  const pausedTop=await evaluate(`document.querySelector('.conversation-scroll').scrollTop`);
  await evaluate(`audit.answer(${JSON.stringify('A response paragraph.\n\n'.repeat(80))});void 0`);await delay(150);
  const pausedTopAfter=await evaluate(`document.querySelector('.conversation-scroll').scrollTop`);
  await evaluate('audit.scroll.jumpToBottom();void 0');await delay(100);
  await evaluate(`audit.answer(${JSON.stringify('A response paragraph.\n\n'.repeat(90))});void 0`);await delay(150);
  const followingRestored=await evaluate(`(()=>{const e=document.querySelector('.conversation-scroll');return e.scrollHeight-e.clientHeight-e.scrollTop<2})()`);
  const result={layout,beforeExpand,afterExpand,thinking,answering,inspectedStaysOpenAtCompletion,manualCloseBefore,manualCloseAfter,keyboardClickReopened,manualOpenAtCompletion,untouchedAutoClosed,followingBeforeInspect,pausedTop,pausedTopAfter,followingRestored,errors};
  writeFileSync(join(output,'checks.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
  assert.equal(afterExpand,beforeExpand);
  for(const metrics of [thinking,answering]){assert(metrics.frames>20);for(const key of ['detailsReplaced','paragraphReplaced','closedFrames','removedParagraphs','maxScrollJump'])assert.equal(metrics[key],0,key);}
  assert.equal(inspectedStaysOpenAtCompletion,true);assert.equal(manualCloseBefore,false);assert.equal(manualCloseAfter,false);assert.equal(keyboardClickReopened,true);assert.equal(manualOpenAtCompletion,true);assert.equal(untouchedAutoClosed,true);
  assert.equal(followingBeforeInspect,true);assert.equal(pausedTopAfter,pausedTop);assert.equal(followingRestored,true);
  assert.deepEqual(errors,[]);
  win.destroy();app.quit();
}).catch(error=>{console.error(error.stack);app.exit(1)});
