'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadedMusicModels, selectedMusicModel } = require('../src/music-models.cjs');
const { AceEngine } = require('../src/engine.cjs');
const { Songwriter } = require('../src/songwriter.cjs');

const catalog = { models: [
  { name: 'acestep-v15-turbo', is_default: true }, { name: 'my-song-model-v2', is_loaded: true },
  { name: 'not-loaded', is_loaded: false }, { name: '../unsafe' },
] };

test('only locally advertised, loaded models can replace the default', async () => {
  assert.deepEqual(loadedMusicModels(catalog), ['acestep-v15-turbo', 'my-song-model-v2']);
  const request = async route => { assert.equal(route, '/v1/models'); return catalog; };
  assert.equal(await selectedMusicModel(request, 'my-song-model-v2'), 'my-song-model-v2');
  await assert.rejects(selectedMusicModel(request, 'not-loaded'), /not loaded/);
  await assert.rejects(selectedMusicModel(request, '../unsafe'), /Invalid/);
  assert.equal(await selectedMusicModel(() => { throw Error('Do not query'); }), 'acestep-v15-turbo');
});

test('the real ACE adapter sends the selected model and refuses to silently substitute Turbo', async () => {
  const ace = new AceEngine('/fixture');
  const calls = [];
  ace.request = async (route, body) => {
    calls.push({route, body});
    if (route === '/v1/models') return catalog;
    return { task_id: 'result' };
  };
  const draft = { style: 'Rock', lyrics: 'One short verse', steps: 8, thinking: true };
  await assert.rejects(ace.submit(draft, 'not-loaded'), /not loaded/);
  assert.deepEqual(calls.map(x => x.route), ['/v1/models']);
  calls.length = 0;
  assert.equal(await ace.submit(draft, 'my-song-model-v2'), 'result');
  assert.deepEqual(calls.map(x => x.route), ['/v1/models', '/release_task']);
  assert.equal(calls[1].body.model, 'my-song-model-v2');
});

test('a missing or remote custom Songwriter never pulls weights or starts generation', async () => {
  for (const models of [[], [{ name: 'my-writer:q4', remote_host: 'https://remote.invalid' }]]) {
    const calls = [];
    const writer = new Songwriter({}, async url => {
      calls.push(url);
      return Response.json({ models });
    });
    await assert.rejects(writer.run({ action: 'generate', model: 'my-writer:q4' }, {}), /not available locally/);
    assert.deepEqual(calls, ['http://127.0.0.1:11434/api/tags']);
  }
});
