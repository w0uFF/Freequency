'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const root = require('node:os').tmpdir();
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createProvenanceVerifier, stageUpdate, updateCandidate } = require('../launcher/update-stage.cjs');

const version = '0.2.0-exp.23';
const previous = '0.2.0-exp.22';
const commit = '0123456789ab' + '0'.repeat(28);
const electronVersion = '42.3.2';
const name = `Freequency-App-${version}-electron${electronVersion}-x64.asar`;
const bytes = Buffer.from('fake app archive');
const provenance = Buffer.from('fake bundle');
const tag = 'dev-v' + version + '-' + commit.slice(0, 12);
const asset = (filename, body) => ({
  name: filename, size: body.length, state: 'uploaded', digest: 'sha256:' + createHash('sha256').update(body).digest('hex'),
  browser_download_url: 'https://github.com/w0uFF/Freequency/releases/download/' + tag + '/' + filename,
});
const release = () => ({
  tag_name: tag, target_commitish: commit, draft: false, prerelease: true,
  assets: [asset(name, bytes), asset(name + '.provenance.json', provenance)],
});
const fixture = async t => {
  const tempRoot = await fs.mkdtemp(path.join(root, 'fq-stage-test-'));
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }));
  return tempRoot;
};

test('eligible updates are newer, have fixed assets and source commit, and stay on the preview channel', () => {
  assert.ok(updateCandidate(release(), previous, electronVersion));
  assert.equal(updateCandidate(release(), version, electronVersion), null);
  assert.equal(updateCandidate(release(), '0.2.0', electronVersion), null);
  assert.equal(updateCandidate({ ...release(), target_commitish: 'main' }, previous, electronVersion), null);
  assert.equal(updateCandidate({ ...release(), draft: true }, previous, electronVersion), null);
  const missing = release(); missing.assets.pop();
  assert.equal(updateCandidate(missing, previous, electronVersion), null);
});

test('requires a payload for the exact Electron version and never falls back to Setup.exe', async () => {
  assert.equal(updateCandidate(release(), previous, '42.3.1'), null);
  const setup = `Freequency-Setup-${version}-x64.exe`;
  const setupOnly = { ...release(), assets: [asset(setup, bytes), asset(setup + '.provenance.json', provenance)] };
  assert.equal(updateCandidate(setupOnly, previous, electronVersion), null);
  await assert.rejects(stageUpdate({ release: setupOnly, installedVersion: previous, electronVersion,
    fetcher: async () => assert.fail('Setup.exe must never be fetched') }));
});

test('stages and verifies bytes but does not execute the archive', async t => {
  const tempRoot = await fixture(t);
  const fetcher = async url => new Response(url.endsWith('.json') ? provenance : bytes);
  let called = 0;
  const progress = [];
  const r = await stageUpdate({ tempRoot, release: release(), installedVersion: previous, electronVersion, fetcher, onProgress: item => progress.push(item), async verify(details) {
    ++called;
    assert.equal(details.sourceDigest, commit);
    assert.deepEqual(await fs.readFile(details.installer), bytes);
    return true;
  }});
  assert.equal(called, 1);
  assert.equal(r.version, version);
  assert.equal(r.kind, 'app');
  assert.equal(path.basename(r.installer), name);
  assert.deepEqual(progress[0], { phase: 'downloading', bytes: 0, total: bytes.length, rate: 0 });
  assert.equal(progress[1].bytes, bytes.length);
  assert.ok(progress[1].rate >= 0);
  assert.deepEqual(progress.at(-1), { phase: 'verifying', bytes: bytes.length, total: bytes.length, rate: 0 });
});

test('rejects hostile redirects, changed bytes, and unverifiable provenance, removing partial staging', async t => {
  const tempRoot = await fixture(t);
  const args = { tempRoot, release: release(), installedVersion: previous, electronVersion };
  await assert.rejects(stageUpdate({ ...args, verify: async () => true,
    fetcher: async () => Response.redirect('https://unrelated.invalid/download.exe') }), /host/);
  await assert.rejects(stageUpdate({ ...args, verify: async () => true,
    fetcher: async () => new Response('bad data') }), /checksum or size/);
  await assert.rejects(stageUpdate({ ...args, verify: async () => false,
    fetcher: async url => new Response(url.endsWith('.json') ? provenance : bytes) }), /provenance/);
  assert.deepEqual(await fs.readdir(tempRoot), []);
});

test('verification is bound to the workflow, source and signed archive filename', async t => {
  const tempRoot = await fixture(t);
  let subject = 'wrong.exe';
  const sha256 = 'a'.repeat(64);
  let signedDigest = sha256;
  const verify = createProvenanceVerifier({ executable: path.join(tempRoot, 'gh.exe'), trustedRoot: path.join(tempRoot, 'trusted-root.json'),
    async run(exe, args) {
      assert.equal(path.basename(exe), 'gh.exe');
      assert.ok(args.includes('w0uFF/Freequency/.github/workflows/build.yml'));
      assert.ok(args.includes('refs/heads/freequency-windows-preview'));
      assert.ok(args.includes('--deny-self-hosted-runners'));
      assert.ok(args.includes(commit));
      return { stdout: JSON.stringify([{ verificationResult: { statement: { subject: [{ name: subject, digest: { sha256: signedDigest } }] } } }]) };
    },
  });
  const params = { installer: path.join(tempRoot, name), bundle: path.join(tempRoot, 'bundle.json'),
    sourceRef: 'refs/heads/freequency-windows-preview', sourceDigest: commit, sha256 };
  assert.equal(await verify(params), false);
  subject = 'dist/' + name;
  assert.equal(await verify(params), true);
  signedDigest = 'b'.repeat(64);
  assert.equal(await verify(params), false);
});
