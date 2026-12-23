// Extra volume (past 100%) with Playwright's Chromium and Peridot loaded unpacked, local pages only.
// Each kind of source is measured through a capture of the tab's real output at 100%, 150%, 50% and
// back at 100%. Sources Peridot can boost must get louder by the slider curve; sources it can't
// (cross-origin files without CORS, a redirect to one, a WebRTC call) must stay exactly at 100%,
// never quieter, and the popup must say so. A boosted player that switches to such a source must
// keep playing at 100%, and so must one the page starts capturing itself.
//   cd tests && node boost.mjs
// Silent like shots.mjs (see launch()).
import { startServer, launch } from "./lib.mjs";

const { server, port } = await startServer();
const A = `http://127.0.0.1:${port}`;
const { ctx, sw, extId, assertSilent } = await launch();
const fails = [];
const check = (ok, msg) => {
  console.log((ok ? "  ok   " : "  FAIL ") + msg);
  if (!ok) fails.push(msg);
};
const errors = [];
const watch = (p, label) => {
  p.on("pageerror", (e) => errors.push(`${label}: ${e.message}`));
  p.on("console", (m) => m.type() === "error" && !/favicon/.test(m.text()) && errors.push(`${label}: ${m.text()}`));
};
await sw.evaluate(() => chrome.storage.local.set({ extra: true }));
const tabIdOf = (url) => sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url);
const setVol = (id, vol) => sw.evaluate(async ([id, vol]) => {
  await chrome.storage.session.set({ ["t" + id]: vol });
  await chrome.tabs.sendMessage(id, { type: "dial-vol", vol });
}, [id, vol]);
async function level(page) {
  await page.waitForTimeout(600);
  const v = [];
  for (let i = 0; i < 15; i++) {
    v.push(await page.evaluate(() => window.rms()));
    await page.waitForTimeout(70);
  }
  return v.sort((a, b) => a - b)[7];
}
const db = (ratio) => Math.round(200 * Math.log10(ratio)) / 10;
const UP = 50 * Math.log10(1.5); // 150% on the curve: +8.8 dB
const reasonOf = async (id) => {
  const p = await ctx.newPage();
  watch(p, "popup");
  await p.setViewportSize({ width: 300, height: 300 });
  await p.goto(`chrome-extension://${extId}/popup.html?tab=${id}`);
  await p.waitForSelector("#curName:not(:empty)");
  await p.waitForTimeout(1500);
  const r = await p.evaluate(() => {
    const el = document.querySelector("#curReason");
    return { text: el.hidden ? "" : el.textContent, max: document.querySelector("#curBar input").max, fill: document.querySelector("#curBar").style.getPropertyValue("--fill") };
  });
  await p.close();
  return r;
};

const EXPECT = { same: "boost", detached: "boost", video: "boost", cors: "boost", pagewa: "boost", webaudio: "boost", cross: "capped", redirect: "capped", webrtc: "capped" };
const rows = [];
for (const [kind, want] of Object.entries(EXPECT)) {
  console.log(`[${kind}]`);
  const url = `${A}/boost.html?kind=${kind}`;
  const page = await ctx.newPage();
  watch(page, kind);
  await page.goto(url);
  await page.click("#start");
  await page.waitForFunction(() => window.started === true);
  const id = await tabIdOf(url);
  const full = await level(page);
  await setVol(id, 150);
  await page.waitForTimeout(2000);
  const up = await level(page);
  const pop = await reasonOf(id);
  await page.bringToFront();
  await assertSilent(`${kind} at 150%`);
  check(full > 0.01, `${kind}: plays at 100% (rms ${full.toFixed(3)})`);
  check(pop.max === "200" && pop.fill.includes("boost"), `${kind}: popup slider goes to 200 and is orange at 150%`);
  if (want === "boost") {
    check(Math.abs(db(up / full) - UP) < 1, `${kind}: 150% is louder by the curve (${db(up / full)} dB, expected +${UP.toFixed(1)})`);
    check(pop.text === "", `${kind}: popup shows no cap note`);
  } else {
    check(Math.abs(db(up / full)) < 0.5, `${kind}: capped at exactly 100%, not quieter (${db(up / full)} dB)`);
    check(/100/.test(pop.text), `${kind}: popup says it can't go past 100% ("${pop.text}")`);
  }
  let switched = null;
  if (kind === "detached") {
    // A detached player moving on to its next track is boosted again.
    await page.evaluate(() => window.switchTo("next"));
    await page.waitForTimeout(2000);
    const next = await level(page);
    check(Math.abs(db(next / full) - UP) < 1, `detached: after a track change it goes past 100% again (${db(next / full)} dB)`);
  }
  if (kind === "same") {
    // The page mutes and unmutes its boosted element.
    await page.evaluate(() => (document.querySelector("audio").muted = true));
    const mutedLvl = await level(page);
    await page.evaluate(() => (document.querySelector("audio").muted = false));
    const unmutedLvl = await level(page);
    check(mutedLvl < 0.001 && Math.abs(db(unmutedLvl / full) - UP) < 1, `same: the page muting its boosted element mutes it (${mutedLvl.toFixed(4)}), unmuting brings the boost back (${db(unmutedLvl / full)} dB)`);
    // A boosted player moving on to a file it can't boost: plays on at 100%.
    await page.evaluate(() => window.switchTo("cross"));
    switched = await level(page);
    check(Math.abs(db(switched / full)) < 0.5, `same: after switching to a cross-origin file it plays at 100% (${db(switched / full)} dB)`);
    await page.evaluate(() => window.switchTo("same"));
    await page.waitForTimeout(2000);
    const again = await level(page);
    check(Math.abs(db(again / full) - UP) < 1, `same: back on a boostable file it goes past 100% again (${db(again / full)} dB)`);
    // Something Peridot can't see captures the element too (another extension, in its own world):
    // Peridot's capture goes silent, and its watchdog must hand the element back to its own output.
    const cdp = await ctx.newCDPSession(page);
    const { frameTree } = await cdp.send("Page.getFrameTree");
    const { executionContextId } = await cdp.send("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "other-extension" });
    await cdp.send("Runtime.evaluate", { contextId: executionContextId, expression: "window.theirs = document.querySelector('audio').captureStream(); 1" });
    await page.waitForTimeout(1500);
    const other = await level(page);
    check(Math.abs(db(other / full)) < 0.5, `same: captured from elsewhere, the watchdog brings it back to 100% (${db(other / full)} dB)`);
    await cdp.detach();
    // The page captures the element itself: in Chrome that silences Peridot's capture, so the boost
    // must step aside first and the element play on at 100%.
    await page.evaluate(() => window.pageCapture());
    const capt = await level(page);
    check(Math.abs(db(capt / full)) < 0.5, `same: the page capturing the element keeps it playing at 100% (${db(capt / full)} dB)`);
    check(/100/.test((await reasonOf(id)).text), "same: while the page captures it, the popup says it can't go past 100%");
    await page.bringToFront();
  }
  await setVol(id, 50);
  const half = await level(page);
  check(Math.abs(db(half / full) + 15.05) < 1, `${kind}: 50% after a boost is on the curve (${db(half / full)} dB)`);
  await setVol(id, 100);
  const back = await level(page);
  check(Math.abs(db(back / full)) < 0.5, `${kind}: 100% restores (${db(back / full)} dB)`);
  if (kind !== "webaudio") check(Math.abs((await page.evaluate(() => window.pageVolume())) - 0.2) < 1e-6, `${kind}: page reads its own volume`);
  rows.push({ kind, at100: +full.toFixed(3), "150% dB": db(up / full), "50% dB": db(half / full), "back dB": db(back / full), note: pop.text || "-", switched: switched === null ? "" : db(switched / full) });
  await page.close();
}
console.table(rows);

// Extra volume off with a value past 100% still stored (e.g. left from before it was turned off):
// a page loading in that tab gets 100%, never more.
{
  console.log("[extra off]");
  await sw.evaluate(() => chrome.storage.local.set({ extra: false }));
  const url = `${A}/boost.html?kind=same`;
  const page = await ctx.newPage();
  watch(page, "extra off");
  await page.goto(url);
  await page.click("#start");
  await page.waitForFunction(() => window.started === true);
  const id = await tabIdOf(url);
  const full = await level(page);
  await sw.evaluate((id) => chrome.storage.session.set({ ["t" + id]: 150 }), id);
  await page.reload();
  await page.click("#start");
  await page.waitForFunction(() => window.started === true);
  await page.waitForTimeout(2000);
  const after = await level(page);
  check(Math.abs(db(after / full)) < 0.5, `extra off: a stored 150% loads as 100% (${db(after / full)} dB)`);
  await page.close();
}
check(errors.length === 0, `no page or popup errors${errors.length ? ": " + errors.join(" | ") : ""}`);
await ctx.close();
server.close();
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
