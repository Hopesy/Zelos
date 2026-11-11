import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {mkdtemp,rm,mkdir} from 'node:fs/promises';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';

const require=createRequire(import.meta.url);
const {BrowserCdp}=require('../../desktop/main/browser-cdp.cjs');
const {createPreviewRenderer}=require('../../desktop/main/preview-renderer.cjs');
const {capturePage,captureWindow}=require('../../desktop/main/capture-image.cjs');
const bytes=Buffer.from('verified native image');
const image={isEmpty:()=>false,toJPEG:()=>bytes,toPNG:()=>bytes};
const empty={isEmpty:()=>true};
function contents(capture){
 const wc=new EventEmitter();let destroyed=false;
 Object.assign(wc,{debugger:new EventEmitter(),isDestroyed:()=>destroyed,capturePage:capture,
  invalidate:()=>{wc.repaints++;},repaints:0,destroy:()=>{destroyed=true;wc.emit('destroyed');}});
 return wc;
}

test('browser screenshot recovers a transient compositor error and an empty frame without replaying page actions',async()=>{
 let calls=0;const wc=contents(async(rect,options)=>{
  assert.equal(rect,undefined);assert.deepEqual(options,{stayHidden:true,stayAwake:true});
  if(++calls===1)throw Error('UnknownVizError');if(calls===2)return empty;return image;
 });
 const result=await new BrowserCdp(wc,()=>{}).screenshot(new AbortController().signal);
 assert.equal(Buffer.from(result.image,'base64').toString(),bytes.toString());assert.equal(calls,3);assert.equal(wc.repaints,2);
});

test('preview retries capture within each loaded viewport and releases both native windows',async()=>{
 const windows=[],loaded=[],signal=new AbortController().signal;
 class Window{
  constructor(){this.closed=false;windows.push(this);let calls=0;this.webContents=contents(async()=>{if(++calls===1)throw Error('UnknownVizError');return image;});
   Object.assign(this.webContents,{setWebRTCIPHandlingPolicy(){},setWindowOpenHandler(){},loadURL:async url=>loaded.push(url),
    executeJavaScriptInIsolatedWorld:async()=>({title:'Ready',missing:0,overflow:false})});}
  isDestroyed(){return this.closed;}
  destroy(){this.closed=true;this.webContents.destroy();}
 }
 const isolated={on(){},setPermissionRequestHandler(){},setPermissionCheckHandler(){},
  webRequest:{onBeforeRequest(){},onErrorOccurred(){},onCompleted(){}},clearStorageData:async()=>{},closeAllConnections:async()=>{}};
 const render=createPreviewRenderer({BrowserWindow:Window,session:{fromPartition:()=>isolated}});
 const baseUrl='http://127.0.0.1:1234/'+'a'.repeat(43)+'/';
 const result=await render({baseUrl,url:baseUrl},signal);
 assert.equal(result.pages.length,2);assert.deepEqual(loaded,[baseUrl,baseUrl]);
 assert.ok(windows.every(window=>window.closed&&window.webContents.repaints===1));
});

test('native window capture waits for its exact source and a populated thumbnail',async()=>{
 let calls=0;const wc=contents(),window={webContents:wc,getMediaSourceId:()=> 'window:42:0'};
 const capturer={getSources:async options=>{
  assert.deepEqual(options.types,['window']);calls++;
  return [{id:'window:other:0',thumbnail:image},...(calls===1?[]:[{id:'window:42:0',thumbnail:calls===2?empty:image}])];
 }};
 assert.equal(await captureWindow(window,capturer),image);assert.equal(calls,3);assert.equal(wc.repaints,2);
});

test('capture surfaces permanent errors immediately and limits transient failures',async()=>{
 const denied=Error('permission denied');let calls=0;
 const wc=contents(async()=>{calls++;throw denied;});
 await assert.rejects(capturePage(wc),error=>error===denied);assert.equal(calls,1);assert.equal(wc.repaints,0);
 wc.capturePage=async()=>{calls++;throw Error('UnknownVizError');};calls=0;
 await assert.rejects(capturePage(wc),error=>error.code==='CAPTURE_NOT_READY'&&error.cause.message==='UnknownVizError');
 assert.equal(calls,5);assert.equal(wc.listenerCount('destroyed'),0);
});

test('capture cancellation interrupts repaint backoff without a later native call',async()=>{
 const controller=new AbortController(),reason=Error('user cancelled');let calls=0;
 const wc=contents(async()=>{calls++;return empty;});wc.invalidate=()=>controller.abort(reason);
 await assert.rejects(capturePage(wc,{signal:controller.signal}),error=>error===reason);
 await delay(130);assert.equal(calls,1);assert.equal(wc.listenerCount('destroyed'),0);
});

test('a hung capture has a deadline and a late native result never starts another attempt',async()=>{
 let finish,calls=0;const wc=contents(()=>{calls++;return new Promise(resolve=>finish=resolve);});
 await assert.rejects(capturePage(wc,{timeoutMs:20}),{code:'CAPTURE_TIMEOUT'});
 finish(empty);await delay(130);assert.equal(calls,1);assert.equal(wc.repaints,0);assert.equal(wc.listenerCount('destroyed'),0);
});

test('destroying the target interrupts an in-flight capture and pre-aborted calls do no work',async()=>{
 let finish,calls=0;const wc=contents(()=>{calls++;return new Promise(resolve=>finish=resolve);});
 const pending=capturePage(wc);wc.destroy();
 await assert.rejects(pending,{code:'CAPTURE_TARGET_DESTROYED'});finish(empty);
 const reason=Error('already cancelled');await assert.rejects(capturePage(wc,{signal:AbortSignal.abort(reason)}),error=>error===reason);
 assert.equal(calls,1);assert.equal(wc.listenerCount('destroyed'),0);
});

test('real Electron captures hidden pages, both preview viewports and a native window containing a child view',{timeout:45000},async t=>{
 const directory=await mkdtemp(join(tmpdir(),'zelos-capture-'));
 const artifacts=process.env.ZELOS_TEST_ARTIFACTS||join(directory,'proofs');await mkdir(artifacts,{recursive:true});
 let child,exited;
 t.after(async()=>{
  if(child&&child.exitCode===null&&child.signalCode===null){child.kill();await exited;}
  const inside=relative(resolve(tmpdir()),resolve(directory));assert.ok(inside.startsWith('zelos-capture-')&&!isAbsolute(inside)&&!inside.startsWith('..'));
  await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 });
 const electron=createRequire(new URL('../../desktop/package.json',import.meta.url))('electron');
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;delete env.NODE_OPTIONS;
 child=spawn(electron,[fileURLToPath(new URL('./helpers/capture-electron.cjs',import.meta.url)),join(directory,'profile'),artifacts],{env,windowsHide:true,stdio:['ignore','ignore','pipe','ipc']});
 let stderr='';child.stderr.on('data',chunk=>stderr=(stderr+chunk).slice(-6000));
 exited=new Promise(done=>child.once('close',done));
 const report=await new Promise((done,fail)=>{
  child.once('error',fail);child.once('message',value=>value.error?fail(Error(value.error+'\n'+stderr)):done(value));
  child.once('close',code=>fail(Error('Capture fixture exited '+code+'\n'+stderr)));
 });
 assert.equal(await exited,0,stderr);assert.ok(report.browserCaptures>=2&&report.browserCaptures<=5);assert.equal(report.previewCaptures.length,2);
 assert.ok(report.previewCaptures.every(count=>count>=2&&count<=5));
 assert.ok(report.windowCaptures>=2&&report.windowCaptures<=5);assert.equal(report.hiddenPreserved,true);
 assert.ok(report.parentPixels>100&&report.childPixels>100,JSON.stringify(report));
 t.diagnostic(JSON.stringify(report));
});
