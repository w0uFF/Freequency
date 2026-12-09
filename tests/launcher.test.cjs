'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { prepare, installed, findExisting, managedSetup, savedEnginePath, diskSpaceMessage, inspectSetup } = require('../launcher/setup.cjs');

function setup(overrides = {}) {
  const calls = [];
  const store = { state: { settings: {} }, save: () => calls.push('save') };
  const options = { store, managedRoot: '/private', candidates: ['/existing'], platform: 'win32', arch: 'x64',
    progress: () => {}, find: async () => null,
    provision: async root => { calls.push(['ace', root]); },
    songwriter: async model => { calls.push(['songwriter', model]); },
    ...overrides };
  return { calls, options, store };
}

test('fresh launcher installs only ACE-Step unless Songwriter is enabled', async () => {
  const { calls, options, store } = setup();
  assert.equal(await prepare(options), '/private');
  assert.equal(store.state.settings.enginePath, '/private');
  assert.deepEqual(calls, [['ace', '/private'], 'save']);
  calls.length = 0;
  store.state.settings.songwriterEnabled = true;
  await prepare({...options,find:async paths=>paths.includes('/private')?'/private':null});
  assert.deepEqual(calls, ['save', ['songwriter', 'qwen3:4b']]);
});

test('launcher reuses an existing engine and respects disabled Songwriter', async () => {
  const { calls, options, store } = setup({ find: async paths => {
    assert.deepEqual(paths, ['/selected']); return '/selected';
  } });
  store.state.settings = { enginePath: '/selected', songwriterEnabled: false };
  assert.equal(await prepare(options), '/selected');
  assert.deepEqual(calls, ['save']);
});

test('launcher does not commit unfinished engine setup or install other tools after failure', async () => {
  const { calls, options, store } = setup({ provision: async () => { throw Error('missing driver'); } });
  store.state.settings.enginePath = '/old';
  await assert.rejects(prepare(options), /missing driver/);
  assert.equal(store.state.settings.enginePath, '/old');
  assert.deepEqual(calls, []);
});

test('unsupported platforms are rejected before starting an installer', async () => {
  const { calls, options } = setup({ platform: 'linux' });
  await assert.rejects(prepare(options), /64-bit Windows/);
  assert.deepEqual(calls, []);
});

test('engine discovery skips partial layouts without modifying them', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'fq-layout-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const partial = path.join(temp, 'partial'), ready = path.join(temp, 'ready');
  async function create(root, relative) {
    const file = path.join(root, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, 'fixture');
  }
  await create(partial, 'ACE-Step-1.5-main/pyproject.toml');
  await create(ready, 'ACE-Step-1.5-main/pyproject.toml');
  await create(ready, 'ACE-Step-1.5-main/.venv/Scripts/python.exe');
  await create(ready, 'tools/uv.exe');
  assert.equal(await installed(partial), false);
  assert.equal(await findExisting([partial, ready, ready], installed), ready);
  assert.deepEqual(await fs.readdir(partial), ['ACE-Step-1.5-main']);
});

test('interrupted model setup can retry and completed managed setup is reused', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fq-retry-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const app = path.join(root, 'ACE-Step-1.5-main');
  await fs.mkdir(path.join(app, '.venv', 'Scripts'), { recursive: true });
  await fs.mkdir(path.join(root, 'tools'));
  for (const file of ['tools/uv.exe', 'ACE-Step-1.5-main/pyproject.toml', 'ACE-Step-1.5-main/.venv/Scripts/python.exe']) {
    await fs.writeFile(path.join(root, file), 'fixture');
  }
  let fail = true;
  const calls = [];
  const run = async (_exe, args) => {
    calls.push(args);
    if (args.includes('acestep-download') && fail) throw Error('offline');
  };
  const progress = () => {};
  await assert.rejects(managedSetup(root, progress, run), /offline/);
  assert.equal((await fs.readdir(root)).some(name => name.startsWith('ready-')), false);
  fail = false;
  await managedSetup(root, progress, run);
  assert.ok(calls.some(args => args.join(' ') === 'sync --locked --python 3.11'));
  assert.ok(calls.some(args => args.join(' ') === 'run --no-sync acestep-download --model main'));
  const count = calls.length;
  await managedSetup(root, progress, run);
  assert.equal(calls.length, count);
});

test('older local settings recover only a usable absolute ACE-Step path', async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'fq-legacy-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  assert.equal(await savedEnginePath(home), null);
  const state = path.join(home, 'state.json');
  const root = path.join(home, 'My Existing Engine');
  await fs.writeFile(state, JSON.stringify({ settings: { enginePath: root }, jobs: [{ title: 'Private song' }] }));
  assert.equal(await savedEnginePath(home), root);
  await fs.writeFile(state, JSON.stringify({ settings: { enginePath: 'relative/path' } }));
  assert.equal(await savedEnginePath(home), null);
  await fs.writeFile(state, 'interrupted save');
  assert.equal(await savedEnginePath(home), null);
});

test('disk warning differentiates required disk space, download size, and available space', () => {
  const message = diskSpaceMessage(31_250_000_000n);
  assert.match(message, /50 GB of free disk space/);
  assert.match(message, /not a 50 GB download/);
  assert.match(message, /31\.3 GB free/);
  assert.match(message, /existing folder below/);
});

test('setup estimates only missing models without starting Ollama', async () => {
  const { store } = setup();
  const options = { store, driveDir: '/test', managedRoot: '/private', candidates: [],
    find: async () => null, isInstalled: async () => false,
    stat: async () => ({ bavail: 60_000_000_000n, bsize: 1n }),
    modelList: async () => [] };
  const clean = await inspectSetup(options);
  assert.equal(clean.engineModelGB, 10);
  assert.equal(clean.engineFreeGB, 50);
  assert.equal(clean.freeGB, 60);
  assert.equal(clean.songwriterModelGB, 2.5);
  assert.equal(clean.songwriterEnabled, false);
  const existing = await inspectSetup({ ...options, find: async () => '/existing', modelList: async () => [{ name: 'qwen3:4b' }] });
  assert.equal(existing.engine, '/existing');
  assert.equal(existing.engineModelGB, 0);
  assert.equal(existing.engineFreeGB, 0);
  assert.equal(existing.songwriterModelGB, 0);
});

test('cancellation stops before any further component or saved engine change', async () => {
  const controller = new AbortController();
  const { calls, options, store } = setup({ signal: controller.signal, provision: async () => controller.abort() });
  store.state.settings.songwriterEnabled = true;
  await assert.rejects(prepare(options), { name: 'AbortError' });
  assert.deepEqual(calls, []);
  assert.equal(store.state.settings.enginePath, undefined);
});

test('fresh setup provisions only the selected backend and saves it only after success', async () => {
  for (const backend of ['cuda','rocm','xpu','cpu']) {
    const actual = [];
    const { options, store } = setup({
      backend,
      provision: async (_root, _progress, _execute, _signal, selected) => { actual.push(selected); },
      find: async () => null,
    });
    await prepare(options);
    assert.deepEqual(actual, [backend]);
    assert.equal(store.state.settings.engineRuntime, backend);
  }
  const { options } = setup({ backend:'auto', find:async()=>null, provision:async()=>assert.fail('downloaded unselected backend') });
  await assert.rejects(prepare(options), /No compatible automatic setup/);
});

test('managed CPU setup never downloads CUDA wheels or a separate language model', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fq-cpu-managed-'));
  t.after(() => fs.rm(root, {recursive:true, force:true}));
  const app = path.join(root,'ACE-Step-1.5-main');
  await fs.mkdir(app,{recursive:true});
  await fs.mkdir(path.join(root,'tools'));
  await fs.writeFile(path.join(root,'tools','uv.exe'),'fixture');
  await fs.writeFile(path.join(app,'pyproject.toml'),'fixture');
  const calls=[];
  await managedSetup(root, ()=>{}, async (_exe,args) => {
    calls.push(args);
    if (args.includes('venv')) {
      const scripts = path.join(app,'venv_cpu','Scripts');
      await fs.mkdir(scripts,{recursive:true});
      await fs.writeFile(path.join(scripts,'python.exe'),'fixture');
    }
  }, undefined, 'cpu');
  assert.equal(calls.filter(args=>args.includes('--torch-backend')).length,1);
  assert.ok(calls.some(args=>args.includes('--torch-backend')&&args.includes('cpu')));
  assert.ok(!calls.some(args=>args.includes('sync')||args.some(a=>/rocm|xpu/.test(a))));
  assert.ok(calls.some(args=>args.join(' ') === '-m acestep.model_downloader --model main'));
});


test('setup identifies an RX 6800 XT while offering CPU fallback', async () => {
  const plan = await inspectSetup({
    store: { state: { settings: {} } }, driveDir: 'C:/Fixture', managedRoot: 'C:/Fixture/engine', candidates: [],
    find: async () => null, fileExists: async () => false, stat: async () => ({bavail: 1n, bsize: 1n}),
    modelList: async () => [], detect: async () => ({
      platform: 'win32', arch: 'x64', osRelease: '10.0.26100', gpus: [{ vendor: 'AMD', name: 'AMD Radeon RX 6800 XT' }]
    }),
  });
  assert.equal(plan.backend, 'cpu');
  assert.equal(plan.unsupportedGpu, 'AMD Radeon RX 6800 XT');
});

test('auto preserves a configured CUDA install and its backend before checking other GPUs or paths', async () => {
  const { options, store } = setup({
    backend:'cpu',
    find:findExisting,
    verifyRuntime:async (root, kind)=>{assert.equal(root,'/private');assert.equal(kind,'cuda');return true;},
    provision:async()=>assert.fail('restored a working installation')
  });
  store.state.settings={enginePath:'/private',engineRuntime:'cuda'};
  const plan=await inspectSetup({...options,driveDir:'/test',modelList:async()=>[],detect:async()=>assert.fail('redetected hardware')});
  assert.equal(plan.compatibility,'reuse');
  await prepare(options);
  assert.deepEqual(store.state.settings,{enginePath:'/private',engineRuntime:'cuda'});
});

test('a failed explicitly chosen folder preserves the previous CUDA path and skips fallback installation', async () => {
  const { options, store, calls }=setup({
    preferredRoot:'/unavailable',find:findExisting,
    verifyRuntime:async root=>{assert.equal(root,'/unavailable');return false;}
  });
  store.state.settings={enginePath:'/selected',engineRuntime:'cuda'};
  await assert.rejects(prepare(options),/previous engine was kept/);
  assert.deepEqual(store.state.settings,{enginePath:'/selected',engineRuntime:'cuda'});
  assert.deepEqual(calls,[]);
});

test('a failed runtime probe cannot overwrite the same configured engine with a different backend', async () => {
  const { options, store, calls }=setup({backend:'cpu'});
  store.state.settings={enginePath:'/private',engineRuntime:'cuda'};
  await assert.rejects(prepare(options),/overwrite your current ACE-Step/);
  assert.deepEqual(calls,[]);
});
