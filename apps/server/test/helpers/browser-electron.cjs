const {app,BrowserWindow,WebContentsView,session,ipcMain,desktopCapturer}=require('electron');
const {resolve}=require('node:path');
const desktopRoot=process.env.ZELOS_BROWSER_DESKTOP_ROOT||resolve(__dirname,'../../../desktop');
const {BrowserHost}=require(resolve(desktopRoot,'main/browser-host.cjs'));
const {createExecution}=require(resolve(desktopRoot,'runtime/execution.cjs'));
const {createBrowserBridge}=require(resolve(desktopRoot,'main/browser-bridge.cjs'));
app.setPath('userData',process.argv[2]);
app.on('window-all-closed',()=>{});
let win,execution,bridge;const calls=new Map();
const host=new BrowserHost({BrowserWindow,WebContentsView,session,win:()=>win,dataRoot:process.argv[2],emit:value=>{process.send?.({type:'event',value});win?.webContents.send('browser:changed',{...value,ownerId:value.scope.ownerId,scope:undefined});}});
const browserReady=host.storage();browserReady.catch(()=>{});
app.whenReady().then(async()=>{
  await browserReady;
  win=new BrowserWindow({show:false,width:1400,height:1000,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:resolve(desktopRoot,'renderer/preload.cjs')}});
  await win.loadURL('about:blank');
  for(const name of ['list','open','display','hide','takeover','release','navigate','close'])ipcMain.handle('browser:'+name,(event,input)=>{if(event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw Error('Fixture sender rejected');return bridge.call(name,input);});
  win.webContents.on('did-start-navigation',details=>{if(details.isMainFrame&&!details.isSameDocument)bridge?.invalidate();});
  process.send?.({type:'ready'});
}).catch(error=>{console.error(error);app.exit(1);});
process.on('message',async message=>{
  if(message.type==='stop'){await execution?.stop();await host?.dispose();win?.destroy();app.quit();return;}
  if(message.type==='cancel'){calls.get(message.id)?.abort();return;}
  const controller=new AbortController();calls.set(message.id,controller);
  try{
    let result;const {scope,args={}}=message;
    if(message.type==='connect'){
      const [name,...value]=args.cookie.split('=');await win.webContents.session.cookies.set({url:args.origin,name,value:value.join('='),httpOnly:true});
      execution=createExecution({dataRoot:process.argv[2],resources:process.argv[2],development:{node:args.node,service:resolve(__dirname,'../..')},win:()=>win,origin:()=>args.origin,
        dialog:{showOpenDialog:async()=>({canceled:false,filePaths:[args.root]})},log:()=>{},browserHost:host});
      bridge=createBrowserBridge({host,win:()=>win,origin:()=>args.origin,execution:()=>execution});
      await execution.connect(true);result=await execution.chooseWorkspace();
    }
    else if(message.type==='execute')result=await host.execute(scope,args,controller.signal);
    else if(message.type==='display')result=host.display(scope,args.pageId,args.bounds,args.token);
    else if(message.type==='hide'){host.hide(scope,args.pageId,args.token);result={};}
    else if(message.type==='takeover')result=host.takeover(scope,args.pageId,args.version);
    else if(message.type==='release')result=host.release(scope,args.pageId,args.lease);
    else if(message.type==='human')result=await host.human(scope,args);
    else if(message.type==='inspect'){const page=host.get(scope,args.pageId);result={value:await page.cdp.evaluate(args.expression),shown:page.parent===win,bounds:page.view.getBounds(),selected:host.selected?.id};}
    else if(message.type==='reload'){host.detach();await win.loadURL('about:blank');result=host.list(scope);}
    else if(message.type==='clear'){await host.clear(value=>value.ownerId===scope.ownerId);result=host.diagnostics();}
    else if(message.type==='metrics')result={...host.diagnostics(),processes:app.getAppMetrics().map(item=>({pid:item.pid,type:item.type,workingSetMiB:item.memory.workingSetSize/1024}))};
    else if(message.type==='profile-namespace'){host.profileNamespace=()=>args.value;result={};}
    else if(message.type==='profile-stats'){result=await Promise.all([...host.profiles.values()].map(async value=>({cacheBytes:await value.session.getCacheSize(),storagePath:value.session.getStoragePath(),key:value.key,failure:value.failure?.code,workers:Object.keys(value.session.serviceWorkers.getAllRunning()).length})));}
    else if(message.type==='profile-flush'){for(const profile of host.profiles.values()){profile.session.flushStorageData();await profile.session.cookies.flushStore();}result={};}
    else if(message.type==='ui'){await win.loadURL(args.url);win.showInactive();result={};}
    else if(message.type==='ui-evaluate')result=await win.webContents.executeJavaScript(args.expression);
    else if(message.type==='ui-shot'){
      win.showInactive();await new Promise(resolve=>setTimeout(resolve,300));
      const sources=await desktopCapturer.getSources({types:['window'],thumbnailSize:{width:1800,height:1400}});
      const source=sources.find(source=>source.id===win.getMediaSourceId());
      if(!source||source.thumbnail.isEmpty())throw Error('Native window capture unavailable');
      result={image:source.thumbnail.toPNG().toString('base64')};
    }
    else throw Error('Unknown fixture operation');
    process.send?.({id:message.id,result});
  }catch(error){process.send?.({id:message.id,error:`${message.type}/${message.args?.action||''}: ${error.message}`,code:error.code});}
  finally{calls.delete(message.id);}
});
process.on('disconnect',()=>{void host?.dispose().finally(()=>app.quit());});
