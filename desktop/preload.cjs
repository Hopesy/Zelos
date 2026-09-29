const { contextBridge, ipcRenderer } = require('electron');

async function executionRequest(action, ...args) {
  try { return await ipcRenderer.invoke('execution:' + action, ...args); }
  catch (error) {
    const message = String(error?.message || '本机操作失败').replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '');
    throw new Error(message);
  }
}

// No Node, filesystem, shell, or generic IPC capabilities enter the web page.
contextBridge.exposeInMainWorld('zelosDesktop', Object.freeze({
  platform: 'win32', local: process.argv.includes('--zelos-local'),
  fileAction: (id, action) => ipcRenderer.invoke('artifact:file-action', id, action),
  office: Object.freeze({ status: () => ipcRenderer.invoke('office:status'), install: () => ipcRenderer.invoke('office:install'), cancel: () => ipcRenderer.invoke('office:cancel') }),
  connection: Object.freeze({ status: () => ipcRenderer.invoke('connection:status'), test: input => ipcRenderer.invoke('connection:test', input), save: input => ipcRenderer.invoke('connection:save', input), restart: () => ipcRenderer.invoke('connection:restart') }),
  execution: Object.freeze({
    connect: () => executionRequest('connect'),
    reconnect: () => executionRequest('reconnect'),
    chooseWorkspace: () => executionRequest('chooseWorkspace'),
    status: () => executionRequest('status'),
    disconnect: () => executionRequest('disconnect'),
    revokeWorkspace: id => executionRequest('revokeWorkspace', id),
  }),
}));
