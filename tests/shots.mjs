// End-to-end check with Playwright's own Chromium and Peridot loaded unpacked.
// Local test pages only. Measures the tab's real audio output through a capture of the tab.
//   cd tests && npm install && npx playwright install chromium && node shots.mjs
// Set HEADED=1 to watch it. Popup screenshots go to ../test-shots.
// Silent: see launch() in lib.mjs. On Windows it checks the browser never opens an audio session.
import path from "node:path";
import { mkdirSync } from "node:fs";
import { root, startServer, launch } from "./lib.mjs";

const shots = path.join(root, "test-shots");
mkdirSync(shots, { recursive: true });

const { server, port } = await startServer();
// Two origins: the iframe test loads its frame cross-origin.
const A = `http://127.0.0.1:${port}`;
const B = `http://localhost:${port}`;

const { ctx, sw, extId, assertSilent } = await launch();
console.log("extension id", extId);

const errors = [];
sw.on("console", (m) => m.type() === "error" && errors.push(`sw: ${m.text()}`));
function watch(page, label) {
  page.on("pageerror", (e) => errors.push(`${label}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && !/favicon/.test(m.text()) && errors.push(`${label}: ${m.text()}`));
}

const tabIdOf = (url) => sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url);
const tabInfo = (id) => sw.evaluate((id) => chrome.tabs.get(id), id);

async function openPopup(tabId, height = 200) {
  const p = await ctx.newPage();
  watch(p, "popup");
  await p.setViewportSize({ width: 300, height });
  await p.goto(`chrome-extension://${extId}/popup.html?tab=${tabId}`);
  await p.waitForSelector("#curName:not(:empty)");
  await p.waitForTimeout(400);
  return p;
}
async function setVolume(popup, vol) {
  await popup.evaluate((v) => {
    const i = document.querySelector("#curBar input");
    i.value = String(v);
    i.dispatchEvent(new Event("input", { bubbles: true }));
  }, vol);
}
// Median RMS of 15 reads (the median ignores the short gap where the tone loops).
async function level(page) {
  await page.waitForTimeout(600);
  const v = [];
  for (let i = 0; i < 15; i++) {
    v.push(await page.evaluate(() => window.rms()));
    await page.waitForTimeout(70);
  }
  return v.sort((a, b) => a - b)[7];
}
async function start(page) {
  await page.click("#start");
  await page.waitForFunction(() => window.started === true);
}
async function pageVolume(page, kind) {
  if (kind === "iframe") return page.frames()[1].evaluate(() => window.pageVolume());
  if (kind === "webaudio") return page.evaluate(() => window.pageGain.gain.value);
  return page.evaluate(() => window.pageVolume());
}

// Expected real output for a slider percent, in dB below 100%. Written out rather than computed
// with page.js's formula, so changing the curve there (or going back to linear) fails.
const EXPECT_DB = { 80: -4.85, 50: -15.05, 30: -26.14, 20: -34.95 };
const db = (ratio) => Math.round(200 * Math.log10(ratio)) / 10;
const onCurve = (pct, ratio) => Math.abs(db(ratio) - EXPECT_DB[pct]) < 1;

const r2 = (x) => Math.round(x * 1000) / 1000;
const fails = [];
const check = (ok, msg) => {
  console.log((ok ? "  ok   " : "  FAIL ") + msg);
  if (!ok) fails.push(msg);
};

// ---- volume per kind of sound ----
const KINDS = ["audio", "detached", "video", "iframe", "webaudio"];
const expectOwn = { audio: 0.8, detached: 0.6, video: 0.7, iframe: 0.5, webaudio: 0.5 };
const results = [];
for (const kind of KINDS) {
  console.log(`[${kind}]`);
  const url = `${A}/case.html?kind=${kind}` + (kind === "iframe" ? `&frame=${encodeURIComponent(B + "/frame.html")}` : "");
  const page = await ctx.newPage();
  watch(page, kind);
  await page.goto(url);
  await start(page);
  const id = await tabIdOf(url);
  const popup = await openPopup(id);
  await page.bringToFront();

  const full = await level(page);
  await assertSilent(`${kind} playing`);
  await setVolume(popup, 30);
  const at30 = await level(page);
  const own30 = await pageVolume(page, kind);
  const curve = {};
  if (kind === "audio" || kind === "webaudio") {
    for (const pct of [80, 50, 20]) {
      await setVolume(popup, pct);
      curve[pct] = (await level(page)) / full;
    }
  }
  await setVolume(popup, 100);
  const back = await level(page);
  await setVolume(popup, 30);
  await page.reload();
  await start(page);
  const reload30 = await level(page);
  const ownReload = await pageVolume(page, kind);
  await setVolume(popup, 100);

  const row = { kind, full: r2(full), at30: r2(at30), ratio30: r2(at30 / full), back100: r2(back / full), reload30: r2(reload30 / full), own30, ownReload };
  results.push(row);
  console.log("  ", JSON.stringify(row));
  check(full > 0.01, `${kind}: sound is captured at 100% (rms ${r2(full)})`);
  check(onCurve(30, at30 / full), `${kind}: 30% scales the real output (${db(at30 / full)} dB, expected ${EXPECT_DB[30]})`);
  for (const [pct, ratio] of Object.entries(curve)) {
    check(onCurve(pct, ratio), `${kind}: slider curve at ${pct}% (${db(ratio)} dB, expected ${EXPECT_DB[pct]})`);
  }
  check(Math.abs(own30 - expectOwn[kind]) < 1e-6, `${kind}: page still reads its own value ${own30}`);
  check(Math.abs(back / full - 1) < 0.05, `${kind}: 100% restores (ratio ${r2(back / full)})`);
  check(onCurve(30, reload30 / full), `${kind}: reload keeps 30% (${db(reload30 / full)} dB)`);
  check(Math.abs(ownReload - expectOwn[kind]) < 1e-6, `${kind}: page reads its own value after reload ${ownReload}`);
  await popup.close();
  await page.close();
}

// ---- mute through the popup ----
console.log("[mute]");
{
  const url = `${A}/case.html?kind=audio&autostart=1&nometer=1`;
  const page = await ctx.newPage();
  await page.goto(url);
  const id = await tabIdOf(url);
  const popup = await openPopup(id);
  await popup.click("#curMute");
  await popup.waitForTimeout(300);
  const m1 = (await tabInfo(id)).mutedInfo.muted;
  check(m1 === true, `mute button sets tab.mutedInfo.muted = ${m1}`);
  await popup.click("#curMute");
  await popup.waitForTimeout(300);
  const m2 = (await tabInfo(id)).mutedInfo.muted;
  check(m2 === false, `second click unmutes: tab.mutedInfo.muted = ${m2}`);
  await popup.close();
  await page.close();
}

// ---- popup screenshots ----
console.log("[screenshots]");
{
  const mk = async (title, icon, extra = "") => {
    const url = `${A}/case.html?kind=audio&autostart=1&nometer=1&title=${encodeURIComponent(title)}&icon=${encodeURIComponent(icon)}${extra}`;
    const p = await ctx.newPage();
    await p.goto(url);
    return { page: p, id: await tabIdOf(url) };
  };
  const cur = await mk("Lo-fi beats to study to (Official Livestream) · beats to relax", "#e5484d");
  const o1 = await mk("Daily Mix 2", "#3fb950", "&a=1");
  const o2 = await mk("Weekly sync with the whole product and design team", "#f0b429", "&a=2");
  const o3 = await mk("Just Chatting", "#a371f7", "&a=3");
  // Wait until Chrome marks them audible.
  await sw.evaluate(async (ids) => {
    for (let i = 0; i < 50; i++) {
      const t = await Promise.all(ids.map((id) => chrome.tabs.get(id)));
      if (t.every((x) => x.audible)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  }, [cur.id, o1.id, o2.id, o3.id]);
  await sw.evaluate(async ([a, b, c]) => {
    await chrome.storage.session.set({ ["t" + a]: 72, ["t" + b]: 60, ["t" + c]: 35 });
    await chrome.tabs.update(c, { muted: true });
  }, [cur.id, o2.id, o3.id]);

  await assertSilent("4 tabs playing");
  const popup = await openPopup(cur.id, 600);
  const rows = await popup.locator(".row").count();
  check(rows === 3, `popup lists the 3 other playing tabs (${rows})`);
  const hint1 = await popup.locator("#curQuiet").isVisible();
  check(!hint1, `current tab playing: no "not playing" hint (${hint1})`);
  await popup.locator("body").screenshot({ path: path.join(shots, "popup-list.png") });

  // Live update: a tab stops being listed when it closes.
  await o1.page.close();
  await popup.waitForTimeout(500);
  const rows2 = await popup.locator(".row").count();
  check(rows2 === 2, `list updates live when a playing tab closes (${rows2})`);

  await popup.click("#curMute");
  await popup.waitForTimeout(600);
  await popup.locator("body").screenshot({ path: path.join(shots, "popup-muted.png") });
  await popup.click("#curMute");
  await popup.close();

  for (const t of [o2, o3]) await t.page.close();
  await sw.evaluate(async () => {
    for (let i = 0; i < 50; i++) {
      if (!(await chrome.tabs.query({ audible: true })).length) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  });
  await cur.page.close();
  const quiet = await mk("Notes", "#3fb950", "&q=1");
  await quiet.page.evaluate(() => document.querySelector("audio").pause());
  const popupEmpty = await openPopup(quiet.id, 300);
  const othersShown = () => popupEmpty.evaluate(() => {
    const vis = (sel) => Boolean(document.querySelector(sel)?.offsetParent);
    return { section: vis("#others"), heading: vis("h2.others"), hint: vis(".hint"), height: document.body.offsetHeight };
  });
  // Chrome keeps a tab audible for a moment after it pauses, so the hint may come a little later.
  await popupEmpty.waitForSelector("#curQuiet", { state: "visible", timeout: 5000 }).catch(() => {});
  const hint2 = await popupEmpty.locator("#curQuiet").textContent();
  check(await popupEmpty.locator("#curQuiet").isVisible() && hint2 === "Not playing right now", `current tab silent: hint "${hint2}"`);
  const e1 = await othersShown();
  check(!e1.section && !e1.heading && !e1.hint, `no other tab playing: no "other tabs" heading, list or hint (${JSON.stringify(e1)})`);
  await popupEmpty.locator("body").screenshot({ path: path.join(shots, "popup-empty.png") });
  // Live: the section appears when another tab starts playing and goes away when it stops.
  const late = await mk("Evening Jazz", "#3fb950", "&q=2");
  await popupEmpty.waitForFunction(() => !document.querySelector("#others").hidden, null, { timeout: 5000 }).catch(() => {});
  const e2 = await othersShown();
  check(e2.section && e2.heading && e2.hint && e2.height > e1.height + 40, `another tab starts playing: section appears (${JSON.stringify(e2)})`);
  await late.page.close();
  await popupEmpty.waitForFunction(() => document.querySelector("#others").hidden, null, { timeout: 5000 }).catch(() => {});
  const e3 = await othersShown();
  check(!e3.section && e3.height === e1.height, `it closes: section hidden again, same height as before (${JSON.stringify(e3)})`);
  await popupEmpty.close();

  const chromePage = await ctx.newPage();
  await chromePage.goto("chrome://version");
  const cid = await tabIdOf("chrome://version/");
  const popupOff = await openPopup(cid, 300);
  const blockedView = (p, scope) => p.evaluate((scope) => {
    const root = document.querySelector(scope);
    const vis = (el) => Boolean(el && el.offsetParent);
    return {
      bar: vis(root.querySelector(".bar")),
      reset: vis(root.querySelector("#curReset, .reset")),
      mute: vis(root.querySelector("#curMute, .mute")),
      label: root.querySelector(".lbl").textContent,
      labelShown: vis(root.querySelector(".lbl")),
      reason: root.querySelector(".reason")?.textContent ?? document.querySelector("#curReason").textContent,
    };
  }, scope);
  const b1 = await blockedView(popupOff, "body");
  check(!b1.bar && !b1.reset && b1.mute && b1.labelShown && b1.label === "Mute" && /^Volume can't be changed/.test(b1.reason),
    `chrome:// page: only Mute, labelled (${JSON.stringify(b1)})`);
  check(await popupOff.locator("#curBar input").isDisabled(), "chrome:// page: hidden bar is also disabled");
  check(!(await popupOff.locator("#curQuiet").isVisible()), `chrome:// page: no "not playing" hint`);
  await popupOff.locator("body").screenshot({ path: path.join(shots, "popup-disabled.png") });
  await popupOff.click("#curMute");
  await popupOff.waitForTimeout(300);
  const cm = (await tabInfo(cid)).mutedInfo.muted;
  check(cm === true, `chrome:// page: mute still works (${cm})`);
  const b2 = await blockedView(popupOff, "body");
  check(b2.label === "Unmute", `chrome:// page: label turns to "${b2.label}"`);
  await popupOff.click("#curMute");
  await popupOff.close();
  await chromePage.close();

  // A blocked tab in the list: a data: page playing sound (extensions can't script data: pages).
  // (A local file would not do: Chromium gives unpacked extensions file access here.)
  const dataUrl = "data:text/html," + encodeURIComponent("<title>Local recording</title><script>const c = new AudioContext(), o = c.createOscillator(); o.connect(c.destination); o.start();</script>");
  const filePage = await ctx.newPage();
  await filePage.goto(dataUrl);
  const fid = await tabIdOf(dataUrl);
  await sw.evaluate(async (id) => {
    for (let i = 0; i < 50 && !(await chrome.tabs.get(id)).audible; i++) await new Promise((r) => setTimeout(r, 100));
  }, fid);
  const popupRow = await openPopup(quiet.id, 400);
  await popupRow.waitForSelector(".row");
  const b3 = await blockedView(popupRow, ".row");
  check(!b3.bar && !b3.reset && b3.mute && b3.labelShown && b3.label === "Mute" && b3.reason === "Volume can't be changed on this page. Mute still works.",
    `data: tab in the list: only Mute, labelled (${JSON.stringify(b3)})`);
  await popupRow.locator("body").screenshot({ path: path.join(shots, "popup-list-blocked.png") });
  await popupRow.close();
  await filePage.close();
  await quiet.page.close();
}

// ---- closed tabs are cleaned up ----
{
  const left = await sw.evaluate(async () => {
    const ids = new Set((await chrome.tabs.query({})).map((t) => "t" + t.id));
    return Object.keys(await chrome.storage.session.get(null)).filter((k) => !ids.has(k));
  });
  check(left.length === 0, `no stored volume left for closed tabs (${left.length})`);
}

check(errors.length === 0, `no extension errors${errors.length ? ": " + errors.join(" | ") : ""}`);
await ctx.close();
server.close();
console.log(fails.length ? `${fails.length} FAILED` : "ALL PASSED");
process.exit(fails.length ? 1 : 0);
