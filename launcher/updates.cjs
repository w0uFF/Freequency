'use strict';

const { updateCandidate } = require('./update-stage.cjs');

const repo = 'w0uFF/Freequency';
const releasePage = 'https://github.com/' + repo + '/releases';
const feed = 'https://api.github.com/repos/' + repo + '/releases?per_page=50';
const versionPattern = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-exp\.(0|[1-9]\d{0,5}))?$/;
const tagPattern = /^(?:v([0-9.]+(?:-exp\.[0-9]+)?)|dev-v([0-9.]+-exp\.[0-9]+)-[a-f0-9]{12})$/;

function parseVersion(value) {
  const match = typeof value === 'string' && versionPattern.exec(value);
  return match && [Number(match[1]), Number(match[2]), Number(match[3]), match[4] === undefined ? Infinity : Number(match[4])];
}

function compare(a, b) {
  for (let i = 0; i < a.length; ++i) if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  return 0;
}

function hasOfficialBuild(release, version) {
  if (!Array.isArray(release.assets)) return false;
  const setup = `Freequency-Setup-${version}-x64.exe`;
  const prefix = `Freequency-App-${version}-electron`;
  const base = `${releasePage}/download/${release.tag_name}/`;
  return release.assets.some(asset => {
    const name = asset?.name;
    if (typeof name !== 'string' || (name !== setup &&
      !(name.startsWith(prefix) && /^\d{1,5}\.\d{1,5}\.\d{1,5}-x64\.asar$/.test(name.slice(prefix.length))))) return false;
    return asset.state === 'uploaded' && asset.browser_download_url === base + name &&
      Number.isSafeInteger(asset.size) && asset.size > 0;
  });
}

function selectUpdate(releases, current, electronVersion = process.versions.electron) {
  const installed = parseVersion(current);
  if (!installed || !Array.isArray(releases)) throw Error('Could not read the Freequency release list.');
  const candidates = [];
  for (const release of releases) {
    if (!release || release.draft !== false || typeof release.prerelease !== 'boolean') continue;
    const tag = release.tag_name;
    const match = typeof tag === 'string' && tagPattern.exec(tag);
    if (!match) continue;
    const version = match[1] || match[2];
    const parsed = parseVersion(version);
    if (!parsed || (parsed[3] !== Infinity) !== release.prerelease) continue;
    // Development installs track DEV BUILDs; stable installs stay on stable.
    if ((installed[3] !== Infinity) !== release.prerelease || compare(parsed, installed) <= 0) continue;
    const candidate = updateCandidate(release, current, electronVersion);
    if (!candidate && !hasOfficialBuild(release, version)) continue;
    candidates.push({ version, parsed, date: Date.parse(release.published_at) || 0, candidate,
      release: candidate ? release : null });
  }
  candidates.sort((a, b) => compare(b.parsed, a.parsed) || b.date - a.date);
  const latest = candidates[0];
  if (!latest) return null;
  return { version: latest.version, supported: Boolean(latest.candidate), total: latest.candidate?.installer.size ?? null,
    release: latest.release, ...(latest.candidate ? {} : { reason: 'no-compatible-app-update' }) };
}

async function checkUpdates(current, fetcher = fetch, electronVersion = process.versions.electron) {
  const response = await fetcher(feed, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(6000),
    redirect: 'error',
  });
  if (!response.ok) throw Error('GitHub is not available right now (HTTP ' + response.status + ').');
  return selectUpdate(await response.json(), current, electronVersion);
}

module.exports = { checkUpdates, selectUpdate };
