'use strict';

const get = id => document.getElementById(id);
let plan, running = false, didInitializeChoice = false, inspectionFailed = false;
function controls() {
  get('retry').disabled = running || (!plan && !inspectionFailed);
  get('skip').disabled = running;
  get('existing').disabled = running;
  get('songwriter').disabled = running || !plan;
  get('retry').textContent = running ? 'Setting up…' : inspectionFailed ? 'Retry detection' : 'Continue setup';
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
  if (failed) get('stage').scrollIntoView({ block: 'nearest' });
});
get('songwriter').onchange = summary;
get('retry').onclick = () => {
  if (!plan) { window.freequencySetup.inspect(); return; }
  running = true;
  controls();
  window.freequencySetup.start(get('songwriter').checked);
};
get('existing').onclick = () => window.freequencySetup.chooseExisting();
get('skip').onclick = () => window.freequencySetup.skip();
get('close').onclick = () => window.freequencySetup.cancel();
window.freequencySetup.inspect();
