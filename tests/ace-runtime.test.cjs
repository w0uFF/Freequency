'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { listRuntimes, findRuntime, launchSpec } = require('../src/ace-runtime.cjs');
const { classifyHardware, inspectSetup } = require('../launcher/setup.cjs');

const root = path.resolve('ACE-Step fixture');

test('existing official alternate runtimes launch directly without running CUDA uv sync', async () => {
  for (const [kind, suffix, device] of [['rocm','rocm','cuda'],['xpu','xpu','xpu'],['cpu','cpu','cpu']]) {
    const executable = path.join(root,'venv_'+suffix,'Scripts','python.exe');
    const apiServer = path.join(root,'acestep','api_server.py');
    const exists = value => [executable,apiServer].includes(value);
    assert.deepEqual(listRuntimes('relative', exists), []);
    const runtime = await findRuntime(root, {exists, run:async (exe,args,opts)=>{
      assert.equal(exe,executable);
      assert.match(args[2], /torch\.empty/);
      assert.equal(opts.cwd,root);
    }});
    assert.equal(runtime.kind,kind);
    const spec = launchSpec(runtime,'fixture');
    assert.equal(spec.command,executable);
    assert.ok(spec.args.includes(apiServer));
    assert.equal(spec.env.ACESTEP_DEVICE,device);
    assert.ok(!('UV_CACHE_DIR' in spec.env));
    assert.equal(await findRuntime(root,{exists,run:async()=>{throw Error('Driver offline');}}),null);
  }
});

test('the fresh-install check separates a CUDA candidate from missing driver, AMD/Intel, and unknown', async () => {
  for(const [gpus, expected] of [
    [[{vendor:'NVIDIA',vramGiB:12}], 'cuda_candidate'],
    [[{vendor:'NVIDIA',vramGiB:null}], 'cpu_candidate'],
    [[{vendor:'AMD',name:'AMD Radeon RX 7900 XTX'}], 'rocm_candidate'],
    [[{vendor:'AMD',name:'AMD Radeon RX 6600'}], 'cpu_candidate'],
    [[{vendor:'AMD',name:'AMD Radeon RX 9070 XT'}], 'rocm_candidate'],
    [[{vendor:'AMD',name:'AMD Radeon RX 9070 GRE'}], 'cpu_candidate'],
    [[{vendor:'Intel',name:'Intel(R) Arc(TM) Graphics'}], 'xpu_candidate'],
    [[{vendor:'Intel',name:'Intel(R) UHD Graphics'}], 'cpu_candidate'],
    [[], 'cpu_candidate'],
  ]) assert.equal(classifyHardware({platform:'win32',arch:'x64',osRelease:'10.0.26100',gpus}), expected);
  assert.equal(classifyHardware({platform:'win32',arch:'arm64',osRelease:'10.0.26100',gpus:[]}), 'unsupported_os');
  assert.equal(classifyHardware({platform:'win32',arch:'x64',osRelease:'10.0.19045',gpus:[{vendor:'AMD',name:'AMD Radeon RX 7900 XTX'}]}), 'cpu_candidate');
  const state = {settings:{}};
  const plan = await inspectSetup({store:{state}, managedRoot:root, driveDir:root, candidates:[], find:async()=>root,
    detect:async()=>{throw Error('Do not check new installation when reuse is available');},modelList:async()=>[],stat:async()=>({bavail:10n,bsize:1n})});
  assert.equal(plan.compatibility,'reuse');
  assert.equal(plan.engineModelGB,0);
});


test('advanced setup lists compatible choices in recommendation order without guessing GPU support', () => {
  const { availableBackends } = require('../launcher/hardware-plan.cjs');
  const machine = gpus => ({ platform: 'win32', arch: 'x64', osRelease: '10.0.26100', gpus });
  assert.deepEqual(availableBackends(machine([
    { vendor: 'AMD', name: 'AMD Radeon RX 6800 XT' }, { vendor: 'Intel', name: 'Intel(R) UHD Graphics' },
  ])), ['cpu']);
  assert.deepEqual(availableBackends(machine([
    { vendor: 'AMD', name: 'AMD Radeon RX 9070 XT' }, { vendor: 'NVIDIA', name: 'GeForce', vramGiB: 16 },
  ])), ['cuda', 'rocm', 'cpu']);
  assert.deepEqual(availableBackends({ platform: 'win32', arch: 'arm64' }), []);
});
