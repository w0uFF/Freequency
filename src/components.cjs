const os=require('node:os'),fs=require('node:fs');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const exec=promisify(execFile);
const models=['qwen3:1.7b','qwen3:4b','qwen3:8b','qwen3:14b'];
const ollamaTagsUrl = 'http://127.0.0.1:11434/api/tags';
const maxCatalogBytes = 1024 * 1024;
const localName = /^(?:[a-z0-9][a-z0-9_-]*\/)?[a-z0-9][a-z0-9._-]*(?::[a-z0-9][a-z0-9._-]*)?$/i;

function isSongwriterModelName(name) {
  return typeof name === 'string' && name === name.trim() && name.length <= 100 && localName.test(name) &&
    !/(?:^|[:._-])cloud(?:$|[._-])/i.test(name);
}

function components(x = {}) {
  const enabled = x.songwriterEnabled ?? false;
  const model = x.songwriterModel ?? 'qwen3:4b';
  if (typeof enabled !== 'boolean' || !isSongwriterModelName(model)) throw Error('Invalid component settings');
  return { songwriterEnabled: enabled, songwriterModel: model };
}

function localSongwriterModels(entries) {
  if (!Array.isArray(entries)) throw Error('Ollama returned an invalid model list.');
  const available = new Set();
  const rejected = new Set();
  for (const entry of entries) {
    const name = entry?.name ?? entry?.model;
    if (!isSongwriterModelName(name)) continue;
    if ((entry.name != null && entry.model != null && entry.name !== entry.model) ||
        entry.remote_model || entry.remote_host || entry.remoteModel || entry.remoteHost ||
        (Array.isArray(entry.capabilities) && !entry.capabilities.includes('completion'))) {
      rejected.add(name.toLowerCase());
      continue;
    }
    available.add(name);
  }
  return [...available].filter(name => !rejected.has(name.toLowerCase())).sort();
}

async function installedSongwriterModels({ signal, fetcher = fetch } = {}) {
  const deadline = AbortSignal.timeout(2000);
  const response = await fetcher(ollamaTagsUrl, {
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });
  if (!response.ok || !response.body) throw Error('Could not read local Ollama models.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let json = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxCatalogBytes) {
        await reader.cancel();
        throw Error('Ollama model list is too large.');
      }
      json += decoder.decode(value, { stream: true });
    }
  } finally { reader.releaseLock(); }
  json += decoder.decode();
  return localSongwriterModels(JSON.parse(json)?.models);
}

async function requireLocalSongwriterModel(name, options) {
  if (!isSongwriterModelName(name)) throw Error('Invalid model name.');
  if (!(await installedSongwriterModels(options)).includes(name)) {
    throw Error('This Songwriter model is not installed locally or cannot be used for text generation.');
  }
  return name;
}
async function hardware(dir){let gpus=[];if(process.platform==='win32'){try{const {stdout}=await exec('powershell.exe',['-NoProfile','-Command','Get-CimInstance Win32_VideoController | Select-Object Name,PNPDeviceID | ConvertTo-Json -Compress'],{timeout:10000,windowsHide:true});gpus=[JSON.parse(stdout)].flat().filter(Boolean).map(x=>({name:x.Name,vendor:/NVIDIA/i.test(x.Name)?'NVIDIA':/AMD|Radeon/i.test(x.Name)?'AMD':/Intel/i.test(x.Name)?'Intel':'Unknown',vramGiB:null,architecture:null}));}catch{}try{const {stdout}=await exec('nvidia-smi',['--query-gpu=name,memory.total','--format=csv,noheader,nounits'],{timeout:5000,windowsHide:true});for(const line of stdout.trim().split('\n')){const [name,mem]=line.split(',');if(Number(mem)>0){const gpu=gpus.find(g=>g.name===name.trim());if(gpu)gpu.vramGiB=Number(mem)/1024;else gpus.push({name:name.trim(),vendor:'NVIDIA',vramGiB:Number(mem)/1024,architecture:null});}}}catch{}}let freeGiB=null;try{const s=fs.statfsSync(dir);freeGiB=s.bavail*s.bsize/2**30}catch{}const ramGiB=os.totalmem()/2**30;return {platform:process.platform,arch:process.arch,osRelease:os.release(),cpu:os.cpus()[0]?.model,ramGiB,freeGiB,gpus,recommendedModel:ramGiB<16?'qwen3:1.7b':'qwen3:4b',warning:ramGiB<16?'Low system memory: leaving Songwriter disabled is recommended.':'Songwriter uses additional RAM and VRAM. Models unload before music generation. GPU compatibility is not validated.'};}
module.exports = { components, hardware, models, isSongwriterModelName, localSongwriterModels,
  installedSongwriterModels, requireLocalSongwriterModel };
