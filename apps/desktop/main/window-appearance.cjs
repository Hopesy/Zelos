// Native caption buttons sit above the renderer, so a web modal must also
// suspend their native actions. Keep the previous capabilities for restoration.
function createWindowAppearance(getWindow, nativeTheme) {
  let theme = 'light', blocked = false, capabilities;
  function paint() {
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    const dark = theme === 'dark';
    win.setTitleBarOverlay({
      color: blocked ? (dark ? '#0c0c0c' : '#616161') : (dark ? '#121316' : '#f6f7f8'),
      symbolColor: blocked ? (dark ? '#5f5f5f' : '#222222') : (dark ? '#a0a5b1' : '#585c65'),
      height: 30,
    });
  }
  return {
    setTheme(value) {
      if (!['light', 'dark'].includes(value)) throw Error('无效的主题');
      theme = value;
      nativeTheme.themeSource = theme;
      const win = getWindow();
      if (!win || win.isDestroyed()) return;
      win.setBackgroundColor(theme === 'dark' ? '#16171a' : '#ffffff');
      paint();
    },
    setModalOpen(open, scope = 'window') {
      if (typeof open !== 'boolean' || !['window', 'content'].includes(scope)) throw Error('无效的弹窗状态');
      const value = open && scope === 'window';
      const win = getWindow();
      if (!win || win.isDestroyed() || blocked === value) return;
      if (value) capabilities = { closable: win.isClosable(), minimizable: win.isMinimizable(), maximizable: win.isMaximizable() };
      blocked = value;
      win.setClosable(value ? false : capabilities.closable);
      win.setMinimizable(value ? false : capabilities.minimizable);
      win.setMaximizable(value ? false : capabilities.maximizable);
      if (!value) capabilities = undefined;
      paint();
    },
  };
}
module.exports = { createWindowAppearance };
