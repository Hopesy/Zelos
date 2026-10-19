import { real } from './helpers/vue-dom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
for (const name of ['AgentRecoveryNotice.vue', 'MessageBlocks.vue', 'ResponseProgress.vue']) real.add(name);
const { createApp, h, reactive, nextTick } = await import('vue');
const { createPinia } = await import('pinia');
const { default: AgentRecoveryNotice } = await import('../src/components/AgentRecoveryNotice.vue');
const { default: MessageBlocks } = await import('../src/components/MessageBlocks.vue');
const { default: ConversationMessage } = await import('../src/components/ConversationMessage.vue');
const settle = async () => { await nextTick(); await new Promise(resolve => setTimeout(resolve, 0)); await nextTick(); };
async function mount(component, props) {
  const host = document.createElement('div'); document.body.append(host);
  const errors = [], app = createApp({ render: () => h(component, props) });
  app.use(createPinia());
  for (const name of ['Icon', 'BrandMark', 'Button']) app.component(name, { render: () => h('span') });
  app.config.errorHandler = error => errors.push(error);
  app.mount(host); await settle();
  return { host, close() { app.unmount(); host.remove(); assert.deepEqual(errors, []); } };
}
const recovery = () => ({ id: 'retry', kind: 'retry', status: 'waiting', startedAt: Date.now(), updatedAt: Date.now(), retryAt: Date.now() + 3000, attempt: 1, maxAttempts: 2, messageIds: ['partial'], error: 'connection reset' });

test('retry feedback disappears when recovery completes, including reloaded history', async () => {
  const props = reactive({ recovery: recovery(), running: true });
  const view = await mount(AgentRecoveryNotice, props);
  try {
    assert.match(view.host.textContent, /秒后重试/);
    props.recovery.status = 'running'; await settle();
    assert.ok(view.host.querySelector('.recovery-notice.is-active'));
    props.recovery.status = 'completed'; await settle();
    assert.equal(view.host.querySelector('.recovery-notice'), null);
    assert.equal(view.host.textContent, '');
    props.recovery = { ...recovery(), id: 'next', status: 'failed' }; props.running = false; await settle();
    assert.ok(view.host.querySelector('.recovery-notice.is-failed'));
    assert.match(view.host.textContent, /connection reset/);
  } finally { view.close(); }
  const replay = await mount(AgentRecoveryNotice, { recovery: { ...recovery(), status: 'completed' }, running: false });
  try { assert.equal(replay.host.textContent, ''); } finally { replay.close(); }
});

test('successful retry removes old attempt notices while retaining the received content', async () => {
  const props = reactive({ frame: { id: 'partial', role: 'assistant', blocks: [{ index: 0, type: 'text', text: '已收到的部分内容' }], final: true, incomplete: true, recovering: true, stopReason: 'error', retryStatus: 'waiting' }, tools: new Map(), running: true, showNotice: true });
  const view = await mount(MessageBlocks, props);
  try {
    assert.equal(view.host.querySelectorAll('.block-notice').length, 2);
    props.frame.retryStatus = 'completed'; await settle();
    assert.equal(view.host.querySelector('.block-notice'), null);
    assert.equal(view.host.textContent, '已收到的部分内容');
    props.frame.retryStatus = 'failed'; props.running = false; await settle();
    assert.match(view.host.textContent, /重试前收到的部分内容/);
  } finally { view.close(); }
});

test('completed execution heading contains controls and duration without a duplicate action summary', async () => {
  const tool = { id: 'read', name: 'read', label: '读取文件', args: { path: 'src/main.ts' }, done: { output: { text: 'export {}' } } };
  const props = { message: { id: 'reply', role: 'assistant', content: '已完成' }, running: false, tools: new Map([['read', tool]]), timing: { startedAt: 1000, endedAt: 2000, status: 'completed' }, parts: [
    { tool, time: 1000, persisted: false },
    { message: { id: 'answer', role: 'assistant', content: '已完成' }, time: 2000, persisted: false },
  ] };
  const view = await mount(ConversationMessage, props);
  try {
    assert.ok(view.host.querySelector('.reply-process-trigger'));
    assert.equal(view.host.querySelector('.process-summary'), null);
    assert.doesNotMatch(view.host.querySelector('.reply-process-heading').textContent, /main.ts|读取/);
    view.host.querySelector('.reply-process-trigger').click(); await settle();
    assert.match(view.host.querySelector('.reply-process').textContent, /读取了/);
  } finally { view.close(); }
});
