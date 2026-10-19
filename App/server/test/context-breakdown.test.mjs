import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { contextBreakdown } from '../dist/context-breakdown.js';
import { projectedContext } from '../dist/agent-context-native.js';

test('context categories follow replayed loadout and tool results without exposing content', () => {
  const manager = SessionManager.inMemory('.');
  manager.appendMessage({role:'system',content:'private prompt',sections:{skills:'skill catalog',preamble:'initial prompt'},toolsAdded:[{name:'read',description:'read a file',parameters:{}},{name:'mcp_call',description:'call plugin',parameters:{}}],timestamp:1});
  manager.appendMessage({role:'system',content:'',sections:{preamble:'updated prompt'},toolsRemoved:[{name:'read'}],toolsAdded:[{name:'write',description:'write a file',parameters:{}}],timestamp:2});
  manager.appendMessage({role:'user',content:[{type:'text',text:'private user message'},{type:'image',data:'DO_NOT_EXPOSE_IMAGE',mimeType:'image/png'}],timestamp:3});
  manager.appendMessage({role:'assistant',content:[{type:'text',text:'reply'},{type:'toolCall',id:'skill',name:'read',arguments:{path:'C:\\skills\\drawing\\SKILL.md'}},{type:'toolCall',id:'plugin',name:'mcp_call',arguments:{serverId:'private-server'}}],api:'openai-completions',provider:'fixture',model:'fixture',stopReason:'toolUse',usage:{input:1700,output:100,cacheRead:200,cacheWrite:0,totalTokens:2000,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},timestamp:4});
  manager.appendMessage({role:'toolResult',toolCallId:'skill',toolName:'read',content:[{type:'text',text:'private skill content'.repeat(100)}],isError:false,timestamp:5});
  manager.appendMessage({role:'toolResult',toolCallId:'plugin',toolName:'mcp_call',content:[{type:'text',text:'private plugin result'.repeat(200)}],isError:false,timestamp:6});
  const view = projectedContext(manager.buildSessionProjection(),manager.getBranch(),64000);
  assert.equal(view.contextWindow,64000);
  assert.equal(view.estimated,true,'unbilled trailing tool output is explicitly estimated');
  assert.equal(view.breakdown.estimated,true);
  assert.equal(Object.values(view.breakdown.categories).reduce((a,b)=>a+b,0),view.tokens);
  for (const category of ['system','tools','conversation','mcp','skills']) assert.ok(view.breakdown.categories[category]>0,category);
  assert.doesNotMatch(JSON.stringify(view),/private|DO_NOT_EXPOSE|SKILL\.md/);
  assert.equal(view.percent,view.tokens / 64000 * 100);
});

test('legacy, empty and invalid snapshots do not fabricate categories', () => {
  assert.equal(contextBreakdown([{role:'user',content:'legacy'}],undefined,100),undefined);
  assert.equal(contextBreakdown([],{content:'x'},NaN),undefined);
  assert.equal(contextBreakdown([],{content:'x'},-1),undefined);
  assert.equal(contextBreakdown([],{content:''},100),undefined);
  assert.deepEqual(Object.values(contextBreakdown([],{content:''},0).categories),[0,0,0,0,0]);
});

test('integer shares reconcile tiny and large totals, without counting old system deltas twice', () => {
  for (const total of [1,2,3,7,1234567]) {
    const result=contextBreakdown([{role:'system',content:'old'.repeat(10000)},{role:'user',content:'abcd'}],{content:'abcd',sections:{skills:'abcd'},toolsAdded:[{name:'mcp_call'}]},total);
    assert.equal(Object.values(result.categories).reduce((a,b)=>a+b,0),total);
    assert.ok(result.categories.system <= total/2+1);
  }
});
