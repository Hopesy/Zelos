const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

module.exports = async function checkGuestLogin(win) {
  const page = source => win.webContents.executeJavaScript(source);
  async function waitFor(source) {
    for (let attempt = 0; attempt < 240; attempt++) {
      if (await page(source)) return;
      await delay(50);
    }
    throw Error(`Login UI timed out: ${source}`);
  }
  const shortcut = key => page(`document.dispatchEvent(new KeyboardEvent('keydown', {key:${JSON.stringify(key)}, ctrlKey:true, bubbles:true, cancelable:true}))`);
  await waitFor(`document.querySelector('#app').__vue_app__?.config.globalProperties.$pinia._s.get('zelos')?.ready && !!document.querySelector('.app-body textarea') && !!document.querySelector('[aria-label="登录"]')`);
  assert.doesNotMatch(await page(`document.querySelector('.titlebar').innerText`), /本机待连接|本机在线/);
  await page(`{const input=document.querySelector('.app-body textarea'); input.value='保留访客草稿'; input.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('[aria-label="登录"]').click()} void 0`);
  await waitFor(`!!document.querySelector('.account-login-dialog') && document.querySelector('.app-body').inert`);
  assert.equal(await page(`document.querySelector('.account-login-overlay').getBoundingClientRect().top === document.querySelector('.titlebar').getBoundingClientRect().bottom`), true);
  assert.equal(await page(`!!document.querySelector('.titlebar button')`), false);
  assert.ok(win.isClosable() && win.isMinimizable() && win.isMaximizable());
  const sidebar = await page(`!!document.querySelector('.sidebar')`);
  for (const key of ['b','k','n',',']) assert.equal(await shortcut(key), false);
  assert.equal(await page(`!!document.querySelector('.sidebar')`), sidebar);
  assert.equal(await page(`!!document.querySelector('.settings-window')`), false);
  await page(`document.querySelector('.account-login-dialog [data-slot="dialog-close"]').click(); void 0`);
  await waitFor(`!document.querySelector('.account-login-dialog') && !document.querySelector('.app-body').inert`);
  assert.equal(await page(`document.querySelector('.app-body textarea').value`), '保留访客草稿');
  await shortcut('b');
  await waitFor(`!!document.querySelector('.sidebar') !== ${sidebar}`);
  await shortcut('b');
};
