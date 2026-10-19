import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createModelRuntime } from '../dist/model-runtime.js';
import { defaultModelOptions } from '../dist/agent-policy.js';

test('PI builds native extended reasoning parameters for all configured protocols', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-thinking-'));
  try {
    for (const [provider, model, readEffort] of [
      ['openai-completions', 'custom-model', payload => payload.reasoning_effort],
      ['openai-responses', 'custom-model', payload => payload.reasoning?.effort],
      ['anthropic-messages', 'claude-opus-4-6', payload => payload.output_config?.effort],
    ]) {
      await t.test(provider, async () => {
        const runtime = await createModelRuntime({provider,model,baseUrl:'http://127.0.0.1:1/v1',apiKey:'fixture-only',options:defaultModelOptions},join(directory,provider),32768);
        const selected=runtime.getModel('zelos',model);
        assert.ok(selected);
        for(const level of ['high','xhigh','max']) {
          let payload;
          let networkCalled=false;
          await runtime.completeSimple(selected,{messages:[{role:'user',content:'Reply briefly',timestamp:Date.now()}]}, {
            reasoning:level,
            onPayload(value) { payload=value;throw new Error('Payload captured before network'); },
            fetch:async()=>{ networkCalled=true;throw new Error('Unexpected network request'); },
          });
          assert.equal(networkCalled,false);
          assert.ok(payload,`${provider} constructed payload`);
          const expected = provider === 'anthropic-messages' && level === 'xhigh' ? 'high' : level;
          assert.equal(readEffort(payload),expected,`${provider} ${level} uses the SDK-supported effort`);
          if(provider==='anthropic-messages') assert.equal(payload.thinking.type,'adaptive');
        }
      });
    }
  } finally { await rm(directory,{recursive:true,force:true}); }
});
