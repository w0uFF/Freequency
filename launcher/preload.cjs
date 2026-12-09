'use strict';

const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('freequencySetup', {
  onStatus: listener => ipcRenderer.on('setup:status', (_event, status) => listener(status)),
  onReady: listener => ipcRenderer.on('setup:ready', (_event, data) => listener(data)),
  onPlan: listener => ipcRenderer.on('setup:plan', (_event, plan) => listener(plan)),
  useCpu: () => ipcRenderer.send('setup:cpu'),
  engineGuide: () => ipcRenderer.send('setup:engine-guide'),
  diagnostics: () => ipcRenderer.send('setup:diagnostics'),
  rendererError: () => ipcRenderer.send('setup:renderer-error'),
  inspect: () => ipcRenderer.send('setup:inspect'),
  start: (songwriterEnabled, mode, remember, backend) => ipcRenderer.send('setup:start', songwriterEnabled, mode, remember, backend),
  chooseDestination: () => ipcRenderer.send('setup:choose-destination'),
  chooseExisting: () => ipcRenderer.send('setup:choose-existing'),
  cancel: () => ipcRenderer.send('setup:cancel'),
  skip: () => ipcRenderer.send('setup:skip')
});
