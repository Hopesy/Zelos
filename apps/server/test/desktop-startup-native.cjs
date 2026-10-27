// Run explicitly with Electron; uses a unique temporary login item, then removes it.
const { app } = require('electron');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { mkdtemp, mkdir, writeFile, readFile, rm } = require('node:fs/promises');
const { execFileSync, spawn } = require('node:child_process');
const { loginItemOptions, windowsCommandLine } = require('../../desktop/login-startup.cjs');
app.whenReady().then(async () => {
  const node = process.env.ZELOS_STARTUP_TEST_NODE;
  if (process.platform !== 'win32' || !node) throw Error('Requires Windows and ZELOS_STARTUP_TEST_NODE');
  const root = await mkdtemp(join(tmpdir(), 'zelos startup \u4e2d\u6587 '));
  const receipt = join(root, 'argv.json');
  await mkdir(join(root, 'apps', 'desktop'), { recursive:true });
  // A harmless app with the same layout verifies the actual registered command.
  // It records argv and exits without opening a window or starting real services.
  await writeFile(join(root, 'apps', 'desktop', 'login-startup.cjs'), `const {app}=require('electron'); require('node:fs').writeFileSync(process.env.ZELOS_STARTUP_TEST_RECEIPT,JSON.stringify({argv:process.argv,cwd:process.cwd()})); app.exit(0);`);
  const options = { ...loginItemOptions({ packaged:false, executable:process.execPath, node, root }), name:'com.zelos.startup-test.' + process.pid };
  const query = { path:options.path, args:options.args };
  app.setAppUserModelId(options.name);
  const environment = { ...process.env, ZELOS_STARTUP_TEST_ITEM:options.name, ZELOS_STARTUP_TEST_RECEIPT:receipt };
  delete environment.ELECTRON_RUN_AS_NODE;
  const cwd = join(process.env.SystemRoot, 'System32');
  async function launchCommand(command) {
    assert.ok(command.startsWith('"' + process.execPath + '" '), 'Registered executable must be correctly quoted');
    const args = command.slice(process.execPath.length + 3);
    await new Promise((done, reject) => {
      // Preserve the exact registry argument string instead of re-escaping it.
      const child = spawn(process.execPath, [args], { cwd, env:environment, windowsHide:true, windowsVerbatimArguments:true, stdio:'ignore' });
      const timer = setTimeout(() => { child.kill(); reject(Error('Startup argv probe timed out')); }, 20000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { clearTimeout(timer); code === 0 ? done() : reject(Error('Startup argv probe exited ' + code)); });
    });
    const result = JSON.parse(await readFile(receipt, 'utf8'));
    assert.deepEqual(result.argv.slice(1), options.args);
    assert.equal(result.cwd.toLowerCase(), cwd.toLowerCase());
  }
  try {
    app.setLoginItemSettings({ ...options, openAtLogin:true, enabled:true });
    const enabled = app.getLoginItemSettings(query);
    assert.equal(enabled.openAtLogin,true);
    assert.equal(enabled.launchItems.find(item=>item.name===options.name)?.enabled,true);
    const command = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new(); (Get-Item -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').GetValue($env:ZELOS_STARTUP_TEST_ITEM)"],
      { encoding:'utf8', windowsHide:true, env:environment }).trim();
    await launchCommand(command);
    await launchCommand(windowsCommandLine([process.execPath, ...options.args]));
    app.setLoginItemSettings({ ...options, openAtLogin:true, enabled:false });
    assert.equal(app.getLoginItemSettings(query).launchItems.find(item=>item.name===options.name)?.enabled,false);
  } finally {
    app.setLoginItemSettings({ ...options, openAtLogin:false });
    await rm(root, { recursive:true, force:true });
  }
  assert.equal(app.getLoginItemSettings(query).launchItems.some(item=>item.name===options.name),false);
  console.log('PASS: actual registry and shortcut argv from System32, spaces/Unicode paths, OS disabled state, and removal');
}).then(()=>app.exit(0)).catch(error=>{console.error(error);app.exit(1);});
