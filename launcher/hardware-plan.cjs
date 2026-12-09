'use strict';

const radeon72 = /\b(?:RX\s+(?:9070(?:\s+XT)?|9060\s+XT|7900\s+XTX|7700)|AI\s+PRO\s+R9700|PRO\s+W7900)(?![a-z0-9]|\s+(?:XT|GRE|M))(?:\b|$)/i;
const intelXpu = /\b(?:Intel(?:\(R\))?\s+)?Arc(?:\(TM\))?\s+(?:Graphics|[AB]\d{3}|1\d\d[VTP])\b/i;
const amdRyzenAi72 = /\bRyzen(?:\(TM\))?\s+AI\s+(?:Max\+\s*395|Max\s*(?:390|385)|9\s+(?:HX\s*)?(?:475|470|465|375|370|365))\b/i;

function availableBackends(result) {
  if (result?.platform !== 'win32' || (result.arch && result.arch !== 'x64')) return [];
  const gpus = result.gpus || [];
  const options = [];
  if (gpus.some(gpu => gpu.vendor === 'NVIDIA' && gpu.vramGiB > 0)) options.push('cuda');
  const windows11 = Number(String(result.osRelease || '').split('.')[2]) >= 22000;
  if (windows11 && gpus.some(gpu => gpu.vendor === 'AMD' &&
      (radeon72.test(gpu.name || '') || amdRyzenAi72.test(result.cpu || '')))) options.push('rocm');
  if (windows11 && gpus.some(gpu => gpu.vendor === 'Intel' && intelXpu.test(gpu.name || ''))) options.push('xpu');
  options.push('cpu');
  return options;
}

function chooseHardware(result) {
  const [backend] = availableBackends(result);
  return backend ? { compatibility: backend + '_candidate', backend } : { compatibility: 'unsupported_os', backend: null };
}

module.exports = { availableBackends, chooseHardware };
