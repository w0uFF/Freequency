'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const { checkUpdates } = require('./updates.cjs');
const { createProvenanceVerifier, stageUpdate } = require('./update-stage.cjs');
const { launchHandoff } = require('./update-handoff.cjs');

function updaterVerifier(resourcesPath) {
  if (!resourcesPath) return null;
  const dir = path.join(resourcesPath, 'update-verifier');
  const executable = path.join(dir, 'gh.exe');
  const trustedRoot = path.join(dir, 'trusted-root.jsonl');
  return existsSync(executable) && existsSync(trustedRoot) ? createProvenanceVerifier({ executable, trustedRoot }) : null;
}

function createLauncherUpdater({ currentVersion, tempRoot, installedApp, verify, announce, tryBegin, end, releaseEngine, quit,
  electronVersion = process.versions.electron, check = checkUpdates, stage = stageUpdate, handoff = launchHandoff }) {
  let phase = 'idle', match, work, cancel, checkPromise;
  let latest = { phase };
  function signal(next, changes = {}) {
    phase = next;
    latest = { phase, version: match?.version || null, total: match?.total || null, ...changes };
    announce(latest);
  }

  async function find() {
    if (checkPromise) return checkPromise;
    if (['downloading', 'verifying', 'ready', 'installing'].includes(phase)) return latest;
    checkPromise = (async () => {
      match = null;
      signal('checking');
      try {
        match = await Promise.resolve().then(() => check(currentVersion, undefined, electronVersion));
        if (!match) signal('current');
        else if (!match.supported || !verify) signal('unavailable', { reason: match.reason || 'missing-verifier' });
        else signal('available');
      } catch {
        signal('check-error');
      } finally { checkPromise = null; }
      return latest;
    })();
    return checkPromise;
  }

  async function approve(version) {
    if (phase !== 'available' || !match?.supported || !verify || version !== match.version) return latest;
    cancel = new AbortController();
    signal('downloading', { bytes: 0, rate: 0 });
    try {
      work = await stage({ release: match.release, installedVersion: currentVersion, electronVersion, tempRoot, verify, signal: cancel.signal,
        onProgress: ({ phase: next, bytes, total, rate }) => signal(next, { bytes, total, rate }) });
    } catch {
      signal(cancel.signal.aborted ? 'available' : 'download-error');
      return latest;
    } finally { cancel = null; }
    signal('ready');
    return await install();
  }

  async function install() {
    if (phase !== 'ready' || !work) return latest;
    if (!tryBegin()) {
      signal('ready', { busy: true });
      return latest;
    }
    signal('installing');
    try {
      await releaseEngine();
      await handoff({ staged: work, installedApp });
      quit();
    } catch {
      end();
      await discardWork();
      signal('install-error');
    }
    return latest;
  }

  async function discardWork() {
    if (!work) return;
    const directory = work.folder;
    work = null;
    await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
  }

  async function dismiss() {
    if (phase === 'downloading' || phase === 'verifying') cancel?.abort();
    else if (phase === 'ready') {
      signal('available');
      await discardWork();
    }
    return latest;
  }

  return { find, approve, install, dismiss, state: () => latest,
    isWorking: () => ['downloading', 'verifying', 'installing'].includes(phase) };
}

module.exports = { createLauncherUpdater, updaterVerifier };
