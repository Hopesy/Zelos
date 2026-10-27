const {app,BrowserWindow}=require('electron');
const {readFileSync,writeFileSync,mkdirSync}=require('node:fs');
const {join,resolve}=require('node:path');
const {createServer}=require('node:http');
const assert=require('node:assert/strict');
const output=resolve('apps/web/.qa/terminal-review');mkdirSync(output,{recursive:true});
app.setPath('userData',join(output,'electron-profile'));app.disableHardwareAcceleration();
const html=readFileSync(process.argv[2],'utf8');
const server=createServer((req,res)=>{res.setHeader('content-type','text/html; charset=utf-8');res.end(req.url==='/frame'?'<iframe style="width:100%;height:100vh;border:0" sandbox="allow-scripts allow-downloads" src="/review"></iframe>':html);});
let win;
app.whenReady().then(async()=>{
 await new Promise(done=>server.listen(0,'127.0.0.1',done));const origin='http://127.0.0.1:'+server.address().port;
 win=new BrowserWindow({show:false,width:1440,height:1000,webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,backgroundThrottling:false}});
 const errors=[];win.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});
 let child=false;
 const evaluate=code=>(child?win.webContents.mainFrame.frames[0]:win.webContents).executeJavaScript(code,true);
 const wait=async code=>{for(let i=0;i<150;i++){if(await evaluate('Boolean('+code+')'))return;await new Promise(done=>setTimeout(done,80));}throw Error('Timeout: '+code+'\n'+await evaluate('document.body.innerText'));};
 const click=id=>evaluate('document.getElementById('+JSON.stringify(id)+').click();void 0');
 const change=(selector,value)=>evaluate('{const e=document.querySelector('+JSON.stringify(selector)+');e.value='+JSON.stringify(value)+';e.dispatchEvent(new Event("change",{bubbles:true}));}void 0');
 const screenshot=async name=>{await new Promise(done=>setTimeout(done,150));writeFileSync(join(output,name+'.png'),(await win.webContents.capturePage()).toPNG());};
 await win.loadURL(origin+'/review');await wait('document.querySelector("#confirm-row")&&!document.querySelector("#confirm-row").disabled');
 if(process.argv.includes('--batch')){
   const documents=await evaluate('JSON.parse(document.querySelector("#review-data").textContent).documents.map(d=>({title:d.title,strips:d.result.terminal_strips.map(s=>({rows:s.rows.length,issues:s.rows.filter(r=>r.needs_review).length}))}))');
   assert.equal(documents.length,5);let rows=0,strips=0;
   for(const [di,doc]of documents.entries()){
     await change('#document-select',String(di));await wait('document.querySelector("#confirm-row")&&!document.querySelector("#confirm-row").disabled');
     for(const [si,strip]of doc.strips.entries()){
       await evaluate('document.querySelectorAll("#strips button")['+si+'].click();void 0');
       await change('#filter','all');assert.equal(await evaluate('document.querySelectorAll("#rows tr").length'),strip.rows);
       await change('#filter','machine');assert.equal(await evaluate('document.querySelectorAll("#rows tr").length'),strip.issues);
       rows+=strip.rows;strips++;
     }
     await change('#filter','all');await click('rotate');await click('rotate');await click('rotate');await click('rotate');
     await screenshot('review-batch-'+doc.title);
   }
   assert.equal(rows,505);assert.equal(strips,46);assert.deepEqual(errors,[]);
   const report={ok:true,documents:documents.length,strips,rows,checks:['all strip navigation','all row counts','machine review filtering','rotation across documents']};writeFileSync(join(output,'batch-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
   win.destroy();server.close();app.quit();return;
 }
 assert.equal(await evaluate('document.querySelectorAll("#rows tr").length'),7);
 await screenshot('review-025-desktop');
 await evaluate('document.querySelector("#rows tr:nth-child(2) td:nth-child(2) button").click();void 0');
 // Blur a real focused field by clicking the confirmation button. Replacing
 // editor nodes during change would swallow this click between down and up.
 await evaluate('{const e=document.querySelector("[data-field=left_line]");e.focus();e.select();}void 0');
 await win.webContents.insertText('=MANUAL-001');
 const button=await evaluate('{const r=document.querySelector("#confirm-row").getBoundingClientRect();({x:r.x+r.width/2,y:r.y+r.height/2})}');
 win.webContents.sendInputEvent({type:'mouseDown',x:Math.round(button.x),y:Math.round(button.y),button:'left',clickCount:1});
 win.webContents.sendInputEvent({type:'mouseUp',x:Math.round(button.x),y:Math.round(button.y),button:'left',clickCount:1});
 await wait('document.querySelector("#progress").textContent.includes("已确认 1 / 7")');
 await click('undo');await wait('document.querySelector("#progress").textContent.includes("已确认 0 / 7")');
 await click('question-row');await wait('document.querySelector("#progress").textContent.includes("存疑 1")');
 await click('rotate');await click('add');
 // Draw a new row inside the current fitted strip, using actual pointer events.
 await evaluate('{const c=document.querySelector("#drawing"),r=c.getBoundingClientRect();window.drawRect={x:r.x,y:r.y,w:r.width,h:r.height};}void 0');
 const r=await evaluate('window.drawRect');
 win.webContents.sendInputEvent({type:'mouseDown',x:Math.round(r.x+r.w*.45),y:Math.round(r.y+r.h*.43),button:'left',clickCount:1});
 win.webContents.sendInputEvent({type:'mouseMove',x:Math.round(r.x+r.w*.55),y:Math.round(r.y+r.h*.5),button:'left'});
 win.webContents.sendInputEvent({type:'mouseUp',x:Math.round(r.x+r.w*.55),y:Math.round(r.y+r.h*.5),button:'left',clickCount:1});
 await wait('document.querySelectorAll("#rows tr").length===8');
 await change('[data-field=terminal_no]','新增测试');await click('confirm-row');
 await click('delete-row');await click('dialog-ok');await wait('document.querySelectorAll("#rows tr").length===7');
 await click('undo');await wait('document.querySelectorAll("#rows tr").length===8');
 const downloaded=new Promise((done,reject)=>win.webContents.session.once('will-download',(_event,item)=>{item.setSavePath(join(output,'ui-export.zip'));item.once('done',(_e,status)=>status==='completed'?done():reject(Error(status)));}));
 await click('export');await downloaded;
 await evaluate('localStorage.removeItem("terminal-review:"+JSON.parse(document.querySelector("#review-data").textContent).id);void 0');
 await win.loadURL(origin+'/frame');child=true;await wait('document.querySelector("#confirm-row")&&!document.querySelector("#confirm-row").disabled');
 await change('[data-field=right_line]','opaque-preview-test');await click('question-row');
 assert.match(await evaluate('document.querySelector("#save-status").textContent'),/不能自动暂存/);
 await screenshot('review-025-sandbox');
 win.setContentSize(390,820);await new Promise(done=>setTimeout(done,200));await screenshot('review-025-mobile');
 assert.equal(await evaluate('document.documentElement.scrollWidth>innerWidth'),false);
 assert.equal(await evaluate('document.querySelector("#nav").classList.contains("hidden")'),true);
 assert.deepEqual(errors,[]);
 const report={ok:true,checks:['actual image and 7 rows','editing, confirmation, question, undo','rotated canvas row box and add/delete','real ZIP download','opaque sandbox storage fallback','mobile no overflow'],output};writeFileSync(join(output,'ui-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
 win.destroy();server.close();app.quit();
}).catch(error=>{console.error(error.stack);win?.destroy();server.close();app.exit(1);});
