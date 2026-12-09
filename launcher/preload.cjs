'use strict';

const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('freequencySetup', {
  onStatus: listener => ipcRenderer.on('setup:status', (_event, status) => listener(status)),
  start: () => ipcRenderer.send('setup:start'),
  chooseExisting: () => ipcRenderer.send('setup:choose-existing'),
  skip: () => ipcRenderer.send('setup:skip')
});
