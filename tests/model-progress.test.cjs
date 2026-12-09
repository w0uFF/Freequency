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
  let expected = 0;
  let observed = new Promise(resolve => { accept = resolve; });
  const result = observeModelDownload(root, report => {
    reports.push(report);
    if (report.bytes === expected) accept();
  }, () => stage, { interval: 5 });
  await observed;
  expected = 500;
  observed = new Promise(resolve => { accept = resolve; });
  await fs.writeFile(partial, Buffer.alloc(expected));
  await observed;
  assert.deepEqual(reports, [0, 500].map(bytes => ({ bytes, estimatedTotal: modelEstimateBytes })));
  stop(Error('offline'));
  await assert.rejects(result, /offline/);
  await fs.writeFile(partial, Buffer.alloc(600));
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(reports.length, 2);
});
