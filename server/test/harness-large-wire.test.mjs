import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sendWire,WireReceiver} from '../dist/plugin-wire.mjs';
import {PluginProcess} from '../dist/plugin-process.js';

test('large private frames preserve Unicode, reject corruption and remove spool files',async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-wire-fixture-')),directory=join(root,'spool'),receiver=new WireReceiver(directory);
 try{
  const value={content:'汉😀'.repeat(400000)},frames=[];sendWire(value,line=>frames.push(JSON.parse(line)));assert.ok(frames.length>3);
  let result;for(const frame of frames)result=receiver.receive(frame)||result;assert.deepEqual(result,value);assert.deepEqual(await readdir(directory),[]);
  receiver.receive(frames[0]);assert.throws(()=>receiver.receive({...frames[1],offset:1}),/顺序/);assert.deepEqual(await readdir(directory),[]);
 }finally{receiver.close();await rm(root,{recursive:true,force:true});}
});

test('worker round-trips a single 40 MiB request, host callback and result without killing its session',{timeout:30000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-wire-worker-')),pkg=join(root,'package');await mkdir(pkg);
 await writeFile(join(root,'settings.json'),JSON.stringify({packages:[pkg]}));
 await writeFile(join(pkg,'package.json'),JSON.stringify({name:'wire',version:'1.0.0',type:'module',pi:{extensions:['index.ts']}}));
 await writeFile(join(pkg,'index.ts'),`export default pi=>{pi.registerCommand('echo',{handler:async(args,ctx)=>{await ctx.ui.input('roundtrip',args);return args;}});}`);
 const worker=PluginProcess.local(root);
 try{
  await worker.request({type:'load',cwd:root,packages:[{directory:root}]});const text='😀中文'.repeat(4*1024*1024),length=Buffer.byteLength(text);assert.ok(length>=40*1024*1024);
  let callbacks=0;const result=await worker.request({type:'command',extension:0,name:'echo',args:text,snapshot:{sessionId:'fixture'}},undefined,async request=>{assert.equal(request.method,'ui.input');assert.equal(request.args[1],text);callbacks++;return text;});
  assert.equal(result,text);assert.equal(callbacks,1);assert.equal(worker.closed,false);
 }finally{await worker.close();await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
