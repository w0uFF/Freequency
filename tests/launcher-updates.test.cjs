'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkUpdates, selectUpdate } = require('../launcher/updates.cjs');

const release = (version, { tag = 'dev-v' + version + '-abcdef123456', ...overrides } = {}) => {
  const name = 'Freequency-Setup-' + version + '-x64.exe';
  return { tag_name: tag, draft: false, prerelease: version.includes('-exp.'), published_at: '2026-12-09T12:00:00Z',
    assets: [{ name, state: 'uploaded', size: 85_000_000,
      browser_download_url: 'https://github.com/w0uFF/Freequency/releases/download/' + tag + '/' + name }],
    ...overrides };
};

test('a development install only finds newer builds on its own channel', () => {
  const list = [release('1.0.0', { tag: 'v1.0.0' }), release('0.2.0-exp.9'), release('0.2.0-exp.20'), release('0.2.0-exp.100')];
  assert.equal(selectUpdate(list, '0.2.0-exp.20').version, '0.2.0-exp.100');
  assert.equal(selectUpdate(list, '0.2.0').version, '1.0.0');
  assert.equal(selectUpdate(list, '0.2.0-exp.100'), null);
  assert.equal(selectUpdate(list, '1.0.0'), null);
});

test('rejects drafts, missing installers, foreign URLs, and malformed tags', () => {
  const foreign = release('0.2.0-exp.30');
  foreign.assets[0].browser_download_url = 'https://example.com/launcher.exe';
  assert.equal(selectUpdate([
    foreign, release('0.2.0-exp.31', { draft: true }), release('0.2.0-exp.32', { assets: [] }),
    release('0.2.0-exp.33', { tag: 'other-product-v0.2.0-exp.33' }),
  ], '0.2.0-exp.20'), null);
});

test('query uses the official GitHub feed and does not follow redirects', async () => {
  const result = await checkUpdates('0.2.0-exp.19', async (url, opts) => {
    assert.equal(url, 'https://api.github.com/repos/w0uFF/Freequency/releases?per_page=50');
    assert.equal(opts.redirect, 'error');
    return { ok: true, json: async () => [release('0.2.0-exp.20')] };
  });
  assert.equal(result.version, '0.2.0-exp.20');
  assert.equal(result.supported, false);
  assert.equal(result.release, null);
  await assert.rejects(checkUpdates('0.2.0-exp.20', async () => ({ ok: false, status: 403 })), /HTTP 403/);
});

test('discovery offers only the exact attested app archive and never requests assets', async () => {
  const version = '0.2.0-exp.20';
  const electronVersion = '42.3.2';
  const next = release(version, { target_commitish: 'abcdef123456' + '0'.repeat(28) });
  const name = `Freequency-App-${version}-electron${electronVersion}-x64.asar`;
  const addAsset = (assetName, size) => next.assets.push({ name: assetName, state: 'uploaded', size,
    digest: 'sha256:' + '0'.repeat(64),
    browser_download_url: `https://github.com/w0uFF/Freequency/releases/download/${next.tag_name}/${assetName}` });
  addAsset(name, 25_000);
  addAsset(name + '.provenance.json', 1000);
  let requests = 0;
  const found = await checkUpdates('0.2.0-exp.19', async url => {
    ++requests;
    assert.ok(url.startsWith('https://api.github.com/'));
    return { ok: true, json: async () => [next] };
  }, electronVersion);
  assert.equal(requests, 1);
  assert.equal(found.supported, true);
  assert.equal(found.total, 25_000);
  const mismatch = selectUpdate([next], '0.2.0-exp.19', '42.3.1');
  assert.equal(mismatch.supported, false);
  assert.equal(mismatch.reason, 'no-compatible-app-update');
  assert.equal(mismatch.release, null);
  next.assets.pop();
  assert.equal(selectUpdate([next], '0.2.0-exp.19', electronVersion).supported, false);
});
