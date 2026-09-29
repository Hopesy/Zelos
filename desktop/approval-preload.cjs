const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('zelosApproval', Object.freeze({
  details: () => ipcRenderer.invoke('approval:details'),
  respond: allowed => ipcRenderer.invoke('approval:respond', allowed === true),
}));
