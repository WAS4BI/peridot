// Keeps each tab's volume (0-100, up to 200 with extra volume) in chrome.storage.session, keyed by tab id.
const key = (id) => "t" + id;

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || !sender.tab) return;
  const k = key(sender.tab.id);
  if (msg.type === "dial-get") {
    // No value: the page keeps what it has (100% on a fresh page).
    // Past 100% only while extra volume is on (a value left from before it was turned off goes to 100%).
    Promise.all([chrome.storage.session.get(k), chrome.storage.local.get("extra")]).then(([r, l]) => {
      const vol = r[k] > 100 && l.extra !== true ? 100 : r[k];
      reply({ vol });
    });
    return true;
  }
  // A page that kept its volume through an extension reload or update reports it back.
  if (msg.type === "dial-set" && msg.vol >= 0 && msg.vol <= 200) {
    Promise.all([chrome.storage.session.get(k), chrome.storage.local.get("extra")]).then(([r, l]) => {
      if (r[k] === undefined) chrome.storage.session.set({ [k]: msg.vol > 100 && l.extra !== true ? 100 : msg.vol });
    });
  }
});

chrome.tabs.onRemoved.addListener((id) => chrome.storage.session.remove(key(id)));

// Prerendered or restored pages swap in under a new tab id: carry the volume over.
chrome.tabs.onReplaced.addListener(async (added, removed) => {
  const r = await chrome.storage.session.get(key(removed));
  if (r[key(removed)] !== undefined) {
    await chrome.storage.session.set({ [key(added)]: r[key(removed)] });
    await chrome.storage.session.remove(key(removed));
  }
});

// Content scripts from the manifest only reach pages loaded after install, reload or update.
// Tabs already open get them now, so they work without a reload.
async function inject(tabId) {
  const target = { tabId, allFrames: true };
  await chrome.scripting.executeScript({ target, files: ["page.js"], world: "MAIN", injectImmediately: true });
  await chrome.scripting.executeScript({ target, files: ["bridge.js"], injectImmediately: true });
}
chrome.runtime.onInstalled.addListener(async () => {
  const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*", "file:///*"] });
  // Some throw (Web Store, PDF viewer, discarded tabs, files without file access): skip them.
  await Promise.all(tabs.map((t) => inject(t.id).catch(() => {})));
});
