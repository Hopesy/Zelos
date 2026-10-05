// Run explicitly with Electron; uses a unique temporary login item, then removes it.
const { app } = require('electron');
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { loginItemOptions } = require('../../desktop/login-startup.cjs');
app.whenReady().then(() => {
  const node = process.env.ZELOS_STARTUP_TEST_NODE;
  if (process.platform !== 'win32' || !node) throw Error('Requires Windows and ZELOS_STARTUP_TEST_NODE');
  const options = { ...loginItemOptions({ packaged:false, executable:process.execPath, node, root:resolve(__dirname,'../..') }), name:'com.zelos.startup-test.' + process.pid };
  const query = { path:options.path, args:options.args };
  app.setAppUserModelId(options.name);
  try {
    app.setLoginItemSettings({ ...options, openAtLogin:true, enabled:true });
    const enabled = app.getLoginItemSettings(query);
    assert.equal(enabled.openAtLogin,true);
    assert.equal(enabled.launchItems.find(item=>item.name===options.name)?.enabled,true);
    app.setLoginItemSettings({ ...options, openAtLogin:true, enabled:false });
    assert.equal(app.getLoginItemSettings(query).launchItems.find(item=>item.name===options.name)?.enabled,false);
  } finally {
    app.setLoginItemSettings({ ...options, openAtLogin:false });
  }
  assert.equal(app.getLoginItemSettings(query).launchItems.some(item=>item.name===options.name),false);
  console.log('PASS: source startup registration, quoted Node path, OS disabled state, and removal');
}).then(()=>app.exit(0)).catch(error=>{console.error(error);app.exit(1);});
