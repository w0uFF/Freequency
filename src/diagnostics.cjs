'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const codes = new Set([
  'setup_probe', 'setup_location', 'setup_reuse', 'setup_runtime', 'setup_dependencies',
  'setup_gpu', 'setup_models', 'setup_songwriter', 'setup_cancelled', 'app_start',
  'desktop_load', 'browser_open', 'setup_load', 'renderer_exit', 'renderer_error',
  'unhandled_rejection', 'update_check', 'generation_start', 'generation_submit',
  'generation_engine', 'generation_timeout', 'generation_audio', 'audio_conversion',
  'songwriter', 'draft_save', 'settings_save', 'library_action', 'export_failed', 'api_other',
]);
const reasons = new Set(['failed', 'cancelled', 'auth', 'network', 'engine_exit', 'engine_connection', 'disk_space', 'permission',
  'not_found', 'gpu_unavailable', 'timeout', 'busy']);
const limit = 60;
const maxFileSize = 16384;

function classify(error) {
  const name = error?.name;
  const code = error?.code;
  const message = typeof error?.message === 'string' ? error.message.slice(0, 1000) : '';
  if (code === 'ACE_PROCESS_EXIT') return 'engine_exit';
  if (code === 'ACE_LOCAL_CONNECTION') return 'engine_connection';
  if (name === 'AbortError') return 'cancelled';
  if (/^ACE-Step HTTP (401|403)\b/.test(message)) return 'auth';
  if (code === 'ENOSPC' || /^A fresh setup needs 50 GB\b/.test(message)) return 'disk_space';
  if (code === 'EACCES' || code === 'EPERM') return 'permission';
  if (code === 'ENOENT') return 'not_found';
  if (name === 'TimeoutError' || /\btimed out\b/i.test(message)) return 'timeout';
  if (/^(Automatic setup needs an NVIDIA GPU|CUDA unavailable)/.test(message)) return 'gpu_unavailable';
  if (['ENOTFOUND','ECONNREFUSED','ECONNRESET','EAI_AGAIN'].includes(code) || message === 'fetch failed') return 'network';
  if (/^Port \d+ is|^Close the ACE-Step |^External ACE-Step /.test(message)) return 'busy';
  return 'failed';
}

function safeRow(row) {
  if (!row || !codes.has(row.event) || !reasons.has(row.reason) ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/.test(row.utc)) return null;
  const rerun = typeof row.attempt === 'string' && /^[a-f0-9]{12}$/.test(row.attempt) ? { attempt: row.attempt } : {};
  return { utc: row.utc, event: row.event, reason: row.reason, ...rerun };
}

function createDiagnostics(dir) {
  const file = path.join(dir, 'diagnostics-local.jsonl');
  let rows = [];
  try {
    const stat = fs.lstatSync(file);
    if (stat.isFile() && stat.size <= maxFileSize) {
      rows = fs.readFileSync(file, 'utf8').trim().split('\n').flatMap(line => {
        try { const row = safeRow(JSON.parse(line)); return row ? [row] : []; }
        catch { return []; }
      }).slice(-limit);
    }
  } catch {}
  return {
    newAttempt: () => randomBytes(6).toString('hex'),
    add(event, error, attempt) {
      if (!codes.has(event)) return;
      const utc = new Date().toISOString().slice(0, 16) + 'Z';
      const reason = event === 'setup_cancelled' ? 'cancelled' : classify(error);
      if (rows.some(row => row.utc === utc && row.event === event && row.reason === reason && row.attempt === attempt)) return;
      rows = [...rows, safeRow({ utc, event, reason, attempt })].slice(-limit);
      const temporary = file + '.' + randomBytes(6).toString('hex') + '.tmp';
      try {
        fs.writeFileSync(temporary, rows.map(row => JSON.stringify(row)).join('\n') + '\n', { flag: 'wx', mode: 0o600 });
        fs.renameSync(temporary, file);
      } catch {
        try { fs.unlinkSync(temporary); } catch {}
      }
    },
    report(count = limit) {
      return JSON.stringify({ format: 1, version: require('../package.json').version,
        os: process.platform, arch: process.arch, events: rows.slice(-Math.max(1, Math.min(count, limit))) }, null, 2);
    },
  };
}

module.exports = { createDiagnostics };
