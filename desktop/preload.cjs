const { contextBridge, ipcRenderer } = require('electron');

// No Node, filesystem, shell, or generic IPC capabilities enter the web page.
contextBridge.exposeInMainWorld('zelosDesktop', Object.freeze({
  platform: 'win32', local: process.argv.includes('--zelos-local'),
  fileAction: (id, action) => ipcRenderer.invoke('artifact:file-action', id, action),
}));
