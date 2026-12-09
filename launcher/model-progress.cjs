'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const modelEstimateBytes = 10 * 10 ** 9;

async function modelBytesOnDisk(root) {
  let total = 0;
  async function visit(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile() && /\.(?:safetensors|bin|pt|pth|incomplete|part|tmp)$/i.test(entry.name)) {
        const info = await fs.lstat(file).catch(error => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
        if (info?.isFile()) total += info.size;
      }
    }
  }
  await visit(root);
  return total;
}

async function observeModelDownload(dir, report, download, { signal, interval = 1500 } = {}) {
  let stopped = false, inFlight = false, last;
  async function sample() {
    if (stopped || signal?.aborted || inFlight) return;
    inFlight = true;
    try {
      const bytes = await modelBytesOnDisk(dir);
      if (!stopped && !signal?.aborted && bytes !== last) {
        report({ bytes, estimatedTotal: modelEstimateBytes });
        last = bytes;
      }
    } catch { /* An unreadable progress sample must not interrupt setup. */ }
    finally { inFlight = false; }
  }
  const timer = setInterval(() => void sample(), interval);
  timer.unref();
  void sample();
  try { return await download(); }
  finally { stopped = true; clearInterval(timer); }
}

module.exports = { observeModelDownload, modelBytesOnDisk, modelEstimateBytes };
