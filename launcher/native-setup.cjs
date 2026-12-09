'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { Store } = require('../src/store.cjs');
const { inspectSetup, prepare, savedEnginePath } = require('./setup.cjs');

const statusName = 'freequency-install-status.txt';

function nativeIntent(args, tempRoot) {
  if (!args.includes('--freequency-native-setup')) return null;
  const get = name => args.find(value => value.startsWith(name + '='))?.slice(name.length + 1);
  const target = get('--fq-status');
  const mode = get('--fq-interface');
  const choice = get('--fq-backend');
  const writer = get('--fq-writer');
  if (typeof target !== 'string' || !path.isAbsolute(target) || path.basename(target) !== statusName ||
      !['desktop', 'web'].includes(mode) || !['auto', 'cuda', 'rocm', 'xpu', 'cpu'].includes(choice) || !['yes', 'no'].includes(writer)) {
    throw Error('Invalid Windows installer setup request.');
  }
  if (!/^ns[a-z0-9]+\.tmp$/i.test(path.basename(path.dirname(target)))) {
    throw Error('Windows installer status folder is outside its temporary workspace.');
  }
  return { target, tempRoot, mode, choice, writer: writer === 'yes' };
}

async function provisionNative({ intent, userData, env = process.env, execPath = process.execPath,
  inspect = inspectSetup, provision = prepare, legacyPath = savedEnginePath }) {
  const { mode, choice, writer } = intent;
  const requested = path.dirname(intent.target);
  const info = await fs.lstat(requested);
  const [dir, canonicalTemp] = await Promise.all([fs.realpath(requested), fs.realpath(intent.tempRoot)]);
  if (!info.isDirectory() || info.isSymbolicLink() || path.relative(canonicalTemp, path.dirname(dir)) ||
      !/^ns[a-z0-9]+\.tmp$/i.test(path.basename(dir))) {
    throw Error('Windows installer workspace could not be verified.');
  }
  const target = path.join(dir, statusName);
  const cancel = path.join(dir, 'freequency-cancel.flag');
  const abort = new AbortController();
  const report = async (state, title, detail) => {
    const clean = value => String(value || '').replace(/[\r\n\x00]/g, ' ').slice(0, 300);
    const temporary = target + '.new';
    await fs.writeFile(temporary, [state, clean(title), clean(detail)].join('\r\n') + '\r\n', 'utf8');
    await fs.rename(temporary, target);
  };
  let reportQueue = Promise.resolve();
  const progress = (title, detail, _failed, metrics) => {
    if (metrics?.bytes >= 0) {
      const size = bytes => bytes >= 10 ** 9 ? `${(bytes / 10 ** 9).toFixed(1)} GB` : `${Math.round(bytes / 10 ** 6)} MB`;
      const total = metrics.total > 0 ? ` / ${size(metrics.total)}`
        : metrics.estimatedTotal > metrics.bytes ? ` / about ${size(metrics.estimatedTotal)}` : '';
      const speed = Number.isFinite(metrics.rate) ? ` at ${metrics.rate >= 10 ** 6 ? Number((metrics.rate / 10 ** 6).toFixed(1)) + ' MB' : metrics.rate >= 1000 ? Math.round(metrics.rate / 1000) + ' KB' : metrics.rate + ' B'}/s` : '';
      const description = metrics.scope === 'file' ? ' (current file)' : metrics.scope === 'disk' || metrics.estimatedTotal ? ' (model files on disk)' : '';
      detail += ` ${size(metrics.bytes)}${total}${speed}${description}.`;
    }
    reportQueue = reportQueue.then(() => report('RUNNING', title, detail)).catch(() => {});
  };
  const timer = setInterval(async () => {
    try { await fs.access(cancel); abort.abort(); }
    catch (error) {
      if (error.code !== 'ENOENT') abort.abort();
      else if (!await fs.stat(dir).then(info => info.isDirectory(), () => false)) abort.abort();
    }
  }, 350);
  try {
    await report('RUNNING', 'Checking music tools', 'Looking for a working installation on this PC.');
    const store = new Store(userData);
    const legacy = env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Freequency');
    const destination = store.state.launcher?.engineDestination;
    const managedRoot = destination
      ? path.join(destination, 'Freequency Music Tools', 'ace-step-v0.1.8')
      : path.join(userData, 'engine', 'ace-step-v0.1.8');
    const candidates = [
      env.FREEQUENCY_ACE_ROOT, await legacyPath(legacy),
      legacy && path.join(legacy, 'ACE-Step-Local'),
      path.join(path.dirname(execPath), 'ACE-Step-Local'),
      env.USERPROFILE && path.join(env.USERPROFILE, 'ACE-Step-Local'),
      path.join(path.dirname(userData), 'Freequency', 'ACE-Step-Local'),
    ].filter(Boolean);
    const plan = await inspect({ store, managedRoot, candidates, driveDir: destination || userData });
    abort.signal.throwIfAborted();
    if (!plan.engine && choice !== 'auto' && !plan.availableBackends.includes(choice)) throw Error('Selected runtime not available.');
    const backend = plan.engine ? null : choice === 'auto' ? plan.backend : choice;
    if (!plan.engine && !backend) throw Error('No supported runtime.');
    await provision({ store, managedRoot, candidates, progress, backend, signal: abort.signal, userData,
      songwriterOptions: { songwriterEnabled: writer || plan.songwriterEnabled === true } });
    abort.signal.throwIfAborted();
    const settings = store.state.settings;
    if (!['desktop', 'web'].includes(settings.interface) || settings.rememberInterface !== true) settings.interface = mode;
    store.save();
    await fs.writeFile(path.join(userData, 'setup-complete-v1'), '\n', { flag: 'a' });
    await reportQueue;
    await report('DONE', 'Freequency is ready', 'The Windows setup is complete. Click Finish.');
    return 0;
  } catch {
    await reportQueue;
    await report('FAILED', abort.signal.aborted ? 'Music tools setup cancelled' : 'Music tools setup did not finish',
      'The app and any completed downloads are kept. Open Freequency to finish or retry setup.');
    return 1;
  } finally { clearInterval(timer); }
}

module.exports = { nativeIntent, provisionNative };
