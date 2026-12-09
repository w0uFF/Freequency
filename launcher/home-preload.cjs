'use strict';

const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('freequencyLauncher', {
  read: () => ipcRenderer.invoke('launcher-home:read'),
  save: (startup, remember, autoUpdateCheck, launch) => ipcRenderer.invoke('launcher-home:save', startup, remember, autoUpdateCheck, launch),
  listModels: () => ipcRenderer.invoke('launcher-home:models-list'),
  saveModel: (type, name) => ipcRenderer.invoke('launcher-home:model-save', type, name),
  tools: target => ipcRenderer.send('launcher-home:tools', target),
  checkUpdates: () => ipcRenderer.send('launcher-home:check-updates'),
  onRefresh: listener => ipcRenderer.on('launcher-home:refresh', () => listener()),
  beginUninstall: () => ipcRenderer.invoke('launcher-home:uninstall-begin'),
  cancelUninstall: () => ipcRenderer.send('launcher-home:uninstall-cancel'),
  confirmUninstall: () => ipcRenderer.invoke('launcher-home:uninstall-confirm'),
  close: () => ipcRenderer.send('launcher-home:close'),
});
