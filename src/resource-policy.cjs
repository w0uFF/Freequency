'use strict';
// Only the engine process started by this host may be stopped for songwriting.
async function prepareSongwriterEngine(engine) {
  if (typeof engine.releaseForSongwriter === 'function') await engine.releaseForSongwriter();
}
module.exports={prepareSongwriterEngine};
