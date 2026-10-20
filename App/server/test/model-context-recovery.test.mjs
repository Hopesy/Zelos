import test from 'node:test';
import assert from 'node:assert/strict';
import { transformMessages } from '@earendil-works/pi-ai/api/transform-messages';
import { modelRequestContext } from '../dist/model-context-recovery.js';

test('reconciled batch has exactly one provider result per call after an interrupted turn', () => {
  const model={id:'fixture',provider:'zelos',api:'openai-responses',input:['text']};
  const assistant={role:'assistant',api:model.api,provider:model.provider,model:model.id,timestamp:1};
  const result=(id)=>({role:'toolResult',toolCallId:id,toolName:'read',content:[{type:'text',text:'request rejected or never started'}],isError:true,timestamp:2});
  const context={systemPrompt:'keep this',messages:[
    {...assistant,stopReason:'toolUse',content:[{type:'toolCall',id:'first',name:'read',arguments:{}},{type:'toolCall',id:'later',name:'read',arguments:{}}]},
    result('first'), {...assistant,stopReason:'aborted',content:[]},
    result('later'), {...assistant,stopReason:'error',content:[],errorMessage:'Duplicate tool output'},
    {role:'user',content:'Continue the existing task',timestamp:3},
  ]};
  const saved=structuredClone(context);
  const outputs=messages=>transformMessages(messages,model).filter(m=>m.role==='toolResult');
  assert.equal(outputs(context.messages).filter(m=>m.toolCallId==='later').length,2,'reproduce the real SDK synthetic duplicate');
  const request=modelRequestContext(context);
  assert.deepEqual(outputs(request.messages).map(m=>m.toolCallId),['first','later']);
  assert.equal(request.systemPrompt,'keep this');
  assert.deepEqual(context,saved,'raw recovery history is preserved');
  const pending={messages:[context.messages[0],result('first'),context.messages.at(-1)]};
  assert.equal(outputs(modelRequestContext(pending).messages).find(m=>m.toolCallId==='later').content[0].text,'No result provided','genuine unanswered calls are still visible to SDK accounting');
  assert.equal(modelRequestContext(pending),pending);
});
