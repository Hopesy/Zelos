const { app, BrowserWindow } = require('electron');
const { writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const { capturePage } = require('../../../desktop/main/capture-image.cjs');
require('../../../desktop/main.cjs');
const output = process.env.ZELOS_UI_EVIDENCE;
async function wait(check, label) {
  const until = Date.now() + 15000;
  while (Date.now() < until) { const value = await check(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 50)); }
  throw Error('Storage UI timeout: ' + label);
}
app.whenReady().then(async () => {
  const win = await wait(() => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith(process.env.ZELOS_SERVER_URL)), 'source desktop window');
  const evaluate = code => win.webContents.executeJavaScript(code);
  const scrollTo = selector => evaluate(`(async()=>{document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'start',behavior:'instant'});await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));})()`);
  await wait(() => evaluate('!!document.querySelector(".account-trigger")'), 'account button');
  await evaluate('document.querySelector(".account-trigger").click();void 0');
  await wait(() => evaluate('!!document.querySelector("input[type=email]")'), 'login form');
  await evaluate(`{const email=document.querySelector('input[type=email]'),password=document.querySelector('input[type=password]');email.value='pressure-ui@fixture.test';email.dispatchEvent(new Event('input',{bubbles:true}));password.value='Pressure-ui-2026';password.dispatchEvent(new Event('input',{bubbles:true}));}void 0`);
  await evaluate('document.querySelector("input[type=email]").closest("form").requestSubmit();void 0');
  await wait(() => evaluate('!!document.querySelector(".account-trigger")&&!document.querySelector(".account-trigger").textContent.includes("登录")'), 'authenticated');
  await wait(() => evaluate('document.querySelector(".toast-message")?.textContent.includes("已登录")'), 'login refresh completed');
  await evaluate("location.hash='#/settings/general';void 0");
  await wait(() => evaluate('!!document.querySelector(".settings-standalone")'), 'standalone general settings');
  await wait(() => evaluate('document.querySelector(".storage-pressure")?.textContent.includes("暂停新增写入")'), 'pressure alert');
  await wait(() => evaluate('document.querySelector("[aria-label=容量等待任务]")?.textContent.includes("容量等待验收")'), 'queued task reason');
  const blockedText = await evaluate('document.querySelector(".account-storage").innerText');
  assert.match(blockedText, /当前至少需释放/); assert.match(blockedText, /恢复阈值/);
  assert.equal(await evaluate('document.querySelector("[aria-label=容量等待任务] a").getAttribute("href").startsWith("#/task/")'), true);
  await scrollTo('.account-storage');
  if (output) await writeFile(join(output, 'desktop-blocked.png'), (await capturePage(win.webContents)).toPNG());
  await wait(() => evaluate('!!document.querySelector("[aria-label=查看验收执行器存储]")'), 'device storage query');
  await evaluate('document.querySelector("[aria-label=查看验收执行器存储]").click();void 0');
  await wait(() => evaluate('document.querySelector("[aria-label=验收执行器存储] .device-report")?.textContent.includes("工作空间所在卷可用")'), 'actual device volume');
  await scrollTo('[aria-label=验收执行器存储]');
  if (output) await writeFile(join(output, 'device-storage.png'), (await capturePage(win.webContents)).toPNG());
  win.setMinimumSize(420, 500); win.setSize(520, 900);
  await wait(() => evaluate('innerWidth<=520'), 'narrow layout');
  assert.equal(await evaluate('document.documentElement.scrollWidth>innerWidth+1'), false);
  await scrollTo('[aria-label=验收执行器存储]');
  if (output) await writeFile(join(output, 'device-storage-narrow.png'), (await capturePage(win.webContents)).toPNG());
  await scrollTo('.account-storage .storage-pressure');
  if (output) await writeFile(join(output, 'desktop-narrow.png'), (await capturePage(win.webContents)).toPNG());
  const recovered = new Promise(resolve => process.once('message', resolve)); process.send({ type: 'recover' }); await recovered;
  await evaluate('document.querySelector("[aria-label=刷新账号存储状态]").click();void 0');
  await wait(() => evaluate('document.querySelector(".storage-pressure")?.textContent.includes("容量正常")&&!document.querySelector("[aria-label=容量等待任务]")'), 'capacity recovery after refresh');
  const normalText = await evaluate('document.querySelector(".account-storage").innerText');
  assert.ok(!normalText.includes('暂停新增写入')); assert.equal(await evaluate('!!window.zelosDesktop.storage'), true);
  await scrollTo('.account-storage .storage-pressure');
  if (output) await writeFile(join(output, 'desktop-recovered.png'), (await capturePage(win.webContents)).toPNG());
  process.send({ type: 'result', result: { blockedText, normalText, narrowWidth: await evaluate('innerWidth'), nativeBridge: true, deviceStorageVerified: true, entry: 'apps/desktop/main.cjs' } });
  app.quit();
}).catch(async error => {
  if (output) {
    await writeFile(join(output, 'ui-error.txt'), error.stack);
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      await writeFile(join(output, 'ui-failure.txt'), await win.webContents.executeJavaScript('document.body.innerText'));
      await writeFile(join(output, 'ui-failure.png'), (await capturePage(win.webContents)).toPNG());
    }
  }
  console.error(error); app.exit(1);
});
