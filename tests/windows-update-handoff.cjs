'use strict';

const path = require('node:path');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { once } = require('node:events');
const { promisify } = require('node:util');
const { launchHandoff } = require('../launcher/update-handoff.cjs');
const { extractFile } = require('@electron/asar');

const exec = promisify(execFile);
const timer = ms => new Promise(resolve => setTimeout(resolve, ms));
const previousSetup = path.resolve(process.argv[2]);
const payload = path.resolve(process.argv[3]);
const installed = path.resolve(process.argv[4]);
const versionOf = file => path.basename(file).match(/^Freequency-Setup-(.+)-x64\.exe$/)[1];
const payloadVersion = file => path.basename(file).match(/^Freequency-App-(.+)-electron[0-9.]+-x64\.asar$/)[1];
const fileHash = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex');
const installedVersion = () => JSON.parse(extractFile(path.join(path.dirname(installed), 'resources', 'app.asar'), 'package.json')).version;
const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const processes = async terminate => {
  const matching = "Get-Process | Where-Object { $_.ProcessName -eq 'Freequency' -and $_.Path -eq $env:FQ_TEST_EXE }";
  const cmd = matching + (terminate ? ' | Stop-Process -Force' : ' | Select-Object -ExpandProperty Id');
  return (await exec(powershell, ['-NoProfile', '-NonInteractive', '-Command', cmd], {
    env: { ...process.env, FQ_TEST_EXE: installed },
    timeout: 5000,
  })).stdout.trim();
};

(async () => {
  const updateRoot = path.join(os.tmpdir(), 'Freequency-Updates');
  await fs.mkdir(updateRoot, { recursive: true });
  const folder = await fs.mkdtemp(path.join(updateRoot, 'fq-update-'));
  const parent = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true });
  const state = path.join(process.env.APPDATA, 'Freequency', 'ci-library-sentinel.txt');
  const song = path.join(path.dirname(state), 'ci-update-song.wav');
  const generated = Buffer.from('keep this fixture song across app upgrades');
  try {
    assert.equal(process.platform, 'win32');
    assert.equal(await processes(), '', 'The demo app is already open on this runner.');
    assert.notEqual(versionOf(previousSetup), payloadVersion(payload));
    assert.equal(installedVersion(), versionOf(previousSetup), 'Older package must start in the custom installation path.');
    await fs.writeFile(song, generated);
    assert.equal(await fs.readFile(state, 'utf8').then(text => text.trim()), 'preserve-on-reinstall');
    const executableHash = await fileHash(installed);
    const installer = path.join(folder, path.basename(payload));
    await fs.copyFile(payload, installer);
    const sha256 = await fileHash(installer);
    assert.equal(parent.exitCode, null, 'The fixture parent must still be running.');
    await launchHandoff({ staged: { folder, installer, sha256 }, installedApp: installed, pid: parent.pid, diagnosticPhases: true });
    assert.equal(await processes(), '', 'The update should wait for the owner process to exit.');
    await Promise.all([once(parent, 'exit'), Promise.resolve().then(() => parent.kill())]);
    const deadline = Date.now() + 100_000;
    while (Date.now() < deadline && !await processes()) await timer(1000);
    assert.ok(await processes(), 'The app must reopen from the existing custom installation path.');
    assert.equal(installedVersion(), payloadVersion(payload), 'The installed app must actually be the updated version.');
    assert.equal(await fileHash(installed), executableHash, 'The app archive update must leave the launcher executable in place.');
    while (Date.now() < deadline && !(await fs.readFile(path.join(folder, 'handoff-phases.txt'), 'utf8')).includes('new-version-ready')) await timer(1000);
    assert.match(await fs.readFile(path.join(folder, 'handoff-phases.txt'), 'utf8'), /new-version-ready/);
    assert.deepEqual(await fs.readFile(song), generated, 'Generated music must not change during an update.');
    assert.equal(await fs.readFile(state, 'utf8').then(text => text.trim()), 'preserve-on-reinstall');
    console.log('Verified Windows update handoff waited for exit, preserved the library and reopened from the same directory.');
  } finally {
    const phases = await fs.readFile(path.join(folder, 'handoff-phases.txt'), 'utf8').catch(() => '(helper never reached its first step)');
    console.log('Update helper phases:', phases.trim());
    parent.kill();
    await processes(true).catch(() => {});
    await fs.rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
