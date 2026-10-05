const { resolve, join } = require('node:path');

// Electron's Windows login-item API accepts command-line fragments, including quotes.
const quote = value => '"' + value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
function loginItemOptions({ packaged, executable, node, root }) {
  return {
    path: executable,
    name: 'com.zelos.desktop',
    args: packaged ? [] : [quote(join(root, 'desktop', 'login-startup.cjs')), quote(node)],
  };
}
function launch({ node, root, spawn, env }) {
  if (!node || !require('node:path').isAbsolute(node)) throw Error('开机启动缺少 Node 运行环境，请重新设置开机自启。');
  const environment = { ...env };
  for (const name of ['ELECTRON_RUN_AS_NODE', 'ZELOS_DEV_NODE', 'ZELOS_SMOKE_TEST', 'ZELOS_SERVER_URL']) delete environment[name];
  const child = spawn(node, [join(root, 'scripts', 'launch.mjs'), '--desktop'], {
    cwd: root, env: environment, detached: true, windowsHide: true, stdio: 'ignore',
  });
  return new Promise((done, reject) => {
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); done(); });
  });
}

// A GUI-subsystem bootstrap keeps Windows login free of an extra terminal window.
// It delegates to the same launcher as manual startup, including backend and Vite.
if (require.main === module || (process.versions.electron && process.argv[1] && resolve(process.argv[1]) === __filename)) {
  const { app, dialog } = require('electron');
  app.setName('Zelos');
  app.whenReady().then(() => launch({ node:process.argv[2], root:resolve(__dirname, '..'), spawn:require('node:child_process').spawn, env:process.env }))
    .catch(error => dialog.showErrorBox('Zelos 启动失败', error.message))
    .finally(() => app.quit());
}
module.exports = { loginItemOptions, launch };
