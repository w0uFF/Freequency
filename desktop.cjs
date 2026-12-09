'use strict';

const { app, BrowserWindow, Tray, Menu, shell, nativeImage, dialog, ipcMain, clipboard, screen } = require('electron');
const { spawn } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { cleanupOwnedFiles, inspectInstallFolder } = require('./launcher/uninstall-cleanup.cjs');
const { existsSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createDiagnostics } = require('./src/diagnostics.cjs');
const { createHost } = require('./src/server.cjs');
const { setupDownload, writerDownload, updateDownload } = require('./launcher/download-activity.cjs');
const { createLauncherUpdater, updaterVerifier } = require('./launcher/launcher-updater.cjs');
const { models, installedSongwriterModels, requireLocalSongwriterModel, isSongwriterModelName } = require('./src/components.cjs');
const { validMusicModel } = require('./src/music-models.cjs');
const { prepare, reusable, savedEnginePath, inspectSetup } = require('./launcher/setup.cjs');

const appId = 'org.w0uffware.freequency';
app.setAppUserModelId(appId);
const setupPage = path.join(__dirname, 'launcher', 'index.html');
const setupUrl = pathToFileURL(setupPage).href;
const launcherPage = path.join(__dirname, 'launcher', 'home.html');
const launcherUrl = pathToFileURL(launcherPage).href;
const iconPath = path.join(__dirname, 'build', 'icon.png');
const webPreferences = { contextIsolation: true, sandbox: true, nodeIntegration: false };
let host, studio, setup, launcherWindow, tray, url, diagnostics, setupAttempt, setupStage = 'setup_probe';
let preparing = false, choosing = false, quitting = false, studioReady = false;
let setupPlan = null, selectedRoot = null, selectedDestination = null, setupAbort = null, closeAfterCancel = false, setupMode = null;
let launcherUpdater, revealUpdate = false, startupCheckDone = false;
let setupTransfer = null, writerTransfer = null;
const downloads = () => [updateDownload(launcherUpdater?.state()), setupTransfer, writerTransfer].filter(Boolean);
function notifyDownloads() {
  if (launcherWindow?.isVisible() && !launcherWindow.isDestroyed())
    launcherWindow.webContents.send('launcher-home:downloads', downloads());
}
let uninstallConfirmation, uninstalling = false;
const uninstallDelay = 6000;
const updatesSupported = () => app.isPackaged && process.platform === 'win32' && process.arch === 'x64';
const updateChecksEnabled = () => host.store.state.launcher?.checkForUpdates !== false;

async function refreshUpdate(manual = false) {
  if (!launcherUpdater || uninstalling) return;
  const previous = launcherUpdater.state().version;
  const result = await launcherUpdater.find();
  refreshTrayMenu();
  if (!manual && result.phase === 'available' && result.version !== previous && !quitting && !setup &&
      !host.store.state.jobs.some(job => ['queued', 'running'].includes(job.status))) {
    tray?.displayBalloon({ title: 'Freequency update available', content: 'Open the Freequency Launcher to review and install it.' });
  }
}

function showUpdateSettings(check = false) {
  if (!launcherUpdater || uninstalling) return;
  revealUpdate = true;
  showLauncher();
  launcherWindow?.webContents.send('launcher-home:show-update');
  if (check) void refreshUpdate(true);
}

function checkAtStartup() {
  if (!launcherUpdater || !updateChecksEnabled() || startupCheckDone) return;
  startupCheckDone = true;
  void refreshUpdate();
}

function refreshTrayMenu() {
  const entries = [
    { label: 'Open Freequency Launcher', click: showLauncher },
    { label: 'Open desktop app', click: () => reopen('desktop') },
    { label: 'Open in browser', click: () => reopen('web') },
    { type: 'separator' },
    { label: 'Set up or repair music tools', click: showSetup },
  ];
  if (updatesSupported()) {
    const update = launcherUpdater?.state();
    if (update?.version && ['available', 'ready'].includes(update.phase)) {
      entries.push({ label: 'Review update ' + update.version, click: () => showUpdateSettings() });
    }
    entries.push({ label: 'Check for updates', click: () => showUpdateSettings(true) });
    entries.push({ label: 'Check for updates at launch', type: 'checkbox', checked: updateChecksEnabled(),
      click: item => {
        setUpdatePreference(item.checked);
        host.store.save();
        if (item.checked && studioReady) void refreshUpdate();
      } });
  }
  entries.push({ label: 'View diagnostic report', click: showDiagnosticReport });
  entries.push({ label: 'Exit Freequency', click: () => app.quit() });
  tray.setContextMenu(Menu.buildFromTemplate(entries));
}


let lastTrayNotice = 0;
function notifyStillRunning() {
  const now = Date.now();
  if (process.platform !== 'win32' || quitting || !tray || now - lastTrayNotice < 2500) return;
  lastTrayNotice = now;
  tray.displayBalloon({ title: 'Freequency is still running',
    content: 'Use the Freequency icon beside the clock to reopen it or exit.' });
}

async function showDiagnosticReport() {
  const report = diagnostics?.report(6);
  if (!report) return;
  const { response } = await dialog.showMessageBox({
    title: 'Freequency diagnostic report',
    message: 'Local error codes only. Nothing is sent automatically.',
    detail: report,
    buttons: ['Copy report', 'Close'], defaultId: 1, cancelId: 1,
  });
  if (response === 0) clipboard.writeText(report);
}

function secure(window, canNavigate, allowIssueLink = false) {
  window.webContents.on('render-process-gone', () => diagnostics?.add('renderer_exit'));
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (allowIssueLink && target === 'https://github.com/w0uFF/Freequency/issues/new') {
      void shell.openExternal(target).catch(() => {});
    }
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, target) => {
    if (!canNavigate(target)) event.preventDefault();
  });
}

function showLauncher() {
  if (!launcherWindow) {
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const width = Math.min(area.width, Math.max(540, Math.min(820, Math.round(area.width * .42))));
    const height = Math.min(area.height, Math.max(340, Math.round(width * .6)));
    const window = new BrowserWindow({ title: 'Freequency Launcher', frame: false, resizable: false, maximizable: false, show: false, width, height,
      x: area.x + Math.floor((area.width - width) / 2),
      y: area.y + Math.floor((area.height - height) / 2),
      minWidth: Math.min(400, width), minHeight: Math.min(340, height),
      icon: iconPath, backgroundColor: '#17111e', autoHideMenuBar: true,
      webPreferences: { ...webPreferences, preload: path.join(__dirname, 'launcher', 'home-preload.cjs') } });
    launcherWindow = window;
    secure(window, target => target === launcherUrl);
    window.once('closed', () => { launcherWindow = null; uninstallConfirmation = null; });
    window.once('ready-to-show', () => {
      if (window.isDestroyed()) return;
      window.show();
      window.focus();
    });
    window.loadFile(launcherPage).catch(error => {
      diagnostics?.add('desktop_load', error);
      if (!window.isDestroyed()) window.close();
      dialog.showErrorBox('Freequency Launcher', 'Could not open the launcher. Try again from the tray.');
    });
    return;
  }
  if (launcherWindow.isMinimized()) launcherWindow.restore();
  launcherWindow.show();
  launcherWindow.focus();
  notifyDownloads();
}

function setUpdatePreference(enabled) {
  host.store.state.launcher = { ...host.store.state.launcher, checkForUpdates: enabled };
}

function registerLauncher() {
  const valid = event => launcherWindow && event.sender === launcherWindow.webContents &&
    event.senderFrame?.url === launcherUrl;
  ipcMain.handle('launcher-home:read', event => {
    if (!valid(event)) return null;
    const showUpdate = revealUpdate;
    revealUpdate = false;
    return {
      update: launcherUpdater?.state() || { phase: 'idle' },
      downloads: downloads(),
      showUpdate,
      startup: preferredInterface(),
      remember: host.store.state.settings.rememberInterface === true,
      songwriterEnabled: host.store.state.settings.songwriterEnabled === true,
      autoUpdateCheck: updatesSupported() ? updateChecksEnabled() : null,
      canUninstall: Boolean(installedUninstaller()),
    };
  });
  ipcMain.handle('launcher-home:save', (event, startup, remember, autoUpdateCheck, launch = false) => {
    if (!valid(event) || setup || uninstalling || launcherUpdater?.state().phase === 'installing' || !['desktop', 'web'].includes(startup) || typeof remember !== 'boolean' || typeof launch !== 'boolean' ||
      (updatesSupported() ? typeof autoUpdateCheck !== 'boolean' : autoUpdateCheck !== null)) return false;
    const wasChecking = updateChecksEnabled();
    const previousSettings = host.store.state.settings;
    const previousLauncher = host.store.state.launcher;
    host.store.state.settings = { ...previousSettings, rememberInterface: remember, interface: startup };
    if (updatesSupported()) setUpdatePreference(autoUpdateCheck);
    try { host.store.save(); }
    catch (error) {
      host.store.state.settings = previousSettings;
      host.store.state.launcher = previousLauncher;
      throw error;
    }
    refreshTrayMenu();
    if (autoUpdateCheck && !wasChecking && studioReady) void refreshUpdate();
    if (launch) showStudio(startup);
    return true;
  });
  ipcMain.handle('launcher-home:models-list', async event => {
    if (!valid(event) || uninstalling || setup) return null;
    const [music, songwriter] = await Promise.allSettled([host.listMusicModels(), installedSongwriterModels()]);
    return {
      music: music.status === 'fulfilled' ? music.value : null,
      songwriter: songwriter.status === 'fulfilled' ? songwriter.value : null,
      selectedMusic: host.store.state.settings.musicModel || '',
      selectedSongwriter: host.store.state.settings.songwriterModel || 'qwen3:4b',
    };
  });
  ipcMain.handle('launcher-home:model-save', async (event, type, name) => {
    if (!valid(event) || uninstalling || setup) return false;
    const settings = host.store.state.settings;
    if (type === 'music') {
      if (name !== '' && (!validMusicModel(name) || !(await host.listMusicModels()).includes(name))) return false;
    } else if (type === 'songwriter') {
      if (!isSongwriterModelName(name)) return false;
      if (!models.includes(name)) await requireLocalSongwriterModel(name);
    } else return false;
    if (!valid(event) || uninstalling || setup || settings !== host.store.state.settings) return false;
    const field = type === 'music' ? 'musicModel' : 'songwriterModel';
    const old = settings[field];
    settings[field] = name;
    try { host.store.save(); }
    catch (error) { settings[field] = old; throw error; }
    return true;
  });
  ipcMain.on('launcher-home:tools', (event, target) => {
    if (valid(event) && !uninstalling && ['tools', 'songwriter'].includes(target)) showSetup(target);
  });
  ipcMain.handle('launcher-home:uninstall-begin', event => {
    if (!valid(event) || uninstalling || launcherUpdater?.isWorking() || !installedUninstaller()) return null;
    uninstallConfirmation = performance.now() + uninstallDelay;
    return uninstallDelay;
  });
  ipcMain.on('launcher-home:uninstall-cancel', event => { if (valid(event)) uninstallConfirmation = null; });
  ipcMain.handle('launcher-home:uninstall-confirm', async event => {
    const now = performance.now();
    if (!valid(event) || uninstalling || launcherUpdater?.isWorking() || uninstallConfirmation == null || now < uninstallConfirmation ||
      now > uninstallConfirmation + 120_000) return { error: 'Start a new confirmation and wait six seconds.' };
    uninstallConfirmation = null;
    const uninstaller = installedUninstaller();
    if (!uninstaller || preparing || choosing || setup || !host.beginMaintenance()) {
      return { error: 'Finish any active generation or setup, then try again.' };
    }
    uninstalling = true;
    try {
      const installFolder = await inspectInstallFolder({ installedExecutable: process.execPath });
      if (installFolder !== 'clear') {
        return { error: installFolder === 'protected_files'
          ? 'Move any downloaded installer or music out of the installed app folder first. No files were removed.'
          : 'This installation folder could not be verified. No files were removed.' };
      }
      await host.releaseManagedEngine();
      const { retained } = await cleanupOwnedFiles({ userData: app.getPath('userData') });
      if (retained) await dialog.showMessageBox(launcherWindow, { title: 'Some files were kept',
        message: 'Freequency did not remove music tools it could not verify as its own.',
        detail: 'Your generated music and downloaded installer were kept. The Windows uninstaller will now remove the app.' });
      const child = spawn(uninstaller, [], { detached: true, stdio: 'ignore' });
      await new Promise((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
      child.unref();
      app.quit();
      return { ok: true };
    } catch (error) {
      diagnostics?.add('setup_location', error);
      return { error: 'Full cleanup could not finish. Close other apps using the music tools and try again.' };
    } finally {
      host.endMaintenance();
      uninstalling = false;
    }
  });
  ipcMain.on('launcher-home:check-updates', event => { if (valid(event)) void refreshUpdate(true); });
  ipcMain.on('launcher-home:approve-update', (event, version) => {
    if (valid(event) && !uninstalling) void launcherUpdater?.approve(version);
  });
  ipcMain.on('launcher-home:install-update', event => {
    if (valid(event) && !uninstalling) void launcherUpdater?.install();
  });
  ipcMain.on('launcher-home:dismiss-update', event => {
    if (valid(event)) void launcherUpdater?.dismiss();
  });
  ipcMain.on('launcher-home:update-revealed', event => {
    if (valid(event)) revealUpdate = false;
  });
  ipcMain.on('launcher-home:close', event => { if (valid(event)) launcherWindow.close(); });
}

function installedUninstaller() {
  if (!updatesSupported()) return null;
  const file = path.join(path.dirname(process.execPath), 'Uninstall Freequency.exe');
  return existsSync(file) ? file : null;
}

function openStudio() {
  if (!studio) {
    studio = new BrowserWindow({ title: 'Freequency', width: 1400, height: 920, backgroundColor: '#111116',
      icon: iconPath, autoHideMenuBar: true, webPreferences });
    secure(studio, target => { try { return new URL(target).origin === url; } catch { return false; } }, true);
    studio.loadURL(url).catch(error => { diagnostics?.add('desktop_load', error); dialog.showErrorBox('Freequency', error.message); });
    studio.on('close', event => { if (!quitting) { event.preventDefault(); studio.hide(); notifyStillRunning(); } });
  }
  if (studio.isMinimized()) studio.restore();
  studio.show();
  studio.focus();
}

function preferredInterface() {
  return host?.store.state.settings.interface === 'web' ? 'web' : 'desktop';
}

function showStudio(mode = preferredInterface()) {
  if (launcherUpdater?.state().phase === 'installing') return;
  studioReady = true;
  if (setup) setup.close();
  if (mode === 'web') {
    shell.openExternal(new URL('/?interface=browser', url).href).catch(error => {
      diagnostics?.add('browser_open', error);
      dialog.showErrorBox('Could not open your browser', 'Freequency will open in the desktop app instead.');
      openStudio();
    });
  } else openStudio();
  launcherWindow?.hide();
  checkAtStartup();
}

function reopen(mode) {
  if (uninstalling) return;
  if (setup) showSetup();
  else if (url) {
    if (mode || host.store.state.settings.rememberInterface === true) showStudio(mode);
    else showLauncher();
  }
}

function showSetup(mode = null) {
  if (launcherUpdater?.state().phase === 'installing') return;
  if (setup) { setup.show(); setup.focus(); return; }
  setupPlan = null;
  selectedRoot = null;
  selectedDestination = null;
  setupMode = typeof mode === 'string' ? mode : null;
  closeAfterCancel = false;
  setup = new BrowserWindow({ title: 'Freequency Setup', width: 710, height: 655, minWidth: 480, minHeight: 530,
    icon: iconPath, backgroundColor: '#111116', autoHideMenuBar: true,
    webPreferences: { ...webPreferences, preload: path.join(__dirname, 'launcher', 'preload.cjs') } });
  secure(setup, target => target === setupUrl);
  setup.on('close', event => {
    if (preparing) { event.preventDefault(); cancelSetup(true); }
    else if (choosing) event.preventDefault();
  });
  setup.once('closed', () => { setup = null; if (!studioReady && !launcherWindow && !quitting) app.quit(); });
  setup.loadFile(setupPage).catch(error => { diagnostics?.add('setup_load', error); dialog.showErrorBox('Freequency Setup', error.message); });
}

const setupStages = {
  'Looking for existing components': 'setup_probe',
  'Checking Windows and GPU': 'setup_gpu',
  'Preparing the runtime': 'setup_runtime',
  'Downloading ACE-Step': 'setup_runtime',
  'Installing Python and dependencies': 'setup_dependencies',
  'Checking installed dependencies': 'setup_dependencies',
  'Testing the GPU': 'setup_gpu',
  'Downloading music models': 'setup_models',
  'Checking Songwriter': 'setup_songwriter',
  'Installing Ollama': 'setup_songwriter',
  'Downloading the Songwriter model': 'setup_songwriter',
};
function progress(title, detail, failed = false, metrics) {
  setupStage = setupStages[title] || setupStage;
  setupTransfer = preparing ? setupDownload(title, failed, metrics) : null;
  notifyDownloads();
  if (setup && !setup.isDestroyed()) setup.webContents.send('setup:status', { title, detail, failed, metrics });
}

function fromSetup(event) {
  return setup && event.sender === setup.webContents && event.senderFrame?.url === setupUrl;
}

async function setupContext() {
  const dir = app.getPath('userData');
  const destination = selectedDestination || host.store.state.launcher?.engineDestination;
  const managedRoot = destination
    ? path.join(destination, 'Freequency Music Tools', 'ace-step-v0.1.8')
    : path.join(dir, 'engine', 'ace-step-v0.1.8');
  const legacyRoot = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Freequency');
  const candidates = [
    selectedRoot, process.env.FREEQUENCY_ACE_ROOT,
    await savedEnginePath(legacyRoot),
    legacyRoot && path.join(legacyRoot, 'ACE-Step-Local'),
    path.join(path.dirname(process.execPath), 'ACE-Step-Local'),
    path.join(app.getPath('home'), 'ACE-Step-Local'),
    path.join(path.dirname(dir), 'Freequency', 'ACE-Step-Local')
  ];
  return { dir, managedRoot, driveDir: destination || dir, candidates };
}

async function sendPlan() {
  const window = setup;
  setupPlan = null;
  try {
    const { driveDir, managedRoot, candidates } = await setupContext();
    const settings = host.store.state.settings;
    const plan = await inspectSetup({ store: { state: { settings } }, driveDir, managedRoot, candidates, preferredRoot: selectedRoot });
    if (window === setup && !window.isDestroyed()) {
      setupPlan = plan;
      window.webContents.send('setup:plan', { ...plan, toolMode: setupMode });
    }
  } catch (error) {
    diagnostics?.add('setup_probe', error);
    if (window === setup && !window.isDestroyed()) progress('Could not inspect setup', 'Retry or choose an existing ACE-Step folder.', true);
  }
}

function launchChosenMode(mode, remember) {
  host.store.state.settings.interface = mode;
  host.store.state.settings.rememberInterface = remember;
  host.store.save();
  showStudio(mode);
}

async function startSetup(songwriterEnabled, mode, remember, backend, songwriterModel) {
  if (preparing || choosing || typeof songwriterEnabled !== 'boolean' ||
    typeof remember !== 'boolean' || !['desktop', 'web', 'tools'].includes(mode) ||
    (mode === 'tools') !== Boolean(setupMode) || (songwriterModel !== undefined && !isSongwriterModelName(songwriterModel))) return;
  const allowedBackend = setupPlan?.engine ? backend === null :
    (setupPlan?.availableBackends || [setupPlan?.backend]).includes(backend) && ['cuda', 'rocm', 'xpu', 'cpu'].includes(backend);
  if (!allowedBackend) {
    progress('Check your setup first', 'Recheck this PC before choosing which tools to install.', true);
    return;
  }
  if (songwriterEnabled && songwriterModel && !models.includes(songwriterModel) &&
      !setupPlan.localSongwriterModels?.includes(songwriterModel)) {
    progress('Songwriter model not found', 'Choose an installed local model or a recommended download.', true);
    return;
  }
  preparing = true;
  setupAttempt = diagnostics?.newAttempt();
  setupAbort = new AbortController();
  const { signal } = setupAbort;
  try {
    const { dir, managedRoot, candidates } = await setupContext();
    await prepare({ store: host.store, managedRoot, candidates, progress, signal, backend, userData: dir,
      preferredRoot: selectedRoot,
      songwriterOptions: { songwriterEnabled, ...(songwriterModel === undefined ? {} : { songwriterModel }) } });
    signal.throwIfAborted();
    if (selectedDestination) {
      host.store.state.launcher = { ...host.store.state.launcher, engineDestination: selectedDestination };
      host.store.save();
    }
    const final = path.join(dir, 'setup-complete-v1');
    require('node:fs').writeFileSync(final, '\n', { flag: 'a' });
    preparing = false;
    if (mode === 'tools') {
      setup?.close();
      showLauncher();
      launcherWindow.webContents.send('launcher-home:refresh');
    } else launchChosenMode(mode, remember);
  } catch (error) {
    preparing = false;
    if (signal.aborted) {
      diagnostics?.add('setup_cancelled', undefined, setupAttempt);
      if (closeAfterCancel) setup?.close();
      else progress('Setup cancelled', 'Existing installations and completed downloads were kept. Continue when you’re ready.', true);
    } else {
      diagnostics?.add(setupStage, error, setupAttempt);
      progress('Setup needs attention', String(error.message).slice(-600), true);
    }
  } finally { setupAbort = null; setupTransfer = null; notifyDownloads(); }
}

function cancelSetup(close = false) {
  if (preparing && setupAbort) {
    closeAfterCancel ||= close;
    setupAbort.abort();
    progress('Stopping setup…', 'Stopping this installer’s work without removing your existing tools or music.');
  } else if (!choosing) setup?.close();
}

function registerSetup() {
  ipcMain.on('setup:cpu', event => {
    if (!fromSetup(event) || preparing || choosing || !setupPlan?.backend || setupPlan.engine || !(setupPlan.availableBackends || []).includes('cpu')) return;
    setupPlan = { ...setupPlan, backend:'cpu', compatibility:'cpu_candidate' };
    setup.webContents.send('setup:plan', { ...setupPlan, toolMode: setupMode });
  });
  ipcMain.on('setup:engine-guide', event => {
    if (fromSetup(event)) void shell.openExternal('https://github.com/ACE-Music/ACE-Step-1.5/blob/dce621408bee8c31b4fcf4811682eb9359e1bc94/docs/en/INSTALL.md').catch(() => {});
  });
  ipcMain.on('setup:diagnostics', event => { if (fromSetup(event)) void showDiagnosticReport(); });
  ipcMain.on('setup:renderer-error', event => { if (fromSetup(event)) diagnostics?.add('renderer_error'); });
  ipcMain.on('setup:inspect', event => { if (fromSetup(event) && !preparing && !choosing) void sendPlan(); });
  ipcMain.on('setup:start', (event, songwriterEnabled, mode, remember, backend, model) => { if (fromSetup(event)) void startSetup(songwriterEnabled, mode, remember, backend, model); });
  ipcMain.on('setup:cancel', event => { if (fromSetup(event)) cancelSetup(); });
  ipcMain.on('setup:skip', event => { if (fromSetup(event) && !setupMode && !preparing && !choosing) showStudio('desktop'); });
  ipcMain.on('setup:choose-destination', async event => {
    if (!fromSetup(event) || preparing || choosing) return;
    choosing = true;
    try {
      const result = await dialog.showOpenDialog(setup, { title: 'Choose where to install the music engine and models',
        properties: ['openDirectory', 'createDirectory'] });
      if (result.canceled) return;
      selectedDestination = result.filePaths[0];
      await sendPlan();
    } catch (error) { diagnostics?.add('setup_location', error); progress('Could not use that location', 'Choose a writable folder and try again.', true); }
    finally { choosing = false; }
  });
  ipcMain.on('setup:choose-existing', async event => {
    if (!fromSetup(event) || preparing || choosing) return;
    choosing = true;
    try {
      const result = await dialog.showOpenDialog(setup, { title: 'Choose an existing ACE-Step folder', properties: ['openDirectory'] });
      if (result.canceled) return;
      const root = result.filePaths[0];
      if (!await reusable(root)) {
        diagnostics?.add('setup_reuse', { code: 'ENOENT' });
        progress('ACE-Step was not found there', 'Choose an ACE-Step folder with a working CUDA, ROCm, Intel XPU or CPU runtime.', true);
        return;
      }
      selectedRoot = root;
      choosing = false;
      await sendPlan();
    } catch (error) {
      diagnostics?.add('setup_reuse', error);
      progress('Could not use that folder', String(error.message).slice(-500), true);
    } finally { choosing = false; }
  });
}

if (process.platform === 'win32' && process.argv?.includes('--freequency-native-setup')) {
  const { nativeIntent, provisionNative } = require('./launcher/native-setup.cjs');
  app.whenReady().then(async () => {
    const intent = nativeIntent(process.argv, app.getPath('temp'));
    if (!app.requestSingleInstanceLock()) throw Error('Freequency is open.');
    app.exit(await provisionNative({ intent, userData: app.getPath('userData') }));
  }).catch(() => app.exit(1));
} else if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => reopen());
  app.whenReady().then(async () => {
    const dir = app.getPath('userData');
    diagnostics = createDiagnostics(dir);
    host = createHost({ dir, port: 0, diagnostics, onSongwriterStage: (stage, metrics) => {
      writerTransfer = writerDownload(stage, metrics);
      notifyDownloads();
    }, onLastBrowserClosed: () => {
      if (!studio?.isVisible() && !setup?.isVisible() && !launcherWindow?.isVisible()) notifyStillRunning();
    } });
    url = await host.start();
    if (updatesSupported()) launcherUpdater = createLauncherUpdater({
      currentVersion: app.getVersion(), tempRoot: path.join(app.getPath('temp'), 'Freequency-Updates'),
      installedApp: process.execPath, verify: updaterVerifier(process.resourcesPath),
      announce: state => {
        if (launcherWindow && !launcherWindow.isDestroyed()) launcherWindow.webContents.send('launcher-home:update-state', state);
        notifyDownloads();
      },
      tryBegin: () => !quitting && !uninstalling && !preparing && !choosing && !setup && host.beginMaintenance(),
      releaseEngine: () => host.releaseManagedEngine(), end: () => host.endMaintenance(),
      quit: () => app.quit(),
    });
    const icon = nativeImage.createFromPath(iconPath);
    tray = new Tray(icon.resize({ width: 20, height: 20 }));
    tray.setToolTip('Freequency');
    refreshTrayMenu();
    tray.on('click', showLauncher);
    registerSetup();
    registerLauncher();
    if (app.isPackaged && process.platform === 'win32' &&
      (!existsSync(path.join(app.getPath('userData'), 'setup-complete-v1')) ||
      !await reusable(host.store.state.settings.enginePath))) showSetup();
    else if (host.store.state.settings.rememberInterface === true || process.argv?.includes('--freequency-open-after-setup') ||
      !app.isPackaged || process.platform !== 'win32') showStudio();
    else { showLauncher(); checkAtStartup(); }
    const updateReady = process.env.FQ_APP_READY;
    const updateNonce = process.env.FQ_APP_READY_NONCE;
    delete process.env.FQ_APP_READY;
    delete process.env.FQ_APP_READY_NONCE;
    if (updateReady && /^[a-f0-9-]{36}$/.test(updateNonce || '') &&
      path.basename(updateReady) === 'launch-ready' && /^fq-update-[a-zA-Z0-9]+$/.test(path.basename(path.dirname(updateReady)))) {
      try {
        const { realpathSync } = require('node:fs');
        const proposed = realpathSync.native(path.dirname(updateReady));
        const root = realpathSync.native(path.join(app.getPath('temp'), 'Freequency-Updates'));
        if (path.dirname(proposed).toLowerCase() === root.toLowerCase()) {
          writeFileSync(path.join(proposed, 'launch-ready'), updateNonce, { flag: 'wx' });
        }
      } catch (error) { diagnostics?.add('update_check', error); }
    }
  }).catch(error => { diagnostics?.add('app_start', error); dialog.showErrorBox('Freequency could not start', error.message); app.quit(); });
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
