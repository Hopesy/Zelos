const {app,BrowserWindow}=require('electron');
const {join}=require('node:path');
const {mkdir,writeFile}=require('node:fs/promises');
const assert=require('node:assert/strict');
app.setPath('userData',join(__dirname,'../.qa/tool-permission-profile'));app.disableHardwareAcceleration();
let win;
app.whenReady().then(async()=>{
 win=new BrowserWindow({show:false,width:850,height:760,webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,backgroundThrottling:false}});
 const errors=[];win.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});
 const evaluate=code=>win.webContents.executeJavaScript(code),pause=ms=>new Promise(done=>setTimeout(done,ms));
 await win.loadURL(process.argv[2]);
 for(let i=0;i<100&&!await evaluate('!!document.querySelector(".permission-card")');i++)await pause(60);
 assert.equal(await evaluate('document.querySelectorAll(".permission-card").length'),2);
 const output=join(__dirname,'../.qa/tool-permission');await mkdir(output,{recursive:true});
 await writeFile(join(output,'desktop.png'),(await win.webContents.capturePage()).toPNG());
 // Pure presentation fixture: no API, task or real permission is connected.
 await evaluate('document.querySelector(".permission-actions .session").click()');
 assert.equal(await evaluate('window.selection.value'),'总是允许');
 await evaluate('document.querySelector(".permission-actions .deny").click()');
 assert.equal(await evaluate('window.selection.value'),'拒绝本次操作');
 win.setContentSize(390,840);await pause(100);
 assert.equal(await evaluate('document.documentElement.scrollWidth > innerWidth'),false);
 await writeFile(join(output,'mobile.png'),(await win.webContents.capturePage()).toPNG());
 await evaluate('document.documentElement.classList.add("dark")');await pause(100);
 await writeFile(join(output,'dark.png'),(await win.webContents.capturePage()).toPNG());
 assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,checks:['presentation action values preserved','mobile no horizontal overflow','desktop/mobile/dark screenshots'],output}));win.destroy();app.quit();
}).catch(error=>{console.error(error.stack);win?.destroy();app.exit(1);});
