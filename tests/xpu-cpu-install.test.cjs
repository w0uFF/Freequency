const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { installXpuOrCpu } = require('../launcher/xpu-cpu-install.cjs');

async function fixture(t) {
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'fq-runtime-'));
  t.after(() => fs.rm(app, { recursive: true, force: true }));
  const calls = [];
  const run = async (exe, args, options) => {
    calls.push({ exe, args, options });
    if (args.includes('venv')) {
      const scripts = path.join(args.at(-1), 'Scripts');
      await fs.mkdir(scripts);
      await fs.writeFile(path.join(scripts, 'python.exe'), '');
    }
  };
  return { app, calls, run };
}

for (const kind of ['xpu', 'cpu']) {
  test(`installs and probes only the selected ${kind} backend`, async t => {
    const { app, calls, run } = await fixture(t);
    const input = {
      kind, app, run, uv: 'uv.exe',
      env: { UV_INDEX: 'custom', pythonpath: 'foreign', UV_CACHE_DIR: 'cached' },
    };
    const installed = await installXpuOrCpu(input);
    assert.equal(installed.python, path.join(app, `venv_${kind}`, 'Scripts', 'python.exe'));
    assert.equal(calls.length, 3);
    const [create, install, probe] = calls;
    assert.ok(create.args.includes('3.11'));
    assert.ok(install.args.includes('--torch-backend'));
    assert.equal(install.args[install.args.indexOf('--torch-backend') + 1], kind);
    assert.ok(install.args.filter(arg => arg.includes('+' + kind)).length === 3);
    assert.ok(!install.args.join(' ').match(/sync|torchcodec|\+cu\d/));
    assert.deepEqual(probe.args.slice(0, 1), ['-c']);
    assert.ok(probe.args[1].includes(`device="${kind}"`));
    assert.ok(probe.args[1].includes('import acestep.api_server'));
    assert.equal(probe.options.env.ACESTEP_NO_INIT, 'true');
    assert.equal(installed.env.ACESTEP_NO_INIT, undefined);
    assert.equal(install.options.env.UV_INDEX, undefined);
    assert.equal(install.options.env.pythonpath, undefined);
    assert.equal(install.options.env.UV_CACHE_DIR, 'cached');
    assert.equal(installed.env.ACESTEP_INIT_LLM, kind === 'cpu' ? 'false' : 'auto');
    for (const call of calls) assert.equal(call.options.cwd, app);

    await installXpuOrCpu(input);
    assert.equal(calls.length, 5);
    assert.ok(calls[3].args.includes('pip'));
  });
}

test('leaves unowned environments untouched', async t => {
  const { app, calls, run } = await fixture(t);
  const scripts = path.join(app, 'venv_cpu', 'Scripts');
  await fs.mkdir(scripts, { recursive: true });
  const unrelated = path.join(scripts, 'python.exe');
  await fs.writeFile(unrelated, 'existing');
  await assert.rejects(installXpuOrCpu({ kind: 'cpu', app, run, uv: 'uv.exe' }), /not managed/);
  assert.equal(calls.length, 0);
  assert.equal(await fs.readFile(unrelated, 'utf8'), 'existing');
});

test('rejects unknown backends without invoking a command', async t => {
  const { app, calls, run } = await fixture(t);
  await assert.rejects(installXpuOrCpu({ kind: 'cuda', app, run, uv: 'uv.exe' }), /Unsupported/);
  assert.equal(calls.length, 0);
});

test('does not return an installed runtime when the probe fails', async t => {
  const { app, run } = await fixture(t);
  const error = new Error('device check failed');
  await assert.rejects(installXpuOrCpu({
    kind: 'xpu', app, uv: 'uv.exe', run: async (exe, args, options) => {
      if (args[0] === '-c') throw error;
      return run(exe, args, options);
    },
  }), error);
});
