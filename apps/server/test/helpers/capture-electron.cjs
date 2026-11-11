const {app,BrowserWindow,WebContentsView,session,desktopCapturer,nativeImage}=require('electron');
const {createServer}=require('node:http');
const {writeFile}=require('node:fs/promises');
const {join}=require('node:path');
const assert=require('node:assert/strict');
const {BrowserCdp}=require('../../../desktop/main/browser-cdp.cjs');
const {createPreviewRenderer}=require('../../../desktop/main/preview-renderer.cjs');
const {captureWindow}=require('../../../desktop/main/capture-image.cjs');
app.setPath('userData',process.argv[2]);app.on('window-all-closed',()=>{});
const colors={parent:[20,80,140],child:[180,40,60]};
function pixels(image,color){let count=0;const bytes=image.toBitmap();for(let i=0;i<bytes.length;i+=4)if(Math.abs(bytes[i]-color[2])<12&&Math.abs(bytes[i+1]-color[1])<12&&Math.abs(bytes[i+2]-color[0])<12)count++;return count;}
async function run(){
 await app.whenReady();
 const server=createServer((req,res)=>{const color=req.url==='/child'?colors.child:colors.parent;res.setHeader('Content-Type','text/html');res.end(`<title>Capture ready</title><style>html,body{margin:0;width:100%;height:100%;background:rgb(${color})}</style>`);});
 await new Promise(done=>server.listen(0,'127.0.0.1',done));const origin='http://127.0.0.1:'+server.address().port;
 let window,view,cdp;const previews=[],nativeFailures=[];
 const observe=(promise,path)=>promise.then(image=>{if(image.isEmpty())nativeFailures.push({path,error:'empty native image'});return image;},error=>{nativeFailures.push({path,error:error.message});throw error;});
 try{
  window=new BrowserWindow({show:false,width:640,height:480,useContentSize:true,paintWhenInitiallyHidden:true,webPreferences:{sandbox:true,backgroundThrottling:false}});
  await window.loadURL(origin+'/');
  const wc=window.webContents,capture=wc.capturePage.bind(wc);let browserCaptures=0;
  wc.capturePage=(...args)=>{if(++browserCaptures===1)return Promise.reject(Error('UnknownVizError'));return observe(capture(...args),'browser');};
  cdp=new BrowserCdp(wc,()=>{});const browser=await cdp.screenshot(new AbortController().signal);wc.capturePage=capture;
  assert.ok(pixels(nativeImage.createFromBuffer(Buffer.from(browser.image,'base64')),colors.parent)>100);
  const hiddenPreserved=!window.isVisible();assert.ok(hiddenPreserved);
  await writeFile(join(process.argv[3],'browser.jpg'),Buffer.from(browser.image,'base64'));
  function PreviewWindow(options){const win=new BrowserWindow(options),record={window:win,captures:0};previews.push(record);
   const original=win.webContents.capturePage.bind(win.webContents);
   win.webContents.capturePage=(...args)=>{if(++record.captures===1)return Promise.reject(Error('Current display surface not available for capture'));return observe(original(...args),'preview');};return win;}
  const render=createPreviewRenderer({BrowserWindow:PreviewWindow,session}),baseUrl=origin+'/'+'a'.repeat(43)+'/';
  const preview=await render({baseUrl,url:baseUrl},new AbortController().signal);
  assert.equal(preview.pages.length,2);
  for(const page of preview.pages){const bytes=Buffer.from(page.base64,'base64'),image=nativeImage.createFromBuffer(bytes);
   // Native pixels follow the display scale and available window bounds.
   assert.ok(image.getSize().width>=300&&image.getSize().height>=300);assert.ok(pixels(image,colors.parent)>100);
   await writeFile(join(process.argv[3],page.name+'.png'),bytes);}
  view=new WebContentsView({webPreferences:{sandbox:true,backgroundThrottling:false}});window.contentView.addChildView(view);view.setBounds({x:200,y:100,width:220,height:200});
  await view.webContents.loadURL(origin+'/child');window.showInactive();let windowCaptures=0;
  const source={getSources:options=>++windowCaptures===1?Promise.resolve([]):desktopCapturer.getSources(options)};
  const native=await captureWindow(window,source),parentPixels=pixels(native,colors.parent),childPixels=pixels(native,colors.child);
  assert.ok(parentPixels>100&&childPixels>100,JSON.stringify({parentPixels,childPixels}));
  await writeFile(join(process.argv[3],'native-window.png'),native.toPNG());
  const report={browserCaptures,previewCaptures:previews.map(item=>item.captures),windowCaptures,hiddenPreserved,parentPixels,childPixels,nativeFailures};
  await writeFile(join(process.argv[3],'capture-proof.json'),JSON.stringify(report,null,2));return report;
 }finally{
  cdp?.dispose();if(view&&!view.webContents.isDestroyed())view.webContents.close();
  for(const item of previews)if(!item.window.isDestroyed())item.window.destroy();if(window&&!window.isDestroyed())window.destroy();
  server.closeAllConnections();await new Promise(done=>server.close(done));
 }
}
run().then(result=>process.send(result,()=>app.quit()),error=>process.send({error:error.stack+'\nGPU: '+JSON.stringify(app.getGPUFeatureStatus())},()=>app.exit(1)));
