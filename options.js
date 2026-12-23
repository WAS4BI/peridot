// Settings page. Extra volume: sliders go up to 200% (stored in chrome.storage.local as "extra").
(async () => {
  const t = (k) => chrome.i18n.getMessage(k);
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
  chrome.storage.local.onChanged.addListener((c) => c.extra && (box.checked = c.extra.newValue === true));
})();
