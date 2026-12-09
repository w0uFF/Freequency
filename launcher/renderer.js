'use strict';

const get = id => document.getElementById(id);
let plan, selectedBackend, advancedOpen = false, running = false, didInitializeChoice = false, inspectionFailed = false;
const backendLabel = { cuda: 'NVIDIA GPU', rocm: 'AMD GPU', xpu: 'Intel Arc GPU', cpu: 'Processor (CPU)' };
function showAdvanced() {
  const button = get('advanced');
  const panel = get('configuration');
  panel.hidden = !advancedOpen || running;
  button.hidden = running;
  button.setAttribute('aria-expanded', String(advancedOpen && !running));
  button.textContent = advancedOpen ? 'Hide advanced options' : 'Advanced…';
}
const supportedSetup = plan => !plan?.compatibility || ['reuse','cuda_candidate','rocm_candidate','xpu_candidate','cpu_candidate'].includes(plan.compatibility);
const compatibilityText = {
  cuda_candidate: 'NVIDIA graphics detected. Setup will test acceleration before downloading music models.',
  rocm_candidate: 'Compatible AMD graphics detected. Setup downloads the AMD tools only and checks that they work before downloading music models.',
  xpu_candidate: 'Intel Arc graphics detected. Setup downloads the Intel tools only and checks that they work before downloading music models.',
  cpu_candidate: 'No supported graphics setup was detected. You can use your processor instead. Songs will take longer to generate.',
  reuse: 'An existing music runtime is ready to reuse. Song generation itself has not been tested.',
  unsupported_os: 'This automatic setup is for Windows x64.',
};
function controls() {
  get('retry').disabled = running || (!plan && !inspectionFailed);
  get('browser').disabled = running || !plan || !supportedSetup(plan);
  get('launchChoices').hidden = running;
  get('useCpu').disabled = running;
  get('setupBackend').disabled = running;
  get('recommendedBackend').disabled = running;
  showAdvanced();
  get('skip').disabled = running;
  get('existing').disabled = running;
  get('destination').disabled = running;
  const toolsOnly = Boolean(plan?.toolMode);
  get('rememberLabel').hidden = running || toolsOnly;
  get('retry').hidden = toolsOnly;
  get('browser').hidden = toolsOnly;
  get('applyTools').hidden = !toolsOnly;
  get('applyTools').disabled = running || !plan || !supportedSetup(plan);
  get('skip').hidden = toolsOnly;
  get('songwriterModel').disabled = running || !get('songwriter').checked;
  get('songwriter').disabled = running || !plan;
  const cpu = selectedBackend === 'cpu';
  get('retry').textContent = running ? 'Setting up…' : inspectionFailed ? 'Retry detection' :
    !supportedSetup(plan) ? 'Recheck compatibility' : cpu ? 'Use CPU and open desktop app' : 'Continue in desktop app';
  get('browser').textContent = cpu ? 'Use CPU and open in browser' : 'Continue in browser instead';
}
function summary() {
  if (!plan) return;
  const compatibility = get('compatibility');
  compatibility.hidden = !plan.compatibility;
  const compatibilityKey = selectedBackend ? selectedBackend + '_candidate' : plan.compatibility;
  compatibility.textContent = compatibilityKey === 'cpu_candidate' && plan.unsupportedGpu
    ? `Detected ${plan.unsupportedGpu}. This installer does not support GPU acceleration for it on this PC. CPU mode still works, but songs take longer to generate.`
    : compatibilityText[compatibilityKey] || '';
  if (selectedBackend === 'cpu' && plan.availableBackends?.some(kind => kind !== 'cpu')) {
    compatibility.textContent = 'Processor selected. Songs will take longer to generate than with a working GPU.';
  }
  const recommendation = get('engineRecommendation');
  get('recommendedBackend').hidden = !selectedBackend || selectedBackend === (plan.recommendedBackend || plan.backend);
  recommendation.hidden = !plan.engine && !plan.availableBackends?.length;
  recommendation.textContent = plan.engine ? 'Recommended: reuse your existing ACE-Step installation.'
    : selectedBackend === (plan.recommendedBackend || plan.backend)
      ? 'Recommended for this PC: ' + backendLabel[selectedBackend] + ' with ACE-Step.'
      : 'Selected: ' + backendLabel[selectedBackend] + ' with ACE-Step.';
  get('engineGuide').hidden = supportedSetup(plan) && selectedBackend !== 'cpu';
  get('useCpu').hidden = !plan.backend || plan.backend === 'cpu' || !inspectionFailed;
  const model = get('songwriterModel').value || plan.songwriterModel;
  const writer = plan.songwriterModelSizes?.[model] ?? plan.songwriterModelGB;
  const include = get('songwriter').checked;
  const amount = plan.engineModelGB + (include ? writer : 0);
  get('songwriterModelChoice').hidden = !plan.toolMode || !include;
  get('destination').hidden = Boolean(plan.engine);
  get('engineDestination').hidden = Boolean(plan.engine) || !plan.destination;
  get('engineDestination').textContent = plan.destination ? 'Install to: '+plan.destination : '';
  get('engineState').textContent = plan.engine ? 'Reuse: ' + plan.engine : 'Install ACE-Step, its Python runtime, and music models.';
  const available = plan.localSongwriterModels?.includes(model);
  const knownDownload = Object.hasOwn(plan.songwriterModelSizes || {}, model) || !plan.songwriterModelSizes;
  get('songwriterState').textContent = writer
    ? `Local lyric and style suggestions. ${model} adds about ${writer} GB of model files.`
    : available || knownDownload ? `Local lyric and style suggestions. ${model} is already available in Ollama.`
      : 'This model isn’t available locally. Open Ollama or choose a recommended model.';
  const missingCustomModel = plan.toolMode && include && !available && !knownDownload;
  get('downloads').textContent = !supportedSetup(plan) ? 'No downloads until compatibility is confirmed' : amount ? `About ${amount} GB of models` : 'No new models planned';
  get('launchEstimate').hidden = !supportedSetup(plan);
  get('launchEstimate').textContent = amount
    ? `First-time setup downloads about ${amount} GB of models, plus any missing tools. You can cancel at any time.`
    : 'Music tools detected. No new model downloads planned.';
  get('launchSpace').hidden = !plan.engineFreeGB || !supportedSetup(plan);
  get('launchSpace').textContent = plan.engineFreeGB
    ? 'Allow ' + plan.engineFreeGB + ' GB of free disk space. This is not the download size.'
    : '';
  get('space').textContent = plan.freeGB === null ? 'Not available' : `${plan.freeGB.toFixed(1)} GB free`;
  get('spaceNote').textContent = plan.engineFreeGB
    ? `A fresh ACE-Step install requires ${plan.engineFreeGB} GB free for tools, models, and temporary files. That is not the download size. Runtime downloads are extra.`
    : 'ACE-Step will not be reinstalled. Optional tools or missing files can still require a download.';
  controls();
  if (missingCustomModel) get('applyTools').disabled = true;
}
window.freequencySetup.onPlan(value => {
  plan = value;
  selectedBackend = value.backend || null;
  const selector = get('setupBackend');
  const options = (value.availableBackends || []).filter(kind => Object.hasOwn(backendLabel, kind));
  get('backendChoice').hidden = Boolean(value.engine) || !options.length;
  selector.replaceChildren(...options.map(kind => new Option(
    backendLabel[kind] + (kind === (value.recommendedBackend || value.backend) ? ' · Recommended' : ''), kind)));
  selector.value = selectedBackend || '';
  inspectionFailed = false;
  if (!running) get('progressPanel').hidden = true;
  if (!didInitializeChoice) {
    get('songwriter').checked = value.toolMode === 'songwriter' || value.songwriterEnabled;
    const model = get('songwriterModel');
    if (value.toolMode) for (const local of value.localSongwriterModels || []) {
      if (![...model.options].some(option => option.value === local)) model.add(new Option(local + ' (installed)', local));
    }
    const selected = value.songwriterModel || 'qwen3:4b';
    if (![...model.options].some(option => option.value === selected)) model.add(new Option(selected + ' (previous choice)', selected));
    model.value = selected;
    if (value.toolMode) advancedOpen = true;
    if (value.toolMode) get('launchHeading').textContent = 'Manage music tools';
    didInitializeChoice = true;
  }
  summary();
});
function downloadSize(bytes) {
  if (bytes >= 10 ** 9) return `${Number((bytes / 10 ** 9).toFixed(1))} GB`;
  return bytes > 0 && bytes < 10 ** 6 ? '<1 MB' : `${Math.floor(bytes / 10 ** 6)} MB`;
}
function downloadSpeed(bytes) {
  if (bytes >= 10 ** 6) return `${Number((bytes / 10 ** 6).toFixed(1))} MB/s`;
  if (bytes >= 1000) return `${Math.round(bytes / 1000)} KB/s`;
  return `${Math.round(bytes)} B/s`;
}
window.freequencySetup.onStatus(({ title, detail, failed, metrics }) => {
  inspectionFailed = !plan && failed;
  running = !failed;
  get('progressPanel').hidden = false;
  get('stage').textContent = title;
  get('detail').textContent = detail;
  const progress = get('progress');
  const amount = get('downloadAmount');
  progress.hidden = !running;
  const measured = running && Number.isSafeInteger(metrics?.bytes) && metrics.bytes >= 0;
  amount.hidden = !measured;
  if (measured) {
    const exact = Number.isSafeInteger(metrics.total) && metrics.total > 0 && metrics.bytes <= metrics.total;
    const estimate = !exact && Number.isSafeInteger(metrics.estimatedTotal) && metrics.estimatedTotal > metrics.bytes;
    const speed = Number.isFinite(metrics.rate) && metrics.rate >= 0 ? ` at ${downloadSpeed(metrics.rate)}` : '';
    const size = downloadSize(metrics.bytes);
    const description = metrics.scope === 'file' ? ' · current file' : metrics.scope === 'disk' || estimate ? ' · model files on disk' : '';
    const total = exact ? ` / ${downloadSize(metrics.total)}` : estimate ? ` / about ${downloadSize(metrics.estimatedTotal)}` : '';
    amount.textContent = `${size}${total}${speed}${description}`;
    progress.setAttribute('aria-describedby', 'downloadAmount');
    if (exact || estimate) {
      progress.max = exact ? metrics.total : metrics.estimatedTotal;
      progress.value = metrics.bytes;
    } else progress.removeAttribute('value');
  } else {
    progress.removeAttribute('aria-describedby');
    progress.removeAttribute('value');
  }
  controls();
  if (failed) {
    if (!plan) get('launchEstimate').textContent = 'Could not check your music tools. Retry detection or open Setup options.';
    get('useCpu').hidden = !selectedBackend || selectedBackend === 'cpu';
    get('stage').scrollIntoView({ block: 'nearest' });
  }
});
get('advanced').onclick = () => {
  advancedOpen = !advancedOpen;
  showAdvanced();
  if (advancedOpen) get('advancedHeading').scrollIntoView({ block: 'nearest' });
};
get('recommendedBackend').onclick = () => {
  const recommended = plan?.recommendedBackend || plan?.backend;
  if (!plan?.availableBackends?.includes(recommended)) return;
  selectedBackend = recommended;
  get('setupBackend').value = recommended;
  summary();
  get('setupBackend').focus();
};
get('setupBackend').onchange = event => {
  if (plan?.availableBackends?.includes(event.target.value)) {
    selectedBackend = event.target.value;
    summary();
  }
};
get('songwriter').onchange = summary;
get('songwriterModel').onchange = summary;
function continueIn(mode) {
  if (!plan || !supportedSetup(plan)) { window.freequencySetup.inspect(); return; }
  running = true;
  controls();
  window.freequencySetup.start(get('songwriter').checked, mode, get('rememberChoice').checked, selectedBackend || null, plan.toolMode ? get('songwriterModel').value : undefined);
}
get('retry').onclick = () => continueIn('desktop');
get('browser').onclick = () => continueIn('web');
get('applyTools').onclick = () => continueIn('tools');
get('destination').onclick = () => window.freequencySetup.chooseDestination();
get('existing').onclick = () => window.freequencySetup.chooseExisting();
get('skip').onclick = () => window.freequencySetup.skip();
get('close').onclick = () => window.freequencySetup.cancel();
get('useCpu').onclick = () => window.freequencySetup.useCpu();
get('engineGuide').onclick = () => window.freequencySetup.engineGuide();
get('diagnostics').onclick = () => window.freequencySetup.diagnostics();
window.addEventListener('error', () => window.freequencySetup.rendererError());
window.addEventListener('unhandledrejection', () => window.freequencySetup.rendererError());
window.freequencySetup.inspect();
