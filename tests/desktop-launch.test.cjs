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

async function launcher({ configured = false, preference = 'both', failBrowser = false } = {}) {
  const app = new EventEmitter();
  Object.assign(app, {
    isPackaged: true, getPath: () => path.join(dir, 'test-user-data'), setAppUserModelId() {},
    requestSingleInstanceLock: () => true, whenReady: async () => {}, quit() {},
  });
  const ipc = new EventEmitter();
  const windows = [], browser = [], errors = [], saved = [];
  let menu, hostStarts = 0, setups = 0;
  let finishSetup;
  const store = { state: { settings: { interface: preference, enginePath: '/fixture/ACE-Step-Local' }, jobs: [] },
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
    focus() {}
    isMinimized() { return false; }
    close() { this.emit('closed'); }
  }
  const modules = {
    electron: { app, BrowserWindow: Window, ipcMain: ipc, Tray: class extends EventEmitter {
      setToolTip() {}
      setContextMenu(value) { menu = value; }
    }, Menu: { buildFromTemplate: value => value }, nativeImage: { createFromPath: () => ({ resize() {} }) },
    shell: { openExternal: async url => { browser.push(url); if (failBrowser) throw Error('No browser'); } },
    dialog: { showErrorBox: (...args) => errors.push(args) } },
    'node:fs': { existsSync: () => configured, writeFileSync() {} },
    './src/server.cjs': { createHost: () => ({ store, start: async () => { ++hostStarts; return localUrl; } }) },
    './launcher/setup.cjs': {
      installed: async () => true, savedEnginePath: async () => null,
      prepare: () => { ++setups; return new Promise(resolve => { finishSetup = resolve; }); },
    },
  };
  vm.runInNewContext(source, {
    require: name => modules[name] ?? require(name), __dirname: dir,
    process: { env: {}, platform: 'win32', execPath: '/fixture/Freequency.exe' },
    AbortController, URL,
  }, { filename: 'desktop.cjs' });
  await idle();
  return { app, windows, browser, errors, saved, store, menu, starts: () => hostStarts, setups: () => setups,
    select(mode, enabled = false) {
      const window = windows[0];
      ipc.emit('setup:start', { sender: window.webContents,
        senderFrame: { url: require('node:url').pathToFileURL(window.file).href } }, enabled, mode);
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
    assert.deepEqual(run.browser, mode === 'web' ? [localUrl] : []);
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
  assert.deepEqual(run.browser, [localUrl, localUrl, localUrl]);
  assert.deepEqual(run.windows.map(w => w.url), [localUrl]);
  assert.equal(run.starts(), 1);
  assert.equal(run.setups(), 0);
  assert.equal(run.store.state.settings.interface, 'web');
});

test('a missing default browser falls back to Desktop with an explanation', async () => {
  const run = await launcher({ configured: true, preference: 'web', failBrowser: true });
  assert.deepEqual(run.browser, [localUrl]);
  assert.deepEqual(run.windows.map(w => w.url), [localUrl]);
  assert.equal(run.errors[0][0], 'Could not open your browser');
  assert.equal(run.starts(), 1);
});
