function installWindowPermissions(win, getOrigin, dialog) {
  let microphoneAllowed = false;
  const fromApp = (contents, url) => {
    try { return contents === win.webContents && !!getOrigin() && new URL(url).origin === getOrigin(); }
    catch { return false; }
  };
  win.webContents.session.setPermissionRequestHandler(async (contents, permission, callback, details) => {
    // Copy buttons only need sanitized writes from the application main frame.
    // Clipboard reads and generated preview frames retain the default denial.
    if (permission === 'clipboard-sanitized-write') {
      return callback(details.isMainFrame && fromApp(contents, details.requestingUrl));
    }
    if (permission !== 'media' || !fromApp(contents, details.requestingUrl) ||
        !details.mediaTypes?.length || details.mediaTypes.some(type => type !== 'audio')) return callback(false);
    const choice = await dialog.showMessageBox(win, {
      type: 'question', title: '语音输入', message: '允许 Zelos 在本次打开期间使用麦克风？',
      buttons: ['取消', '允许录音'], defaultId: 0, cancelId: 0,
    });
    microphoneAllowed = choice.response === 1;
    callback(microphoneAllowed);
  });
  win.webContents.session.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    if (permission === 'clipboard-sanitized-write') {
      return details.isMainFrame && fromApp(contents, details.requestingUrl) && requestingOrigin === getOrigin();
    }
    return contents === win.webContents && permission === 'media' && requestingOrigin === getOrigin() &&
      details.mediaType === 'audio' && microphoneAllowed;
  });
}

module.exports = { installWindowPermissions };
