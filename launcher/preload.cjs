'use strict';

const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('freequencySetup', {
  onStatus: listener => ipcRenderer.on('setup:status', (_event, status) => listener(status)),
  onPlan: listener => ipcRenderer.on('setup:plan', (_event, plan) => listener(plan)),
  inspect: () => ipcRenderer.send('setup:inspect'),
  start: (songwriterEnabled, mode) => ipcRenderer.send('setup:start', songwriterEnabled, mode),
  chooseExisting: () => ipcRenderer.send('setup:choose-existing'),
  cancel: () => ipcRenderer.send('setup:cancel'),
  skip: () => ipcRenderer.send('setup:skip')
});
