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
  models: Object.freeze({ sync: preferLocal => ipcRenderer.invoke('models:sync', preferLocal) }),
  storage: Object.freeze({ status:() => ipcRenderer.invoke('storage:status'), open:() => ipcRenderer.invoke('storage:open'), chooseDirectory:() => ipcRenderer.invoke('storage:chooseDirectory') }),
  notifications: Object.freeze({ show:input => ipcRenderer.invoke('notifications:show', input), reset:() => ipcRenderer.invoke('notifications:reset'), sync:input => ipcRenderer.invoke('notifications:sync',input), onOpen:callback => {
    const listener = (_event, value) => callback(value); ipcRenderer.on('notification:open', listener); return () => ipcRenderer.removeListener('notification:open', listener);
  } }),
  general: Object.freeze({ status: () => ipcRenderer.invoke('general:status'), save: input => ipcRenderer.invoke('general:save', input) }),
  openLink: (url, mode) => ipcRenderer.invoke('links:open', url, mode),
  setTheme: theme => ipcRenderer.invoke('appearance:theme', theme),
  setModalOpen: open => ipcRenderer.invoke('appearance:modal', open),
  resources: Object.freeze({ list: () => ipcRenderer.invoke('resources:list'), prepare: id => ipcRenderer.invoke('resources:prepare', id), installSkill: id => ipcRenderer.invoke('resources:install-skill', id) }),
  fileAction: (id, action) => ipcRenderer.invoke('artifact:file-action', id, action),
  office: Object.freeze({ status: () => ipcRenderer.invoke('office:status'), install: () => ipcRenderer.invoke('office:install'), cancel: () => ipcRenderer.invoke('office:cancel') }),
  connection: Object.freeze({ status: () => ipcRenderer.invoke('connection:status'), test: input => ipcRenderer.invoke('connection:test', input), save: input => ipcRenderer.invoke('connection:save', input), restart: () => ipcRenderer.invoke('connection:restart'), retry: () => ipcRenderer.invoke('connection:retry') }),
  execution: Object.freeze({
    connect: () => executionRequest('connect'),
    reconnect: () => executionRequest('reconnect'),
    chooseWorkspace: id => executionRequest('chooseWorkspace', id),
    createWorkspace: name => executionRequest('createWorkspace', name),
    openWorkspace: id => executionRequest('openWorkspace', id),
    status: () => executionRequest('status'),
    disconnect: () => executionRequest('disconnect'),
    revokeWorkspace: id => executionRequest('revokeWorkspace', id),
  }),
}));
