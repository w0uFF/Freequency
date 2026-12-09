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

async function launcher({ configured = false, preference = 'both', failBrowser = false, autoCheck, rememberInterface = preference === 'web', jobs = [] } = {}) {
  const app = new EventEmitter();
  Object.assign(app, {
    isPackaged: true, getPath: () => path.join(dir, 'test-user-data'), getVersion: () => '0.2.0-exp.20', setAppUserModelId() {},
    requestSingleInstanceLock: () => true, whenReady: async () => {}, quit() {},
  });
  const ipc = new EventEmitter();
  const windows = [], browser = [], errors = [], saved = [], balloons = [], updateCalls = [];
  let menu, hostStarts = 0, setups = 0;
  let finishSetup;
  const store = { state: { settings: { interface: preference, rememberInterface, enginePath: '/fixture/ACE-Step-Local' }, jobs, launcher: autoCheck === undefined ? undefined : { checkForUpdates: autoCheck } },
    save() { saved.push({ ...this.state.settings }); } };
  class Window extends EventEmitter {
    constructor() {
      super();
      this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, send() {} });
      windows.push(this);
    }
    loadFile(file) { this.file = file; return Promise.resolve(); }
    loadURL(url) { this.url = url; return Promise.resolve(); }
    show() {}
    hide() {}
    isDestroyed() { return false; }
    isVisible() { return false; }
    focus() {}
    isMinimized() { return false; }
    close() { this.emit('closed'); }
  }
  const modules = {
    electron: { app, BrowserWindow: Window, ipcMain: ipc, Tray: class extends EventEmitter {
      setToolTip() {}
      displayBalloon(value) { balloons.push(value); }
      setContextMenu(value) { menu = value; }
    }, Menu: { buildFromTemplate: value => value }, nativeImage: { createFromPath: () => ({ resize() {} }) },
    shell: { openExternal: async url => { browser.push(url); if (failBrowser) throw Error('No browser'); } },
    dialog: { showErrorBox: (...args) => errors.push(args), showMessageBox: async () => ({ response: 0 }) } },
    'node:fs': { existsSync: () => configured, writeFileSync() {} },
    './src/diagnostics.cjs': { createDiagnostics: () => ({ add() {}, newAttempt: () => 'abcdef123456' }) },
    './launcher/updates.cjs': {
      checkUpdates: async version => { updateCalls.push(version); return { version: '0.2.0-exp.21', page: 'https://github.com/w0uFF/Freequency/releases/tag/v0.2.0-exp.21' }; },
    },
    './src/server.cjs': { createHost: () => ({ store, start: async () => { ++hostStarts; return localUrl; } }) },
    './launcher/setup.cjs': {
      reusable: async () => true, savedEnginePath: async () => null, inspectSetup: async () => ({ backend: 'cuda' }),
      prepare: () => { ++setups; return new Promise(resolve => { finishSetup = resolve; }); },
    },
  };
  vm.runInNewContext(source, {
    require: name => modules[name] ?? require(name), __dirname: dir,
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
    select(mode, enabled = false, remember = true) {
      const window = windows[0];
      ipc.emit('setup:start', { sender: window.webContents,
        senderFrame: { url: require('node:url').pathToFileURL(window.file).href } }, enabled, mode, remember, 'cuda');
    },
    finish: () => finishSetup(),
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
  assert.ok(active.menu.find(x => x.label === 'Get update 0.2.0-exp.21'));
  assert.equal(active.browser.length, 0);
});

test('launcher honors opt-out and manual checks never execute a download', async () => {
  const run = await launcher({ configured: true, rememberInterface: true, autoCheck: false });
  assert.equal(run.updateCalls.length, 0);
  run.menu.find(x => x.label === 'Check for updates').click();
  await idle();
  assert.deepEqual(run.updateCalls, ['0.2.0-exp.20']);
  assert.deepEqual(run.browser, ['https://github.com/w0uFF/Freequency/releases/tag/v0.2.0-exp.21']);
});

test('installed users get a lightweight chooser until they explicitly remember a mode', async () => {
  const run = await launcher({ configured: true, preference: 'desktop', rememberInterface: false });
  assert.equal(run.windows.length, 1);
  assert.match(run.windows[0].file, /launcher[/\\]index.html$/);
  run.select('web', false, false);
  await idle();
  assert.equal(run.setups(), 0);
  assert.equal(run.store.state.settings.rememberInterface, false);
  assert.deepEqual(run.browser, [browserUrl]);
  run.app.emit('second-instance');
  assert.equal(run.windows.length, 2);
  assert.ok(run.windows[1].file);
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
