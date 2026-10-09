import test from 'node:test';
import assert from 'node:assert/strict';
import {streamSummary} from '../dist/model-summary.js';
import {observeModelUsage} from '../dist/model-stream-usage.js';
const model={contextWindow:100000,maxTokens:64000};
const response=(stopReason,input,output,errorMessage)=>({stopReason,errorMessage,usage:{input,output,cacheRead:0,cacheWrite:0},content:[]});

test('unknown capacity is corrected from a provider error and oversized input is reduced even when the output budget is unchanged',async()=>{
  let calls=0;const changes=[];
  const summary=await streamSummary(async(_model,context)=>{
    calls++;
    if(calls===1)return {result:async()=>response('error',0,0,'maximum context length is 8192 tokens')};
    const text=context.messages.at(-1).content[0].text;assert.ok(text.length<8192*4);
    return {result:async()=>({...response('stop',100,20),content:[{type:'text',text:'A complete compact summary.'}]})};
  },{contextWindow:1000000,maxTokens:4096},{messages:[{role:'user',timestamp:1,content:[{type:'text',text:'<conversation>'+'ordered source '.repeat(12000)+'</conversation>'}]}]},{maxTokens:1024},change=>changes.push(change));
  assert.equal((await summary.result()).stopReason,'stop');assert.ok(calls>2);assert.ok(changes.some(change=>change.contextWindow===8192));
});

test('summary truncation grows within real context space and accounts for every attempt once',async()=>{
  const requests=[],recorded=[],adjustments=[];
  const stream=await streamSummary(async(_model,_context,options)=>{
    requests.push(options.maxTokens);
    return observeModelUsage({result:async()=>response(requests.length===1?'length':'stop',60000,requests.length===1?8192:14000)},async value=>recorded.push(value.usage.output));
  },model,{messages:[]},{maxTokens:8192},change=>adjustments.push(change));
  assert.equal((await stream.result()).stopReason,'stop');await stream.result();
  assert.deepEqual(requests,[8192,16384]);assert.deepEqual(recorded,[8192,14000]);assert.equal(adjustments[0].reason,'length');
});

test('summary context errors use exact server input counts instead of repeating an oversized budget',async()=>{
  const requests=[];
  const stream=await streamSummary(async(_model,_context,options)=>{
    requests.push(options.maxTokens);
    return {result:async()=>requests.length===1?response('error',0,0,"This model's maximum context length is 100000 tokens. However, you requested 122428 tokens (70000 in the messages, 52428 in the completion). Please reduce the length of the messages or completion."):response('stop',70000,10000)};
  },model,{messages:[]},{maxTokens:52428});
  assert.equal((await stream.result()).stopReason,'stop');assert.deepEqual(requests,[52428,25904]);
});

test('summary recovery preserves cancellation, explicit model caps and terminal provider errors',async()=>{
  let calls=0;
  const capped=await streamSummary(async()=>{calls++;return {result:async()=>response('length',10000,4096)};},{...model,maxTokens:4096},{messages:[]},{maxTokens:4096});
  assert.equal((await capped.result()).stopReason,'length');assert.equal(calls,1);
  const controller=new AbortController();calls=0;
  const cancelled=await streamSummary(async()=>{calls++;return {result:async()=>{controller.abort();return response('length',10000,4096);}};},model,{messages:[]},{maxTokens:4096,signal:controller.signal});
  await assert.rejects(cancelled.result(),/abort/i);assert.equal(calls,1);
  calls=0;
  const rejected=await streamSummary(async()=>{calls++;return {result:async()=>response('error',0,0,'401 invalid key')};},model,{messages:[]},{maxTokens:4096});
  assert.equal((await rejected.result()).stopReason,'error');assert.equal(calls,1);
});

test('a provider-imposed clamp cannot cause an endless summary regeneration loop',async()=>{
  let calls=0;
  const stream=await streamSummary(async()=>{calls++;return {result:async()=>response('length',50000,8192)};},model,{messages:[]},{maxTokens:8192});
  assert.equal((await stream.result()).stopReason,'length');assert.equal(calls,2);
});
