'use strict';

const get = id => document.getElementById(id);
window.freequencySetup.onStatus(({ title, detail, failed }) => {
  get('stage').textContent = title;
  get('detail').textContent = detail;
  get('actions').hidden = !failed;
  get('progress').hidden = Boolean(failed);
  if (failed) get('retry').focus();
});
get('retry').onclick = () => window.freequencySetup.start();
get('existing').onclick = () => window.freequencySetup.chooseExisting();
get('skip').onclick = () => window.freequencySetup.skip();
window.freequencySetup.start();
