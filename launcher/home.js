'use strict';

const api = window.freequencyLauncher;
const get = id => document.getElementById(id);
const form = document.querySelector('form');
const controls = [...form.querySelectorAll('[disabled]')].filter(el => !el.closest('#local-models') || el.id === 'scan-models');
const remember = get('remember');
const updates = get('updates');
const autoCheck = get('check-updates');
const status = get('status');
const saveFeedback = get('save-feedback');
let startup, saving = false, updateState = { phase: 'idle' };

get('close').addEventListener('click', () => api.close());
get('engine').addEventListener('click', () => api.tools('tools'));
get('songwriter').addEventListener('click', () => api.tools('songwriter'));
get('check-now').addEventListener('click', () => api.checkUpdates());
remember.addEventListener('change', () => void store(startup, false));
autoCheck.addEventListener('change', () => void store(startup, false));
form.addEventListener('submit', event => {
  event.preventDefault();
  if (event.submitter) void store(event.submitter.value, true);
});

async function store(mode, launch) {
  if (saving || !startup) return;
  saving = true;
  saveFeedback.textContent = '';
  controls.forEach(control => { control.disabled = true; });
  try {
    if (!await api.save(mode, remember.checked, updates.hidden ? null : autoCheck.checked, launch)) throw Error('Rejected');
    startup = mode;
    status.textContent = '';
    if (!launch) saveFeedback.textContent = 'Preferences saved.';
  } catch {
    await load();
    status.textContent = 'Could not save your preferences. Try again after setup finishes.';
  } finally {
    saving = false;
    if (startup) controls.forEach(control => { control.disabled = false; });
    renderUpdate(updateState);
  }
}

async function load() {
  try {
    const current = await api.read();
    if (!['desktop', 'web'].includes(current?.startup)) throw Error('Invalid launcher state');
    startup = current.startup;
    remember.checked = current.remember;
    updates.hidden = get('check-now').hidden = current.autoUpdateCheck === null;
    autoCheck.checked = current.autoUpdateCheck === true;
    get('maintenance').hidden = !current.canUninstall;
    for (const button of form.querySelectorAll('button[type=submit]')) button.classList.toggle('primary', button.value === startup);
    get('songwriter').textContent = current.songwriterEnabled ? 'Change Songwriter model' : 'Set up Songwriter';
    controls.forEach(control => { control.disabled = false; });
    renderUpdate(current.update || { phase: 'idle' });
    renderDownloads(current.downloads);
    if (current.showUpdate) revealUpdate();
  } catch {
    startup = null;
    status.textContent = 'Could not load preferences. Close and reopen the launcher.';
  }
}

api.onRefresh(load);
void load();

const uninstallDialog = get('uninstall-dialog');
const uninstallConfirm = get('uninstall-confirm');
const uninstallCancel = get('uninstall-cancel');
const uninstallError = get('uninstall-error');
let uninstallTimer, removing = false;

get('uninstall').addEventListener('click', async () => {
  get('uninstall').disabled = true;
  try {
    const delay = await api.beginUninstall();
    if (!Number.isFinite(delay) || delay < 6000) throw Error('Rejected');
    uninstallError.textContent = '';
    uninstallConfirm.disabled = true;
    const until = performance.now() + delay;
    uninstallDialog.showModal();
    const updateCountdown = () => {
      const remaining = Math.max(0, Math.ceil((until - performance.now()) / 1000));
      uninstallConfirm.textContent = remaining ? `Uninstall everything (${remaining}s)` : 'Uninstall everything';
      uninstallConfirm.disabled = remaining !== 0;
      if (!remaining) clearInterval(uninstallTimer);
    };
    updateCountdown();
    uninstallTimer = setInterval(updateCountdown, 100);
  } catch {
    status.textContent = 'Could not open the uninstall confirmation. Try again.';
    get('uninstall').disabled = false;
  }
});
uninstallCancel.addEventListener('click', () => uninstallDialog.close());
uninstallDialog.addEventListener('cancel', event => { if (removing) event.preventDefault(); });
uninstallDialog.addEventListener('close', () => {
  clearInterval(uninstallTimer);
  api.cancelUninstall();
  get('uninstall').disabled = false;
});
uninstallConfirm.addEventListener('click', async () => {
  if (uninstallConfirm.disabled || removing) return;
  removing = uninstallConfirm.disabled = uninstallCancel.disabled = true;
  uninstallConfirm.textContent = 'Removing…';
  let result;
  try { result = await api.confirmUninstall(); } catch {}
  if (!result?.ok) {
    removing = uninstallCancel.disabled = false;
    uninstallConfirm.textContent = 'Uninstall everything';
    uninstallError.textContent = result?.error || 'Could not complete the uninstall.';
  }
});

const modelStatus = get('model-status');
const scanModels = get('scan-models');
const localMusic = get('local-music');
const localSongwriter = get('local-songwriter');
get('scan-models').addEventListener('click', async () => {
  scanModels.disabled = true;
  const buttons = [get('save-music'), get('save-songwriter')];
  buttons.forEach(button => { button.disabled = true; });
  try {
    const models = await api.listModels();
    if (!models) throw Error('Unavailable');
    localMusic.replaceChildren(new Option('Freequency default · Turbo', ''));
    for (const name of models.music || []) if (name !== 'acestep-v15-turbo') localMusic.add(new Option(name, name));
    if (models.selectedMusic && ![...localMusic.options].some(option => option.value === models.selectedMusic)) {
      const missing = new Option(models.selectedMusic + ' (not loaded)', models.selectedMusic);
      missing.disabled = true;
      localMusic.add(missing);
    }
    localMusic.value = models.selectedMusic;
    localMusic.disabled = buttons[0].disabled = false;
    localSongwriter.replaceChildren();
    for (const name of models.songwriter || []) localSongwriter.add(new Option(name, name));
    if (models.songwriter?.includes(models.selectedSongwriter)) localSongwriter.value = models.selectedSongwriter;
    if (!localSongwriter.options.length) localSongwriter.add(new Option('No local models found', ''));
    localSongwriter.disabled = buttons[1].disabled = !models.songwriter?.length;
    const musicMessage = models.music === null ? 'Load a model in your local ACE-Step server first.' : '';
    const writerMessage = models.songwriter === null ? 'Open Ollama to list its models.' : '';
    modelStatus.textContent = [musicMessage, writerMessage].filter(Boolean).join(' ') || 'Local models checked.';
  } catch {
    modelStatus.textContent = 'Could not check local models. Try again after setup finishes.';
  } finally { scanModels.disabled = false; }
});
for (const [type, select] of [['music', localMusic], ['songwriter', localSongwriter]]) {
  const button = get('save-' + type);
  button.addEventListener('click', async () => {
    if (select.selectedOptions[0]?.disabled) return;
    button.disabled = true;
    try {
      if (!await api.saveModel(type, select.value)) throw Error('Not available');
      modelStatus.textContent = type === 'music' ? 'Music model saved for new songs.' : 'Songwriter model saved. Songwriter on/off is unchanged.';
    } catch { modelStatus.textContent = 'Model not available. Find local models again or choose the default.'; }
    finally { button.disabled = false; }
  });
}

const settingsToggle = get('settings-toggle');
function showSettings(show) {
  get('home-view').hidden = show;
  get('settings-view').hidden = !show;
  settingsToggle.setAttribute('aria-expanded', String(show));
  (show ? get('settings-title') : settingsToggle).focus();
}
settingsToggle.addEventListener('click', () => showSettings(get('settings-view').hidden));
get('settings-back').addEventListener('click', () => showSettings(false));

function revealUpdate() {
  showSettings(true);
  updates.open = true;
  updates.scrollIntoView({ block: 'nearest' });
  api.updateRevealed?.();
}

function updateSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes >= 1000000000) return (bytes / 1000000000).toFixed(1) + ' GB';
  if (bytes >= 1000000) return (bytes / 1000000).toFixed(1) + ' MB';
  if (bytes >= 1000) return (bytes / 1000).toFixed(0) + ' KB';
  return bytes + ' B';
}

function renderDownloads(rows) {
  const list = get('download-list');
  const status = (Array.isArray(rows) ? rows : []).slice(0, 3).map(row => {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = row.label;
    const metric = document.createElement('span');
    const total = row.total !== null ? ' / ' + (row.estimated ? 'about ' : '') + updateSize(row.total) : '';
    const rate = row.rate !== null && row.phase === 'Downloading' ? ' · ' + updateSize(row.rate) + '/s' : '';
    const scope = row.scope === 'disk' ? ' on disk' : row.scope === 'file' ? ' · current file' : '';
    metric.textContent = row.bytes !== null ? updateSize(row.bytes) + total + rate + scope + (row.phase !== 'Downloading' ? ' · ' + row.phase : '') : row.phase + '…';
    item.append(label, metric);
    return item;
  });
  list.replaceChildren(...status);
  get('downloads').hidden = status.length === 0;
}
api.onDownloads?.(renderDownloads);

function renderUpdate(state) {
  updateState = state;
  const { phase, version, bytes, total, rate } = state;
  const message = {
    idle: 'No update check has run yet.',
    checking: 'Checking for updates…',
    current: 'Freequency is up to date.',
    unavailable: state.reason === 'no-compatible-app-update'
      ? 'Freequency ' + version + ' needs a newer runtime or has no compatible in-app update. Nothing was downloaded.'
      : 'Freequency ' + version + ' is available, but this build cannot verify it for in-app installation.',
    available: 'Freequency ' + version + ' · ' + updateSize(total) + '. Download and install it here? Freequency restarts when ready.',
    downloading: 'Downloading release ' + version + '…',
    verifying: 'Verifying the app update…',
    ready: state.busy ? 'Update verified. Finish any music generation or setup, then install and restart.' : 'Update verified and ready.',
    installing: 'Installing update. Freequency will reopen automatically.',
    'check-error': 'Could not check for updates. Please try again later.',
    'download-error': 'The update could not be downloaded or verified. Nothing was installed.',
    'install-error': 'The Windows update could not start. No update was installed.',
  }[phase] || '';
  if (get('update-message').textContent !== message) get('update-message').textContent = message;
  const transferring = phase === 'downloading' || phase === 'verifying';
  get('update-download').hidden = !transferring;
  if (transferring && Number.isFinite(total) && total > 0) {
    get('update-progress').max = total;
    get('update-progress').value = Math.max(0, Math.min(total, bytes || 0));
    get('update-transfer').textContent = updateSize(bytes || 0) + ' / ' + updateSize(total) +
      (phase === 'downloading' ? ' · ' + updateSize(rate || 0) + '/s' : '');
  }
  get('update-approve').hidden = phase !== 'available';
  get('update-install').hidden = phase !== 'ready';
  get('update-dismiss').hidden = !transferring && phase !== 'ready';
  get('update-dismiss').textContent = phase === 'ready' ? 'Discard downloaded update' : 'Cancel download';
  get('update-actions').hidden = !transferring && !['available', 'ready'].includes(phase);
  get('check-now').disabled = saving || !startup || transferring || ['checking', 'installing', 'ready'].includes(phase);
}

get('update-approve').addEventListener('click', () => api.approveUpdate?.(updateState.version));
get('update-install').addEventListener('click', () => api.installUpdate?.());
get('update-dismiss').addEventListener('click', () => api.dismissUpdate?.());
api.onUpdate?.(renderUpdate);
api.onShowUpdate?.(revealUpdate);
