'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { nativeIntent, provisionNative } = require('../launcher/native-setup.cjs');

async function fixture(t) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'fq-native-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const dir = path.join(temp, 'ns112a.tmp');
  await fs.mkdir(dir);
  const target = path.join(dir, 'freequency-install-status.txt');
  const args = ['--freequency-native-setup', '--fq-status=' + target, '--fq-interface=web', '--fq-backend=cpu', '--fq-writer=yes'];
  return { temp, dir, target, args, userData: path.join(temp, 'data') };
}

test('installer accepts only fixed flags and its own temporary status path', async t => {
  const f = await fixture(t);
  assert.equal(nativeIntent([], f.temp), null);
  assert.deepEqual(nativeIntent(f.args, f.temp), { target: f.target, tempRoot: f.temp, mode: 'web', choice: 'cpu', writer: true });
  assert.throws(() => nativeIntent(f.args.map(x => x.startsWith('--fq-status') ? '--fq-status=' + path.join(f.temp, 'other', 'freequency-install-status.txt') : x), f.temp), /workspace/);
  assert.throws(() => nativeIntent(f.args.map(x => x === '--fq-backend=cpu' ? '--fq-backend=unknown' : x), f.temp), /Invalid/);
});

test('native setup passes choices directly to shared provisioning and preserves the library', async t => {
  const f = await fixture(t);
  await fs.mkdir(f.userData);
  const library = path.join(f.userData, 'saved-song.wav');
  await fs.writeFile(library, 'original song');
  const status = await provisionNative({ ...f, intent: nativeIntent(f.args, f.temp),
    inspect: async () => ({ backend: 'cuda', availableBackends: ['cuda', 'cpu'] }), legacyPath: async () => null,
    provision: async data => {
      assert.equal(data.backend, 'cpu');
      assert.deepEqual(data.songwriterOptions, { songwriterEnabled: true });
      data.progress('Downloading music models', 'Working', false, { bytes: 500000000 });
      data.store.state.settings.enginePath = '/fixture';
    },
  });
  assert.equal(status, 0);
  assert.match(await fs.readFile(f.target, 'utf8'), /^DONE\r\n/);
  assert.equal(await fs.readFile(library, 'utf8'), 'original song');
  assert.equal(JSON.parse(await fs.readFile(path.join(f.userData, 'state.json'), 'utf8')).settings.interface, 'web');
});

test('Cancel in the installer cancels provisioning without marking setup complete', async t => {
  const f = await fixture(t);
  const status = await provisionNative({ ...f, intent: nativeIntent(f.args, f.temp),
    inspect: async () => ({ backend: 'cpu', availableBackends: ['cpu'] }), legacyPath: async () => null,
    provision: async ({ signal }) => {
      await fs.writeFile(path.join(f.dir, 'freequency-cancel.flag'), '');
      await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    },
  });
  assert.equal(status, 1);
  assert.match(await fs.readFile(f.target, 'utf8'), /^FAILED\r\nMusic tools setup cancelled/);
  await assert.rejects(fs.stat(path.join(f.userData, 'setup-complete-v1')), /ENOENT/);
});


test('a similarly named folder outside the canonical temp parent is rejected', async t => {
  const f = await fixture(t);
  const wrongParent = path.join(f.temp, 'wrong');
  await fs.mkdir(wrongParent);
  const relocated = path.join(wrongParent, 'ns223b.tmp');
  await fs.mkdir(relocated);
  await assert.rejects(provisionNative({ intent: {
    ...nativeIntent(f.args, f.temp), target: path.join(relocated, 'freequency-install-status.txt'),
  }, userData:f.userData }), /workspace/);
});
