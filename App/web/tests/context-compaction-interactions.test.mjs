import { real } from './helpers/vue-dom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
for (const name of ['ContextCompaction.vue', 'ActivityLabel.vue', 'ResponseProgress.vue', 'AgentRecoveryNotice.vue', 'MessageBlocks.vue']) real.add(name);
const { createApp, h, reactive, nextTick } = await import('vue');
const { createPinia } = await import('pinia');
const { useZelos } = await import('../src/stores/zelos.ts');
const { default: ConversationMessage } = await import('../src/components/ConversationMessage.vue');
const { default: ContextCompaction } = await import('../src/components/ContextCompaction.vue');
const { conversationTurns } = await import('../src/lib/message-frames.ts');
const settle = async () => { await nextTick(); await new Promise(resolve => setTimeout(resolve, 0)); await nextTick(); };
const at = Date.now() - 10000;
const record = { id: 'run:compact', runId: 'run', status: 'running', reason: 'threshold', startedAt: at };
async function mount(component, props) {
  const pinia = createPinia(), zelos = useZelos(pinia), errors = [];
  const app = createApp({ render: () => h(component, props) }); app.use(pinia);
  app.component('Icon', { props: ['name'], render() { return h('svg', { 'data-icon': this.name }); } });
  app.component('BrandMark', { render: () => h('span', 'Zelos') });
  app.component('Button', { render() { return h('button', this.$slots.default?.()); } });
  app.config.errorHandler = error => errors.push(error);
  const host = document.createElement('div'); document.body.append(host); app.mount(host); await settle();
  return { host, zelos, unmount() { app.unmount(); host.remove(); assert.deepEqual(errors, []); } };
}

test('compaction animates until settled, exposes summary details, and keeps failures and cancellations static', async () => {
  const props = reactive({ record: { ...record }, running: true }), view = await mount(ContextCompaction, props);
  try {
    const details = () => view.host.querySelector('.context-compaction');
    assert.ok(details().classList.contains('is-active')); assert.ok(details().querySelector('.activity-light'));
    assert.equal(details().querySelector('summary').getAttribute('aria-busy'), 'true');
    assert.match(details().querySelector('summary').textContent, /正在自动压缩上下文/);
    const element = details();
    props.record = { ...record, status: 'waiting', attempt: 1, maxAttempts: 2, retryAt: Date.now() + 30000, error: '模型暂时繁忙' }; await settle();
    assert.match(details().textContent, /秒后重试/);
    props.record = { ...record, status: 'completed', finishedAt: at + 8000, tokensBefore: 120000, estimatedTokensAfter: 22000, summary: '任务目标\n保留已完成工具结果' }; await settle();
    assert.equal(details(), element); assert.equal(details().querySelector('.activity-light'), null);
    assert.equal(details().querySelector('summary').getAttribute('aria-busy'), 'false');
    assert.match(details().querySelector('summary').textContent, /上下文已自动压缩.*120,000 → 约 22,000 tokens.*8 秒/);
    details().open = true; assert.match(details().querySelector('pre').textContent, /保留已完成工具结果/);
    for (const status of ['failed', 'cancelled']) {
      props.record = { ...record, status, error: status === 'failed' ? '摘要请求失败' : undefined }; await settle();
      assert.equal(details().dataset.status, status); assert.equal(details().querySelector('.activity-light'), null);
    }
    props.record = { ...record }; props.running = false; await settle();
    assert.equal(details().dataset.status, 'interrupted'); assert.match(details().textContent, /压缩已中断/);
  } finally { view.unmount(); }
});

test('conversation has one live compression indicator and keeps the record visible when process history collapses', async () => {
  const event = { type: 'agent_recovery', data: { ...record, id: 'compact', kind: 'compaction', updatedAt: at, messageIds: [] } };
  const props = reactive({ ...conversationTurns([], [event])[0], tools: new Map(), running: true, timing: { startedAt: at, status: 'running' }, recovery: event.data });
  const view = await mount(ConversationMessage, props);
  try {
    assert.equal(view.host.querySelectorAll('.context-compaction').length, 1);
    assert.equal(view.host.querySelector('.recovery-notice'), null);
    assert.equal(view.host.querySelector('.reply-current-activity'), null);
    const events = [event, { type: 'agent_compaction', created: new Date(at + 5000).toISOString(), data: { id: 'compact', runId: 'run', reason: 'threshold', success: true, summary: '摘要证据', tokensBefore: 100000, estimatedTokensAfter: 20000 } },
      { type: 'message_frame', data: { id: 'answer', runId: 'run', role: 'assistant', startedAt: at + 6000, final: true, responsePhase: 'final', blocks: [{ index: 0, type: 'text', text: '处理完成' }] } }];
    Object.assign(props, conversationTurns([], JSON.parse(JSON.stringify(events)))[0], { running: false, timing: { startedAt: at, endedAt: at + 7000, status: 'completed' } }); await settle();
    assert.equal(view.host.querySelector('.reply-process-trigger').getAttribute('aria-expanded'), 'false');
    assert.equal(view.host.querySelectorAll('.context-compaction').length, 1);
    assert.match(view.host.querySelector('.context-compaction summary').textContent, /上下文已自动压缩/);
    assert.match(view.host.textContent, /处理完成/); assert.equal(view.host.querySelector('.activity-light'), null);
    view.host.querySelector('.reply-process-trigger').click(); await settle();
    assert.equal(view.host.querySelectorAll('.context-compaction').length, 1);
    view.zelos.settings.processDisplay = 'detailed'; await settle();
    assert.equal(view.host.querySelectorAll('.context-compaction').length, 1);
  } finally { view.unmount(); }
});
