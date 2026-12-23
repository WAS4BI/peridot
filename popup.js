// Popup: volume and mute for the current tab, and for every other tab playing sound.
// For testing it can be opened as a tab with ?tab=<id> (no active-tab lookup then).
(async () => {
  const $ = (id) => document.getElementById(id);
  const key = (id) => "t" + id;
  const listEl = $("list");
  const tpl = $("rowTpl");

  // Strings come from _locales via chrome.i18n; the English in popup.html is only a fallback.
  const t = (k, ...subs) => chrome.i18n.getMessage(k, subs.map(String));
  function localize(root) {
    for (const el of root.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
    for (const attr of ["title", "aria-label"]) {
      for (const el of root.querySelectorAll(`[data-i18n-${attr}]`)) el.setAttribute(attr, t(el.getAttribute(`data-i18n-${attr}`)));
    }
  }
  document.documentElement.lang = chrome.i18n.getUILanguage();
  localize(document);
  localize(tpl.content);

  const param = new URLSearchParams(location.search).get("tab");
  let curId = param ? Number(param) : null;
  if (curId === null) {
    const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
    curId = t ? t.id : -1;
  }
  // Firefox has no favicon cache for extensions, and blocks its own pages and Mozilla's sites
  // instead of chrome:// and the Web Store. It never runs extension scripts in local files: there
  // isAllowedFileSchemeAccess is always false, and the Firefox build words reasonFile for that.
  const firefox = location.protocol === "moz-extension:";
  const fileAccess = await chrome.extension.isAllowedFileSchemeAccess();
  // Firefox's default extensions.webextensions.restrictedDomains: no extension script runs there.
  const MOZ_BLOCKED = new Set([
    "accounts-static.cdn.mozilla.net", "accounts.firefox.com", "addons.cdn.mozilla.net", "api.accounts.firefox.com",
    "content.cdn.mozilla.net", "discovery.addons.mozilla.org", "install.mozilla.org", "oauth.accounts.firefox.com",
    "profile.accounts.firefox.com", "support.mozilla.org", "sync.services.mozilla.com",
  ]);

  const vols = await chrome.storage.session.get(null);
  // Extra volume (settings page): sliders go up to 200% instead of 100%.
  let extra = (await chrome.storage.local.get("extra")).extra === true;
  const maxVol = () => (extra ? 200 : 100);
  // Sites whose volume is remembered (settings page lists them): host -> volume.
  let sites = (await chrome.storage.local.get("sites")).sites || {};
  // Same as siteOf in background.js: the host without "www.", web pages only.
  const siteOf = (tab) => {
    try {
      const u = new URL(tab.url || "");
      return /^https?:$/.test(u.protocol) ? u.hostname.replace(/^www\./, "") : null;
    } catch (_) {
      return null;
    }
  };
  // Tabs that can't go past 100% right now, as their page says: id -> "capped" or "click".
  const caps = new Map();
  const volOf = (id) => vols[key(id)] ?? 100;
  const tabs = new Map(); // id -> chrome tab
  const reachable = new Map(); // id -> { url, ok }
  const shown = new Set(); // other tabs listed during this popup session
  const rows = new Map(); // id -> controls
  // Private (incognito) tabs whose name was revealed with the eye button. Only while this popup is open.
  const revealed = new Set();
  const GLYPH = $("glyphTpl").content.firstElementChild;
  // Chrome's "audible" follows the output, so a tab Peridot turned far down (3%, 0%) stops counting
  // while it still plays. Those tabs are asked instead: id -> the page says it plays. Firefox's
  // "audible" also goes false on a muted tab (Chrome's stays true), so muted tabs are asked too.
  let playing = new Map();
  const sounding = (tab) => tab.audible || playing.get(tab.id) === true;

  function hostOf(url) {
    try {
      const u = new URL(url);
      if (u.protocol === "http:" || u.protocol === "https:") return u.hostname.replace(/^www\./, "");
      if (u.protocol === "file:") return "file";
      return u.protocol + "//" + u.hostname;
    } catch (_) {
      return "";
    }
  }
  // The title alone; the site is in the bubble on the icon (siteTip).
  function nameOf(tab) {
    const title = tab.title && tab.title !== tab.url ? tab.title : "";
    return title || hostOf(tab.url || tab.pendingUrl || "") || t("untitled");
  }

  // A small bubble with the tab's site over its icon, on hover and keyboard focus. Placed above the
  // icon (below when there's no room) and kept inside the popup's edges.
  let tips = 0;
  let openTip = null;
  function siteTip(slot) {
    const tip = document.createElement("span");
    tip.className = "tip mono";
    tip.id = "tip" + ++tips;
    tip.setAttribute("role", "tooltip");
    tip.append(document.createElement("span")); // the text (cut short with an ellipsis if long)
    slot.after(tip);
    slot.setAttribute("role", "img");
    slot.setAttribute("aria-label", t("site"));
    slot.setAttribute("aria-describedby", tip.id);
    const show = () => {
      if (!tip.textContent) return;
      // Only one bubble at a time: one still open elsewhere goes at once, without its exit animation.
      if (openTip && openTip !== tip) {
        openTip.style.transition = "none";
        openTip.classList.remove("show");
        void openTip.offsetWidth;
        openTip.style.transition = "";
      }
      openTip = tip;
      const s = slot.getBoundingClientRect();
      const w = tip.offsetWidth;
      const h = tip.offsetHeight;
      const mid = s.left + s.width / 2;
      const left = Math.max(6, Math.min(mid - w / 2, document.documentElement.clientWidth - 6 - w));
      const below = s.top - h - 8 < 4;
      tip.classList.toggle("below", below);
      tip.style.left = left + "px";
      tip.style.top = (below ? s.bottom + 8 : s.top - h - 8) + "px";
      tip.style.setProperty("--arrow", mid - left + "px");
      tip.classList.add("show");
    };
    const hide = () => tip.classList.remove("show");
    slot.addEventListener("mouseenter", show);
    slot.addEventListener("focus", show);
    slot.addEventListener("mouseleave", () => slot !== document.activeElement && hide());
    slot.addEventListener("blur", hide);
    slot.addEventListener("keydown", (e) => e.key === "Escape" && hide());
    return tip;
  }

  // Why a tab can't be controlled, or null if it can.
  function blockedReason(tab) {
    let u;
    try {
      u = new URL(tab.url || tab.pendingUrl || "");
    } catch (_) {
      return t("reasonPage");
    }
    if (u.hostname === "chromewebstore.google.com" || (u.hostname === "chrome.google.com" && u.pathname.startsWith("/webstore"))) {
      return t("reasonStore");
    }
    // The Firefox build says "add-ons site" and "Firefox pages" in reasonStore and reasonChrome.
    if (firefox && u.hostname === "addons.mozilla.org") return t("reasonStore");
    if (firefox && MOZ_BLOCKED.has(u.hostname)) return t("reasonPage");
    if (u.protocol === "file:" && !fileAccess) {
      return t("reasonFile");
    }
    if (!/^(https?|file):$/.test(u.protocol) && u.href !== "about:blank") {
      return u.protocol === "chrome:" || (firefox && u.protocol === "about:") ? t("reasonChrome") : t("reasonPage");
    }
    const r = reachable.get(tab.id);
    if (r && r.url === tab.url && !r.ok) {
      if (/\.pdf($|[?#])/i.test(u.pathname + u.search)) return t("reasonPdf");
      return t("reasonReload");
    }
    return null;
  }

  // Ask the page's script if it's there. If not (a tab that background.js couldn't reach after
  // install or update, or open while Peridot was turned off), add it once and ask again.
  const injected = new Set();
  const answers = (id) =>
    chrome.tabs.sendMessage(id, { type: "dial-ping" }, { frameId: 0 }).then(Boolean, () => false);
  async function ping(tab) {
    const r = reachable.get(tab.id);
    if (r && r.url === tab.url) return;
    let ok = await answers(tab.id);
    if (!ok && !injected.has(tab.id) && /^(https?|file):/.test(tab.url || "")) {
      injected.add(tab.id);
      try {
        const target = { tabId: tab.id, allFrames: true };
        await chrome.scripting.executeScript({ target, files: ["page.js"], world: "MAIN", injectImmediately: true });
        await chrome.scripting.executeScript({ target, files: ["bridge.js"], injectImmediately: true });
        ok = await answers(tab.id);
      } catch (_) {}
    }
    reachable.set(tab.id, { url: tab.url, ok });
  }

  function setVol(id, vol) {
    vols[key(id)] = vol;
    chrome.storage.session.set({ [key(id)]: vol });
    chrome.tabs.sendMessage(id, { type: "dial-vol", vol }).catch(() => {});
    // If the tab's page is on a remembered site, background.js saves the new volume for it (there,
    // so closing the popup right after a move loses nothing).
    chrome.runtime.sendMessage({ type: "dial-remember", tabId: id, vol }).catch(() => {});
  }

  const remember = $("curRemember");
  const rememberBox = remember.querySelector("input");
  function paintRemember() {
    const tab = tabs.get(curId);
    const site = tab && !tab.incognito && !blockedReason(tab) && siteOf(tab);
    remember.hidden = !site;
    rememberBox.checked = Boolean(site && Object.hasOwn(sites, site));
    if (site) remember.title = site;
    else remember.removeAttribute("title");
  }
  rememberBox.addEventListener("change", () => {
    const tab = tabs.get(curId);
    const site = tab && siteOf(tab);
    if (!site) return;
    if (rememberBox.checked) sites[site] = volOf(curId);
    else delete sites[site];
    chrome.storage.local.set({ sites });
  });
  function setMuted(id, muted) {
    const tab = tabs.get(id);
    if (tab) tab.mutedInfo = { ...(tab.mutedInfo || {}), muted };
    chrome.tabs.update(id, { muted }).catch(() => {});
  }

  // Icons come from Chrome's own cache, so the popup never contacts a site. No icon: grey square.
  // Firefox: the tab's own favIconUrl, only as a data: URL (no request to the site either).
  function setFav(slot, tab) {
    const ok = tab.favIconUrl && (!firefox || tab.favIconUrl.startsWith("data:"));
    const k = ok ? tab.url + " " + tab.favIconUrl : "";
    if (slot.dataset.src === k) return;
    slot.dataset.src = k;
    slot.replaceChildren();
    slot.style.background = "";
    if (!k) return;
    const img = new Image(16, 16);
    img.alt = "";
    img.onload = () => (slot.style.background = "transparent");
    img.onerror = () => img.remove();
    img.src = firefox ? tab.favIconUrl : chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(tab.url)}&size=32`);
    slot.append(img);
  }

  // A private tab's name is hidden: the incognito glyph stands in for its icon.
  function setGlyph(slot) {
    if (slot.dataset.src === "glyph") return;
    slot.dataset.src = "glyph";
    slot.style.background = "";
    slot.replaceChildren(GLYPH.cloneNode(true));
  }

  // Wires a bar + mute + reset to a tab id; returns a paint function.
  // priv: the elements that take the private look; eye: the show/hide name button.
  function controls(id, { bar, mute, reset, reason, name, fav, muteClass, quiet, priv, eye }) {
    const input = bar.querySelector("input");
    const vals = bar.querySelectorAll(".val");
    const ctl = bar.parentElement;
    const lbl = mute.querySelector(".lbl");
    const tip = siteTip(fav);
    let dragging = false;

    function paint() {
      const tab = tabs.get(id);
      if (!tab) return;
      const vol = volOf(id);
      const muted = Boolean(tab.mutedInfo && tab.mutedInfo.muted);
      const why = blockedReason(tab);
      // Volume can't be changed there: the bar and reset are hidden and Mute gets a text label.
      ctl.classList.toggle("blocked", Boolean(why));
      input.disabled = Boolean(why);
      // Current tab making no sound: the line under the name says so, muted or not (a muted tab
      // that still plays stays audible). The bar shows the volume: Muted, or black/green when silent.
      const still = Boolean(quiet) && !why && !sounding(tab);
      const silent = still && !muted;
      bar.classList.toggle("silent", silent);
      // Toggled, never rebuilt, so the line can fade and fold away (see .quiet in popup.css).
      if (quiet) quiet.classList.toggle("off", !still);
      const max = maxVol();
      input.max = String(max);
      bar.classList.toggle("x", max > 100);
      bar.style.setProperty("--p", (muted ? 0 : (Math.min(vol, max) / max) * 100) + "%");
      // Colors come from the accent variables in popup.css (green, or the private accent on .priv),
      // orange past 100%.
      const acc = vol > 100 ? "boost" : "acc";
      bar.style.setProperty("--fill", muted ? "#3a3d44" : silent ? `var(--${acc}-dim)` : `var(--${acc})`);
      bar.style.setProperty("--ink", muted ? "#e8e8ea" : silent ? `var(--${acc})` : `var(--${acc}-ink)`);
      if (!dragging) input.value = String(vol);
      const label = muted ? t("muted") : t("percent", vol);
      for (const v of vals) v.textContent = label;
      mute.className = muteClass + (muted ? " on" : "");
      mute.setAttribute("aria-pressed", String(muted));
      mute.title = muted ? t("unmute") : t("mute");
      lbl.textContent = mute.title;
      // A site that can't go past 100% says so under its bar, which stays usable.
      const cap = !why && vol > 100 && caps.get(id);
      const note = why || (cap === "click" ? t("reasonClick") : cap === "capped" ? t("reasonCapped") : "");
      reason.hidden = !note;
      reason.textContent = note;
      // Private tab: its name and icon stay out of the page until the eye is clicked.
      const hidden = Boolean(tab.incognito) && !revealed.has(id);
      for (const el of priv) el.classList.toggle("priv", Boolean(tab.incognito));
      eye.hidden = !tab.incognito;
      eye.setAttribute("aria-pressed", String(!hidden));
      eye.title = t(hidden ? "showName" : "hideName");
      eye.setAttribute("aria-label", eye.title);
      fav.classList.toggle("glyph", hidden);
      const shownName = hidden ? t("privateTab") : nameOf(tab);
      name.textContent = shownName;
      if (bar.classList.contains("sm")) input.setAttribute("aria-label", t("volumeOf", shownName));
      if (hidden) setGlyph(fav);
      else setFav(fav, tab);
      // A hidden private tab doesn't give away its site either.
      tip.firstChild.textContent = hidden ? t("privateTab") : hostOf(tab.url || tab.pendingUrl || "");
      if (tip.textContent) fav.tabIndex = 0;
      else fav.removeAttribute("tabindex");
    }

    input.addEventListener("pointerdown", () => (dragging = true));
    window.addEventListener("pointerup", () => (dragging = false));
    input.addEventListener("input", () => {
      setVol(id, Number(input.value));
      const tab = tabs.get(id);
      if (tab && tab.mutedInfo && tab.mutedInfo.muted) setMuted(id, false);
      paint();
    });
    mute.addEventListener("click", () => {
      const tab = tabs.get(id);
      if (!tab) return;
      setMuted(id, !(tab.mutedInfo && tab.mutedInfo.muted));
      paint();
    });
    eye.addEventListener("click", () => {
      if (!revealed.delete(id)) revealed.add(id);
      paint();
    });
    reset.addEventListener("click", () => {
      if (!blockedReason(tabs.get(id))) setVol(id, 100);
      setMuted(id, false);
      paint();
    });
    return paint;
  }

  function makeRow(id) {
    const el = tpl.content.firstElementChild.cloneNode(true);
    const link = el.querySelector(".tablink");
    link.addEventListener("click", async (e) => {
      e.preventDefault();
      const tab = tabs.get(id);
      if (!tab) return;
      await chrome.tabs.update(id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      window.close();
    });
    const paint = controls(id, {
      bar: el.querySelector(".bar"),
      mute: el.querySelector(".mute"),
      reset: el.querySelector(".reset"),
      reason: el.querySelector(".reason"),
      name: link.querySelector("span"),
      fav: el.querySelector(".fav"),
      muteClass: "ib mute",
      priv: [el],
      eye: el.querySelector(".eye"),
    });
    return { el, paint };
  }

  const paintCur = controls(curId, {
    bar: $("curBar"),
    mute: $("curMute"),
    reset: $("curReset"),
    reason: $("curReason"),
    name: $("curName"),
    fav: $("curFav"),
    muteClass: "btn sq",
    quiet: $("curQuiet"),
    priv: [$("curFav").parentElement, $("curBar").parentElement],
    eye: $("curEye"),
  });

  // Asks every tab set past 100% whether it really goes there (any frame that can't answers).
  async function checkBoost() {
    const ids = [curId, ...rows.keys()].filter((id) => tabs.has(id) && volOf(id) > 100);
    for (const id of caps.keys()) if (!ids.includes(id)) caps.delete(id);
    const said = await Promise.all(ids.map((id) => chrome.tabs.sendMessage(id, { type: "dial-boost" }).catch(() => null)));
    let changed = false;
    ids.forEach((id, i) => {
      const v = said[i] === "click" || said[i] === "capped" ? said[i] : null;
      if ((caps.get(id) || null) !== v) changed = true;
      if (v) caps.set(id, v);
      else caps.delete(id);
    });
    if (changed) {
      paintCur();
      for (const row of rows.values()) row.paint();
    }
  }

  async function refresh() {
    const all = await chrome.tabs.query({});
    tabs.clear();
    for (const t of all) tabs.set(t.id, t);
    const asked = all.filter((t) => !t.audible && !t.discarded && (volOf(t.id) < 100 || t.mutedInfo?.muted));
    const says = (id) => chrome.tabs.sendMessage(id, { type: "dial-playing" }).then((r) => r === true, () => false);
    playing = new Map(await Promise.all(asked.map(async (t) => [t.id, await says(t.id)])));
    const others = all.filter((t) => t.id !== curId && (sounding(t) || shown.has(t.id)));
    await Promise.all([curId, ...others.map((t) => t.id)].filter((id) => tabs.has(id)).map((id) => ping(tabs.get(id))));

    paintCur();
    paintRemember();

    for (const [id, row] of rows) {
      if (!others.some((t) => t.id === id)) {
        row.el.remove();
        rows.delete(id);
        shown.delete(id);
      }
    }
    others.forEach((t, i) => {
      shown.add(t.id);
      let row = rows.get(t.id);
      if (!row) rows.set(t.id, (row = makeRow(t.id)));
      if (listEl.children[i] !== row.el) listEl.insertBefore(row.el, listEl.children[i] || null);
      row.paint();
    });
    $("others").hidden = others.length === 0;
    checkBoost();
  }

  let timer = 0;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(refresh, 50);
  };
  chrome.tabs.onUpdated.addListener((id, change) => {
    if (change.status === "complete") {
      reachable.delete(id);
      soon();
    }
    if ("audible" in change || "mutedInfo" in change || "title" in change || "favIconUrl" in change || "url" in change) soon();
  });
  chrome.tabs.onRemoved.addListener(soon);
  // A tab reached after an update reports the volume it kept (see bridge.js). Only new keys:
  // echoes of this popup's own writes could arrive out of order while dragging.
  chrome.storage.session.onChanged.addListener((changes) => {
    let added = false;
    for (const [k, c] of Object.entries(changes)) {
      if (k in vols || c.newValue === undefined) continue;
      vols[k] = c.newValue;
      added = true;
    }
    if (added) soon();
  });
  chrome.tabs.onReplaced.addListener(soon);

  // Extra volume turned on or off on the settings page while the popup is open.
  chrome.storage.local.onChanged.addListener((changes) => {
    if (changes.sites) {
      sites = changes.sites.newValue || {};
      paintRemember();
    }
    if (!changes.extra) return;
    extra = changes.extra.newValue === true;
    soon();
  });
  $("settings").addEventListener("click", (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
    window.close();
  });
  // Going past 100% takes a moment to check on the page (and can change when it plays something else).
  setInterval(checkBoost, 1000);

  // No animation for the first paint.
  document.body.classList.add("init");
  await refresh();
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove("init")));
})();
