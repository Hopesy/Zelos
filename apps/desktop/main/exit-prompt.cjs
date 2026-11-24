const { BrowserWindow } = require('electron');
const { join } = require('node:path');

function chooseExit(parent, state, local, webRoot) {
  const overWorkspace = !!parent && !parent.isDestroyed() && parent.isVisible() && !parent.isMinimized();
  const bounds = overWorkspace ? parent.getContentBounds() : { width: 456, height: 248 };
  const prompt = new BrowserWindow({
    parent: overWorkspace ? parent : undefined, modal: true, show: false, frame: false, thickFrame: false, hasShadow: !overWorkspace,
    ...bounds, useContentSize: true, movable: !overWorkspace, resizable: false, minimizable: false, maximizable: false,
    title: '退出 Zelos', autoHideMenuBar: true, transparent: true, backgroundColor: '#00000000',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: join(__dirname, '../renderer/exit-prompt.cjs') },
  });
  const contents = prompt.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => event.preventDefault());
  return new Promise(resolve => {
    let choice = 'cancel';
    prompt.once('closed', () => resolve(choice));
    contents.on('ipc-message', (event, channel, value) => {
      if (event.senderFrame !== contents.mainFrame || channel !== 'exit:choice' || !['quit','cancel', ...(state.background ? ['background'] : [])].includes(value)) return;
      choice = value; prompt.close();
    });
    contents.once('render-process-gone', () => { if (!prompt.isDestroyed()) prompt.destroy(); });
    prompt.loadFile(join(webRoot, 'exit-prompt.html'), { query: {
      local: String(local), background: String(state.background), unknown: String(!!state.unknown), surface: overWorkspace ? 'workspace' : 'tray',
      active: String(state.active || 0), scheduled: String(state.scheduled || 0),
    } }).then(() => {
      if (prompt.isDestroyed()) return;
      if (overWorkspace && !parent.isDestroyed()) prompt.setContentBounds(parent.getContentBounds());
      prompt.show();
    }).catch(() => { if (!prompt.isDestroyed()) prompt.destroy(); });
  });
}
module.exports = { chooseExit };
