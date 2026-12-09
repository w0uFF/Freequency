'use strict';

const get = id => document.getElementById(id);
let plan, chooserOnly = false, running = false, didInitializeChoice = false, inspectionFailed = false;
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
  get('skip').disabled = running;
  get('existing').disabled = running;
  get('destination').disabled = running;
  get('rememberLabel').hidden = running;
  get('songwriter').disabled = running || !plan;
  const cpu = plan?.backend === 'cpu';
  get('retry').textContent = running ? 'Setting up…' : inspectionFailed ? 'Retry detection' : chooserOnly ? 'Open desktop app' :
    !supportedSetup(plan) ? 'Recheck compatibility' : cpu ? 'Use CPU and open desktop app' : 'Continue in desktop app';
  get('browser').textContent = chooserOnly ? 'Open in browser' : cpu ? 'Use CPU and open in browser' : 'Continue in browser instead';
}
function summary() {
  if (!plan) return;
  const compatibility = get('compatibility');
  compatibility.hidden = !plan.compatibility;
  compatibility.textContent = compatibilityText[plan.compatibility] || '';
  get('engineGuide').hidden = supportedSetup(plan) && plan.backend !== 'cpu';
  get('useCpu').hidden = !plan.backend || plan.backend === 'cpu' || !inspectionFailed;
  const writer = plan.songwriterModelGB;
  const include = get('songwriter').checked;
  const amount = plan.engineModelGB + (include ? writer : 0);
  get('destination').hidden = Boolean(plan.engine);
  get('engineDestination').hidden = Boolean(plan.engine) || !plan.destination;
  get('engineDestination').textContent = plan.destination ? 'Install to: '+plan.destination : '';
  get('engineState').textContent = plan.engine ? 'Reuse: ' + plan.engine : 'Install ACE-Step, its Python runtime, and music models.';
  get('songwriterState').textContent = writer
    ? `Local lyric and style suggestions. ${plan.songwriterModel} adds about ${writer} GB of model files.`
    : `Local lyric and style suggestions. ${plan.songwriterModel} is already available in Ollama.`;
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
}
window.freequencySetup.onReady(({ remember }) => {
  chooserOnly = true;
  plan = {};
  get('rememberChoice').checked = remember;
  get('launchHeading').textContent = 'Open Freequency';
  get('launchEstimate').hidden = true;
  get('configuration').hidden = true;
  get('browser').textContent = 'Open in browser';
  get('close').textContent = 'Close';
  controls();
});
window.freequencySetup.onPlan(value => {
  plan = value;
  inspectionFailed = false;
  if (!running) get('progressPanel').hidden = true;
  if (!didInitializeChoice) {
    get('songwriter').checked = value.songwriterEnabled;
    didInitializeChoice = true;
  }
  summary();
});
window.freequencySetup.onStatus(({ title, detail, failed }) => {
  inspectionFailed = !plan && failed;
  running = !failed;
  get('progressPanel').hidden = false;
  get('configuration').hidden = running;
  get('stage').textContent = title;
  get('detail').textContent = detail;
  get('progress').hidden = !running;
  controls();
  if (failed) {
    if (!plan) get('launchEstimate').textContent = 'Could not check your music tools. Retry detection or open Setup options.';
    get('useCpu').hidden = !plan?.backend || plan.backend === 'cpu';
    get('stage').scrollIntoView({ block: 'nearest' });
  }
});
get('songwriter').onchange = summary;
function continueIn(mode) {
  if (!plan || !supportedSetup(plan)) { window.freequencySetup.inspect(); return; }
  running = true;
  controls();
  get('configuration').hidden = true;
  window.freequencySetup.start(get('songwriter').checked, mode, get('rememberChoice').checked, plan.backend || null);
}
get('retry').onclick = () => continueIn('desktop');
get('browser').onclick = () => continueIn('web');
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
