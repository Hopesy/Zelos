import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeModel, resolveModelCapabilities } from '../dist/model-capabilities.js';
import { resolveModelOptions } from '../dist/agent-policy.js';

test('context sizing follows literal SDK model specifications while respecting custom gateways', async () => {
  const config = { provider: 'openai-completions', model: 'gpt-5', apiKey: '', baseUrl: 'http://gateway.invalid/v1' };
  const native = await nativeModel(config);
  assert.ok(native?.contextWindow > 0);
  const first = await resolveModelCapabilities(config);
  assert.equal(first.options.contextWindow, native.contextWindow);
  assert.equal(first.options.contextWindowMode, 'auto');
  const unknown = await resolveModelCapabilities({ ...first, model: 'unknown-custom-model' });
  assert.equal(unknown.options.contextWindow, 128000, 'changing models must not reuse the previous model capacity');
  const legacy = await resolveModelCapabilities({ ...config, options: { contextWindow: 1000000 } });
  assert.equal(legacy.options.contextWindow, native.contextWindow);
  const explicit = await resolveModelCapabilities({ ...config, options: { contextWindow: 1000000, contextWindowMode: 'custom' } });
  assert.equal(explicit.options.contextWindow, 1000000);
  const oldCustom = await resolveModelCapabilities({ ...config, options: { contextWindow: 64000 } });
  assert.equal(oldCustom.options.contextWindow, 64000); assert.equal(oldCustom.options.contextWindowMode, 'custom');
  assert.equal(resolveModelOptions({ thinkingLevel: 'minimal' }).thinkingLevel, 'high');
});
