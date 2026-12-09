'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

// Keep the wheel families aligned with the pinned ACE-Step Windows builds.
const configs = {
  xpu: ['venv_xpu', '2.8.0+xpu', '0.23.0+xpu', '2.8.0+xpu'],
  cpu: ['venv_cpu', '2.7.1+cpu', '0.22.1+cpu', '2.7.1+cpu'],
};

const dependencies = [
  'transformers>=4.51.0,<4.58.0', 'diffusers>=0.37.0', 'gradio==6.2.0',
  'matplotlib>=3.7.5', 'scipy>=1.10.1', 'soundfile>=0.13.1', 'loguru>=0.7.3', 'einops>=0.8.1',
  'accelerate>=1.12.0', 'fastapi>=0.110.0', 'uvicorn[standard]>=0.27.0',
  'numba>=0.63.1', 'vector-quantize-pytorch>=1.27.15',
  'modelscope', 'peft>=0.18.0', 'diskcache', 'toml',
  'typer-slim>=0.21.1', 'pytorch-wavelets>=1.3.0', 'pywavelets>=1.9.0',
  'setuptools<72', 'xxhash',
];

const isUntrustedOverride = /^(UV_(INDEX|INDEX_URL|EXTRA_INDEX_URL|DEFAULT_INDEX|FIND_LINKS|TORCH_BACKEND|CONFIG_FILE|NO_INDEX)|PYTHONPATH|PYTHONHOME|VIRTUAL_ENV)$/i;
const owner = 'Freequency managed ACE-Step runtime v1';

async function lstat(file) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function ensureOwnedDirectory(venv) {
  const marker = path.join(venv, '.freequency-runtime');
  try {
    await fs.mkdir(venv);
    await fs.writeFile(marker, owner, { flag: 'wx' });
    return;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  if (!(await lstat(venv))?.isDirectory() ||
      !(await lstat(marker))?.isFile() ||
      await fs.readFile(marker, 'utf8') !== owner) {
    throw new Error('An existing ACE-Step environment is not managed by Freequency. Reuse it or select another installation folder.');
  }
}

async function installXpuOrCpu({ kind, app, uv, run, env = process.env, progress = () => {} }) {
  if (!Object.hasOwn(configs, kind)) throw new Error('Unsupported ACE-Step runtime.');
  const [venvName, torch, vision, audio] = configs[kind];
  const venv = path.join(app, venvName);
  const scripts = path.join(venv, 'Scripts');
  const python = path.join(scripts, 'python.exe');
  const runtimeEnv = Object.fromEntries(Object.entries(env).filter(([key]) => !isUntrustedOverride.test(key)));
  Object.assign(runtimeEnv, {
    PYTHONNOUSERSITE: '1',
    PYTORCH_DEVICE: kind,
    ACESTEP_DEVICE: kind,
    ACESTEP_LM_BACKEND: 'pt',
    ACESTEP_INIT_LLM: kind === 'cpu' ? 'false' : 'auto',
    TOKENIZERS_PARALLELISM: 'false',
  });
  if (kind === 'xpu') Object.assign(runtimeEnv, {
    SYCL_CACHE_PERSISTENT: '1',
    SYCL_PI_LEVEL_ZERO_USE_IMMEDIATE_COMMANDLISTS: '1',
    TORCH_COMPILE_BACKEND: 'eager',
  });
  const options = { cwd: app, env: runtimeEnv, timeout: 90 * 60_000 };

  await ensureOwnedDirectory(venv);
  const scriptsStat = await lstat(scripts);
  const pythonStat = await lstat(python);
  if ((scriptsStat && !scriptsStat.isDirectory()) || (pythonStat && !pythonStat.isFile())) {
    throw new Error('The managed Python runtime is not a regular installation.');
  }
  if (!pythonStat) {
    progress('Preparing the runtime', 'Installing an isolated Python 3.11 environment.');
    await run(uv, ['--no-config', 'venv', '--allow-existing', '--python', '3.11', '--managed-python', venv], options);
  }
  progress('Installing Python and dependencies', kind === 'xpu' ? 'Getting the Intel XPU runtime.' : 'Getting the CPU runtime.');
  await run(uv, [
    '--no-config', 'pip', 'install', '--python', python,
    '--default-index', 'https://pypi.org/simple', '--torch-backend', kind,
    'torch==' + torch, 'torchvision==' + vision, 'torchaudio==' + audio,
    ...dependencies, ...(kind === 'xpu' ? ['torchao<0.16.0'] : []),
  ], options);

  const backendTest = kind === 'xpu'
    ? 'assert torch.xpu.is_available(), "Intel XPU is unavailable"'
    : 'assert torch.version.cuda is None and torch.version.hip is None, "Expected CPU-only PyTorch"';
  const probe = [
    'import torch, torchaudio, torchvision',
    backendTest,
    `assert torch.ones(8, device="${kind}").sum().item() == 8`,
    'import acestep.api_server, acestep.model_downloader',
  ].join('\n');
  progress('Testing the runtime', 'Checking ACE-Step imports and running a calculation before downloading models.');
  await run(python, ['-c', probe], {
    ...options,
    timeout: 120_000,
    env: { ...runtimeEnv, ACESTEP_NO_INIT: 'true' },
  });
  return { python, env: runtimeEnv };
}

module.exports = { installXpuOrCpu };
