'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { streamSongwriterPull } = require('../launcher/songwriter-progress.cjs');
const response = (...chunks) => ({ ok: true, body: (async function* () {
  for (const chunk of chunks) yield Buffer.from(chunk);
})() });

test('Songwriter pull reports real per-file bytes and speed across split NDJSON chunks', async () => {
  const output = [];
  let tick = -1000;
  await streamSongwriterPull(response(
    '{"status":"pulling","digest":"a","total":200,"com',
    'pleted":30}\n{"digest":"a","total":200,"completed":130}\n',
    '{"digest":"b","total":20,"completed":20}\n{"status":"success"}'
  ), report => output.push(report), { now: () => (tick += 1000) });
  assert.deepEqual(output, [
    { bytes: 30, total: 200, rate: undefined, scope: 'file' },
    { bytes: 130, total: 200, rate: 100, scope: 'file' },
    { bytes: 20, total: 20, rate: undefined, scope: 'file' },
  ]);
});

test('missing success or upstream error cannot be reported as a completed install', async () => {
  await assert.rejects(streamSongwriterPull(response('{"status":"pulling"}\n'), () => {}), /did not finish/);
  await assert.rejects(streamSongwriterPull(response('{"error":"private model path"}\n'), () => {}), error =>
    /did not finish/.test(error.message) && !error.message.includes('private'));
});
