'use strict';

function browserPresence(onClosed, graceMs = 3000) {
  const tabs = new Set();
  let pending;
  let stopped = false;
  function cancelNotice() {
    clearTimeout(pending);
    pending = undefined;
  }
  return {
    add(response) {
      cancelNotice();
      tabs.add(response);
      response.once('close', () => {
        tabs.delete(response);
        if (!stopped && !tabs.size) {
          cancelNotice();
          pending = setTimeout(() => {
            pending = undefined;
            if (!stopped && !tabs.size) onClosed();
          }, graceMs);
          pending.unref?.();
        }
      });
      response.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        'Cross-Origin-Resource-Policy': 'same-origin',
      });
      response.write(': Freequency browser session\n\n');
    },
    stop() {
      stopped = true;
      cancelNotice();
      for (const tab of tabs) tab.end();
      tabs.clear();
    },
  };
}

module.exports = { browserPresence };
