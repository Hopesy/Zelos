import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { installWindowPermissions } = createRequire(import.meta.url)('../../desktop/main/permissions.cjs');

test('desktop copy grants only application main-frame writes and preserves microphone consent', async () => {
  let request, check, prompts = 0;
  const origin = 'http://127.0.0.1:5173';
  const win = { webContents: { session: {
    setPermissionRequestHandler: value => { request = value; },
    setPermissionCheckHandler: value => { check = value; },
  } } };
  installWindowPermissions(win, () => origin, { showMessageBox: async () => { prompts++; return { response: 1 }; } });
  const details = { isMainFrame: true, requestingUrl: origin + '/#/task/fixture' };
  const ask = async (permission, value = details, contents = win.webContents) => {
    let granted;
    await request(contents, permission, result => { granted = result; }, value);
    return granted;
  };
  assert.equal(await ask('clipboard-sanitized-write'), true);
  assert.equal(check(win.webContents, 'clipboard-sanitized-write', origin, details), true);
  for (const value of [{ ...details, isMainFrame: false }, { ...details, requestingUrl: 'https://external.test' }, { ...details, requestingUrl: 'about:srcdoc' }]) {
    assert.equal(await ask('clipboard-sanitized-write', value), false);
    assert.equal(check(win.webContents, 'clipboard-sanitized-write', origin, value), false);
  }
  assert.equal(await ask('clipboard-sanitized-write', details, {}), false);
  assert.equal(check(null, 'clipboard-sanitized-write', origin, details), false);
  for (const permission of ['clipboard-read', 'deprecated-sync-clipboard-read', 'geolocation', 'notifications']) {
    assert.equal(await ask(permission), false);
    assert.equal(check(win.webContents, permission, origin, details), false);
  }
  assert.equal(prompts, 0);
  assert.equal(await ask('media', { ...details, mediaTypes: ['video'] }), false);
  assert.equal(check(win.webContents, 'media', origin, { ...details, mediaType: 'audio' }), false);
  assert.equal(await ask('media', { ...details, mediaTypes: ['audio'] }), true);
  assert.equal(check(win.webContents, 'media', origin, { ...details, mediaType: 'audio' }), true);
  assert.equal(prompts, 1);
});
