const {app,BrowserWindow,clipboard,ClipboardItem}=require('electron');
const {readFileSync,writeFileSync,mkdirSync}=require('node:fs');
const {join}=require('node:path');
const assert=require('node:assert/strict');
const {installWindowPermissions}=require('../../desktop/main/permissions.cjs');
const output=join(__dirname,'../qa/clipboard-2026-09-30');mkdirSync(output,{recursive:true});
app.setPath('userData',join(__dirname,'../../desktop/.qa/clipboard-profile'));
let win,saved,lastCopied;
async function cleanup(){
  // Never log clipboard contents or overwrite a newer user copy.
  if(saved&&await clipboard.readText()===lastCopied){if(saved.length)await clipboard.write(saved);else clipboard.clear();}
  if(win&&!win.isDestroyed())win.destroy();
}
app.whenReady().then(async()=>{
  const runtime=JSON.parse(readFileSync(process.argv[2],'utf8').trim().split('\n').at(-1));
  saved=await Promise.all((await clipboard.read()).map(async item=>new ClipboardItem(Object.fromEntries(await Promise.all(item.types.map(async type=>[type,await item.getType(type)]))))));
  win=new BrowserWindow({width:1100,height:850,show:false,webPreferences:{sandbox:true,contextIsolation:true,backgroundThrottling:false}});
  const checks=[],errors=[];
  win.webContents.on('console-message',e=>{if(e.level==='error'&&!/Permissions policy|clipboard/i.test(e.message))errors.push(e.message)});
  const evaluate=s=>win.webContents.executeJavaScript(s,true);
  const wait=async s=>{for(let i=0;i<100;i++){if(await evaluate(`Boolean(${s})`))return;await new Promise(r=>setTimeout(r,50));}throw Error('Timed out: '+s)};
  const copied=async text=>{for(let i=0;i<40;i++){if(await clipboard.readText()===text){lastCopied=text;return;}await new Promise(r=>setTimeout(r,50));}throw Error('System clipboard did not contain the expected fixture text');};
  const button=".user-message-actions button[aria-label$='用户消息']";
  await win.loadURL(runtime.fixtureUrl);await wait("document.querySelector('.user-message')");win.show();win.focus();win.webContents.focus();
  await wait('document.hasFocus()');
  win.webContents.session.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
  win.webContents.session.setPermissionCheckHandler(()=>false);
  assert.equal(await evaluate("navigator.clipboard.writeText('denied-test').then(()=>false,()=>true)"),true);
  installWindowPermissions(win,()=>runtime.origin,{showMessageBox:async()=>{throw Error('Copy must not prompt for device access')}});
  const text=await evaluate("document.querySelector('.user-message').textContent");
  await evaluate("navigator.clipboard.writeText('clipboard-permission-check')");await copied('clipboard-permission-check');
  await evaluate(`document.querySelector(${JSON.stringify(button)}).click();void 0`);
  await wait("document.querySelector('[aria-label=已复制用户消息]')");await copied(text);
  assert.equal(await evaluate('navigator.clipboard.readText().then(()=>false,()=>true)'),true);
  checks.push('Reproduced desktop permission denial, then verified real system clipboard writes through the message button with production permission handlers; reads remain denied.');
  await evaluate("window.nativeWrite=navigator.clipboard.writeText.bind(navigator.clipboard);navigator.clipboard.writeText=()=>Promise.reject(new DOMException('fixture denied','NotAllowedError'));void 0");
  await evaluate("{const input=document.querySelector('.composer-textarea');input.value='保留草稿与光标';input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();input.setSelectionRange(2,5);}void 0");
  await clipboard.writeText('fallback-marker');lastCopied='fallback-marker';
  await evaluate(`document.querySelector(${JSON.stringify(button)}).click();void 0`);
  await wait("document.querySelector('[aria-label=已复制用户消息]')");
  await copied(text);
  await wait("document.activeElement===document.querySelector('.composer-textarea')&&document.activeElement.selectionStart===2&&document.activeElement.selectionEnd===5");
  assert.deepEqual(await evaluate("({focused:document.activeElement===document.querySelector('.composer-textarea'),draft:document.querySelector('.composer-textarea').value==='保留草稿与光标',start:document.querySelector('.composer-textarea').selectionStart,end:document.querySelector('.composer-textarea').selectionEnd})"),{focused:true,draft:true,start:2,end:5});
  assert.equal(await evaluate("document.querySelectorAll('textarea[readonly]').length"),0);
  checks.push('Rejected async Clipboard API falls back to actual copying and preserves the draft, focus and selected caret range.');
  // Wait for the previous success indicator to expire before testing a true failure.
  await wait("document.querySelector('[aria-label=复制用户消息]')");
  await evaluate("window.nativeCopy=document.execCommand.bind(document);document.execCommand=()=>false;void 0");
  await evaluate(`document.querySelector(${JSON.stringify(button)}).click();void 0`);
  await wait("document.body.textContent.includes('复制失败，请手动选择文本')");
  assert.equal(await evaluate("Boolean(document.querySelector('[aria-label=已复制用户消息]'))"),false);
  await evaluate("document.execCommand=window.nativeCopy;navigator.clipboard.writeText=window.nativeWrite;void 0");
  assert.deepEqual(errors,[]);checks.push('When both copy paths fail, the button reports failure and never claims success.');
  writeFileSync(join(output,'checks.json'),JSON.stringify({checks,errors},null,2));console.log(JSON.stringify({ok:true,checks}));await cleanup();app.quit();
}).catch(async error=>{console.error(error.stack);await cleanup();app.exit(1)});
