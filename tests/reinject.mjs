// Tabs that were open before Peridot was installed, reloaded, updated or turned back on must be
// controllable without reloading them. Measures the tab's real output like shots.mjs.
//   cd tests && node reinject.mjs
// Silent like shots.mjs (see launch() in lib.mjs).
import { startServer, launch } from "./lib.mjs";

const { server, port } = await startServer();
const A = `http://127.0.0.1:${port}`;

const fails = [];
const check = (ok, msg) => {
  console.log((ok ? "  ok   " : "  FAIL ") + msg);
  if (!ok) fails.push(msg);
};
const errors = [];
function watch(page, label) {
  page.on("pageerror", (e) => errors.push(`${label}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && !/favicon/.test(m.text()) && errors.push(`${label}: ${m.text()}`));
}

// Same curve numbers as shots.mjs, written out so a change in page.js fails here too.
const EXPECT_DB = { 50: -15.05, 30: -26.14 };
const db = (ratio) => Math.round(200 * Math.log10(ratio)) / 10;
const onCurve = (pct, ratio) => Math.abs(db(ratio) - EXPECT_DB[pct]) < 1;

async function level(page) {
  await page.waitForTimeout(600);
  const v = [];
  for (let i = 0; i < 15; i++) {
    v.push(await page.evaluate(() => window.rms()));
    await page.waitForTimeout(70);
  }
  return v.sort((a, b) => a - b)[7];
}
async function playing(ctx) {
  const page = await ctx.newPage();
  watch(page, "page");
  await page.goto(`${A}/case.html?kind=audio`);
  await page.click("#start");
  await page.waitForFunction(() => window.started === true);
  return page;
}
// Is a page.js copy running in the tab's main world?
const hasPageJs = (page) => page.evaluate(() => Boolean(window[Symbol.for("dial-3f8a1c-page")]));
// Volume events reaching the main world (each live bridge.js posts one per change).
const countEvents = (page) =>
  page.evaluate(() => {
    window.volEvents = 0;
    if (!window.counting) window.addEventListener("dial-3f8a1c-vol", () => window.volEvents++);
    window.counting = true;
  });

// An extension page to call chrome.* from: no service worker handle needed, and unlike the popup
// it doesn't touch any tab by itself.
async function extPage(ctx, extId) {
  const p = await ctx.newPage();
  await p.goto(`chrome-extension://${extId}/tests/pages/ext.html`);
  return p;
}
const tabIdOf = (ext, url) => ext.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url);

async function openPopup(ctx, extId, tabId) {
  const p = await ctx.newPage();
  watch(p, "popup");
  await p.setViewportSize({ width: 300, height: 300 });
  await p.goto(`chrome-extension://${extId}/popup.html?tab=${tabId}`);
  await p.waitForSelector("#curName:not(:empty)");
  await p.waitForTimeout(400);
  return p;
}
const controllable = (popup) => popup.evaluate(() => !document.querySelector(".cur-ctl").classList.contains("blocked"));
const shownVol = (popup) => popup.evaluate(() => document.querySelector("#curBar input").value);
async function setVolume(popup, vol) {
  await popup.evaluate((v) => {
    const i = document.querySelector("#curBar input");
    i.value = String(v);
    i.dispatchEvent(new Event("input", { bubbles: true }));
  }, vol);
}
// Loads Peridot again over itself, as "Reload" in chrome://extensions or a store update does:
// onInstalled fires, session storage starts empty, and the old page.js stays in open tabs.
// (chrome.runtime.reload() would be closer, but in Playwright's Chromium it leaves the extension
// disabled, with or without these changes.)
async function reloadExtension(ctx, extId, loadExtension) {
  const again = await loadExtension();
  if (again !== extId) throw new Error("reload gave a new id");
  await new Promise((r) => setTimeout(r, 1500)); // new service worker, onInstalled injection
  return extPage(ctx, extId);
}

// ---- 1. install while a tab is already playing ----
console.log("[install]");
{
  const { ctx, assertSilent, loadExtension } = await launch({ extension: false });
  const page = await playing(ctx);
  const full = await level(page);
  await assertSilent("playing before install");
  check(!(await hasPageJs(page)), "before install: no page.js in the tab");

  const extId = await loadExtension();
  const ext = await extPage(ctx, extId);
  const url = page.url();
  const id = await tabIdOf(ext, url);
  await page.waitForFunction(() => Boolean(window[Symbol.for("dial-3f8a1c-page")]), null, { timeout: 5000 }).catch(() => {});
  check(await hasPageJs(page), "after install: onInstalled added page.js before any popup opened");

  const popup = await openPopup(ctx, extId, id);
  check(await controllable(popup), "popup controls the tab, no reload message");
  await page.bringToFront();
  await setVolume(popup, 30);
  const at30 = await level(page);
  check(onCurve(30, at30 / full), `30% scales the real output (${db(at30 / full)} dB, expected ${EXPECT_DB[30]})`);
  check((await page.evaluate(() => window.pageVolume())) === 0.8, "page still reads its own volume 0.8");
  await assertSilent("after install");
  await ctx.close();
}

// ---- 2. reload (like a store update) twice: no double patch, volume kept ----
console.log("[reload]");
{
  const { ctx, assertSilent, loadExtension } = await launch({ extension: false });
  const extId = await loadExtension();
  await new Promise((r) => setTimeout(r, 500));
  const page = await playing(ctx);
  let ext = await extPage(ctx, extId);
  const id = await tabIdOf(ext, page.url());
  let popup = await openPopup(ctx, extId, id);
  await page.bringToFront();
  const full = await level(page);
  await setVolume(popup, 50);
  const once = await level(page);
  check(onCurve(50, once / full), `before reload, 50%: ${db(once / full)} dB (expected ${EXPECT_DB[50]})`);
  await popup.close();

  for (const n of [1, 2]) {
    ext = await reloadExtension(ctx, extId, loadExtension);
    const kept = await level(page);
    check(onCurve(50, kept / full), `reload ${n}: tab keeps 50% instead of jumping to 100% (${db(kept / full)} dB)`);
    const stored = await ext.evaluate((id) => chrome.storage.session.get("t" + id), id);
    check(stored["t" + id] === 50, `reload ${n}: the kept volume is stored again (${JSON.stringify(stored)})`);
    popup = await openPopup(ctx, extId, id);
    check(await controllable(popup), `reload ${n}: popup controls the tab, no reload message`);
    check((await shownVol(popup)) === "50", `reload ${n}: popup shows ${await shownVol(popup)}%`);
    await page.bringToFront();
    await setVolume(popup, 30);
    const at30 = await level(page);
    check(onCurve(30, at30 / full), `reload ${n}: 30% scales once, not twice (${db(at30 / full)} dB, expected ${EXPECT_DB[30]})`);
    await setVolume(popup, 50);
    const again = await level(page);
    check(Math.abs(db(again / once)) < 0.5, `reload ${n}: 50% gives the same output as before any reload (${db(again / full)} vs ${db(once / full)} dB)`);
    check((await page.evaluate(() => window.pageVolume())) === 0.8, `reload ${n}: page still reads its own volume 0.8`);
    await countEvents(page);
    await setVolume(popup, 40);
    await page.waitForTimeout(300);
    const events = await page.evaluate(() => window.volEvents);
    check(events === 1, `reload ${n}: one live bridge.js (${events} volume event for one change)`);
    await setVolume(popup, 50);
    await popup.close();
  }

  // Running both scripts again in the same extension instance changes nothing.
  await ext.evaluate(async (id) => {
    const target = { tabId: id, allFrames: true };
    await chrome.scripting.executeScript({ target, files: ["page.js"], world: "MAIN" });
    await chrome.scripting.executeScript({ target, files: ["bridge.js"] });
  }, id);
  popup = await openPopup(ctx, extId, id);
  await page.bringToFront();
  await countEvents(page);
  await setVolume(popup, 30);
  await page.waitForTimeout(300);
  const at30 = await level(page);
  const events = await page.evaluate(() => window.volEvents);
  check(events === 1 && onCurve(30, at30 / full), `injected a third time: ${events} event, 30% = ${db(at30 / full)} dB`);
  await assertSilent("after reloads");
  await popup.close();
  await ctx.close();
}

// ---- 3. tab opened while Peridot was off: the popup adds the scripts itself ----
console.log("[turned off, then on]");
{
  const { ctx, extId, assertSilent } = await launch();
  const mgmt = await ctx.newPage();
  await mgmt.goto("chrome://extensions");
  const setEnabled = (on) => mgmt.evaluate(([id, on]) => chrome.management.setEnabled(id, on), [extId, on]);
  await setEnabled(false);
  const page = await playing(ctx);
  const full = await level(page);
  check(!(await hasPageJs(page)), "opened while off: no page.js in the tab");
  await setEnabled(true);
  await page.waitForTimeout(1500);
  check(!(await hasPageJs(page)), "turned on: still no page.js (no onInstalled for this), so the popup must add it");
  const id = await tabIdOf(await extPage(ctx, extId), page.url());
  const popup = await openPopup(ctx, extId, id);
  check(await controllable(popup), "popup added the scripts and controls the tab");
  check(await hasPageJs(page), "page.js is in the tab now");
  await page.bringToFront();
  await setVolume(popup, 30);
  const at30 = await level(page);
  check(onCurve(30, at30 / full), `30% scales the real output (${db(at30 / full)} dB)`);
  await assertSilent("after turning on");
  await ctx.close();
}

// ---- 4. update from 0.2.1, whose page.js has no run-once guard ----
console.log("[update from 0.2.1]");
{
  const { ctx, assertSilent, loadExtension } = await launch({ extension: false });
  const page = await playing(ctx);
  const full = await level(page);
  // The old copy left running in the main world, as after a store update.
  await page.addScriptTag({ url: `${A}/old-page.js` });
  const extId = await loadExtension();
  await page.waitForTimeout(1500);
  check(!(await hasPageJs(page)), "the new page.js saw the old copy and stood down");
  const id = await tabIdOf(await extPage(ctx, extId), page.url());
  const popup = await openPopup(ctx, extId, id);
  check(await controllable(popup), "popup controls the tab through the old page.js");
  await page.bringToFront();
  await setVolume(popup, 30);
  const at30 = await level(page);
  check(onCurve(30, at30 / full), `30% scales once (${db(at30 / full)} dB, expected ${EXPECT_DB[30]})`);
  await assertSilent("update from 0.2.1");
  await ctx.close();
}

check(errors.length === 0, `no extension errors${errors.length ? ": " + errors.join(" | ") : ""}`);
server.close();
console.log(fails.length ? `${fails.length} FAILED` : "ALL PASSED");
process.exit(fails.length ? 1 : 0);
