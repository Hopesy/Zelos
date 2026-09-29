const { contextBridge, ipcRenderer } = require('electron');

// No Node, filesystem, shell, or generic IPC capabilities enter the web page.
contextBridge.exposeInMainWorld('zelosDesktop', Object.freeze({
  platform: 'win32', local: process.argv.includes('--zelos-local'),
  fileAction: (id, action) => ipcRenderer.invoke('artifact:file-action', id, action),
  office: Object.freeze({ status: () => ipcRenderer.invoke('office:status'), install: () => ipcRenderer.invoke('office:install'), cancel: () => ipcRenderer.invoke('office:cancel') }),
  connection: Object.freeze({ status: () => ipcRenderer.invoke('connection:status'), test: input => ipcRenderer.invoke('connection:test', input), save: input => ipcRenderer.invoke('connection:save', input), restart: () => ipcRenderer.invoke('connection:restart') }),
  execution: Object.freeze({
    connect: () => ipcRenderer.invoke('execution:connect'),
    reconnect: () => ipcRenderer.invoke('execution:reconnect'),
    chooseWorkspace: () => ipcRenderer.invoke('execution:chooseWorkspace'),
    status: () => ipcRenderer.invoke('execution:status'),
    disconnect: () => ipcRenderer.invoke('execution:disconnect'),
    revokeWorkspace: id => ipcRenderer.invoke('execution:revokeWorkspace', id),
  }),
}));
