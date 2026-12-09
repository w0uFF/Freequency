'use strict';

const defaultMusicModel = 'acestep-v15-turbo';
const validMusicModel = name => typeof name === 'string' && /^[a-z0-9][a-z0-9_.-]{0,99}$/i.test(name);

function loadedMusicModels(response) {
  if (!Array.isArray(response?.models)) throw Error('ACE-Step did not return a model list.');
  return [...new Set(response.models.filter(entry => entry && entry.is_loaded !== false && validMusicModel(entry.name))
    .map(entry => entry.name))].sort();
}

async function selectedMusicModel(request, name) {
  if (!name || name === defaultMusicModel) return defaultMusicModel;
  if (!validMusicModel(name)) throw Error('Invalid ACE-Step model name.');
  if (!loadedMusicModels(await request('/v1/models')).includes(name)) {
    throw Error('The selected ACE-Step model is not loaded. Load it in ACE-Step or choose the default in the launcher.');
  }
  return name;
}

module.exports = { defaultMusicModel, loadedMusicModels, selectedMusicModel, validMusicModel };
