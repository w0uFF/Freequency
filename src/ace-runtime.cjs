'use strict';

const { existsSync } = require('node:fs');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');
const exec = promisify(execFile);

function listRuntimes(root, exists = existsSync) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) return [];
  const nested = path.join(root, 'ACE-Step-1.5-main');
  const results = [];
  const uv = path.join(root, 'tools', 'uv.exe');
  if (exists(uv) && exists(path.join(nested, 'pyproject.toml')) &&
      exists(path.join(nested, '.venv', 'Scripts', 'python.exe'))) {
    results.push({ kind: 'cuda', root, app: nested, executable: uv });
  }
  for (const app of [root, nested]) {
    if (!exists(path.join(app, 'acestep', 'api_server.py'))) continue;
    for (const [kind, folder] of [['rocm', 'venv_rocm'], ['xpu', 'venv_xpu'], ['cpu', 'venv_cpu']]) {
      const executable = path.join(app, folder, 'Scripts', 'python.exe');
      if (exists(executable)) results.push({ kind, root, app, executable });
    }
  }
  return results;
}

const probes = {
  cuda: "import torch; assert torch.version.cuda and torch.cuda.is_available(); torch.empty(1, device='cuda')",
  cpu: "import torch; torch.empty(1, device='cpu')",
  rocm: "import torch; assert torch.version.hip and torch.cuda.is_available(); torch.empty(1, device='cuda')",
  xpu: "import torch; assert torch.xpu.is_available(); torch.empty(1, device='xpu')",
};
async function probeRuntime(runtime, run = exec) {
  if (!Object.hasOwn(probes, runtime.kind)) return false;
  try {
    const args = ['-I', '-c', probes[runtime.kind]];
    const exe = runtime.kind === 'cuda' ? path.join(runtime.app, '.venv', 'Scripts', 'python.exe') : runtime.executable;
    await run(exe, args, {
      cwd: runtime.app, windowsHide: true, timeout: 15000, maxBuffer: 128 * 1024,
    });
    return true;
  } catch { return false; }
}

async function findRuntime(root, { exists, run, kind } = {}) {
  for (const runtime of listRuntimes(root, exists)) {
    if ((!kind || runtime.kind === kind) && await probeRuntime(runtime, run)) return runtime;
  }
  return null;
}

function launchSpec(runtime, token) {
  const alt = runtime.kind !== 'cuda';
  return {
    command: runtime.executable,
    args: alt ? ['-u', path.join(runtime.app, 'acestep', 'api_server.py'), '--host', '127.0.0.1', '--port', '8001', '--api-key', token]
      : ['run', '--no-sync', 'acestep-api', '--api-key', token],
    env: {
      PYTHONFAULTHANDLER: '1',
      ACESTEP_API_HOST: '127.0.0.1', ACESTEP_API_PORT: '8001', ACESTEP_API_KEY: token,
      ACESTEP_CONFIG_PATH: 'acestep-v15-turbo', ACESTEP_LM_BACKEND: 'pt',
      ACESTEP_LM_MODEL_PATH: 'acestep-5Hz-lm-1.7B',
      ACESTEP_INIT_LLM: runtime.kind === 'cpu' ? 'false' : alt ? 'auto' : 'true',
      ACESTEP_DEVICE: runtime.kind === 'xpu' ? 'xpu' : runtime.kind === 'cpu' ? 'cpu' : 'cuda',
      ACESTEP_OFFLOAD_TO_CPU: 'true',
      ...(!alt ? {
        HF_HOME: path.join(runtime.root, 'hf-cache'),
        UV_CACHE_DIR: path.join(runtime.root, 'uv-cache'),
        UV_PYTHON_INSTALL_DIR: path.join(runtime.root, 'python'),
      } : { TORCH_COMPILE_BACKEND: 'eager', TOKENIZERS_PARALLELISM: 'false' }),
      ...(runtime.kind === 'rocm' ? { MIOPEN_FIND_MODE: 'FAST' } : {}),
      ...(runtime.kind === 'xpu' ? { SYCL_CACHE_PERSISTENT: '1', PYTORCH_DEVICE: 'xpu' } : {}),
    },
  };
}

module.exports = { findRuntime, listRuntimes, launchSpec };
