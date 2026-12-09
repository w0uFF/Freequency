'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { claimManagedEngine, cleanupOwnedFiles, inspectInstallFolder } = require('../launcher/uninstall-cleanup.cjs');

const write = async (target, data = 'sentinel') => {
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, data);
};
const missing = async target => assert.rejects(fs.stat(target), { code: 'ENOENT' });

async function fixture(t) {
  const temp = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'fq-uninstall-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const userData = path.join(temp, 'Freequency');
  await fs.mkdir(userData);
  return { temp, userData, normal: path.join(userData, 'engine', 'ace-step-v0.1.8'),
    custom: path.join(temp, 'Music Drive', 'Freequency Music Tools', 'ace-step-v0.1.8') };
}

test('removes proven default and custom installs, keeps music, metadata, setup and external tools', async t => {
  const { temp, userData, normal, custom } = await fixture(t);
  for (const root of [normal, custom]) {
    assert.equal(await claimManagedEngine({ userData, root }), true);
    assert.equal(await claimManagedEngine({ userData, root }), true);
    await write(path.join(root, 'ACE-Step-1.5-main', 'checkpoints', 'main.safetensors'));
    await write(path.join(root, 'ready-' + 'a'.repeat(40) + '-cpu'));
  }
  const state = path.join(userData, 'state.json');
  const external = path.join(temp, 'Existing ACE', 'Freequency Music Tools', 'ace-step-v0.1.8', 'ACE-Step-1.5-main', 'weights');
  await write(state, JSON.stringify({ jobs: [{ id: 'my-song', filename: 'my-song.wav' }],
    settings: { enginePath: path.dirname(path.dirname(external)) } }));
  const protectedPaths = [
    path.join(userData, 'my-song.wav'), path.join(userData, 'Freequency-Setup-0.2.0-exp.23-x64.exe'),
    path.join(temp, 'Downloads', 'Setup.exe'), external, path.join(temp, '.ollama', 'models', 'user-model'),
    path.join(temp, 'Music Drive', 'notes.txt'),
  ];
  for (const p of protectedPaths) await write(p);
  for (const name of ['Cache/data', 'GPUCache/data', 'diagnostics-local.jsonl', 'engine.log', 'setup-complete-v1']) {
    await write(path.join(userData, name));
  }
  const result = await cleanupOwnedFiles({ userData });
  assert.equal(result.engineRoots, 2);
  assert.equal(result.retained, true); // The active externally installed engine remains intact.
  for (const p of [...protectedPaths, state]) assert.ok((await fs.stat(p)).isFile());
  for (const p of [normal, custom, path.join(userData, 'Cache'), path.join(userData, 'engine.log'),
    path.join(userData, 'owned-music-tools-v1.json')]) await missing(p);
});

test('refuses to claim a legacy runtime or ownership through a symlink ancestor', async t => {
  const { temp, userData, normal, custom } = await fixture(t);
  const oldWeight = path.join(normal, 'ACE-Step-1.5-main', 'weights');
  await write(oldWeight);
  assert.equal(await claimManagedEngine({ userData, root: normal }), false);
  const outside = path.join(temp, 'outside');
  await fs.mkdir(outside);
  await fs.symlink(outside, path.dirname(path.dirname(custom)), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(await claimManagedEngine({ userData, root: custom }), false);
  assert.deepEqual(await fs.readdir(outside), []);
  const result = await cleanupOwnedFiles({ userData });
  assert.equal(result.engineRoots, 0);
  assert.equal(result.retained, true);
  assert.equal(await fs.readFile(oldWeight, 'utf8'), 'sentinel');
});

test('keeps links, song files, setup copies, and unknown root entries inside a claimed runtime', async t => {
  const { temp, userData, normal } = await fixture(t);
  assert.equal(await claimManagedEngine({ userData, root: normal }), true);
  const unrelated = path.join(temp, 'shared');
  const privateDir = path.join(normal, 'ACE-Step-1.5-main');
  const song = path.join(privateDir, 'keep.opus');
  const setup = path.join(privateDir, 'Setup.exe');
  await write(path.join(unrelated, 'dont-touch'));
  await write(song);
  await write(setup);
  const unknown = path.join(normal, 'personal.txt');
  await write(unknown);
  await fs.symlink(unrelated, path.join(privateDir, 'redirect'), process.platform === 'win32' ? 'junction' : 'dir');
  await write(path.join(privateDir, 'managed.bin'));
  const result = await cleanupOwnedFiles({ userData });
  assert.equal(result.retained, true);
  for (const p of [song, setup, unknown, path.join(unrelated, 'dont-touch')]) {
    assert.equal(await fs.readFile(p, 'utf8'), 'sentinel');
  }
  assert.ok((await fs.lstat(path.join(privateDir, 'redirect'))).isSymbolicLink());
  await missing(path.join(privateDir, 'managed.bin'));
});

test('legacy cleanup requires both exact state association and runtime provenance, preserves shared weights', async t => {
  const { userData, custom } = await fixture(t);
  const app = path.join(custom, 'ACE-Step-1.5-main');
  const env = path.join(app, 'venv_cpu');
  const weights = path.join(app, 'checkpoints', 'main.safetensors');
  const revision = 'dce621408bee8c31b4fcf4811682eb9359e1bc94';
  const state = path.join(userData, 'state.json');
  const destination = path.dirname(path.dirname(custom));
  const setupComplete = path.join(userData, 'setup-complete-v1');
  await write(path.join(env, 'Scripts', 'python.exe'));
  await write(path.join(env, '.freequency-runtime'), 'Freequency managed ACE-Step runtime v1');
  await write(weights);
  await write(path.join(custom, 'ready-' + revision + '-cpu'), '\n');
  await write(setupComplete, '\n');
  await write(state, JSON.stringify({ launcher: { engineDestination: destination }, settings: { enginePath: custom } }));
  assert.equal((await cleanupOwnedFiles({ userData })).legacyRuntimes, 0);
  assert.ok((await fs.stat(env)).isDirectory());

  await write(setupComplete, '\n');
  await write(state, JSON.stringify({ launcher: { engineDestination: destination }, settings: { enginePath: custom, engineRuntime: 'cpu' } }));
  const result = await cleanupOwnedFiles({ userData });
  assert.equal(result.legacyRuntimes, 1);
  assert.equal(result.retained, true);
  await missing(env);
  assert.equal(await fs.readFile(weights, 'utf8'), 'sentinel');
});

test('native uninstall preflight rejects installer copies, audio, and links in the installed app directory', async t => {
  const { temp } = await fixture(t);
  const installed = path.join(temp, 'Programs', 'Freequency');
  const exe = path.join(installed, 'Freequency.exe');
  await write(exe);
  await write(path.join(installed, 'Uninstall Freequency.exe'));
  await write(path.join(installed, 'resources', 'app.asar'));
  assert.equal(await inspectInstallFolder({ installedExecutable: exe }), 'clear');
  const setup = path.join(installed, 'Setup.exe');
  await write(setup);
  assert.equal(await inspectInstallFolder({ installedExecutable: exe }), 'protected_files');
  await fs.unlink(setup);
  const song = path.join(installed, 'resources', 'song.mp3');
  await write(song);
  assert.equal(await inspectInstallFolder({ installedExecutable: exe }), 'protected_files');
  await fs.unlink(song);
  await fs.symlink(path.join(temp, 'Freequency'), path.join(installed, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(await inspectInstallFolder({ installedExecutable: exe }), 'special_files');
});
