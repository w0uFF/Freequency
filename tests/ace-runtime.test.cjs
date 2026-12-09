'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { listRuntimes, findRuntime, launchSpec } = require('../src/ace-runtime.cjs');
const { classifyHardware, inspectSetup } = require('../launcher/setup.cjs');

const root = path.resolve('ACE-Step fixture');

test('managed ACE logs Python fault stacks locally across Windows runtimes',()=>{
  for(const kind of ['cuda','rocm','xpu','cpu']){
    const spec=launchSpec({kind,root,app:root,executable:'fixture'},'key');
    assert.equal(spec.env.PYTHONFAULTHANDLER,'1');
    assert.equal(spec.env.ACESTEP_API_HOST,'127.0.0.1');
  }
});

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

test('existing NVIDIA ACE-Step keeps the pre-exp.22 launch command and engine environment',()=>{
  const token='test-key';
  const app=path.join(root,'ACE-Step-1.5-main');
  const executable=path.join(root,'tools','uv.exe');
  const spec=launchSpec({kind:'cuda',root,app,executable},token);
  assert.equal(spec.command,executable);
  assert.deepEqual(spec.args,['run','--no-sync','acestep-api','--api-key',token]);
  const {PYTHONFAULTHANDLER,...engineEnv}=spec.env;
  assert.equal(PYTHONFAULTHANDLER,'1');
  assert.deepEqual(engineEnv,{
    HF_HOME:path.join(root,'hf-cache'),UV_CACHE_DIR:path.join(root,'uv-cache'),
    UV_PYTHON_INSTALL_DIR:path.join(root,'python'),ACESTEP_API_HOST:'127.0.0.1',
    ACESTEP_API_PORT:'8001',ACESTEP_API_KEY:token,ACESTEP_CONFIG_PATH:'acestep-v15-turbo',
    ACESTEP_LM_MODEL_PATH:'acestep-5Hz-lm-1.7B',ACESTEP_INIT_LLM:'true',
    ACESTEP_LM_BACKEND:'pt',ACESTEP_DEVICE:'cuda',ACESTEP_OFFLOAD_TO_CPU:'true'
  });
});
