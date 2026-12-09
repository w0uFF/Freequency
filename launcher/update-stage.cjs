'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const { createHash } = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const repo = 'w0uFF/Freequency';
const workflow = repo + '/.github/workflows/build.yml';
const previewRef = 'refs/heads/freequency-windows-preview';
const releaseBase = 'https://github.com/' + repo + '/releases/download/';
const releaseHosts = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const versionPattern = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})-exp\.(0|[1-9]\d{0,5})$/;

function updateCandidate(release, installedVersion, electronVersion = process.versions.electron) {
  if (typeof electronVersion !== 'string' || !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(electronVersion)) return null;
  const match = /^dev-v([\w.-]+)-([a-f0-9]{12})$/.exec(release?.tag_name || '');
  const installed = versionPattern.exec(installedVersion)?.slice(1).map(Number);
  const proposed = match && versionPattern.exec(match[1])?.slice(1).map(Number);
  if (!match || !installed || !proposed || release.draft !== false || release.prerelease !== true) return null;
  const changedAt = proposed.findIndex((value, i) => value !== installed[i]);
  if (changedAt < 0 || proposed[changedAt] < installed[changedAt]) return null;
  const [, version, shortSha] = match;
  const sourceDigest = release.target_commitish;
  if (!/^[a-f0-9]{40}$/.test(sourceDigest || '') || !sourceDigest.startsWith(shortSha)) return null;
  const name = `Freequency-App-${version}-electron${electronVersion}-x64.asar`;
  if (!Array.isArray(release.assets)) return null;
  const assets = release.assets;
  const bind = (file, max) => {
    const url = releaseBase + release.tag_name + '/' + file;
    const asset = assets.find(item => item?.name === file && item.state === 'uploaded' && item.browser_download_url === url);
    return asset && Number.isSafeInteger(asset.size) && asset.size > 0 && asset.size <= max &&
      typeof asset.digest === 'string' && /^sha256:[a-f0-9]{64}$/.test(asset.digest)
      ? { name: file, url, size: asset.size, sha256: asset.digest.slice(7) } : null;
  };
  const installer = bind(name, 512 * 1024 * 1024);
  const bundle = bind(name + '.provenance.json', 1024 * 1024);
  if (!installer || !bundle) return null;
  return { kind: 'app', version, sourceDigest, sourceRef: previewRef, installer, bundle };
}

async function download(asset, dest, fetcher, signal, onProgress) {
  let target = asset.url;
  const first = new URL(target);
  if (first.origin !== 'https://github.com' || !target.startsWith(releaseBase)) throw Error('Unexpected release asset URL.');
  for (let redirects = 0; redirects < 4; ++redirects) {
    const response = await fetcher(target, { redirect: 'manual', signal });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) throw Error('Release redirect is missing a destination.');
      const next = new URL(location, target);
      if (next.protocol !== 'https:' || next.port || next.username || next.password || !releaseHosts.has(next.hostname)) {
        throw Error('Unexpected release download host.');
      }
      target = next.href;
      continue;
    }
    if (!response.ok || response.status !== 200 || !response.body) throw Error('Could not download update asset.');
    const hash = createHash('sha256');
    let bytes = 0, lastBytes = 0;
    let lastAt = performance.now();
    const progress = (done = false) => {
      const now = performance.now();
      if (done || now - lastAt >= 250) {
        const rate = Math.round((bytes - lastBytes) * 1000 / Math.max(1, now - lastAt));
        onProgress?.({ bytes, total: asset.size, rate });
        lastAt = now;
        lastBytes = bytes;
      }
    };
    onProgress?.({ bytes: 0, total: asset.size, rate: 0 });
    const measure = new Transform({
      transform(chunk, _encoding, done) {
        bytes += chunk.length;
        if (bytes > asset.size) return done(Error('Update asset exceeded its declared size.'));
        hash.update(chunk);
        progress();
        done(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body), measure, createWriteStream(dest, { flags: 'wx' }), { signal });
    if (bytes !== asset.size || hash.digest('hex') !== asset.sha256) throw Error('Update asset checksum or size did not match.');
    progress(true);
    return;
  }
  throw Error('Too many update redirects.');
}

async function stageUpdate({ release, installedVersion, electronVersion, tempRoot, verify, fetcher = fetch, signal, onProgress }) {
  const candidate = updateCandidate(release, installedVersion, electronVersion);
  if (!candidate) throw Error('This release cannot be installed automatically.');
  if (typeof verify !== 'function') throw Error('A trusted update verifier is required.');
  const deadline = AbortSignal.timeout(15 * 60_000);
  signal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  signal.throwIfAborted();
  await fs.mkdir(tempRoot, { recursive: true });
  const work = await fs.mkdtemp(path.join(tempRoot, 'fq-update-'));
  const installer = path.join(work, candidate.installer.name);
  const bundle = path.join(work, candidate.bundle.name);
  try {
    await download(candidate.bundle, bundle, fetcher, signal);
    await download(candidate.installer, installer, fetcher, signal, values => onProgress?.({ phase: 'downloading', ...values }));
    onProgress?.({ phase: 'verifying', bytes: candidate.installer.size, total: candidate.installer.size, rate: 0 });
    if (!await verify({ installer, bundle, sourceDigest: candidate.sourceDigest, sourceRef: candidate.sourceRef, sha256: candidate.installer.sha256, signal })) throw Error('Update provenance could not be verified.');
    signal.throwIfAborted();
    return { kind: 'app', version: candidate.version, installer, sha256: candidate.installer.sha256, folder: work };
  } catch (error) {
    await fs.rm(work, { recursive: true, force: true });
    throw error;
  }
}

function createProvenanceVerifier({ executable, trustedRoot, run = promisify(execFile) }) {
  if (!path.isAbsolute(executable) || !path.isAbsolute(trustedRoot)) throw Error('Package the verifier and trust root with Freequency.');
  return async ({ installer, bundle, sourceRef, sourceDigest, sha256, signal }) => {
    if (sourceRef !== previewRef || !/^[a-f0-9]{40}$/.test(sourceDigest) || !/^[a-f0-9]{64}$/.test(sha256)) return false;
    const { stdout } = await run(executable, ['attestation', 'verify', installer,
      '--bundle', bundle, '--custom-trusted-root', trustedRoot, '--hostname', 'github.com',
      '--repo', repo, '--signer-workflow', workflow, '--source-ref', sourceRef,
      '--source-digest', sourceDigest, '--deny-self-hosted-runners', '--format', 'json'],
    { timeout: 30000, maxBuffer: 1024 * 1024, windowsHide: true, signal,
      env: { ...process.env, GH_TOKEN: '', GITHUB_TOKEN: '', GH_PROMPT_DISABLED: '1',
        GH_NO_UPDATE_NOTIFIER: '1', GH_NO_EXTENSION_UPDATE_NOTIFIER: '1', GH_CONFIG_DIR: path.dirname(installer) } });
    const results = JSON.parse(stdout);
    return Array.isArray(results) && results.some(result =>
      result.verificationResult?.statement?.subject?.some(subject => {
        const name = path.basename(installer);
        return (subject.name === name || subject.name === 'dist/' + name) && subject.digest?.sha256 === sha256;
      }));
  };
}

module.exports = { createProvenanceVerifier, stageUpdate, updateCandidate };
