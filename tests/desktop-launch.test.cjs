'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dir = path.join(__dirname, '..');
const source = readFileSync(path.join(dir, 'desktop.cjs'), 'utf8');
const localUrl = 'http://127.0.0.1:49152';
const idle = () => new Promise(resolve => setImmediate(resolve));
const browserUrl = localUrl + '/?interface=browser';

async function launcher({ configured = false, preference = 'both', failBrowser = false, autoCheck, rememberInterface = preference === 'web', jobs = [], availableBackends,
  workArea = { x: 0, y: 0, width: 1920, height: 1040 } } = {}) {
  const app = new EventEmitter();
  Object.assign(app, {
    isPackaged: true, getPath: () => path.join(dir, 'test-user-data'), getVersion: () => '0.2.0-exp.20', setAppUserModelId() {},
    requestSingleInstanceLock: () => true, whenReady: async () => {}, quit() {},
  });
  const ipc = new EventEmitter();
  const handlers = new Map();
  ipc.handle = (name, handler) => handlers.set(name, handler);
  const eventFrom = window => ({ sender: window.webContents,
    senderFrame: { url: require('node:url').pathToFileURL(window.file).href } });
  const windows = [], browser = [], errors = [], saved = [], balloons = [], updateCalls = [];
  let menu, hostStarts = 0, setups = 0, now = 100;
  let finishSetup;
  const store = { state: { settings: { interface: preference, rememberInterface, enginePath: '/fixture/ACE-Step-Local' }, jobs, launcher: autoCheck === undefined ? undefined : { checkForUpdates: autoCheck } },
    save() { saved.push({ ...this.state.settings }); } };
  class Window extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, send() {} });
      windows.push(this);
    }
    loadFile(file) { this.file = file; if (this.options.frame === false) this.emit('ready-to-show'); return Promise.resolve(); }
    loadURL(url) { this.url = url; return Promise.resolve(); }
    show() { this.visible = true; }
    hide() { this.visible = false; }
    isDestroyed() { return false; }
    isVisible() { return Boolean(this.visible); }
    focus() { this.focusCount = (this.focusCount || 0) + 1; }
    maximize() { this.maximizeCount = (this.maximizeCount || 0) + 1; this.maximized = this.visible = true; }
    isMinimized() { return Boolean(this.minimized); }
    restore() { this.minimized = false; }
    close() { this.emit('closed'); }
  }
  const modules = {
    electron: { app, BrowserWindow: Window, ipcMain: ipc,
      screen: { getCursorScreenPoint: () => ({ x: workArea.x, y: workArea.y }),
        getDisplayNearestPoint: () => ({ workArea }) },
      Tray: class extends EventEmitter {
      setToolTip() {}
      displayBalloon(value) { balloons.push(value); }
      setContextMenu(value) { menu = value; }
    }, Menu: { buildFromTemplate: value => value }, nativeImage: { createFromPath: () => ({ resize() {} }) },
    shell: { openExternal: async url => { browser.push(url); if (failBrowser) throw Error('No browser'); } },
    dialog: { showErrorBox: (...args) => errors.push(args), showMessageBox: async () => ({ response: 0 }) } },
    'node:perf_hooks': { performance: { now: () => now } },
    'node:fs': { existsSync: () => configured, writeFileSync() {} },
    './src/diagnostics.cjs': { createDiagnostics: () => ({ add() {}, newAttempt: () => 'abcdef123456' }) },
    './launcher/launcher-updater.cjs': {
      updaterVerifier: () => async () => true,
      createLauncherUpdater: options => require('../launcher/launcher-updater.cjs').createLauncherUpdater({
        ...options,
        check: async version => { updateCalls.push(version); return { version: '0.2.0-exp.21', supported: true, total: 128, release: {} }; },
      }),
    },
    './src/server.cjs': { createHost: () => ({ store, beginMaintenance: () => false, start: async () => { ++hostStarts; return localUrl; } }) },
    './launcher/setup.cjs': {
      reusable: async () => true, savedEnginePath: async () => null, inspectSetup: async () => ({ backend: 'cuda', availableBackends }),
      prepare: ({ songwriterOptions }) => { ++setups; return new Promise(resolve => {
        finishSetup = () => { Object.assign(store.state.settings, songwriterOptions); store.save(); resolve(); };
      }); },
    },
  };
  vm.runInNewContext(source, {
    require: name => modules[name] ?? require(name.startsWith('./') ? path.join(dir, name) : name), __dirname: dir,
    process: { env: {}, platform: 'win32', arch: autoCheck === undefined ? 'fixture' : 'x64', execPath: '/fixture/Freequency.exe' },
    AbortController, URL,
  }, { filename: 'desktop.cjs' });
  await idle();
  if (!configured) {
    ipc.emit('setup:inspect', { sender:windows[0].webContents,
      senderFrame:{url:require('node:url').pathToFileURL(windows[0].file).href} });
    await idle();
  }
  return { app, windows, browser, errors, saved, store, menu, updateCalls, balloons, starts: () => hostStarts, setups: () => setups,
    select(mode, enabled = false, remember = true, window = windows[0], model, backend = 'cuda') {
      ipc.emit('setup:start', { sender: window.webContents,
        senderFrame: { url: require('node:url').pathToFileURL(window.file).href } }, enabled, mode, remember, backend, model);
    },
    finish: () => finishSetup(),
    settings: (method, window, ...args) => handlers.get('launcher-home:' + method)(eventFrom(window), ...args),
    closeSettings: window => ipc.emit('launcher-home:close', eventFrom(window)),
    launchTools: (window, tool) => ipc.emit('launcher-home:tools', eventFrom(window), tool),
    inspectSetup: window => ipc.emit('setup:inspect', eventFrom(window)),
    cancelUninstall: window => ipc.emit('launcher-home:uninstall-cancel', eventFrom(window)),
    advance: ms => { now += ms; },
  };
}

test('first-run Desktop and Browser use one setup and persist only the successful choice', async () => {
  for (const mode of ['desktop', 'web']) {
    const run = await launcher();
    run.select('untrusted');
    await idle();
    assert.equal(run.setups(), 0);
    run.select(mode);
    await idle();
    assert.equal(run.setups(), 1);
    assert.equal(run.store.state.settings.interface, 'both');
    run.finish();
    await idle();
    assert.equal(run.store.state.settings.interface, mode);
    assert.equal(run.saved.at(-1).songwriterEnabled, false);
    assert.deepEqual(run.browser, mode === 'web' ? [browserUrl] : []);
    assert.deepEqual(run.windows.filter(w => w.url).map(w => w.url), mode === 'desktop' ? [localUrl] : []);
    assert.equal(run.starts(), 1);
  }
});

test('returning users reopen the saved mode; explicit tray choices share one loopback host', async () => {
  const run = await launcher({ configured: true, preference: 'web' });
  run.app.emit('second-instance');
  run.menu.find(x => x.label === 'Open desktop app').click();
  run.menu.find(x => x.label === 'Open in browser').click();
  await idle();
  assert.deepEqual(run.browser, [browserUrl, browserUrl, browserUrl]);
  assert.deepEqual(run.windows.map(w => w.url), [localUrl]);
  assert.equal(run.starts(), 1);
  assert.equal(run.setups(), 0);
  assert.equal(run.store.state.settings.interface, 'web');
});

test('a missing default browser falls back to Desktop with an explanation', async () => {
  const run = await launcher({ configured: true, preference: 'web', failBrowser: true });
  assert.deepEqual(run.browser, [browserUrl]);
  assert.deepEqual(run.windows.map(w => w.url), [localUrl]);
  assert.equal(run.errors[0][0], 'Could not open your browser');
  assert.equal(run.starts(), 1);
});

test('update check runs after setup and never interrupts a running generation', async () => {
  const waiting = await launcher({ autoCheck: true });
  assert.equal(waiting.updateCalls.length, 0);
  waiting.select('desktop');
  await idle();
  assert.equal(waiting.updateCalls.length, 0);
  waiting.finish();
  await idle();
  assert.deepEqual(waiting.updateCalls, ['0.2.0-exp.20']);
  assert.equal(waiting.balloons.length, 1);

  const active = await launcher({ configured: true, rememberInterface: true, autoCheck: true, jobs: [{ status: 'running' }] });
  assert.equal(active.updateCalls.length, 1);
  assert.equal(active.balloons.length, 0);
  assert.ok(active.menu.find(x => x.label === 'Review update 0.2.0-exp.21'));
  assert.equal(active.browser.length, 0);
});

test('launcher honors opt-out and manual checks never execute a download', async () => {
  const run = await launcher({ configured: true, rememberInterface: true, autoCheck: false });
  assert.equal(run.updateCalls.length, 0);
  run.menu.find(x => x.label === 'Check for updates').click();
  await idle();
  assert.deepEqual(run.updateCalls, ['0.2.0-exp.20']);
  assert.deepEqual(run.browser, []);
  const home = run.windows.find(window => window.file?.endsWith('home.html'));
  assert.ok(home);
  assert.equal((await run.settings('read', home)).update.phase, 'available');
});

test('installed users can launch from the standalone launcher and bypass it only when remembered', async () => {
  const run = await launcher({ configured: true, preference: 'desktop', rememberInterface: false });
  assert.equal(run.windows.length, 1);
  const window = run.windows[0];
  assert.match(window.file, /launcher[/\\]home.html$/);
  assert.ok(window.options.width >= 540 && window.options.width <= 820);
  assert.equal(window.options.height, Math.round(window.options.width * .6));
  assert.equal(run.settings('save', window, 'web', false, null, true), true);
  await idle();
  assert.equal(run.setups(), 0);
  assert.equal(run.store.state.settings.rememberInterface, false);
  assert.deepEqual(run.browser, [browserUrl]);
  run.app.emit('second-instance');
  assert.equal(run.windows.length, 1);
  assert.equal(run.settings('save', window, 'web', true, null, true), true);
  run.app.emit('second-instance');
  assert.deepEqual(run.browser, [browserUrl, browserUrl, browserUrl]);
});

test('closing the desktop window keeps the app in the tray and shows a notice', async () => {
  const run = await launcher({ configured: true, rememberInterface: true });
  assert.equal(run.windows.length, 1);
  let prevented = false;
  run.windows[0].emit('close', {preventDefault() { prevented = true; }});
  assert.equal(prevented, true);
  assert.equal(run.balloons[0]?.title, 'Freequency is still running');
  assert.equal(run.starts(), 1);
});

test('tray launcher reopens even with a remembered interface and persists launcher preferences', async () => {
  const run = await launcher({ configured: true, rememberInterface: true, autoCheck: false });
  assert.equal(run.menu.slice(0, 3).map(item => item.label).join(','), 'Open Freequency Launcher,Open desktop app,Open in browser');
  const open = run.menu[0].click;
  open();
  const home = run.windows[1];
  assert.match(home.file, /launcher[/\\]home.html$/);
  assert.equal(home.options.title, 'Freequency Launcher');
  assert.equal(home.options.webPreferences.sandbox, true);
  open();
  assert.equal(run.windows.length, 2);
  assert.equal(home.focusCount, 2);
  assert.equal(run.browser.length, 0);
  assert.equal(run.settings('read', home).remember, true);
  assert.equal(run.settings('read', home).autoUpdateCheck, false);
  assert.equal(run.settings('save', home, 'external', true, false), false);
  assert.equal(run.settings('save', home, 'web', true, true), true);
  assert.equal(run.store.state.settings.enginePath, '/fixture/ACE-Step-Local');
  assert.equal(run.store.state.launcher.checkForUpdates, true);
  assert.equal(run.browser.length, 0);
  run.closeSettings(home);
  open();
  const reopened = run.windows[2];
  assert.equal(run.settings('read', reopened).startup, 'web');
  assert.equal(run.settings('save', reopened, 'web', false, false), true);
  assert.equal(run.store.state.settings.rememberInterface, false);
  assert.equal(run.store.state.settings.interface, 'web');
});

test('only the launcher is frameless and compact, clamped to the cursor display work area', async () => {
  const run = await launcher({ configured: true, rememberInterface: false,
    workArea: { x: -380, y: 30, width: 380, height: 360 } });
  const home = run.windows[0];
  assert.equal(home.options.show, false);
  assert.equal(home.options.frame, false);
  assert.equal(home.options.resizable, false);
  assert.equal(home.options.maximizable, false);
  assert.equal(home.options.fullscreen, undefined);
  assert.equal(home.visible, true);
  assert.equal(home.maximizeCount, undefined);
  assert.equal(home.options.width, 380);
  assert.equal(home.options.height, 340);
  assert.equal(home.options.minWidth, 380);
  assert.equal(home.options.minHeight, 340);
  assert.equal(home.options.x, -380);
  assert.equal(home.options.y, 40);

  home.maximized = false;
  home.minimized = true;
  run.menu[0].click();
  assert.equal(home.minimized, false);
  assert.equal(home.maximized, false);
  assert.equal(home.maximizeCount, undefined);
  assert.equal(home.focusCount, 2);

  run.menu.find(x => x.label === 'Open desktop app').click();
  assert.equal(run.windows[1].options.frame, undefined);
  assert.equal(home.visible, false);
  run.menu[0].click();
  assert.equal(home.visible, true);
  assert.equal(home.maximizeCount, undefined);

  run.launchTools(home, 'songwriter');
  assert.equal(run.windows[2].options.frame, undefined);
});

test('launcher scales within the usable DPI-adjusted work area', async () => {
  const laptop = await launcher({ configured: true, rememberInterface: false,
    workArea: { x: 0, y: 0, width: 1024, height: 728 } });
  const wide = await launcher({ configured: true, rememberInterface: false,
    workArea: { x: 0, y: 0, width: 3840, height: 2120 } });
  assert.equal(laptop.windows[0].options.width, 540);
  assert.equal(laptop.windows[0].options.height, 340);
  assert.equal(wide.windows[0].options.width, 820);
  assert.equal(wide.windows[0].options.height, 492);
});

test('launcher installs optional tools without opening a new studio or changing the remembered choice', async () => {
  const run = await launcher({ configured: true, preference: 'desktop', rememberInterface: false });
  const home = run.windows[0];
  run.launchTools(home, 'songwriter');
  assert.equal(run.windows.length, 2);
  const setup = run.windows[1];
  assert.match(setup.file, /index.html$/);
  run.inspectSetup(setup);
  await idle();
  run.select('tools', true, true, setup, 'untrusted');
  assert.equal(run.setups(), 0);
  run.select('tools', true, true, setup, 'qwen3:1.7b');
  await idle();
  assert.equal(run.setups(), 1);
  run.finish();
  await idle();
  assert.equal(run.store.state.settings.songwriterModel, 'qwen3:1.7b');
  assert.equal(run.store.state.settings.rememberInterface, false);
  assert.equal(run.settings('read', home).songwriterEnabled, true);
  assert.equal(run.browser.length, 0);
  assert.ok(run.windows.every(window => !window.url));
});

test('uninstall cooldown is enforced by main process, cannot be bypassed or reused', async () => {
  const run = await launcher({ configured: true, rememberInterface: false, autoCheck: false });
  const home = run.windows[0];
  assert.equal(run.settings('uninstall-begin', home), 6000);
  run.advance(5999);
  assert.match((await run.settings('uninstall-confirm', home)).error, /wait six seconds/);
  run.advance(1);
  assert.match((await run.settings('uninstall-confirm', home)).error, /Finish any active/);
  assert.match((await run.settings('uninstall-confirm', home)).error, /Start a new/);
  assert.equal(run.settings('uninstall-begin', home), 6000);
  run.cancelUninstall(home);
  run.advance(6001);
  assert.match((await run.settings('uninstall-confirm', home)).error, /Start a new/);
});

test('advanced setup provisions only a backend offered by detected hardware', async () => {
  const run = await launcher({ availableBackends: ['cuda', 'cpu'] });
  run.select('desktop', false, false, run.windows[0], undefined, 'rocm');
  await idle();
  assert.equal(run.setups(), 0);
  run.select('desktop', false, false, run.windows[0], undefined, 'cpu');
  await idle();
  assert.equal(run.setups(), 1);
  run.finish();
});
