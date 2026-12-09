'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { launchHandoff } = require('../launcher/update-handoff.cjs');

(async () => {
  const folder = await fs.mkdtemp(path.join(process.env.RUNNER_TEMP, 'fq-helper-probe-'));
  const parent = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true });
  const done = once(parent, 'exit');
  const installer = path.join(folder, 'Freequency-App-0.2.0-exp.26-electron35.7.5-x64.asar');
  const phases = path.join(folder, 'handoff-phases.txt');
  try {
    await once(parent, 'spawn');
    await fs.writeFile(installer, 'This is not an executable; hash verification must reject it.');
    await launchHandoff({ staged: { folder, installer, sha256: '0'.repeat(64) },
      installedApp: path.join(folder, 'Freequency.exe'), diagnosticPhases: true, pid: parent.pid });
    assert.equal(parent.exitCode, null, 'The fixture parent must still be running at acknowledgement.');
    parent.kill();
    await done;
    const until = Date.now() + 4000;
    let trace = '';
    while (Date.now() < until) {
      trace = await fs.readFile(phases, 'utf8').catch(() => '');
      if (trace.includes('failed:')) break;
      await new Promise(resolve => setTimeout(resolve, 75));
    }
    assert.match(trace, /parent-found[\s\S]*parent-exited[\s\S]*failed:/);
    assert.ok(!trace.includes('archive-verified'), 'The probe must not allow the placeholder file to be installed.');
  } finally {
    parent.kill();
    await done.catch(() => {});
    console.log('Update helper phases:', await fs.readFile(phases, 'utf8').catch(() => '(none)'));
    await fs.rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
