'use strict';

const { performance } = require('node:perf_hooks');

async function streamSongwriterPull(response, report, { now = () => performance.now(), signal } = {}) {
  const failure = () => Error('The Songwriter model download did not finish.');
  if (!response.ok || !response.body) throw failure();
  const decoder = new TextDecoder();
  let buffer = '', success = false, previous, lastReport = -Infinity;
  function line(text) {
    if (!text.trim()) return;
    let entry;
    try { entry = JSON.parse(text); } catch { throw failure(); }
    if (entry.error) throw failure();
    if (entry.status === 'success') success = true;
    const { total, completed: bytes = 0, digest } = entry;
    if (typeof digest !== 'string' || !Number.isSafeInteger(total) || total < 1 ||
        !Number.isSafeInteger(bytes) || bytes < 0 || bytes > total) return;
    const time = now();
    const same = previous?.digest === digest;
    if (same && time - lastReport < 500 && bytes !== total) return;
    const elapsed = same ? time - previous.time : 0;
    const rate = elapsed > 0 && bytes >= previous.bytes ? Math.round((bytes - previous.bytes) * 1000 / elapsed) : undefined;
    report({ bytes, total, rate, scope: 'file' });
    previous = { digest, bytes, time };
    lastReport = time;
  }
  for await (const chunk of response.body) {
    signal?.throwIfAborted();
    buffer += decoder.decode(chunk, { stream: true });
    let edge;
    while ((edge = buffer.indexOf('\n')) >= 0) {
      line(buffer.slice(0, edge));
      buffer = buffer.slice(edge + 1);
    }
    if (buffer.length > 65536) throw failure();
  }
  line(buffer + decoder.decode());
  signal?.throwIfAborted();
  if (!success) throw failure();
}

module.exports = { streamSongwriterPull };
