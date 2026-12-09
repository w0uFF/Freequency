'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { installRocm } = require('../launcher/rocm-install.cjs');

async function fixture(t) {
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'fq-rocm-'));
  t.after(() => fs.rm(app, { recursive: true, force: true }));
  await fs.writeFile(path.join(app, 'requirements-rocm.txt'), 'fastapi>=0.110.0\nuvicorn[standard]>=0.27.0\nlightning>=2.0.0\ntensorboard>=2.20.0\n');
  const uv = path.join(app, 'uv.exe');
  const python = path.join(app, 'venv_rocm', 'Scripts', 'python.exe');
  const calls = [];
  const run = async (exe, args, opts) => {
    calls.push({ exe, args, opts });
    if (args[0] === 'venv') {
      await fs.mkdir(path.dirname(python), { recursive: true });
      await fs.writeFile(python, '');
    }
  };
  return { app, python, calls, params: { app, uv, run, env: {}, progress() {} } };
}

test('fresh install pins AMD-only packages and probes before adding the studio dependencies', async t => {
  const { calls, python, params } = await fixture(t);
  assert.equal(await installRocm(params), python);
  assert.deepEqual(calls.map(x => x.args[0]), ['venv', 'pip', '-I', 'pip', '-I']);
  assert.ok(calls[0].args.includes('3.12'));
  for (const index of [1, 3]) {
    const { args, opts } = calls[index];
    const urls = args.filter(x => x.startsWith('https://repo.'));
    assert.equal(urls.length, 7);
    assert.ok(urls.every(x => x.startsWith('https://repo.radeon.com/rocm/windows/rocm-rel-7.2/')));
    assert.ok(!args.some(x => /tensorboard|lightning|cu128|xpu|sync/.test(x)));
    assert.ok(!('HSA_OVERRIDE_GFX_VERSION' in opts.env));
  }
  assert.match(calls[2].args[2], /torch\.version\.hip/);
  assert.match(calls[2].args[2], /\.item\(\)==16/);
  await installRocm(params);
  assert.equal(calls.filter(x => x.args[0] === 'venv').length, 1);
});

test('rejects directories owned by an existing installation without invoking uv', async t => {
  const { app, params, calls } = await fixture(t);
  await fs.mkdir(path.join(app, 'venv_rocm'));
  await assert.rejects(installRocm(params), /already exists/);
  assert.deepEqual(calls, []);
});

test('a failed GPU probe prevents inference dependency installation', async t => {
  const { params, calls } = await fixture(t);
  const original = params.run;
  params.run = async (...args) => {
    await original(...args);
    if (args[1][0] === '-I') throw Error('Fixture driver failure');
  };
  await assert.rejects(installRocm(params), /Fixture driver failure/);
  assert.deepEqual(calls.map(x => x.args[0]), ['venv', 'pip', '-I']);
});

test('modified upstream requirement files cannot add an index or alternate URL', async t => {
  const { app, calls, params } = await fixture(t);
  await fs.writeFile(path.join(app, 'requirements-rocm.txt'), '--extra-index-url https://untrusted.invalid/simple\n');
  await assert.rejects(installRocm(params), /supported dependency format/);
  assert.equal(calls.filter(x => x.args[0] === 'pip').length, 0);
});
