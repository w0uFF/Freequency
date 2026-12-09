'use strict';

const { app, BrowserWindow, Tray, Menu, shell, nativeImage, dialog, ipcMain } = require('electron');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHost } = require('./src/server.cjs');
const { prepare, installed, savedEnginePath } = require('./launcher/setup.cjs');

const appId = 'org.w0uffware.freequency';
app.setAppUserModelId(appId);
const setupPage = path.join(__dirname, 'launcher', 'index.html');
const setupUrl = pathToFileURL(setupPage).href;
const iconPath = path.join(__dirname, 'build', 'icon.png');
const webPreferences = { contextIsolation: true, sandbox: true, nodeIntegration: false };
let host, studio, setup, tray, url;
let preparing = false, choosing = false, quitting = false, studioReady = false;

function secure(window, canNavigate) {
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, target) => {
    if (!canNavigate(target)) event.preventDefault();
  });
}

function openStudio() {
  if (!studio) {
    studio = new BrowserWindow({ title: 'Freequency', width: 1400, height: 920, backgroundColor: '#111116',
      icon: iconPath, autoHideMenuBar: true, webPreferences });
    secure(studio, target => { try { return new URL(target).origin === url; } catch { return false; } });
    studio.loadURL(url).catch(error => dialog.showErrorBox('Freequency', error.message));
    studio.on('close', event => { if (!quitting) { event.preventDefault(); studio.hide(); } });
  }
  if (studio.isMinimized()) studio.restore();
  studio.show();
  studio.focus();
}

function showStudio() {
  studioReady = true;
  if (setup) setup.close();
  if (host.store.state.settings.interface === 'web') {
    shell.openExternal(url).catch(() => openStudio());
  } else openStudio();
}

function showSetup() {
  if (setup) { setup.show(); setup.focus(); return; }
  setup = new BrowserWindow({ title: 'Freequency Setup', width: 650, height: 455, minWidth: 450, minHeight: 420,
    icon: iconPath, backgroundColor: '#111116', autoHideMenuBar: true,
    webPreferences: { ...webPreferences, preload: path.join(__dirname, 'launcher', 'preload.cjs') } });
  secure(setup, target => target === setupUrl);
  setup.on('close', event => {
    if (preparing || choosing) {
      event.preventDefault();
      dialog.showMessageBoxSync(setup, { type: 'info', message: 'Setup is still running.', detail: 'Keep Freequency open to finish preparing your music tools.' });
    }
  });
  setup.once('closed', () => { setup = null; if (!studioReady && !quitting) app.quit(); });
  setup.loadFile(setupPage).catch(error => dialog.showErrorBox('Freequency Setup', error.message));
}

function progress(title, detail, failed = false) {
  if (setup && !setup.isDestroyed()) setup.webContents.send('setup:status', { title, detail, failed });
}

function fromSetup(event) {
  return setup && event.sender === setup.webContents && event.senderFrame?.url === setupUrl;
}

async function startSetup(selected) {
  if (preparing || choosing) return;
  preparing = true;
  try {
    const dir = app.getPath('userData');
    const managedRoot = path.join(dir, 'engine', 'ace-step-v0.1.8');
    const legacyRoot = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Freequency');
    const candidates = [
      selected, process.env.FREEQUENCY_ACE_ROOT,
      await savedEnginePath(legacyRoot),
      legacyRoot && path.join(legacyRoot, 'ACE-Step-Local'),
      path.join(path.dirname(process.execPath), 'ACE-Step-Local'),
      path.join(app.getPath('home'), 'ACE-Step-Local'),
      path.join(path.dirname(dir), 'Freequency', 'ACE-Step-Local')
    ];
    await prepare({ store: host.store, managedRoot, candidates, progress });
    const final = path.join(dir, 'setup-complete-v1');
    require('node:fs').writeFileSync(final, '\n', { flag: 'a' });
    preparing = false;
    showStudio();
  } catch (error) {
    preparing = false;
    progress('Setup needs attention', String(error.message).slice(-600), true);
  }
}

function registerSetup() {
  ipcMain.on('setup:start', event => { if (fromSetup(event)) void startSetup(); });
  ipcMain.on('setup:skip', event => { if (fromSetup(event) && !preparing && !choosing) showStudio(); });
  ipcMain.on('setup:choose-existing', async event => {
    if (!fromSetup(event) || preparing || choosing) return;
    choosing = true;
    try {
      const result = await dialog.showOpenDialog(setup, { title: 'Choose ACE-Step-Local', properties: ['openDirectory'] });
      if (result.canceled) return;
      const root = result.filePaths[0];
      if (!await installed(root)) {
        progress('ACE-Step was not found there', 'Choose the folder containing ACE-Step-1.5-main and tools, or retry automatic setup.', true);
        return;
      }
      host.store.state.settings.enginePath = root;
      host.store.save();
      choosing = false;
      await startSetup(root);
    } catch (error) {
      progress('Could not use that folder', String(error.message).slice(-500), true);
    } finally { choosing = false; }
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (setup) showSetup(); else if (url) openStudio(); });
  app.whenReady().then(async () => {
    host = createHost({ dir: app.getPath('userData'), port: 0 });
    url = await host.start();
    const icon = nativeImage.createFromPath(iconPath);
    tray = new Tray(icon.resize({ width: 20, height: 20 }));
    tray.setToolTip('Freequency');
    const open = () => setup ? showSetup() : openStudio();
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open Freequency', click: open },
      { label: 'Set up or repair music tools', click: showSetup },
      { label: 'Exit Freequency', click: () => app.quit() }
    ]));
    tray.on('click', open);
    registerSetup();
    if (app.isPackaged && process.platform === 'win32' &&
      (!existsSync(path.join(app.getPath('userData'), 'setup-complete-v1')) ||
      !await installed(host.store.state.settings.enginePath))) showSetup();
    else showStudio();
  }).catch(error => { dialog.showErrorBox('Freequency could not start', error.message); app.quit(); });
  app.on('before-quit', event => {
    if (preparing || choosing) { event.preventDefault(); if (setup) showSetup(); return; }
    if (!quitting && host?.store.state.jobs.some(job => ['queued', 'running'].includes(job.status))) {
      if (dialog.showMessageBoxSync({ type: 'warning', buttons: ['Keep running', 'Exit'], defaultId: 0,
        cancelId: 0, message: 'Generation is still active. Exit and interrupt it?' }) === 0) {
        event.preventDefault();
        return;
      }
    }
    quitting = true;
    host?.stop();
  });
  app.on('window-all-closed', () => {});
}
