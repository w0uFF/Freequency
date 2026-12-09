'use strict';

const descriptions = Object.freeze({
  'Preparing the runtime': 'Python and runtime',
  'Downloading ACE-Step': 'ACE-Step',
  'Installing Python and dependencies': 'Python and dependencies',
  'Downloading music models': 'ACE-Step models',
  'Installing Ollama': 'Ollama',
  'Downloading the Songwriter model': 'AI Songwriter model',
});

function transfer(label, phase, metrics = {}) {
  const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
  const bytes = count(metrics?.bytes);
  const known = bytes !== null && count(metrics?.total) > 0 && metrics.total >= bytes;
  const estimated = !known && bytes !== null && count(metrics?.estimatedTotal) > bytes;
  return { label, phase, bytes, total: known ? metrics.total : estimated ? metrics.estimatedTotal : null,
    estimated, rate: Number.isFinite(metrics?.rate) && metrics.rate >= 0 ? Math.round(metrics.rate) : null,
    scope: metrics?.scope === 'disk' ? 'disk' : metrics?.scope === 'file' ? 'file' : null };
}

function setupDownload(title, failed, metrics) {
  return !failed && Object.hasOwn(descriptions, title) ? transfer(descriptions[title],
    title.startsWith('Installing') && !metrics ? 'Installing' : 'Downloading', metrics) : null;
}

function writerDownload(stage, metrics) {
  return stage === 'Downloading Songwriter model' ? transfer('AI Songwriter model', 'Downloading', metrics) : null;
}

function updateDownload(state) {
  const phase = { downloading: 'Downloading', verifying: 'Verifying', installing: 'Installing' }[state?.phase];
  return phase ? transfer('Freequency update', phase, state) : null;
}

module.exports={setupDownload,writerDownload,updateDownload};
