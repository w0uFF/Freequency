'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { components, installedSongwriterModels, isSongwriterModelName, localSongwriterModels,
  models, requireLocalSongwriterModel } = require('../src/components.cjs');

const tags = [
  { name: 'custom:latest', model: 'custom:latest' },
  { model: 'u/team-model:q4_K_M', capabilities: ['completion'] },
  { name: 'synced:latest', remote_host: 'https://ollama.com' },
  { name: 'alias:latest', remote_model: 'cloud-model' },
  { name: 'custom:cloud' },
  { name: 'custom:30b-cloud' },
  { name: 'https://example.com/unknown' },
  { name: 'embed:latest', capabilities: ['embedding'] },
  { name: 'shadow:latest' },
  { name: 'Shadow:latest', remote_model: 'remote' },
  { name: 'conflict:latest', model: 'unrelated:latest' },
  { name: 'qwen3:4b' },
  { name: 'qwen3:4b' },
  null,
];

test('keeps the recommended built-ins and accepts only simple local model identifiers', () => {
  assert.deepEqual(models, ['qwen3:1.7b', 'qwen3:4b', 'qwen3:8b', 'qwen3:14b']);
  assert.deepEqual(components(), { songwriterEnabled: false, songwriterModel: 'qwen3:4b' });
  assert.equal(components({ songwriterModel: 'someone/my-model:v2' }).songwriterModel, 'someone/my-model:v2');
  for (const name of ['', '/tmp/model', '../model', 'C:\\model', 'name@sha256:0123', 'http://127.0.0.1/model',
    'name:cloud', 'name:remote-cloud', 'name;not-a-tag', 'name:tag\n', 'a'.repeat(101)]) {
    assert.equal(isSongwriterModelName(name), false, name);
    assert.throws(() => components({ songwriterModel: name }), /Invalid component/);
  }
});

test('direct model list excludes unavailable text capabilities, inferred cloud suffixes and remote aliases', () => {
  assert.deepEqual(localSongwriterModels(tags), ['custom:latest', 'qwen3:4b', 'u/team-model:q4_K_M']);
  assert.throws(() => localSongwriterModels(null), /invalid model list/);
});

test('resolves exact installed tags via fixed loopback with redirects disabled', async () => {
  const fetcher = async (url, opts) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/tags');
    assert.equal(opts.redirect, 'error');
    assert.ok(opts.signal instanceof AbortSignal);
    return Response.json({ models: tags });
  };
  assert.deepEqual(await installedSongwriterModels({ fetcher }), ['custom:latest', 'qwen3:4b', 'u/team-model:q4_K_M']);
  assert.equal(await requireLocalSongwriterModel('custom:latest', { fetcher }), 'custom:latest');
  await assert.rejects(requireLocalSongwriterModel('custom', { fetcher }), /not installed locally/);
  await assert.rejects(requireLocalSongwriterModel('alias:latest', { fetcher }), /not installed locally/);
  await assert.rejects(requireLocalSongwriterModel('http://elsewhere/model', {
    fetcher: async () => { throw Error('Must never fetch'); },
  }), /Invalid model name/);
});

test('discovers no models from redirects or malformed, unavailable, oversized catalogs', async () => {
  await assert.rejects(installedSongwriterModels({ fetcher: async () => new Response('', { status: 503 }) }), /Could not read/);
  await assert.rejects(installedSongwriterModels({ fetcher: async () => Response.redirect('http://elsewhere/') }), /Could not read/);
  await assert.rejects(installedSongwriterModels({ fetcher: async () => Response.json({}) }), /invalid model list/);
  await assert.rejects(installedSongwriterModels({ fetcher: async () => new Response(' '.repeat(1024 * 1024 + 1)) }), /too large/);
});
