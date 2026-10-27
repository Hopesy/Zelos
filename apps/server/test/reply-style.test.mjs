import test from 'node:test';
import assert from 'node:assert/strict';
import {applyReplyVerbosity,progressUpdateInstruction} from '../dist/reply-style.js';
import {applyModelOutputPolicy} from '../dist/model-output.js';

test('concise verbosity preserves effort, structured output and caller overrides on supported endpoints', () => {
  const model={api:'openai-responses',baseUrl:'https://api.openai.com/v1'},payload={model:'gpt-6-astra',reasoning:{effort:'xhigh'},text:{format:{type:'json_schema',name:'result',schema:{type:'object'}}}};
  const concise=applyReplyVerbosity(payload,model,'concise');
  assert.equal(concise.text.verbosity,'low');assert.deepEqual(concise.reasoning,payload.reasoning);assert.deepEqual(concise.text.format,payload.text.format);assert.equal(payload.text.verbosity,undefined);
  for(const candidate of [{...model,baseUrl:'https://proxy.example/v1'},{...model,api:'openai-completions'},{...model,baseUrl:'invalid'}])assert.equal(applyReplyVerbosity(payload,candidate,'concise'),payload);
  assert.equal(applyReplyVerbosity(payload,model,'default'),payload);
  const legacy={...payload,model:'gpt-4.1'};assert.equal(applyReplyVerbosity(legacy,model,'concise'),legacy);
  const override={...payload,text:{verbosity:'high'}};assert.equal(applyReplyVerbosity(override,model,'concise'),override);
});
test('reused sessions refresh reply preference without stacking hooks or changing compaction protection', async () => {
  let calls=0;
  const session={agent:{onPayload:payload=>{calls++;return {...payload,custom:'retained'};}},getContextUsage:()=>({tokens:90000})};
  const model={api:'openai-responses',baseUrl:'https://api.openai.com/v1',contextWindow:100000};
  const payload={model:'gpt-6-astra',max_output_tokens:16000,reasoning:{effort:'xhigh'}};
  applyModelOutputPolicy(session,'concise');
  let result=await session.agent.onPayload(payload,model);assert.equal(result.text.verbosity,'low');assert.equal(result.max_output_tokens,5904);assert.equal(result.custom,'retained');
  applyModelOutputPolicy(session,'default');result=await session.agent.onPayload(payload,model);assert.equal(result.text,undefined);assert.equal(calls,2);assert.equal(result.reasoning.effort,'xhigh');
  assert.match(progressUpdateInstruction,/正文与工具交替推进/);
  assert.match(progressUpdateInstruction,/常规读取、搜索、.*成功重试(?:不必|无需)逐条播报/);
  assert.match(progressUpdateInstruction,/完成必要检查与 finish_task 后，再输出交付正文/);
});
