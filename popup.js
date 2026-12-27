'use strict';

const get = id => document.getElementById(id);

function notify(message, error = false) {
  get('savedFlash').classList.toggle('error', error);
  get('savedFlash').textContent = message;
}

async function init() {
  get('version').textContent = 'v' + chrome.runtime.getManifest().version;
  const [settings, [tab]] = await Promise.all([
    BAConfig.loadSettings(),
    chrome.tabs.query({ active: true, currentWindow: true }),
  ]);
  for (const [key, value] of Object.entries(settings)) get(key).value = value;

  const active = Boolean(BAConfig.chapterRoute(tab?.url));
  get('statusDot').classList.add(active ? 'active' : 'inactive');
  get('statusText').textContent = active
    ? 'Active on this progress page' : 'Open a Beast Academy chapter report';
  get('btnRefresh').disabled = !active;
  get('btnSave').disabled = false;

  get('settings').addEventListener('submit', async event => {
    event.preventDefault();
    const values = {};
    for (const key of Object.keys(settings)) values[key] = get(key).valueAsNumber;
    try {
      await chrome.storage.sync.set(values);
      notify('Settings saved');
    } catch {
      notify('Could not save settings. Try again.', true);
    }
  });
  get('settings').addEventListener('input', () => notify(''));
  get('btnRefresh').onclick = async () => {
    try {
      const reply = await chrome.tabs.sendMessage(tab.id, { type: 'BA_REINJECT' });
      if (reply?.active) window.close();
      else notify('Open a chapter report first.', true);
    } catch {
      notify('Reload the Beast Academy tab and try again.', true);
    }
  };
}

init().catch(() => notify('Could not load extension settings.', true));
