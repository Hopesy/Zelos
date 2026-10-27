import { dom, real } from './helpers/vue-dom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
for (const name of ['ConversationPage.vue', 'AgentInputQueue.vue', 'ResponseProgress.vue', 'ActivityLabel.vue']) real.add(name);
globalThis.ResizeObserver = dom.ResizeObserver;
globalThis.IntersectionObserver = dom.IntersectionObserver;
const streams = [];
globalThis.EventSource = class {
  constructor() { streams.push(this); }
  addEventListener(_name, listener) { this.listener = listener; }
  close() { this.closed = true; }
};
const { createApp, h, nextTick, reactive } = await import('vue');
const { createPinia } = await import('pinia');
const { createRouter, createMemoryHistory } = await import('vue-router');
const { useZelos } = await import('../src/stores/zelos.ts');
const { default: ConversationPage } = await import('../src/pages/ConversationPage.vue');
const { default: AgentInputQueue } = await import('../src/components/AgentInputQueue.vue');
const { default: Textarea } = await import('../src/components/ui/textarea/Textarea.vue');
const settle = async () => { await nextTick(); await new Promise(done => setTimeout(done, 0)); await nextTick(); };
const task = () => ({ id: 'feedback', title: '交互验收', status: 'completed', prompt: '上一轮', permission_mode: 'full',
  agent_state: { runId: 'old-run', phase: 'completed', steps: [], policy: {} }, messages: [], events: [], files: [] });
async function mount(component, props) {
  const errors = [], pinia = createPinia(), zelos = useZelos(pinia);
  zelos.authenticated = true; zelos.user = { id: 'owner' }; zelos.modelConfig.configured = true; zelos.modelConfig.model = 'test'; zelos.modelConfig.modelIds = ['test'];
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:path(.*)', component: { render: () => null } }] });
  await router.push('/task/feedback');
  const app = createApp({ render: () => h(component, props) });
  app.config.errorHandler = error => errors.push(error);
  app.use(pinia).use(router); app.component('Textarea', Textarea);
  app.component('Icon', { props: ['name'], setup: p => () => h('svg', { 'data-icon': p.name }) });
  for (const name of ['BrandMark', 'Button', 'Input']) app.component(name, { setup: (_, { slots }) => () => h('span', slots.default?.()) });
  app.component('Modal', { props: ['open'], setup: (p, { slots }) => () => p.open ? h('div', { class: 'test-modal' }, slots.default?.()) : null });
  const host = document.createElement('div'); document.body.append(host); app.mount(host); await settle(); await settle();
  return { host, unmount() { app.unmount(); host.remove(); assert.deepEqual(errors, []); } };
}
function fill(host, value) { const input = host.querySelector('.composer-textarea'); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); return input; }
function fixtures(detail, onPost = () => Response.json({}), inputs = []) {
  globalThis.fetch = async (url, options = {}) => {
    if (options.method === 'POST' && String(url).endsWith('/messages')) return onPost(options);
    if (String(url) === '/api/tasks/feedback') return Response.json(detail);
    if (String(url).endsWith('/inputs')) return Response.json({ items: inputs });
    if (String(url).endsWith('/extension-editor')) return Response.json({ edits: [] });
    if (String(url).endsWith('/mcp')) return Response.json([]);
    return Response.json({});
  };
}

test('user and assistant surfaces render before slow acceptance, then yield to the first model frame without duplication', async () => {
  const detail = task(); let accept;
  fixtures(detail, () => new Promise(resolve => accept = resolve));
  const view = await mount(ConversationPage, { taskId: 'feedback' });
  try {
    fill(view.host, '检查首段反馈'); await settle(); view.host.querySelector('.send-button').click(); await settle();
    assert.equal(view.host.querySelectorAll('.user-message').length, 1);
    assert.match(view.host.querySelector('.pending-reply').textContent, /Zelos.*正在发送/s);
    detail.status = 'running'; detail.messages.push({ id: 'accepted-user', role: 'user', content: '检查首段反馈', created: new Date().toISOString() });
    detail.agent_state = { ...detail.agent_state, runId: 'new-run', phase: 'preparing' };
    accept(Response.json({})); await settle(); await settle();
    assert.equal(view.host.querySelectorAll('.user-message').length, 1);
    assert.match(view.host.querySelector('.pending-reply').textContent, /正在准备回复/);
    const stream = streams.at(-1);
    stream.listener({ data: JSON.stringify({ id: '1', type: 'message_frame', data: { id: 'first', role: 'assistant', runId: 'new-run', startedAt: Date.now() + 1, final: false, blocks: [{ index: 0, type: 'text', text: '开始核对输入。' }] } }) });
    await new Promise(done => setTimeout(done, 45)); await settle();
    assert.equal(view.host.querySelector('.pending-reply'), null);
    assert.equal(view.host.querySelectorAll('.assistant-message').length, 1);
  } finally { view.unmount(); }
});

test('failed submission restores the draft and clears temporary reply feedback', async () => {
  let reject; fixtures(task(), () => new Promise(resolve => reject = resolve));
  const view = await mount(ConversationPage, { taskId: 'feedback' });
  try {
    const input = fill(view.host, '保留失败的草稿'); await settle(); view.host.querySelector('.send-button').click(); await settle();
    assert.ok(view.host.querySelector('.pending-reply'));
    reject(Response.json({ message: '服务暂时忙碌' }, { status: 503 })); await settle(); await settle();
    assert.equal(input.value, '保留失败的草稿'); assert.equal(view.host.querySelector('.pending-reply'), null);
    assert.equal(view.host.querySelectorAll('.user-message').length, 0);
  } finally { view.unmount(); }
});

test('pending inputs stay above the composer and enter the transcript after delivery', async () => {
  const detail = task(); detail.status = 'running'; detail.agent_state.phase = 'running';
  detail.messages = [{ id: 'queued-user', role: 'user', content: '稍后整理汇总', created: new Date().toISOString() }];
  detail.events = [{ id: '1', type: 'agent_input', data: { key: 'queued', messageId: 'queued-user', prompt: '稍后整理汇总', mode: 'followUp' } }];
  fixtures(detail, undefined, [{ key: 'queued', prompt: '稍后整理汇总', status: 'pending', mode: 'followUp', version: 1 }]);
  const view = await mount(ConversationPage, { taskId: 'feedback' });
  try {
    assert.equal(view.host.querySelectorAll('.conversation-scroll .user-message').length, 0);
    assert.ok(view.host.querySelector('.bottom-composer > .input-queue'));
    assert.match(view.host.querySelector('.queue-status').textContent, /排队中/);
    streams.at(-1).listener({ data: JSON.stringify({ id: '2', type: 'input_delivered', data: { key: 'queued' } }) });
    await new Promise(done => setTimeout(done, 45)); await settle();
    assert.equal(view.host.querySelectorAll('.conversation-scroll .user-message').length, 1);
  } finally { view.unmount(); }
});

test('compact queue switches timing, edits versioned input, and withdraws without duplicate optimistic rows', async () => {
  let items = [{ key: 'one', prompt: '一条很长的后续消息', mode: 'followUp', status: 'pending', version: 1 },
    { key: 'two', prompt: '下一条', mode: 'steer', status: 'pending', version: 1 }, { key: 'three', prompt: '最后一条', mode: 'steer', status: 'pending', version: 1 }];
  const mutations = [];
  globalThis.fetch = async (url, options = {}) => {
    if (options.method) {
      const body = JSON.parse(options.body); mutations.push({ url, method: options.method, body });
      items = items.map(item => String(url).endsWith('/' + item.key) ? { ...item, ...body, version: item.version + 1, ...(options.method === 'DELETE' ? { status: 'cancelled' } : {}) } : item);
    }
    return Response.json({ items });
  };
  const props = reactive({ taskId: 'feedback', submission: { ...items[0], status: 'sending' } });
  const view = await mount(AgentInputQueue, props);
  try {
    assert.equal(view.host.querySelectorAll('.queue-item').length, 2);
    view.host.querySelector('[aria-label="补充当前执行"]').click(); await settle();
    assert.equal(mutations[0].body.mode, 'steer'); assert.equal(mutations[0].body.version, 1);
    view.host.querySelector('[aria-label="编辑补充消息"]').click(); await settle();
    const edit = view.host.querySelector('.queue-form textarea'); edit.value = '修改后的消息'; edit.dispatchEvent(new Event('input', { bubbles: true })); await settle();
    view.host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle();
    assert.equal(mutations[1].body.prompt, '修改后的消息'); assert.equal(mutations[1].body.version, 2);
    view.host.querySelector('[aria-label="撤回补充消息"]').click(); await settle();
    assert.equal(mutations[2].method, 'DELETE'); assert.equal(mutations[2].body.version, 3);
    assert.equal(view.host.querySelectorAll('.queue-item').length, 2);
    assert.doesNotMatch(view.host.textContent, /修改后的消息/);
  } finally { view.unmount(); }
});
