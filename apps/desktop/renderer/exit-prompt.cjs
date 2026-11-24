const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('zelosExit', {
  choose: choice => ipcRenderer.send('exit:choice', choice),
});
