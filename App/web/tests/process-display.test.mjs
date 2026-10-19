import test from 'node:test';
import assert from 'node:assert/strict';
import {replySegments} from '../src/lib/reply-content.ts';

const frame = (id, blocks, extra = {}) => ({message:{id,role:'assistant',content:''},persisted:false,time:1,
  frame:{id,runId:'r',startedAt:1,role:'assistant',final:true,blocks,...extra}});
const call = id => ({index:0,type:'toolCall',id,name:'read'});
const thought = text => ({index:1,type:'thinking',text});
test('concise projection merges calls across reasoning without mutating source or hiding commentary', () => {
  const parts=[frame('a',[call('a')]),frame('b',[thought('Reasoning')]),frame('c',[call('b'),{index:2,type:'text',text:'阶段已完成'}]),frame('d',[call('c')])];
  const source=structuredClone(parts),concise=replySegments(parts,new Map(),{hideThinking:true});
  assert.deepEqual(concise.map(s=>s.tools?.map(t=>t.id)||s.frame.blocks.map(b=>b.text)),[['r:a','r:b'],['阶段已完成'],['r:c']]);
  assert.equal(replySegments(parts,new Map()).filter(s=>s.frame?.blocks[0].type==='thinking').length,1);
  assert.deepEqual(parts,source);
  parts[1].frame.blocks[0].text+=' streamed delta';
  assert.equal(replySegments(parts,new Map(),{hideThinking:true})[0].key,concise[0].key);
  assert.equal(replySegments(parts,new Map(),{hideThinking:true})[0].tools.length,2);
});
test('only actionable permissions escape the process; failures and interrupted frames remain in history', () => {
  const parts=[frame('a',[call('safe'),call('permission'),call('parent')]),frame('broken',[thought('partial')],{incomplete:true}),
    frame('summary',[{index:0,type:'text',text:'Long context summary'}],{role:'custom',customType:'上下文压缩'})];
  const tools=new Map([
    ['r:safe',{id:'r:safe',name:'read',label:'读取',done:{}}],
    ['r:permission',{id:'r:permission',name:'read',label:'读取',awaitingApproval:true}],
    ['r:parent',{id:'r:parent',name:'codemode',label:'代码',done:{},children:[{id:'r:child',name:'read',label:'读取',done:{error:true}}]}],
  ]);
  const attention=replySegments(parts,tools,{attentionOnly:true});
  assert.deepEqual(attention.flatMap(s=>s.tools||[]).map(t=>t.id),['r:permission']);
  assert.equal(attention.filter(s=>s.notice).length,0);
  assert.equal(attention.some(s=>s.custom),false,'routine summaries stay in the collapsible process');
  const process=replySegments(parts,tools,{hideThinking:true,excludeAttention:true});
  assert.deepEqual(process.flatMap(s=>s.tools||[]).map(t=>t.id),['r:safe','r:parent']);
  assert.equal(process.some(s=>s.notice),true);
  assert.equal(process.filter(s=>s.custom).length,1);
});
test('recovered failures do not stick outside the collapsed process and nested approvals still appear', () => {
  const failed={id:'r:failed',name:'read',label:'读取',done:{error:true}},retry={id:'r:retry',name:'read',label:'读取',done:{}};
  const nested={id:'r:nested',name:'codemode',label:'执行',children:[{id:'r:permission',name:'write',label:'写入',awaitingApproval:true}]};
  const tools=new Map([failed,retry,nested].map(tool=>[tool.id,tool]));
  const parts=[frame('calls',[call('failed'),call('retry'),call('nested')])];
  assert.deepEqual(replySegments(parts,tools,{attentionOnly:true}).flatMap(s=>s.tools||[]).map(t=>t.id),['r:nested']);
  assert.deepEqual(replySegments(parts,tools,{excludeAttention:true}).flatMap(s=>s.tools||[]).map(t=>t.id),['r:failed','r:retry']);
  assert.equal(failed.done.error,true,'failure evidence is preserved');
});
