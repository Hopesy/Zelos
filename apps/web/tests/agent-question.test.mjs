import { dom, real } from './helpers/vue-dom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
real.add('AgentQuestion.vue'); real.add('ToolPermissionCard.vue');
globalThis.IntersectionObserver = dom.IntersectionObserver;
const { createApp, h, nextTick, reactive } = await import('vue');
const { createPinia } = await import('pinia');
const { createRouter, createMemoryHistory } = await import('vue-router');
const { default: AgentQuestion } = await import('../src/components/AgentQuestion.vue');
const settle = async () => { await nextTick(); await new Promise(done => setTimeout(done, 0)); await nextTick(); };
const question = extra => ({ id: 'q1', title: '选择本地 OCR 模式', options: ['继续 GPU', '改用 CPU'], ...extra });
async function mount(questionValue, handler = () => Response.json({}), extra = {}) {
  const requests = [], errors = []; let answered = 0;
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).endsWith('/answer')) { const body = JSON.parse(options.body); requests.push(body); return handler(body); }
    return Response.json({ items: [], unread: 0 });
  };
  const props = reactive({ taskId: 'task', question: questionValue, ...extra });
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:path(.*)', component: { render: () => null } }] });
  await router.push('/task/task');
  const app = createApp({ render: () => h(AgentQuestion, { ...props, onAnswered: () => answered++ }) });
  app.use(createPinia()).use(router);
  app.component('Icon', { props: ['name'], setup: p => () => h('svg', { 'data-icon': p.name }) });
  app.config.errorHandler = error => errors.push(error);
  const host = document.createElement('div'); document.body.append(host); app.mount(host); await settle();
  return { host, props, requests, get answered() { return answered; }, unmount() { app.unmount(); host.remove(); assert.deepEqual(errors, []); } };
}
function fill(host, value) { const input = host.querySelector('textarea'); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); return input; }
function enter(input, extra = {}) { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...extra })); }

test('numbered choice fills the editable reply; IME and Shift+Enter preserve it; send failure allows retry without duplicates', async () => {
  let respond;
  const view = await mount(question(), () => new Promise(resolve => respond = resolve));
  try {
    assert.deepEqual([...view.host.querySelectorAll('.question-option-number')].map(el => el.textContent), ['1', '2']);
    view.host.querySelector('.question-options button').click(); await settle();
    assert.equal(view.host.querySelector('textarea').value, '继续 GPU'); assert.equal(view.requests.length, 0);
    const input = fill(view.host, '还是下载环境吧，大概占用多大'); await settle();
    enter(input, { isComposing: true }); enter(input, { shiftKey: true }); await settle(); assert.equal(view.requests.length, 0);
    enter(input); enter(input); await settle(); assert.equal(view.requests.length, 1);
    assert.ok(view.host.querySelector('.question-send').disabled); assert.ok(view.host.querySelector('.question-skip').disabled);
    respond(Response.json({ message: '服务暂时忙碌' }, { status: 503 })); await settle();
    assert.equal(input.value, '还是下载环境吧，大概占用多大'); assert.match(view.host.querySelector('[role=alert]').textContent, /服务暂时忙碌/);
    view.host.querySelector('.question-send').click(); await settle(); respond(Response.json({})); await settle();
    assert.equal(view.answered, 1); assert.equal(view.requests.length, 2); assert.match(view.host.querySelector('[role=status]').textContent, /已发送/);
    assert.ok([...view.host.querySelectorAll('.question-options button')].every(button => button.disabled));
  } finally { view.unmount(); }
});

test('closing collapses locally and preserves the draft; skip sends an explicit reply instead of an option', async () => {
  const view = await mount(question());
  try {
    fill(view.host, '保留我的草稿'); await settle();
    view.host.querySelector('[aria-label="收起问题"]').click(); await settle();
    assert.equal(view.host.querySelector('textarea'), null); assert.equal(view.requests.length, 0);
    view.host.querySelector('[aria-label="展开问题"]').click(); await settle();
    assert.equal(view.host.querySelector('textarea').value, '保留我的草稿');
    view.host.querySelector('.question-skip').click(); await settle();
    assert.equal(view.requests[0].questionId, 'q1'); assert.match(view.requests[0].answer, /暂时跳过/); assert.equal(view.answered, 1);
  } finally { view.unmount(); }
});

test('permission and plugin choices retain their exact answers and have no freeform skip action', async () => {
  for (const value of [question({ kind: 'permission', options: ['允许本次操作', '拒绝本次操作'] }), question({ kind: 'extension', input: 'select' })]) {
    const view = await mount(value);
    try {
      assert.equal(view.host.querySelector('.question-skip'), null); assert.equal(view.host.querySelector('textarea'), null);
      view.host.querySelector(value.kind === 'permission' ? '.permission-actions button' : '.question-options button').click(); await settle();
      assert.equal(view.requests[0].answer, value.options[0]); assert.equal(view.answered, 1);
    } finally { view.unmount(); }
  }
});

test('a delayed answer for the old question leaves the next question editable; expired and read-only questions stay inert', async () => {
  let respond;
  const view = await mount(question(), () => new Promise(resolve => respond = resolve));
  try {
    fill(view.host, '旧问题答复'); await settle(); view.host.querySelector('.question-send').click(); await settle();
    view.props.question = question({ id: 'q2', prefill: '新问题草稿' }); await settle();
    respond(Response.json({})); await settle();
    assert.equal(view.answered, 0); assert.equal(view.host.querySelector('textarea').value, '新问题草稿'); assert.equal(view.host.querySelector('.question-send').disabled, false);
    view.props.question = question({ id: 'expired', expiresAt: Date.now() - 1000 }); await settle();
    view.host.querySelector('.question-options button').click(); view.host.querySelector('.question-skip').click(); await settle();
    assert.equal(view.requests.length, 1); assert.match(view.host.querySelector('[role=status]').textContent, /已过期/);
    view.props.readOnly = true; await settle(); assert.equal(view.host.querySelector('form'), null);
  } finally { view.unmount(); }
});

test('plugin editors keep multiline Enter and send with Ctrl+Enter preserving whitespace', async () => {
  const view = await mount(question({ kind: 'extension', input: 'editor', options: [] }));
  try {
    const input = fill(view.host, '  first\n  second\n'); await settle(); enter(input); await settle(); assert.equal(view.requests.length, 0);
    enter(input, { ctrlKey: true }); await settle(); assert.equal(view.requests[0].answer, '  first\n  second\n');
  } finally { view.unmount(); }
});
