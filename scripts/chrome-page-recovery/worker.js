const origin = 'https://veil-of-ignorance-ten.vercel.app';
const alarm = 'veil-page-recovery';
const retryWindow = 30 * 60_000;
let checking = false;

function eligible(tab) {
  return Number.isInteger(tab.id) && tab.url?.startsWith(origin + '/') &&
    !tab.pendingUrl && !tab.discarded && !tab.frozen && !tab.incognito;
}

async function observe(tab) {
  if (eligible(tab) && tab.status === 'complete') {
    await chrome.storage.session.set({ ['seen:' + tab.id]: tab.url });
  }
}

async function inspect() {
  if (checking) return;
  checking = true;
  try {
    const tabs = await chrome.tabs.query({ url: origin + '/*' });
    for (const tab of tabs) {
      if (!eligible(tab)) continue;
      if (tab.status === 'complete') { await observe(tab); continue; }
      if (tab.status !== 'unloaded') continue;
      const seenKey = 'seen:' + tab.id, retryKey = 'retry:' + tab.id;
      const state = await chrome.storage.session.get([seenKey, retryKey]);
      if (state[seenKey] !== tab.url) continue;
      const retries = (state[retryKey] ?? []).filter(at => Date.now() - at < retryWindow);
      if (retries.length >= 2) continue;
      await new Promise(resolve => setTimeout(resolve, 1000));
      try {
        const current = await chrome.tabs.get(tab.id);
        if (!eligible(current) || current.url !== tab.url || current.status !== 'unloaded') continue;
        await chrome.storage.session.set({ [retryKey]: [...retries, Date.now()] });
        await chrome.tabs.reload(tab.id);
      } catch { /* A closed tab needs no recovery. */ }
    }
  } finally { checking = false; }
}

async function start() {
  if (!(await chrome.alarms.get(alarm))) await chrome.alarms.create(alarm, { periodInMinutes: 5 });
  await inspect();
}

chrome.runtime.onInstalled.addListener(start);
chrome.runtime.onStartup.addListener(start);
chrome.alarms.onAlarm.addListener(event => { if (event.name === alarm) return inspect(); });
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  if (change.status === 'complete') return observe(tab);
});
chrome.tabs.onRemoved.addListener(id => chrome.storage.session.remove(['seen:' + id, 'retry:' + id]));
