'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { startOllama } = require('../src/dependencies.cjs');
const { components, models: recommendedModels, localSongwriterModels } = require('../src/components.cjs');

const revision = 'dce621408bee8c31b4fcf4811682eb9359e1bc94';
const uvUrl = 'https://github.com/astral-sh/uv/releases/download/0.13.13/uv-x86_64-pc-windows-msvc.zip';
const uvHash = 'b656d0fee47bfac6d2656743c74131b248aaadcfa7359fa0b0c05b07d8ed576a';
const { findRuntime } = require('../src/ace-runtime.cjs');
const { hardware } = require('../src/components.cjs');
const { availableBackends, chooseHardware } = require('./hardware-plan.cjs');
const { claimManagedEngine } = require('./uninstall-cleanup.cjs');
const { observeModelDownload, modelEstimateBytes, observeArchiveDownload } = require('./model-progress.cjs');
const recommendedFreeBytes = 50 * 10 ** 9;
const modelGB = { 'qwen3:1.7b': 1.4, 'qwen3:4b': 2.5, 'qwen3:8b': 5.2, 'qwen3:14b': 9.3 };

function diskSpaceMessage(freeBytes) {
  const available = (Number(freeBytes) / 10 ** 9).toFixed(1);
  return `A fresh setup needs 50 GB of free disk space for models, installed tools, and temporary files. This is not a 50 GB download. This drive has ${available} GB free. If ACE-Step is already installed, choose its existing folder below.`;
}

async function savedEnginePath(dir) {
  if (!dir || !path.isAbsolute(dir)) return null;
  let file;
  try {
    file = await fs.open(path.join(dir, 'state.json'), 'r');
    const info = await file.stat();
    if (!info.isFile() || info.size > 32 * 2 ** 20) return null;
    const saved = JSON.parse(await file.readFile('utf8')).settings?.enginePath;
    return typeof saved === 'string' && path.isAbsolute(saved) ? saved : null;
  } catch {
    return null;
  } finally { await file?.close().catch(() => {}); }
}
const appDir = root => path.join(root, 'ACE-Step-1.5-main');
const uvExe = root => path.join(root, 'tools', 'uv.exe');
const python = root => path.join(appDir(root), '.venv', 'Scripts', 'python.exe');

async function exists(file) {
  try { return (await fs.stat(file)).isFile(); }
  catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return false; throw error; }
}

function command(exe, args, { cwd, env, timeout = 120_000, signal } = {}) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', stopping;
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', chunk => { output = (output + chunk).slice(-4096); });
    }
    function stop(error) {
      if (stopping || child.exitCode !== null || child.signalCode !== null) return;
      stopping = error;
      if (child.pid && process.platform === 'win32') {
        const killer = spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
        killer.once('error', () => child.kill());
        killer.once('exit', code => { if (code !== 0) child.kill(); });
      } else child.kill();
    }
    const abort = () => stop(signal.reason);
    const timer = setTimeout(() => stop(new Error('This step timed out. Check your connection, then retry.')), timeout);
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
    child.once('error', error => { cleanup(); reject(stopping || error); });
    child.once('close', code => {
      cleanup();
      if (stopping) reject(stopping);
      else if (code === 0) resolve(output);
      else reject(new Error(output.trim() || `${path.basename(exe)} exited with code ${code}.`));
    });
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
  });
}

async function archive(url, dest, hash, run, report, signal) {
  const zip = path.join(dest, 'download.zip');
  const headers = path.join(dest, 'headers.txt');
  await observeArchiveDownload(zip, headers, report, () => run('curl.exe', ['--proto', '=https', '--proto-redir', '=https',
    '--fail', '--location', '--retry', '2', '--max-time', '600', '--silent', '--show-error', '--dump-header', headers,
    '--output', zip, url], { timeout: 620_000 }), { signal });
  if (hash && createHash('sha256').update(await fs.readFile(zip)).digest('hex') !== hash) {
    throw new Error('The downloaded file did not match its published checksum. Nothing from it was installed.');
  }
  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; " +
    '[System.IO.Compression.ZipFile]::ExtractToDirectory($env:FQ_SETUP_ZIP, $env:FQ_SETUP_DEST)'],
    { env: { ...process.env, FQ_SETUP_ZIP: zip, FQ_SETUP_DEST: path.join(dest, 'out') } });
  return path.join(dest, 'out');
}

async function managedSetup(root, progress, execute = command, signal, backend = 'cuda', { runtimeOnly = false } = {}) {
  const run = (exe, args, options) => { signal?.throwIfAborted(); return execute(exe, args, { ...options, signal }); };
  signal?.throwIfAborted();
  await fs.mkdir(root, { recursive: true });
  const app = appDir(root);
  if (!['cuda','rocm','xpu','cpu'].includes(backend)) throw new Error('Unknown music setup plan.');
  const marker = path.join(root, 'ready-' + revision + (backend === 'cuda' ? '' : '-' + backend));
  if (await exists(marker) && (backend === 'cuda' ? await installed(root) : await reusable(root, backend))) return;
  progress('Checking Windows and GPU', 'Checking the selected music engine and available space.');
  if (backend === 'cuda') {
    try { await run('nvidia-smi.exe', ['--query-gpu=name,driver_version', '--format=csv,noheader']); }
    catch { signal?.throwIfAborted(); throw new Error('The NVIDIA driver stopped responding. Retry detection or check the driver.'); }
  }
  const disk = await fs.statfs(root, { bigint: true });
  const freeBytes = disk.bavail * disk.bsize;
  if (!runtimeOnly && freeBytes < BigInt(recommendedFreeBytes) && !await exists(path.join(app, 'pyproject.toml'))) {
    throw new Error(diskSpaceMessage(freeBytes));
  }

  if (!await exists(uvExe(root))) {
    progress('Preparing the runtime', 'Installing uv to manage the private Python environment.');
    await fs.mkdir(path.dirname(uvExe(root)), { recursive: true });
    const temp = await fs.mkdtemp(path.join(root, '.uv-'));
    try {
      let systemUv;
      try {
        const paths = (await run('where.exe', ['uv.exe'])).trim().split(/\r?\n/);
        systemUv = paths.find(p => path.isAbsolute(p) && /\\uv\.exe$/i.test(p));
        if (systemUv) await run(systemUv, ['--version']);
      } catch { systemUv = undefined; }
      const unpacked = systemUv ? '' : await archive(uvUrl, temp, uvHash, run, metrics =>
        progress('Preparing the runtime', 'Downloading the uv runtime manager.', false, metrics), signal);
      const staged = path.join(temp, 'uv.exe');
      await fs.copyFile(systemUv || path.join(unpacked, 'uv.exe'), staged);
      await run(staged, ['--version']);
      try { await fs.copyFile(staged, uvExe(root), require('node:fs').constants.COPYFILE_EXCL); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    } finally { await fs.rm(temp, { recursive: true, force: true }); }
  }
  if (!await exists(path.join(app, 'pyproject.toml'))) {
    progress('Downloading ACE-Step', 'Getting the pinned music engine from GitHub.');
    const temp = await fs.mkdtemp(path.join(root, '.ace-'));
    try {
      const unpacked = await archive(`https://github.com/ACE-Music/ACE-Step-1.5/archive/${revision}.zip`, temp, undefined, run, metrics =>
        progress('Downloading ACE-Step', 'Getting the pinned music engine from GitHub.', false, metrics), signal);
      const source = path.join(unpacked, 'ACE-Step-1.5-' + revision);
      if (!await exists(path.join(source, 'pyproject.toml')) || !await exists(path.join(source, 'uv.lock'))) {
        throw new Error('The ACE-Step archive is missing its project or dependency lockfile.');
      }
      await fs.rename(source, app);
    } finally { await fs.rm(temp, { recursive: true, force: true }); }
  }
  const env = { ...process.env, UV_PYTHON_INSTALL_DIR: path.join(root, 'python'),
    UV_CACHE_DIR: path.join(root, 'uv-cache'), HF_HOME: path.join(root, 'hf-cache'),
    UV_NO_PROGRESS: '1', HF_HUB_DISABLE_IMPLICIT_TOKEN: '1', PYTHONUNBUFFERED: '1' };
  const options = { cwd: app, env, timeout: 90 * 60_000 };
  const downloadModels = (exe, args, opts) => {
    const title = 'Downloading music models';
    const detail = 'Downloading required ACE-Step files. A retry reuses files already on disk.';
    progress(title, detail);
    const checkpoints = opts.env.ACESTEP_CHECKPOINTS_DIR
      ? path.resolve(app, opts.env.ACESTEP_CHECKPOINTS_DIR)
      : path.resolve(app, opts.env.ACESTEP_PROJECT_ROOT || '.', 'checkpoints');
    return observeModelDownload(checkpoints, metrics => progress(title, detail, false, metrics),
      () => run(exe, args, opts), { signal });
  };
  if (backend === 'cuda') {
    if (!await exists(python(root))) {
      progress('Installing Python and dependencies', 'This can take a while. Freequency keeps these dependencies separate from system Python.');
    } else progress('Checking installed dependencies', 'Reusing downloaded packages and completing any interrupted setup.');
    await run(uvExe(root), ['sync', '--locked', '--python', '3.11'], options);
    progress('Testing the GPU', 'Checking that the installed music engine can use CUDA.');
    await run(python(root), ['-c', "import torch; assert torch.cuda.is_available(), 'CUDA unavailable. Update your NVIDIA driver.'; torch.empty(1, device='cuda')"], options);
    if (runtimeOnly) return;
    await downloadModels(uvExe(root), ['run', '--no-sync', 'acestep-download', '--model', 'main'], options);
  } else {
    const installer = backend === 'rocm' ? require('./rocm-install.cjs').installRocm :
      require('./xpu-cpu-install.cjs').installXpuOrCpu;
    const runtime = await installer({kind:backend, app, uv:uvExe(root), run, env, progress});
    signal?.throwIfAborted();
    if (runtimeOnly) return;
    const interpreter = runtime?.python || runtime || path.join(app, 'venv_' + backend, 'Scripts', 'python.exe');
    await downloadModels(interpreter, ['-m', 'acestep.model_downloader', '--model', 'main'],
      { ...options, env: runtime?.env || env });
  }
  await fs.writeFile(marker, '\n', { flag: 'a' });
}

async function installed(root) {
  return Boolean(root && await exists(uvExe(root)) && await exists(python(root)) &&
    await exists(path.join(appDir(root), 'pyproject.toml')));
}

async function reusable(root, backend) {
  return Boolean(await findRuntime(root, { kind:backend }));
}

function classifyHardware(result) {
  return chooseHardware(result).compatibility;
}

async function findExisting(candidates, check = reusable) {
  for (const candidate of new Set(candidates.filter(Boolean))) {
    if (await check(candidate)) return candidate;
  }
  return null;
}

function withTimeout(signal, ms) {
  const deadline = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, deadline]) : deadline;
}

async function ollamaTags(signal) {
  const response = await fetch('http://127.0.0.1:11434/api/tags', { signal: withTimeout(signal, 2000), redirect: 'error' });
  if (!response.ok) throw new Error('The local Songwriter is not reachable.');
  const result = await response.json();
  if (!Array.isArray(result.models)) throw new Error('The port is not serving an Ollama API.');
  return result.models;
}

async function prepareSongwriter(model, progress, signal) {
  let models;
  try { models = await ollamaTags(signal); } catch { signal?.throwIfAborted(); }
  if (!models) {
    const { locate } = require('../src/dependencies.cjs');
    if (!locate('ollama')) {
      progress('Installing Ollama', 'Preparing the optional local Songwriter tools.');
      await command('winget', ['install', '--id', 'Ollama.Ollama', '-e', '--source', 'winget',
        '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity'],
        { timeout: 30 * 60_000, signal });
      if (!locate('ollama')) throw new Error('Ollama installed but was not detected. Restart Freequency or uncheck Songwriter.');
    }
    signal?.throwIfAborted();
    await startOllama();
    for (let attempt = 0; attempt < 30 && !models; attempt++) {
      try { models = await ollamaTags(signal); } catch { signal?.throwIfAborted(); await new Promise(resolve => setTimeout(resolve, 1000)); }
    }
  }
  if (!models) throw new Error('The local Songwriter did not start.');
  if (localSongwriterModels(models).includes(model)) return;
  if (!recommendedModels.includes(model) || models.some(entry => [entry?.name, entry?.model].some(
      name => typeof name === 'string' && name.toLowerCase() === model.toLowerCase()))) {
    throw Error('This Songwriter model is not available locally. Install it in Ollama or choose a recommended model.');
  }
  const title = 'Downloading the Songwriter model';
  const detail = 'Preparing local lyrics and style suggestions.';
  progress(title, detail);
  const response = await fetch('http://127.0.0.1:11434/api/pull', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, stream: true }), signal: withTimeout(signal, 60 * 60_000), redirect: 'error'
  });
  const { streamSongwriterPull } = require('./songwriter-progress.cjs');
  await streamSongwriterPull(response, metrics => progress(title, detail, false, metrics), { signal });
}

async function findSetupEngine(settings, preferredRoot, managedRoot, candidates, find, verifyRuntime) {
  const preferred = preferredRoot || settings.enginePath;
  if (preferred) {
    const pinned = preferred === settings.enginePath ? settings.engineRuntime : undefined;
    const valid = await find([preferred], root => verifyRuntime(root, pinned));
    if (valid === preferred) return preferred;
    if (preferredRoot) throw new Error('The selected ACE-Step folder did not pass its runtime check. Your previous engine was kept.');
  }
  return find(candidates.filter(root => root !== managedRoot && root !== preferred));
}

async function prepare({ store, managedRoot, candidates, progress, platform = process.platform, arch = process.arch, signal, backend = 'cuda', userData, songwriterOptions, preferredRoot, verifyRuntime = reusable,
  provision = managedSetup, find = findExisting, songwriter = prepareSongwriter }) {
  progress('Looking for existing components', 'Freequency only installs what is missing.');
  if (platform !== 'win32' || arch !== 'x64') throw new Error('This automatic installer is for 64-bit Windows on Intel or AMD processors.');
  const settings = store.state.settings;
  let external = await findSetupEngine(settings, preferredRoot, managedRoot, candidates, find, verifyRuntime);
  if (!external && backend === null && managedRoot !== settings.enginePath) external = await find([managedRoot]);
  signal?.throwIfAborted();
  if (!external) {
    if (settings.enginePath === managedRoot && settings.engineRuntime && backend !== settings.engineRuntime) {
      throw new Error('Changing the runtime would overwrite your current ACE-Step installation. Choose a different install location.');
    }
    if (!['cuda','rocm','xpu','cpu'].includes(backend)) throw new Error('No compatible automatic setup was selected.');
    if (userData) await claimManagedEngine({ userData, root: managedRoot });
    signal?.throwIfAborted();
    await provision(managedRoot, progress, undefined, signal, backend);
  }
  signal?.throwIfAborted();
  if (external && settings.enginePath !== external) delete settings.engineRuntime;
  settings.enginePath = external || managedRoot;
  if (!external) settings.engineRuntime = backend;
  store.save();
  const extras = components({ ...settings, ...songwriterOptions });
  if (extras.songwriterEnabled) {
    progress('Checking Songwriter', 'Looking for a local Ollama installation and model.');
    await songwriter(extras.songwriterModel, progress, signal);
  }
  signal?.throwIfAborted();
  if (songwriterOptions) {
    Object.assign(settings, extras);
    store.save();
  }
  return settings.enginePath;
}

async function inspectSetup({ store, driveDir, managedRoot, candidates, preferredRoot, modelList = ollamaTags,
  find = findExisting, verifyRuntime = reusable, isInstalled = reusable, fileExists = exists, stat = fs.statfs, detect = hardware }) {
  const settings = store.state.settings;
  const engine = await findSetupEngine(settings, preferredRoot, managedRoot, candidates, find, verifyRuntime);
  let managedReady = false;
  if (!engine) {
    for (const kind of ['cuda','rocm','xpu','cpu']) {
      const marker = path.join(managedRoot, 'ready-' + revision + (kind === 'cuda' ? '' : '-' + kind));
      if (await fileExists(marker) && await isInstalled(managedRoot, kind)) { managedReady=true; break; }
    }
  }
  const detected = engine || managedReady ? null :
    await detect(driveDir).catch(() => ({ platform: process.platform, arch: process.arch }));
  const { compatibility, backend } = detected ? chooseHardware(detected) : { compatibility: 'reuse', backend: null };
  const unsupportedGpu = backend === 'cpu' ? detected.gpus?.find(gpu =>
    gpu.vendor === 'AMD' && /\bRX\s+\d{4}\b/i.test(gpu.name))?.name?.slice(0, 100) : undefined;
  let freeGB = null;
  try {
    const disk = await stat(driveDir, { bigint: true });
    freeGB = Number(disk.bavail * disk.bsize) / 10 ** 9;
  } catch {}
  const { songwriterEnabled, songwriterModel } = components(settings);
  let models = [];
  try { models = await modelList(); } catch {}
  const localModels = localSongwriterModels(models);
  const hasModel = localModels.includes(songwriterModel);
  return { engine: engine || (managedReady ? managedRoot : null), destination: managedRoot, compatibility, backend, recommendedBackend: backend, availableBackends: availableBackends(detected), unsupportedGpu, freeGB,
    engineModelGB: engine || managedReady ? 0 : modelEstimateBytes / 10 ** 9,
    engineFreeGB: engine || managedReady ? 0 : recommendedFreeBytes / 10 ** 9,
    songwriterModel, songwriterModelGB: hasModel ? 0 : (modelGB[songwriterModel] || 0), songwriterEnabled,
    songwriterModelSizes: Object.fromEntries(Object.entries(modelGB).map(([name, size]) =>
      [name, localModels.includes(name) ? 0 : size])), localSongwriterModels: localModels };
}

module.exports = { prepare, installed, reusable, classifyHardware, findExisting, managedSetup, savedEnginePath, diskSpaceMessage, inspectSetup };
