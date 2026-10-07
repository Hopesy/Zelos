const { app, BrowserWindow } = require('electron');
const { readFileSync, mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const codemode = process.env.CODEMODE_FIXTURE === '1';
const attachments = process.env.ATTACHMENT_FIXTURE === '1';
const output = join(__dirname, attachments ? '../qa/input-attachments-2026-10-06' : codemode ? '../qa/codemode-2026-10-05' : '../qa/sdk-host-2026-10-05'); mkdirSync(output, { recursive: true });
app.setPath('userData', join(__dirname, '../../desktop/.qa/sdk-host-profile')); app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const runtime = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const win = new BrowserWindow({ width: 1280, height: 900, show: false, frame: false, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, backgroundThrottling: false } });
  const errors = [], checks = []; win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
  const evaluate = source => win.webContents.executeJavaScript(source);
  const wait = async source => { for (let n = 0; n < 240; n++) { if (await evaluate(`Boolean(${source})`)) return; await new Promise(done => setTimeout(done, 75)); } throw Error('Timed out: ' + source + '\n' + await evaluate('document.body.innerText')); };
  const snapshot = async name => { await new Promise(done => setTimeout(done, 350)); writeFileSync(join(output, name + '.png'), (await win.webContents.capturePage()).toPNG()); };
  const draft = async (text, alt = false) => evaluate(`{ const input = document.querySelector('.composer-textarea'); input.value = ${JSON.stringify(text)}; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', altKey: ${alt}, bubbles: true, cancelable: true })); } void 0`);
  await win.loadURL(runtime.fixtureUrl);
  await wait("document.querySelector('.tool-permission button:not([disabled])') && document.querySelector('.composer-textarea')");
  assert.equal(await evaluate("document.querySelectorAll('.assistant-message').length"), 1);
  const initial = await (await fetch(runtime.controlUrl + '/__state')).json(); assert.equal(initial.effects, 0);
  if (codemode) {
    assert.equal(await evaluate("Boolean(document.querySelector('.tool-children .tool-permission'))"), true);
    assert.equal(await evaluate("document.body.textContent.includes('组合调用工具')"), true);
  }
  await snapshot('permission');
  await evaluate("[...document.querySelectorAll('.tool-permission button')].find(button => button.textContent.includes('总是允许')).click(); void 0");
  await wait("[...document.querySelectorAll('.agent-question button')].some(button => button.textContent.includes('简洁说明'))");
  await snapshot('plugin-question');
  await evaluate("[...document.querySelectorAll('.agent-question button')].find(button => button.textContent.includes('简洁说明')).click(); void 0");
  await wait("document.body.textContent.includes('许可已确认，正在处理')");
  assert.equal(await evaluate("document.body.textContent.includes('插件已选择：简洁说明')"), true);
  assert.equal(await evaluate("document.querySelectorAll('.assistant-message').length"), 1);
  checks.push('Inline approval resumes the original tool and reply without adding another avatar.');
  checks.push('Native tool search loads a named tool; plugin selection and notification stay in the message flow.');
  if (attachments) {
    await evaluate("document.querySelector('[aria-label=\"添加上下文\"]').click(); void 0");
    await wait("[...document.querySelectorAll('button')].some(button => button.textContent.includes('从资料库选择'))");
    await evaluate("[...document.querySelectorAll('button')].find(button => button.textContent.includes('从资料库选择')).click(); void 0");
    await wait("document.querySelector('[aria-label=\"选择 页面参考图.png\"]')");
    await evaluate("document.querySelector('[aria-label=\"选择 页面参考图.png\"]').click(); [...document.querySelectorAll('button')].find(button => button.textContent.includes('添加所选资料')).click(); void 0");
    await wait("document.querySelector('.composer-attachments')?.textContent.includes('页面参考图.png')");
  }
  await draft('补充：保留中文说明。');
  await wait("document.querySelector('.input-queue')?.textContent.includes('保留中文说明') && !document.querySelector('.composer-textarea').value");
  if (attachments) {
    await wait("document.querySelector('.user-turn .message-attachments')?.textContent.includes('页面参考图.png') && document.querySelector('.input-queue .message-attachments')?.textContent.includes('页面参考图.png')");
    assert.equal(await evaluate("Boolean(document.querySelector('.composer-attachments'))"), false);
    await evaluate("document.querySelector('.input-queue .queue-actions button').click(); void 0");
    await wait("document.querySelector('.queue-form .message-attachments')?.textContent.includes('页面参考图.png')");
    await snapshot('edit-with-attachment');
    await evaluate("[...document.querySelectorAll('.queue-form button')].find(button => button.textContent.includes('取消')).click(); void 0");
  }
  await draft('随后再给出一条简短总结。', true);
  await wait("document.querySelector('.input-queue')?.textContent.includes('随后再给出') && !document.querySelector('.composer-textarea').value");
  assert.equal(await evaluate("document.querySelectorAll('.send-button').length"), 1);
  assert.equal(await evaluate("document.querySelector('.send-button').getAttribute('aria-label')"), '暂停执行');
  await snapshot('queued-inputs');
  checks.push('Enter sends steering; Alt+Enter queues follow-up; the single send button remains the stop control.');
  await fetch(runtime.controlUrl + '/__finish', { method: 'POST' });
  await wait("document.querySelector('.send-button')?.getAttribute('aria-label') === '发送任务'");
  const finished = await (await fetch(runtime.controlUrl + '/__state')).json();
  assert.equal(finished.task.status, 'completed'); assert.equal(finished.effects, 1);
  assert.equal(finished.task.agent_state.runId, initial.task.agent_state.runId);
  const messages = JSON.stringify(finished.requests.at(-1).messages);
  assert.match(messages, /保留中文说明/); assert.match(messages, /随后再给出/);
  if (attachments) {
    assert.equal(finished.requests.at(-1).messages.flatMap(message => Array.isArray(message.content) ? message.content : []).filter(part => part.type === 'image_url').length, 1);
    checks.push('An image selected while running reaches Pi once, clears from the composer and stays attached in the queue editor.');
  }
  const reloaded = new Promise(done => win.webContents.once('did-finish-load', done));
  win.reload(); await reloaded;
  await wait("document.querySelector('.input-queue')?.textContent.includes('已交付')");
  if (attachments) {
    assert.equal(await evaluate("document.querySelectorAll('.user-turn .message-attachments a').length"), 1);
    await evaluate("document.querySelector('.conversation-scroll').dispatchEvent(new WheelEvent('wheel', { deltaY: -500, bubbles: true })); document.querySelector('.user-turn .message-attachments').scrollIntoView({ block: 'center', behavior: 'instant' }); void 0");
    await snapshot('reloaded-attachments');
    const link = await evaluate("document.querySelector('.user-turn .message-attachments a').getAttribute('href')");
    assert.equal(link, `/api/files/${runtime.attachment.id}/download`);
    const aligned = await evaluate("(() => { const row = document.querySelector('.user-turn .message-attachments'), bubble = row.parentElement.querySelector('.user-message'); return Math.abs(row.querySelector('a').getBoundingClientRect().right - bubble.getBoundingClientRect().right) < 2; })()");
    assert.equal(aligned, true, 'attachments align with their user message');
    checks.push('Reload restores the image on its original user message and preserves its download link.');
  }
  if (codemode) {
    const toggles = await evaluate("document.querySelectorAll('.tool-children-toggle').length");
    assert.equal(toggles, 1, 'one parent owns the child execution row after reload');
    await evaluate("{ const process = document.querySelector('.tool-children').closest('.reply-process'); if (process && !process.open) process.querySelector(':scope > summary').click(); } void 0");
    await wait("!document.querySelector('.tool-children').closest('.reply-process') || document.querySelector('.tool-children').closest('.reply-process').open");
    await evaluate("[...document.querySelectorAll('.tool-group-summary')].find(button => button.textContent.includes('组合调用工具'))?.click(); void 0");
    await evaluate("document.querySelector('.tool-children-toggle').click(); void 0");
    await wait("document.querySelector('.tool-children .tool-row')?.getClientRects().length");
    await evaluate("document.querySelector('.conversation-scroll').dispatchEvent(new WheelEvent('wheel', { deltaY: -500, bubbles: true })); document.querySelector('.tool-children').scrollIntoView({ block: 'center', behavior: 'instant' }); void 0");
    await wait("(() => { const row = document.querySelector('.tool-children .tool-row').getBoundingClientRect(), pane = document.querySelector('.conversation-scroll').getBoundingClientRect(); return row.top >= pane.top && row.bottom <= pane.bottom; })()");
    await snapshot('nested-completed');
    const visibleChild = await evaluate("(() => { const child = document.querySelector('.tool-children .tool-row'), rect = child.getBoundingClientRect(), pane = child.closest('.conversation-scroll').getBoundingClientRect(); return { rect: rect.toJSON(), pane: pane.toJSON(), hit: document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest('.tool-row')?.textContent }; })()");
    assert.ok(visibleChild.rect.height > 0 && visibleChild.hit?.includes('执行检查'), JSON.stringify(visibleChild));
    checks.push('Nested calls keep inline approval, retain a single parent, and expand after reload.');
  }
  assert.equal(await evaluate("Boolean(document.querySelector('.tool-permission button:not([disabled])'))"), false);
  checks.push('Both queued inputs reach the actual SDK, and reload restores delivered records and the completed approval.');
  await evaluate("document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('zelos').openSettings('models'); void 0");
  await wait("document.querySelector('#model-api-key')");
  await evaluate("document.querySelector('.model-capabilities').open = true; void 0");
  assert.equal(await evaluate("Boolean(document.querySelector('#model-api-key').getClientRects().length)"), true);
  assert.match(await evaluate("document.querySelector('.model-capabilities').textContent"), /按模型自动匹配/);
  await evaluate("document.querySelector('.model-capabilities').scrollIntoView({ block: 'center' }); void 0");
  await snapshot('model-capacity');
  checks.push('Model settings retain the credential input and expose automatic context sizing without an extra card.');
  assert.deepEqual(errors, []);
  writeFileSync(join(output, 'checks.json'), JSON.stringify({ checks, errors, runId: initial.task.agent_state.runId }, null, 2));
  console.log(JSON.stringify({ ok: true, checks, output })); win.destroy(); app.quit();
}).catch(error => { console.error(error.stack); app.exit(1); });
