'use strict';

const radeon72 = /\b(?:RX\s+(?:9070(?:\s+XT)?|9060\s+XT|7900\s+XTX|7700)|AI\s+PRO\s+R9700|PRO\s+W7900)(?![a-z0-9]|\s+(?:XT|GRE|M))(?:\b|$)/i;
const intelXpu = /\b(?:Intel(?:\(R\))?\s+)?Arc(?:\(TM\))?\s+(?:Graphics|[AB]\d{3}|1\d\d[VTP])\b/i;
const amdRyzenAi72 = /\bRyzen(?:\(TM\))?\s+AI\s+(?:Max\+\s*395|Max\s*(?:390|385)|9\s+(?:HX\s*)?(?:475|470|465|375|370|365))\b/i;

function chooseHardware(result) {
  if (result?.platform !== 'win32' || (result.arch && result.arch !== 'x64')) {
    return { compatibility: 'unsupported_os', backend: null };
  }
  const gpus = result.gpus || [];
  if (gpus.some(gpu => gpu.vendor === 'NVIDIA' && gpu.vramGiB > 0)) {
    return { compatibility: 'cuda_candidate', backend: 'cuda' };
  }
  const windows11 = Number(String(result.osRelease || '').split('.')[2]) >= 22000;
  if (windows11 && gpus.some(gpu => gpu.vendor === 'AMD' &&
      (radeon72.test(gpu.name || '') || amdRyzenAi72.test(result.cpu || '')))) {
    return { compatibility: 'rocm_candidate', backend: 'rocm' };
  }
  if (windows11 && gpus.some(gpu => gpu.vendor === 'Intel' && intelXpu.test(gpu.name || ''))) {
    return { compatibility: 'xpu_candidate', backend: 'xpu' };
  }
  return { compatibility: 'cpu_candidate', backend: 'cpu' };
}

module.exports = { chooseHardware };
