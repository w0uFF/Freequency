'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

// Matches the Windows ROCm 7.2 recipe of the pinned ACE-Step revision.
const amdIndex = 'https://repo.radeon.com/rocm/windows/rocm-rel-7.2/';
const wheels = Object.freeze([
  'rocm_sdk_core-7.2.0.dev0-py3-none-win_amd64.whl',
  'rocm_sdk_devel-7.2.0.dev0-py3-none-win_amd64.whl',
  'rocm_sdk_libraries_custom-7.2.0.dev0-py3-none-win_amd64.whl',
  'rocm-7.2.0.dev0.tar.gz',
  'torch-2.9.1%2Brocmsdk20260116-cp312-cp312-win_amd64.whl',
  'torchaudio-2.9.1%2Brocmsdk20260116-cp312-cp312-win_amd64.whl',
  'torchvision-0.24.1%2Brocmsdk20260116-cp312-cp312-win_amd64.whl',
].map(name => amdIndex + name));
const probe = "import torch; assert torch.version.hip and torch.cuda.is_available(), 'ROCm could not access a supported AMD GPU'; x=torch.ones(8, device='cuda'); assert (x+x).sum().item()==16";
const inferenceNames = new Set([
  'transformers', 'diffusers', 'gradio', 'matplotlib', 'scipy', 'soundfile',
  'loguru', 'einops', 'accelerate', 'fastapi', 'uvicorn', 'numba',
  'vector-quantize-pytorch', 'modelscope', 'peft', 'xxhash',
]);
const minute = 60_000;
const ownership = 'Freequency ROCm 7.2 managed environment\n';

function packageName(line) {
  return /^[a-z0-9][a-z0-9-]*/i.exec(line)?.[0].toLowerCase();
}

async function pathStat(file) {
  try { return await fs.lstat(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

async function installRocm({ app, uv, run, env, progress }) {
  const venv = path.join(app, 'venv_rocm');
  const python = path.join(venv, 'Scripts', 'python.exe');
  const marker = path.join(venv, '.freequency-managed-rocm');
  const options = { cwd: app, env: { ...env, TORCH_COMPILE_BACKEND: 'eager', MIOPEN_FIND_MODE: 'FAST' } };
  const exec = (command, args, timeout) => run(command, args, { ...options, timeout });
  const stat = await pathStat(venv);
  if (!stat) {
    await fs.mkdir(venv);
    await fs.writeFile(marker, ownership, { flag: 'wx' });
  } else {
    const meta = stat.isDirectory() && await pathStat(marker);
    if (!stat.isDirectory() || !meta?.isFile() || await fs.readFile(marker, 'utf8') !== ownership) {
      throw Error('A separate ACE-Step ROCm environment already exists here. Reuse it or select another installation folder.');
    }
  }

  if (!(await pathStat(python))?.isFile()) {
    progress('Preparing the runtime', 'Installing an isolated Python 3.12 environment for AMD.');
    await exec(uv, ['venv', '--allow-existing', '--python', '3.12', venv], 15 * minute);
  }

  const requirements = path.join(app, 'requirements-rocm.txt');
  if (!(await pathStat(requirements))?.isFile()) throw Error('The pinned ACE-Step archive is missing its ROCm requirements.');
  // The upstream file includes optional training packages; leave them out of the studio runtime.
  const inference = (await fs.readFile(requirements, 'utf8')).split(/\r?\n/)
    .map(line => line.split('#', 1)[0].trim()).filter(Boolean)
    .filter(line => !['lightning', 'tensorboard'].includes(packageName(line)));
  if (!inference.length || inference.some(line => !inferenceNames.has(packageName(line)) || !/^[a-z0-9][a-z0-9-]*(?:\[[a-z0-9-]+\])?(?:[<>=!,~0-9.]+)?$/i.test(line))) {
    throw Error('The pinned ACE-Step ROCm requirements do not match the supported dependency format.');
  }

  progress('Installing Python and dependencies', 'Getting the pinned AMD ROCm and PyTorch packages.');
  const pip = ['pip', 'install', '--python', python, '--index-url', 'https://pypi.org/simple'];
  await exec(uv, [...pip, ...wheels], 90 * minute);
  progress('Testing the GPU', 'Testing a real calculation before downloading music models.');
  await exec(python, ['-I', '-c', probe], 2 * minute);
  progress('Installing Python and dependencies', 'Installing ACE-Step inference dependencies.');
  await exec(uv, [...pip, ...wheels, ...inference, 'diskcache', 'toml', 'typer-slim', 'pytorch-wavelets', 'PyWavelets'], 90 * minute);
  await exec(python, ['-I', '-c', probe], 2 * minute);
  return python;
}

module.exports = { installRocm };
