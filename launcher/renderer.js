'use strict';

const get = id => document.getElementById(id);
let plan, running = false, didInitializeChoice = false, inspectionFailed = false;
function controls() {
  get('retry').disabled = running || (!plan && !inspectionFailed);
  get('browser').disabled = running || !plan;
  get('launchChoices').hidden = running;
  get('skip').disabled = running;
  get('existing').disabled = running;
  get('songwriter').disabled = running || !plan;
  get('retry').textContent = running ? 'Setting up…' : inspectionFailed ? 'Retry detection' : 'Continue in desktop app';
}
function summary() {
  if (!plan) return;
  const writer = plan.songwriterModelGB;
  const include = get('songwriter').checked;
  const amount = plan.engineModelGB + (include ? writer : 0);
  get('engineState').textContent = plan.engine ? 'Reuse: ' + plan.engine : 'Install ACE-Step, its Python runtime, and music models.';
  get('songwriterState').textContent = writer
    ? `Local lyric and style suggestions. ${plan.songwriterModel} adds about ${writer} GB of model files.`
    : `Local lyric and style suggestions. ${plan.songwriterModel} is already available in Ollama.`;
  get('downloads').textContent = amount ? `About ${amount} GB of models` : 'No new models planned';
  get('launchEstimate').textContent = amount
    ? `First-time setup downloads about ${amount} GB of models, plus any missing tools. You can cancel at any time.`
    : 'Music tools detected. No new model downloads planned.';
  get('launchSpace').hidden = !plan.engineFreeGB;
  get('launchSpace').textContent = plan.engineFreeGB
    ? 'Allow ' + plan.engineFreeGB + ' GB of free disk space. This is not the download size.'
    : '';
  get('space').textContent = plan.freeGB === null ? 'Not available' : `${plan.freeGB.toFixed(1)} GB free`;
  get('spaceNote').textContent = plan.engineFreeGB
    ? `A fresh ACE-Step install requires ${plan.engineFreeGB} GB free for tools, models, and temporary files. That is not the download size. Runtime downloads are extra.`
    : 'ACE-Step will not be reinstalled. Optional tools or missing files can still require a download.';
  controls();
}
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
    get('stage').scrollIntoView({ block: 'nearest' });
  }
});
get('songwriter').onchange = summary;
function continueIn(mode) {
  if (!plan) { window.freequencySetup.inspect(); return; }
  running = true;
  controls();
  get('configuration').hidden = true;
  window.freequencySetup.start(get('songwriter').checked, mode);
}
get('retry').onclick = () => continueIn('desktop');
get('browser').onclick = () => continueIn('web');
get('existing').onclick = () => window.freequencySetup.chooseExisting();
get('skip').onclick = () => window.freequencySetup.skip();
get('close').onclick = () => window.freequencySetup.cancel();
window.freequencySetup.inspect();
