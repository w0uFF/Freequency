'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLauncherUpdater } = require('../launcher/launcher-updater.cjs');

const offer = { version: '0.2.0-exp.27', total: 3457, supported: true, release: { privately: 'passed only to verifier' } };

function fixture(options = {}) {
  const calls = [];
  let busy = false;
  const updater = createLauncherUpdater({
    currentVersion: '0.2.0-exp.26', tempRoot: '/test-tmp', installedApp: 'Freequency.exe',
    announce: ({ phase }) => calls.push(phase),
    check: async version => { assert.equal(version, '0.2.0-exp.26'); return offer; },
    verify: async () => true,
    stage: async ({ release, onProgress }) => {
      assert.equal(release, offer.release);
      onProgress({ phase: 'downloading', bytes: 750, total: 3457, rate: 92 });
      onProgress({ phase: 'verifying', bytes: 3457, total: 3457, rate: 0 });
      calls.push('stage');
      return { folder: '', installer: '/test-tmp/verified.exe' };
    },
    tryBegin: () => !busy,
    releaseEngine: async () => calls.push('releaseEngine'),
    handoff: async ({ staged }) => { assert.equal(staged.installer, '/test-tmp/verified.exe'); calls.push('handoff'); },
    end: () => calls.push('end'),
    quit: () => calls.push('quit'),
    ...options,
  });
  return { updater, calls, setBusy: value => { busy = value; } };
}

test('showing and checking an update never downloads before approval of that exact offered version', async () => {
  const { updater, calls } = fixture();
  assert.equal((await updater.approve(offer.version)).phase, 'idle');
  assert.equal((await updater.find()).phase, 'available');
  assert.equal((await updater.approve('0.2.0-exp.99')).phase, 'available');
  assert.deepEqual(calls, ['checking', 'available']);
  assert.ok(!Object.hasOwn(updater.state(), 'release'));
  assert.equal((await updater.approve(offer.version)).phase, 'installing');
  assert.deepEqual(calls, ['checking', 'available', 'downloading', 'downloading', 'verifying', 'stage',
    'ready', 'installing', 'releaseEngine', 'handoff', 'quit']);
});

test('a verified update does not interrupt active generation; install waits for an idle app', async () => {
  const { updater, calls, setBusy } = fixture();
  await updater.find();
  setBusy(true);
  assert.equal((await updater.approve(offer.version)).busy, true);
  assert.ok(!calls.includes('handoff'));
  assert.ok(!calls.includes('releaseEngine'));
  assert.ok(!calls.includes('quit'));
  setBusy(false);
  await updater.install();
  assert.ok(calls.includes('quit'));
});

test('no verifier or no attestation leaves the launcher unable to download or run the update', async () => {
  for (const options of [{ verify: null }, { check: async () => ({ ...offer, supported: false }) }]) {
    const { updater, calls } = fixture(options);
    assert.equal((await updater.find()).phase, 'unavailable');
    await updater.approve(offer.version);
    assert.deepEqual(calls, ['checking', 'unavailable']);
  }
});

test('cancel drops a pending download, and failed handoff returns to normal use without quitting', async () => {
  const cancelled = fixture({ stage: ({ signal }) => new Promise((_res, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }) });
  await cancelled.updater.find();
  const downloading = cancelled.updater.approve(offer.version);
  await cancelled.updater.dismiss();
  assert.equal((await downloading).phase, 'available');
  assert.ok(!cancelled.calls.includes('quit'));

  const failed = fixture({ handoff: async () => { throw Error('Could not launch helper'); } });
  await failed.updater.find();
  assert.equal((await failed.updater.approve(offer.version)).phase, 'install-error');
  assert.ok(failed.calls.includes('end'));
  assert.ok(!failed.calls.includes('quit'));
});
