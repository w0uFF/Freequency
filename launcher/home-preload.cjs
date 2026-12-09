'use strict';

const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('freequencyLauncher', {
  read: () => ipcRenderer.invoke('launcher-home:read'),
  save: (startup, remember, autoUpdateCheck, launch) => ipcRenderer.invoke('launcher-home:save', startup, remember, autoUpdateCheck, launch),
  listModels: () => ipcRenderer.invoke('launcher-home:models-list'),
  saveModel: (type, name) => ipcRenderer.invoke('launcher-home:model-save', type, name),
  tools: target => ipcRenderer.send('launcher-home:tools', target),
  checkUpdates: () => ipcRenderer.send('launcher-home:check-updates'),
  approveUpdate: version => ipcRenderer.send('launcher-home:approve-update', version),
  installUpdate: () => ipcRenderer.send('launcher-home:install-update'),
  dismissUpdate: () => ipcRenderer.send('launcher-home:dismiss-update'),
  updateRevealed: () => ipcRenderer.send('launcher-home:update-revealed'),
  onDownloads: listener => ipcRenderer.on('launcher-home:downloads', (_event, rows) => listener(rows)),
  onUpdate: listener => ipcRenderer.on('launcher-home:update-state', (_event, state) => listener(state)),
  onShowUpdate: listener => ipcRenderer.on('launcher-home:show-update', () => listener()),
  onRefresh: listener => ipcRenderer.on('launcher-home:refresh', () => listener()),
  beginUninstall: () => ipcRenderer.invoke('launcher-home:uninstall-begin'),
  cancelUninstall: () => ipcRenderer.send('launcher-home:uninstall-cancel'),
  confirmUninstall: () => ipcRenderer.invoke('launcher-home:uninstall-confirm'),
  close: () => ipcRenderer.send('launcher-home:close'),
});
