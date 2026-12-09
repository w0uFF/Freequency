'use strict';

const { app, BrowserWindow, Tray, Menu, shell, nativeImage, dialog, ipcMain } = require('electron');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHost } = require('./src/server.cjs');
const { prepare, installed, savedEnginePath, inspectSetup } = require('./launcher/setup.cjs');

const appId = 'org.w0uffware.freequency';
app.setAppUserModelId(appId);
const setupPage = path.join(__dirname, 'launcher', 'index.html');
const setupUrl = pathToFileURL(setupPage).href;
const iconPath = path.join(__dirname, 'build', 'icon.png');
const webPreferences = { contextIsolation: true, sandbox: true, nodeIntegration: false };
let host, studio, setup, tray, url;
let preparing = false, choosing = false, quitting = false, studioReady = false;
let selectedRoot = null, setupAbort = null, closeAfterCancel = false;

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

function preferredInterface() {
  return host?.store.state.settings.interface === 'web' ? 'web' : 'desktop';
}

function showStudio(mode = preferredInterface()) {
  studioReady = true;
  if (setup) setup.close();
  if (mode === 'web') {
    shell.openExternal(url).catch(() => {
      dialog.showErrorBox('Could not open your browser', 'Freequency will open in the desktop app instead.');
      openStudio();
    });
  } else openStudio();
}

function reopen(mode) {
  if (setup) showSetup();
  else if (url) showStudio(mode);
}

function showSetup() {
  if (setup) { setup.show(); setup.focus(); return; }
  selectedRoot = null;
  closeAfterCancel = false;
  setup = new BrowserWindow({ title: 'Freequency Setup', width: 710, height: 655, minWidth: 480, minHeight: 530,
    icon: iconPath, backgroundColor: '#111116', autoHideMenuBar: true,
    webPreferences: { ...webPreferences, preload: path.join(__dirname, 'launcher', 'preload.cjs') } });
  secure(setup, target => target === setupUrl);
  setup.on('close', event => {
    if (preparing) { event.preventDefault(); cancelSetup(true); }
    else if (choosing) event.preventDefault();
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

async function setupContext() {
  const dir = app.getPath('userData');
  const managedRoot = path.join(dir, 'engine', 'ace-step-v0.1.8');
  const legacyRoot = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Freequency');
  const candidates = [
    selectedRoot, process.env.FREEQUENCY_ACE_ROOT,
    await savedEnginePath(legacyRoot),
    legacyRoot && path.join(legacyRoot, 'ACE-Step-Local'),
    path.join(path.dirname(process.execPath), 'ACE-Step-Local'),
    path.join(app.getPath('home'), 'ACE-Step-Local'),
    path.join(path.dirname(dir), 'Freequency', 'ACE-Step-Local')
  ];
  return { dir, managedRoot, candidates };
}

async function sendPlan() {
  const window = setup;
  try {
    const { dir, managedRoot, candidates } = await setupContext();
    const settings = selectedRoot ? { ...host.store.state.settings, enginePath: selectedRoot } : host.store.state.settings;
    const plan = await inspectSetup({ store: { state: { settings } }, driveDir: dir, managedRoot, candidates });
    if (window === setup && !window.isDestroyed()) window.webContents.send('setup:plan', plan);
  } catch {
    if (window === setup && !window.isDestroyed()) progress('Could not inspect setup', 'Retry or choose an existing ACE-Step folder.', true);
  }
}

async function startSetup(songwriterEnabled, mode) {
  if (preparing || choosing || typeof songwriterEnabled !== 'boolean' || !['desktop', 'web'].includes(mode)) return;
  preparing = true;
  setupAbort = new AbortController();
  const { signal } = setupAbort;
  try {
    const { dir, managedRoot, candidates } = await setupContext();
    if (selectedRoot) host.store.state.settings.enginePath = selectedRoot;
    host.store.state.settings.songwriterEnabled = songwriterEnabled;
    host.store.save();
    await prepare({ store: host.store, managedRoot, candidates, progress, signal });
    signal.throwIfAborted();
    const final = path.join(dir, 'setup-complete-v1');
    require('node:fs').writeFileSync(final, '\n', { flag: 'a' });
    host.store.state.settings.interface = mode;
    host.store.save();
    preparing = false;
    showStudio(mode);
  } catch (error) {
    preparing = false;
    if (signal.aborted) {
      if (closeAfterCancel) setup?.close();
      else progress('Setup cancelled', 'Existing installations and completed downloads were kept. Continue when you’re ready.', true);
    } else progress('Setup needs attention', String(error.message).slice(-600), true);
  } finally { setupAbort = null; }
}

function cancelSetup(close = false) {
  if (preparing && setupAbort) {
    closeAfterCancel ||= close;
    setupAbort.abort();
    progress('Stopping setup…', 'Stopping this installer’s work without removing your existing tools or music.');
  } else if (!choosing) setup?.close();
}

function registerSetup() {
  ipcMain.on('setup:inspect', event => { if (fromSetup(event) && !preparing && !choosing) void sendPlan(); });
  ipcMain.on('setup:start', (event, songwriterEnabled, mode) => { if (fromSetup(event)) void startSetup(songwriterEnabled, mode); });
  ipcMain.on('setup:cancel', event => { if (fromSetup(event)) cancelSetup(); });
  ipcMain.on('setup:skip', event => { if (fromSetup(event) && !preparing && !choosing) showStudio('desktop'); });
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
      selectedRoot = root;
      choosing = false;
      await sendPlan();
    } catch (error) {
      progress('Could not use that folder', String(error.message).slice(-500), true);
    } finally { choosing = false; }
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => reopen());
  app.whenReady().then(async () => {
    host = createHost({ dir: app.getPath('userData'), port: 0 });
    url = await host.start();
    const icon = nativeImage.createFromPath(iconPath);
    tray = new Tray(icon.resize({ width: 20, height: 20 }));
    tray.setToolTip('Freequency');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open Freequency', click: () => reopen() },
      { label: 'Open desktop app', click: () => reopen('desktop') },
      { label: 'Open in browser', click: () => reopen('web') },
      { type: 'separator' },
      { label: 'Set up or repair music tools', click: showSetup },
      { label: 'Exit Freequency', click: () => app.quit() }
    ]));
    tray.on('click', () => reopen());
    registerSetup();
    if (app.isPackaged && process.platform === 'win32' &&
      (!existsSync(path.join(app.getPath('userData'), 'setup-complete-v1')) ||
      !await installed(host.store.state.settings.enginePath))) showSetup();
    else showStudio();
  }).catch(error => { dialog.showErrorBox('Freequency could not start', error.message); app.quit(); });
  app.on('before-quit', event => {
    if (preparing || choosing) { event.preventDefault(); if (preparing) cancelSetup(true); return; }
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
