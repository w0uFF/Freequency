'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const inventoryName = 'owned-music-tools-v1.json';
const markerName = '.freequency-owned-v1';
const engineVersion = 'ace-step-v0.1.8';
const managedDirs = new Set(['ACE-Step-1.5-main', 'tools', 'python', 'hf-cache', 'uv-cache']);
const cacheDirs = ['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'Crashpad'];
const traceFiles = ['diagnostics-local.jsonl', 'engine.log', 'setup-complete-v1'];
const validId = id => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
const same = (left, right) => path.relative(left, right) === '';
const isUnknown = error => ['ENOENT', 'ENOTDIR'].includes(error?.code);

async function stat(target) {
  return fs.lstat(target).catch(error => { if (!isUnknown(error)) throw error; return null; });
}

function qualified(input) {
  if (typeof input !== 'string' || !path.isAbsolute(input) || input.startsWith('\\\\')) return null;
  const full = path.resolve(input);
  return full !== path.parse(full).root ? full : null;
}

function allowedRoot(userData, candidate) {
  const full = qualified(candidate);
  if (!full || path.basename(full) !== engineVersion) return null;
  const parent = path.dirname(full);
  if (same(parent, path.join(userData, 'engine'))) return full;
  const relationship = path.relative(full, userData);
  // A custom engine root must never contain the music library itself.
  if (!relationship || (!relationship.startsWith('..' + path.sep) && relationship !== '..' && !path.isAbsolute(relationship))) return null;
  return path.basename(parent) === 'Freequency Music Tools' ? full : null;
}

async function safeDirectory(dir) {
  const info = await stat(dir);
  if (!info?.isDirectory() || info.isSymbolicLink()) return false;
  const real = await fs.realpath(dir);
  return same(real, dir);
}

async function safeAncestor(dir) {
  while (!await stat(dir)) {
    const parent = path.dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
  return safeDirectory(dir);
}

async function readFile(file, max) {
  const info = await stat(file);
  if (!info?.isFile() || info.size > max) return null;
  return fs.readFile(file, 'utf8');
}

async function readInventory(userData) {
  const filename = path.join(userData, inventoryName);
  const input = await readFile(filename, 128 * 1024);
  if (input === null) return await stat(filename) ? null : [];
  try {
    const data = JSON.parse(input);
    return Array.isArray(data) && data.length <= 100 && data.every(entry => allowedRoot(userData, entry?.root) && validId(entry?.id))
      ? data : null;
  } catch { return null; }
}

async function writeInventory(userData, entries) {
  const temp = path.join(userData, inventoryName + '.' + randomUUID() + '.tmp');
  try {
    await fs.writeFile(temp, JSON.stringify(entries), { flag: 'wx' });
    await fs.rename(temp, path.join(userData, inventoryName));
  } finally { await fs.unlink(temp).catch(error => { if (!isUnknown(error)) throw error; }); }
}

async function claimManagedEngine({ userData, root }) {
  userData = qualified(userData);
  root = userData && allowedRoot(userData, root);
  if (!userData || !root || !await safeDirectory(userData) || !await safeAncestor(root)) return false;
  await fs.mkdir(root, { recursive: true });
  if (!await safeDirectory(root)) return false;
  const inventory = await readInventory(userData);
  if (inventory === null) return false;
  const marker = path.join(root, markerName);
  const existing = inventory.find(entry => same(entry.root, root));
  if (existing) return await readFile(marker, 36) === existing.id;
  // A completed or partially installed legacy directory is not automatically adopted.
  if ((await fs.readdir(root)).length || inventory.length >= 100) return false;

  const id = randomUUID();
  await fs.writeFile(marker, id, { flag: 'wx' });
  try { await writeInventory(userData, [...inventory, { root, id }]); }
  catch (error) { await fs.unlink(marker).catch(() => {}); throw error; }
  return true;
}

const preserve = name => /\.(?:wav|flac|mp3|m4a|aac|ogg|opus|wma|aiff?|alac|mid|midi)$/i.test(name) ||
  /(?:setup|installer)\.exe$/i.test(name) || /^Freequency-Setup-.*\.exe$/i.test(name);

async function removeIfEmpty(dir) {
  await fs.rmdir(dir).catch(error => { if (!isUnknown(error) && !['ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error; });
}

async function removeTree(target) {
  const info = await stat(target);
  if (!info || info.isSymbolicLink()) return;
  if (info.isFile() && !preserve(path.basename(target))) await fs.unlink(target);
  if (!info.isDirectory() || !await safeDirectory(target)) return;
  for (const leaf of await fs.readdir(target)) await removeTree(path.join(target, leaf));
  await removeIfEmpty(target);
}

async function removeKnownFile(file) {
  if ((await stat(file))?.isFile()) await fs.unlink(file);
}

const legacyRevision = 'dce621408bee8c31b4fcf4811682eb9359e1bc94';
const legacyOwners = {
  cpu: ['.freequency-runtime', 'Freequency managed ACE-Step runtime v1'],
  xpu: ['.freequency-runtime', 'Freequency managed ACE-Step runtime v1'],
  rocm: ['.freequency-managed-rocm', 'Freequency ROCm 7.2 managed environment\n'],
};

async function inspectLegacy(userData) {
  let state;
  try { state = JSON.parse(await readFile(path.join(userData, 'state.json'), 4 * 1024 * 1024) || '{}'); }
  catch { return {}; }
  const candidate = allowedRoot(userData, state.settings?.enginePath);
  if (!candidate || !await stat(candidate)) return {};
  const destination = qualified(state.launcher?.engineDestination);
  const expected = destination
    ? path.join(destination, 'Freequency Music Tools', engineVersion)
    : path.join(userData, 'engine', engineVersion);
  const kind = state.settings?.engineRuntime;
  if (!same(candidate, expected) || !await safeDirectory(candidate) ||
      !Object.hasOwn(legacyOwners, kind) || !await readFile(path.join(userData, 'setup-complete-v1'), 128)) {
    return { candidate };
  }

  const ready = path.join(candidate, 'ready-' + legacyRevision + '-' + kind);
  if (!/^\n+$/.test(await readFile(ready, 128) || '')) return { candidate };
  const env = path.join(candidate, 'ACE-Step-1.5-main', 'venv_' + kind);
  const [stamp, owner] = legacyOwners[kind];
  if (!await safeDirectory(env) || await readFile(path.join(env, stamp), 128) !== owner ||
      !(await stat(path.join(env, 'Scripts', 'python.exe')))?.isFile()) return { candidate };
  return { candidate, runtime: env, ready };
}

async function cleanupOwnedFiles({ userData }) {
  userData = qualified(userData);
  if (!userData || !await safeDirectory(userData)) throw Error('Freequency data folder could not be verified.');
  const inventory = await readInventory(userData);
  const remaining = [];
  let engineRoots = 0;
  let legacyRuntimes = 0;
  let retained = inventory === null;
  for (const entry of inventory || []) {
    const root = allowedRoot(userData, entry.root);
    if (!await stat(root)) continue;
    if (!await safeDirectory(root) || await readFile(path.join(root, markerName), 36) !== entry.id) {
      retained = true;
      remaining.push(entry);
      continue;
    }
    for (const leaf of await fs.readdir(root)) {
      if (managedDirs.has(leaf) || /^\.(?:uv|ace)-[a-zA-Z0-9]{6}$/.test(leaf)) await removeTree(path.join(root, leaf));
      else if (/^ready-[a-f0-9]{40}(?:-rocm|-xpu|-cpu)?$/.test(leaf)) await removeKnownFile(path.join(root, leaf));
    }
    const leaves = await fs.readdir(root);
    if (leaves.some(leaf => leaf !== markerName)) {
      retained = true;
      remaining.push(entry);
      continue;
    }
    await removeKnownFile(path.join(root, markerName));
    await removeIfEmpty(root);
    engineRoots++;
  }

  const legacy = await inspectLegacy(userData);
  if (legacy.candidate) retained = true;
  if (legacy.runtime && inventory !== null && !inventory.some(entry => same(entry.root, legacy.candidate))) {
    // The venv has its own ownership seal; old shared checkpoints did not.
    await removeTree(legacy.runtime);
    await removeKnownFile(legacy.ready);
    if (!await stat(legacy.runtime)) legacyRuntimes++;
  }

  if (inventory !== null) {
    if (remaining.length) await writeInventory(userData, remaining);
    else await removeKnownFile(path.join(userData, inventoryName));
  }
  for (const name of cacheDirs) await removeTree(path.join(userData, name));
  for (const name of traceFiles) await removeKnownFile(path.join(userData, name));

  if (await stat(path.join(userData, 'engine', engineVersion))) retained = true;
  return { engineRoots, legacyRuntimes, retained };
}

async function inspectInstallFolder({ installedExecutable }) {
  const full = qualified(installedExecutable);
  if (!full || path.basename(full).toLowerCase() !== 'freequency.exe' ||
      !(await stat(full))?.isFile() || !await safeDirectory(path.dirname(full))) return 'unverified';
  async function inspect(dir) {
    for (const leaf of await fs.readdir(dir)) {
      const file = path.join(dir, leaf);
      const info = await stat(file);
      if (!info) continue;
      if (info.isFile() && preserve(leaf)) return 'protected_files';
      if (info.isDirectory() && await safeDirectory(file)) {
        const nested = await inspect(file);
        if (nested) return nested;
      } else if (!info.isFile()) return 'special_files';
    }
    return null;
  }
  return (await inspect(path.dirname(full))) || 'clear';
}

module.exports = { claimManagedEngine, cleanupOwnedFiles, inspectInstallFolder };
