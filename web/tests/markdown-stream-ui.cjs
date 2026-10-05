const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const assert = require('node:assert/strict');
app.setPath('userData', path.join(__dirname,'../../desktop/.qa/markdown-stream-profile'));
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
 const win = new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,backgroundThrottling:false}});
 const evaluate = code => win.webContents.executeJavaScript(code);
 const delay = ms => new Promise(r=>setTimeout(r,ms));
 await win.loadURL(process.argv[2]);
 for(let n=0;n<100;n++){if(await evaluate('Boolean(window.audit && document.querySelector(".code-block"))'))break;await delay(50);}
 const before = await evaluate(`(()=>{
  const p=document.querySelector('.markdown-body p'),pre=document.querySelector('.code-block pre'),button=document.querySelector('.code-copy');
  window.audit.old={p,pre,button};pre.scrollTop=120;pre.scrollLeft=180;
  const range=document.createRange();range.setStart(p.firstChild,0);range.setEnd(p.firstChild,7);getSelection().removeAllRanges();getSelection().addRange(range);button.focus();
  return {selected:getSelection().toString(),scrollTop:pre.scrollTop,scrollLeft:pre.scrollLeft,focused:document.activeElement===button};
 })()`);
 await evaluate("window.audit.state.text += '\\n\\nNew content appended after the completed code block.';void 0");
 await delay(200);
 const after = await evaluate(`(()=>{
  const p=document.querySelector('.markdown-body p'),pre=document.querySelector('.code-block pre'),button=document.querySelector('.code-copy');
  return {paragraphReplaced:p!==audit.old.p,completedCodeReplaced:pre!==audit.old.pre,selected:getSelection().toString(),scrollTop:pre.scrollTop,scrollLeft:pre.scrollLeft,focused:document.activeElement===button,tailVisible:document.body.innerText.includes('New content appended')};
 })()`);
 console.log(JSON.stringify({before,after}));
 assert.deepEqual(after,{paragraphReplaced:false,completedCodeReplaced:false,selected:'Opening',scrollTop:120,scrollLeft:180,focused:true,tailVisible:true});
 await evaluate("document.querySelector('.code-copy').click();void 0");await delay(80);
 assert.ok(await evaluate("audit.copied.startsWith('const line0')&&document.querySelector('.code-copy').textContent==='已复制'"));
 assert.equal(await evaluate("document.querySelector('.code-block pre')===audit.old.pre&&audit.old.pre.scrollTop===120"),true);
 await evaluate("audit.state.text+='\\n\\n> '+String.fromCharCode(96).repeat(3)+'js\\n> const nested = 1;\\n> '+String.fromCharCode(96).repeat(3);void 0");await delay(100);
 await evaluate("document.querySelector('[data-nested-code]').click();void 0");await delay(80);
 assert.equal(await evaluate('audit.copied'),'const nested = 1;\n');
 console.log('Stable streaming DOM, selection, scrolling, focus and top-level/nested code copying passed.');
 win.destroy();app.quit();
}).catch(e=>{console.error(e.stack);app.exit(1)});
