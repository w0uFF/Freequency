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

async function observeBytes(read, report, download, { signal, interval = 1200, now = Date.now } = {}) {
  let stopped = false, inFlight = false, last;
  async function sample() {
    if (stopped || signal?.aborted || inFlight) return;
    inFlight = true;
    try {
      const current = await read();
      if (stopped || signal?.aborted || !Number.isSafeInteger(current?.bytes)) return;
      const time = now();
      const elapsed = last ? time - last.time : 0;
      const rate = elapsed > 0 && current.bytes >= last.bytes ? Math.round((current.bytes - last.bytes) * 1000 / elapsed) : undefined;
      if (last?.bytes !== current.bytes || last?.rate !== rate || last?.total !== current.total) {
        report({ ...current, rate });
      }
      last = { ...current, rate, time };
    } catch { /* An unreadable progress sample must not interrupt setup. */ }
    finally { inFlight = false; }
  }
  const timer = setInterval(() => void sample(), interval);
  timer.unref();
  void sample();
  try { return await download(); }
  finally { stopped = true; clearInterval(timer); }
}

async function observeModelDownload(dir, report, download, options) {
  return observeBytes(async () => ({ bytes: await modelBytesOnDisk(dir), estimatedTotal: modelEstimateBytes, scope: 'disk' }),
    report, download, options);
}

function finalDownloadTotal(headers) {
  let outcome;
  for (const section of headers.trimEnd().split(/\r?\n\r?\n/)) {
    const status = /^HTTP\/\S+\s+(\d+)/i.exec(section);
    if (!status) continue;
    const match = /(?:^|\n)content-length:[ \t]*(\d+)[ \t]*\r?$/im.exec(section);
    const total = Number(match?.[1]);
    outcome = Number(status[1]) === 200 && Number.isSafeInteger(total) && total > 0 ? total : undefined;
  }
  return outcome;
}

async function observeArchiveDownload(file, headers, report, download, options) {
  return observeBytes(async () => {
    const size = await fs.stat(file).then(info => info.size, error => { if (error.code === 'ENOENT') return 0; throw error; });
    const text = await fs.readFile(headers, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
    return { bytes: size, total: finalDownloadTotal(text) };
  }, report, download, options);
}

module.exports = { observeModelDownload, modelBytesOnDisk, modelEstimateBytes, observeArchiveDownload, finalDownloadTotal };
