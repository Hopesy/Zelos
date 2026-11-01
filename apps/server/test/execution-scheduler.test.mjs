import test from 'node:test';
import assert from 'node:assert/strict';
import {ExecutionScheduler} from '../dist/execution-scheduler.js';
const job=(task,extra={})=>({workspace:'workspace',project:'project',task,category:'io',readOnly:false,isolated:true,...extra});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('blocked child writes do not occupy shared slots and distinct children progress',async()=>{
  const scheduler=new ExecutionScheduler({concurrency:4});let release;const held=new Promise(resolve=>release=resolve),started=[];
  const work=Array.from({length:8},(_,index)=>scheduler.run(job('a'),async()=>{started.push(`a${index}`);await held;}));
  work.push(...['b','c','d'].map(task=>scheduler.run(job(task),async()=>{started.push(task);await held;})));
  try {await tick();assert.deepEqual(started,['a0','b','c','d']);assert.equal(scheduler.running,4);assert.equal(scheduler.waiting,7);}
  finally{release();await Promise.all(work);}
  assert.deepEqual(started.filter(name=>name.startsWith('a')),Array.from({length:8},(_,index)=>`a${index}`));
  assert.equal(scheduler.running,0);assert.equal(scheduler.waiting,0);
});
test('classes and projects take turns while long jobs leave interactive capacity',async()=>{
  const scheduler=new ExecutionScheduler({concurrency:2});let release;const held=new Promise(resolve=>release=resolve),started=[];
  const first=scheduler.run(job('a',{category:'compute'}),()=>held);
  const waiting=scheduler.run(job('b',{category:'mcp'}),async()=>started.push('mcp'));
  try{await tick();assert.equal(scheduler.running,1);await scheduler.run(job('c',{category:'interactive'}),async()=>started.push('interactive'));assert.deepEqual(started,['interactive']);}
  finally{release();await Promise.all([first,waiting]);}
  const serial=new ExecutionScheduler({concurrency:1});let unlock;const barrier=serial.run(job('held'),()=>new Promise(resolve=>unlock=resolve));await tick();
  const order=[],queued=[];
  for(const [task,project]of [['a1','a'],['a2','a'],['a3','a'],['b1','b'],['b2','b']])queued.push(serial.run(job(task,{project}),async()=>order.push(task)));
  unlock();await Promise.all([barrier,...queued]);assert.deepEqual(order,['a1','b1','a2','b2','a3']);
});
test('workspace writer ordering, queue limits, cancellation and cleanup remain authoritative',async()=>{
  const scheduler=new ExecutionScheduler({concurrency:3,maxQueued:2}),controller=new AbortController();let release;
  const held=new Promise(resolve=>release=resolve),started=[];
  const first=scheduler.run(job('a',{readOnly:true}),async()=>{started.push('read');await held;},controller.signal);
  const writer=scheduler.run(job('main',{isolated:false}),async()=>started.push('writer'));
  const last=scheduler.run(job('b',{readOnly:true}),async()=>started.push('last'));
  await assert.rejects(scheduler.run(job('c'),async()=>{}),{code:'EXECUTOR_BUSY'});
  await tick();controller.abort();await tick();assert.equal(scheduler.running,1);assert.deepEqual(started,['read']);
  release();await Promise.all([first,writer,last]);assert.deepEqual(started,['read','writer','last']);
  assert.equal(scheduler.diagnostics().classes.io.cancelled,1);assert.equal(scheduler.diagnostics().classes.io.rejected,1);
  assert.ok(scheduler.diagnostics().classes.io.cancellationCleanupMs>0);
});
test('queued cancellation releases its ordering barrier immediately',async()=>{
  const scheduler=new ExecutionScheduler(),controller=new AbortController();let release;
  const first=scheduler.run(job('a',{readOnly:true}),()=>new Promise(resolve=>release=resolve));await tick();
  const waiting=scheduler.run(job('main',{isolated:false}),async()=>assert.fail('cancelled writer'),controller.signal);
  const rejection=assert.rejects(waiting,{name:'AbortError'});
  const next=scheduler.run(job('b',{readOnly:true}),async()=>true);
  try{controller.abort();await rejection;assert.equal(await next,true);}finally{release();await first;}
});
