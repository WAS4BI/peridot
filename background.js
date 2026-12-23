// Keeps each tab's volume (0-100, up to 200 with extra volume) in chrome.storage.session, keyed by tab id.
// Sites the user chose to remember keep their volume in chrome.storage.local ("sites": host -> volume),
// and a page loading on one of them gets it. Also shows the tab's volume on the toolbar icon.
const key = (id) => "t" + id;
// A site, as the popup and the settings page name it: the host without "www.", web pages only.
function siteOf(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.hostname.replace(/^www\./, "") : null;
  } catch (_) {
    return null;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // From the popup (an extension page, never a web page): the user moved a tab's bar.
  if (msg && msg.type === "dial-remember") {
    if ((sender.url || "").startsWith(chrome.runtime.getURL(""))) rememberVol(msg.tabId, msg.vol);
    return;
  }
  if (!msg || !sender.tab) return;
  const k = key(sender.tab.id);
  if (msg.type === "dial-get") {
    // No value: the page keeps what it has (100% on a fresh page). A remembered site wins over the
    // tab's value, and becomes the tab's value.
    // Past 100% only while extra volume is on (a value left from before it was turned off goes to 100%).
    Promise.all([chrome.storage.session.get(k), chrome.storage.local.get(["extra", "sites"])]).then(([r, l]) => {
      // Private tabs never use remembered sites (they never save one either): they keep their own volume.
      const site = !sender.tab.incognito && siteOf(sender.tab.url);
      const saved = site && l.sites && Object.hasOwn(l.sites, site) ? l.sites[site] : undefined;
      let vol = saved !== undefined ? saved : r[k];
      if (vol > 100 && l.extra !== true) vol = 100;
      if (saved !== undefined && r[k] !== vol) chrome.storage.session.set({ [k]: vol });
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

// The user moved a tab's bar in the popup: if its page is on a remembered site, the site keeps the
// new volume. Only the user's moves count (not a page taking its site's volume, or the 100% a
// value past it becomes while extra volume is off). Writes are gathered for a moment, so dragging
// a bar doesn't write on every step.
const siteWrites = new Map(); // site -> volume
let siteTimer = 0;
async function rememberVol(tabId, vol) {
  if (!(vol >= 0)) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const site = tab && !tab.incognito && siteOf(tab.url);
  if (!site) return;
  siteWrites.set(site, vol);
  clearTimeout(siteTimer);
  siteTimer = setTimeout(async () => {
    const { sites = {} } = await chrome.storage.local.get("sites");
    let changed = false;
    for (const [s, v] of siteWrites) {
      if (Object.hasOwn(sites, s) && sites[s] !== v) {
        sites[s] = v;
        changed = true;
      }
    }
    siteWrites.clear();
    if (changed) await chrome.storage.local.set({ sites });
  }, 50);
}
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

// ---- volume on the toolbar icon ----
// A tab not at 100% shows its volume on Peridot's icon: green below 100%, orange past it (like the
// bar). Off with "badge": false in chrome.storage.local (settings page). Firefox clears a tab's badge
// when it loads a new page, so it is set again then.
async function badge(tabId, vol) {
  const { badge: on } = await chrome.storage.local.get("badge");
  const show = on !== false && vol !== undefined && vol !== 100;
  const a = chrome.action;
  await a.setBadgeText({ tabId, text: show ? vol + "%" : "" }).catch(() => {});
  if (!show) return;
  await a.setBadgeBackgroundColor({ tabId, color: vol > 100 ? "#ff9b3d" : "#b7d832" }).catch(() => {});
  if (a.setBadgeTextColor) await a.setBadgeTextColor({ tabId, color: vol > 100 ? "#2a1400" : "#161e06" }).catch(() => {});
}
async function badgeAll() {
  const [tabs, vols] = await Promise.all([chrome.tabs.query({}), chrome.storage.session.get(null)]);
  await Promise.all(tabs.map((t) => badge(t.id, vols[key(t.id)])));
}
chrome.storage.session.onChanged.addListener((changes) => {
  for (const [k, c] of Object.entries(changes)) if (/^t\d+$/.test(k)) badge(Number(k.slice(1)), c.newValue);
});
chrome.storage.local.onChanged.addListener((changes) => changes.badge && badgeAll());
chrome.tabs.onUpdated.addListener(async (id, change) => {
  if (!change.status && !change.url) return;
  const r = await chrome.storage.session.get(key(id));
  badge(id, r[key(id)]);
});
chrome.runtime.onInstalled.addListener(badgeAll);
