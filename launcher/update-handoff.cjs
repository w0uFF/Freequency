'use strict';

const path = require('node:path');
const { spawn } = require('node:child_process');
const { writeFile, readFile } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');

const handoffScript = String.raw`
$ErrorActionPreference = 'Stop'
function Set-UpdateStage([string]$stage) {
    if ($env:FQ_UPDATE_PHASES) { [IO.File]::AppendAllText($env:FQ_UPDATE_PHASES, $stage + [Environment]::NewLine) }
}
try {
    Set-UpdateStage 'started'
    $id = [int]$env:FQ_PARENT_PID
    $setup = $env:FQ_UPDATE_EXE
    $app = $env:FQ_APP_EXE
    $digest = $env:FQ_UPDATE_HASH
    if ($id -le 0 -or [IO.Path]::GetFileName($app) -ne 'Freequency.exe' -or
        [IO.Path]::GetFileName($setup) -notmatch '^Freequency-Setup-\d+\.\d+\.\d+-exp\.\d+-x64\.exe$' -or
        $digest -notmatch '^[a-f0-9]{64}$') { throw 'The verified update could not be handed off.' }
    Set-UpdateStage 'arguments-ok'
    $parent = Get-Process -Id $id
    $null = $parent.Handle
    [IO.File]::WriteAllText($env:FQ_UPDATE_ACK, $env:FQ_UPDATE_NONCE)
    Set-UpdateStage 'parent-found'
    if (-not $parent.WaitForExit(45000)) { throw 'Freequency did not close in time. No update was installed.' }
    Set-UpdateStage 'parent-exited'
    if ((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash -ne $digest) {
        throw 'The verified installer changed. No update was installed.'
    }
    $installDir = [IO.Path]::GetDirectoryName($app)
    $flags = '--updated /S /currentuser --force-run --freequency-install-dir="{0}"' -f $installDir
    Set-UpdateStage 'installer-verified'
    $result = Start-Process -FilePath $setup -ArgumentList $flags -Wait -PassThru
    if ($result.ExitCode -ne 0) { throw 'Freequency could not install this update.' }
    Set-UpdateStage 'installer-exited'
    Remove-Item -LiteralPath $setup, ($setup + '.provenance.json') -ErrorAction SilentlyContinue
} catch {
    Set-UpdateStage ('failed:' + $_.Exception.GetType().Name)
    if (-not $env:FQ_UPDATE_PHASES) {
        Add-Type -AssemblyName System.Windows.Forms
        [void][System.Windows.Forms.MessageBox]::Show($_.Exception.Message, 'Freequency update')
    }
    if ((Test-Path -LiteralPath $env:FQ_APP_EXE -PathType Leaf) -and
        !(Get-Process -Name Freequency -ErrorAction SilentlyContinue)) {
        Start-Process -FilePath $env:FQ_APP_EXE
    }
    exit 1
} finally {
    Remove-Item -LiteralPath $env:FQ_UPDATE_ACK -ErrorAction SilentlyContinue
}
`;

async function launchHandoff({ staged, installedApp, pid = process.pid, platform = process.platform,
  systemRoot = process.env.SystemRoot, spawnProcess = spawn, diagnosticPhases = false, signal = AbortSignal.timeout(6000),
  pause = () => new Promise(resolve => setTimeout(resolve, 75)) }) {
  if (platform !== 'win32' || !systemRoot || !path.win32.isAbsolute(systemRoot) ||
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
  const ps = path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const encoded = Buffer.from(handoffScript, 'utf16le').toString('base64');
  const child = spawnProcess(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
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
