'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { draft, migrateDraft, generationDefaults } = require('../src/store.cjs');
const { AceEngine } = require('../src/engine.cjs');

test('existing drafts keep recommended settings and leave optional ACE-Step overrides unset', async () => {
  const song = migrateDraft({ lyrics: 'A song', style: 'Rock' });
  assert.equal(song.steps, 8);
  assert.equal(song.timeSignature, '4');
  assert.equal(song.lmTopP, null);
  const engine = new AceEngine('.');
  engine.request = async (_route, body) => {
    assert.equal(body.time_signature, '4');
    assert.equal(body.inference_steps, 8);
    for (const key of ['infer_method', 'lm_temperature', 'lm_top_p', 'lm_top_k']) assert.ok(!(key in body));
    return { task_id: 'fixture' };
  };
  assert.equal(await engine.submit(song), 'fixture');
  assert.equal(generationDefaults.seed, -1);
});

test('advanced controls are validated and sent to ACE-Step only when applicable', async () => {
  for (const patch of [{ timeSignature: '7' }, { inferenceMethod: 'bad' }, { lmTemperature: '0.8' },
    { lmTopP: 1.1 }, { lmTopK: 1.5 }]) assert.throws(() => draft(patch), /Invalid/);
  const song = draft({ lyrics: 'A song', style: 'Rock', timeSignature: '6', inferenceMethod: 'sde',
    lmTemperature: 0.72, lmTopP: 0.84, lmTopK: 0 });
  const engine = new AceEngine('.');
  engine.request = async (route, body) => {
    assert.equal(route, '/release_task');
    assert.equal(body.time_signature, '6');
    assert.equal(body.infer_method, 'sde');
    if (body.thinking) {
      assert.equal(body.lm_temperature, 0.72);
      assert.equal(body.lm_top_p, 0.84);
      assert.equal(body.lm_top_k, 0);
    } else assert.ok(!('lm_temperature' in body || 'lm_top_p' in body || 'lm_top_k' in body));
    return { task_id: 'fixture' };
  };
  await engine.submit(song);
  await engine.submit({ ...song, thinking: false });
});
