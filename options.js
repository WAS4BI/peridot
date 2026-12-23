// Settings page, all in chrome.storage.local: "extra" (sliders go up to 200%), "badge" (false hides
// the volume on the toolbar icon) and "sites" (remembered sites: host -> volume, with remove buttons).
(async () => {
  const t = (k, ...subs) => chrome.i18n.getMessage(k, subs.map(String));
  for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  document.documentElement.lang = chrome.i18n.getUILanguage();

  const box = document.getElementById("extra");
  box.checked = (await chrome.storage.local.get("extra")).extra === true;
  box.addEventListener("change", async () => {
    await chrome.storage.local.set({ extra: box.checked });
    if (box.checked) return;
    // Turned off: tabs set past 100% go back to 100%.
    const vols = await chrome.storage.session.get(null);
    for (const [k, vol] of Object.entries(vols)) {
      if (!/^t\d+$/.test(k) || !(vol > 100)) continue;
      await chrome.storage.session.set({ [k]: 100 });
      chrome.tabs.sendMessage(Number(k.slice(1)), { type: "dial-vol", vol: 100 }).catch(() => {});
    }
  });

  const badge = document.getElementById("badge");
  badge.checked = (await chrome.storage.local.get("badge")).badge !== false;
  badge.addEventListener("change", () => chrome.storage.local.set({ badge: badge.checked }));

  const list = document.getElementById("sites");
  async function renderSites() {
    const { sites = {} } = await chrome.storage.local.get("sites");
    const hosts = Object.keys(sites).sort();
    document.getElementById("sitesEmpty").hidden = hosts.length > 0;
    list.replaceChildren(
      ...hosts.map((host) => {
        const li = document.createElement("li");
        const name = document.createElement("span");
        name.className = "site";
        name.textContent = host;
        const vol = document.createElement("span");
        vol.className = "vol";
        vol.textContent = t("percent", sites[host]);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = t("remove");
        btn.setAttribute("aria-label", t("removeSite", host));
        btn.addEventListener("click", async () => {
          const { sites: now = {} } = await chrome.storage.local.get("sites");
          delete now[host];
          await chrome.storage.local.set({ sites: now });
        });
        li.append(name, vol, btn);
        return li;
      }),
    );
  }
  renderSites();

  chrome.storage.local.onChanged.addListener((c) => {
    if (c.extra) box.checked = c.extra.newValue === true;
    if (c.badge) badge.checked = c.badge.newValue !== false;
    if (c.sites) renderSites();
  });
})();
