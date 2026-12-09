'use strict';

const path = require('node:path');
const { spawn } = require('node:child_process');
const { writeFile, readFile } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');

async function launchHandoff({ staged, installedApp, pid = process.pid, platform = process.platform,
  helper = path.join(process.resourcesPath || path.join(__dirname, '..', 'build'), 'update-verifier', 'Freequency.Update.exe'),
  spawnProcess = spawn, diagnosticPhases = false, signal = AbortSignal.timeout(6000),
  pause = () => new Promise(resolve => setTimeout(resolve, 75)) }) {
  if (platform !== 'win32' || !path.win32.isAbsolute(helper) ||
      !path.win32.isAbsolute(installedApp) || path.win32.basename(installedApp).toLowerCase() !== 'freequency.exe' ||
      !Number.isSafeInteger(pid) || pid < 1 || !/^[a-f0-9]{64}$/.test(staged?.sha256 || '') ||
      !staged?.folder || path.dirname(staged.installer || '') !== staged.folder) {
    throw Error('The verified update could not be handed off.');
  }
  signal.throwIfAborted();
  const ack = path.join(staged.folder, 'handoff.ack');
  const nonce = randomUUID();
  const phases = diagnosticPhases ? path.join(staged.folder, 'handoff-phases.txt') : '';
  await writeFile(ack, '', { flag: 'wx' });
  const child = spawnProcess(helper, [], {
    windowsHide: true, detached: true, stdio: 'ignore',
    env: { ...process.env, FQ_PARENT_PID: String(pid), FQ_UPDATE_EXE: staged.installer,
      FQ_APP_EXE: installedApp, FQ_UPDATE_HASH: staged.sha256, FQ_UPDATE_ACK: ack, FQ_UPDATE_NONCE: nonce, FQ_UPDATE_PHASES: phases },
  });
  let error;
  child.once('error', value => { error = value; });
  try {
    for (;;) {
      signal.throwIfAborted();
      if (error || child.exitCode != null || child.signalCode != null) throw error || Error('Could not start the Windows update helper (exit ' + (child.exitCode ?? 'unknown') + ').');
      if (await readFile(ack, 'utf8') === nonce) {
        child.unref();
        return;
      }
      await pause();
    }
  } catch (error) {
    child.kill();
    throw error;
  }
}

module.exports = { launchHandoff };
