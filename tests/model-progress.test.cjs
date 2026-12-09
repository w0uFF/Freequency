'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { modelBytesOnDisk, modelEstimateBytes, observeModelDownload } = require('../launcher/model-progress.cjs');

test('model progress counts resumed and partial weights without counting metadata', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fq-model-progress-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  assert.equal(await modelBytesOnDisk(path.join(root, 'missing')), 0);
  const partial = path.join(root, '.cache', 'huggingface', 'download');
  await fs.mkdir(partial, { recursive: true });
  await fs.writeFile(path.join(root, 'model.safetensors'), Buffer.alloc(800));
  await fs.writeFile(path.join(partial, 'resume.incomplete'), Buffer.alloc(500));
  await fs.writeFile(path.join(partial, 'resume.lock'), Buffer.alloc(120));
  await fs.writeFile(path.join(root, 'config.json'), Buffer.alloc(90));
  assert.equal(await modelBytesOnDisk(root), 1300);
});

test('observer reports only changes, leaves the official download in charge and stops on failure', { timeout: 5000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fq-model-observer-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const partial = path.join(root, 'resume.incomplete');
  const reports = [];
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(keepAlive));
  let stop, accept;
  const stage = new Promise((_, reject) => { stop = reject; });
  let expected = 0, tick = 0;
  let observed = new Promise(resolve => { accept = resolve; });
  const result = observeModelDownload(root, report => {
    reports.push(report);
    if (report.bytes === expected) accept();
  }, () => stage, { interval: 5, now: () => (tick += 1000) });
  await observed;
  expected = 500;
  observed = new Promise(resolve => { accept = resolve; });
  await fs.writeFile(partial, Buffer.alloc(expected));
  await observed;
  const last = reports.at(-1);
  assert.deepEqual(last, { bytes: 500, estimatedTotal: modelEstimateBytes, scope: "disk", rate: 500 });
  const count = reports.length;
  stop(Error('offline'));
  await assert.rejects(result, /offline/);
  await fs.writeFile(partial, Buffer.alloc(600));
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(reports.length, count);
});


test('archive transfer size never uses an intermediate redirect or error response', () => {
  const { finalDownloadTotal } = require('../launcher/model-progress.cjs');
  const redirect = 'HTTP/1.1 302 Found\r\nContent-Length: 12\r\n\r\n';
  assert.equal(finalDownloadTotal(redirect), undefined);
  assert.equal(finalDownloadTotal(redirect + 'HTTP/2 200\r\ncontent-length: 1500000\r\n\r\n'), 1500000);
  assert.equal(finalDownloadTotal(redirect + 'HTTP/2 503\r\ncontent-length: 299\r\n\r\n'), undefined);
});
