// Quiet tabs stay listed: Chrome's "audible" follows the real output level, so a tab Peridot turned
// down (3%, 0%) or that is muted can stop counting as audible while it still plays. Such a tab must
// stay in "Other tabs playing sound" and, as the current tab, must not say "Not playing right now".
// A tab that really stopped (paused) still drops off.
//   cd tests && node lowvol.mjs
// Silent like shots.mjs (see launch()).
import { startServer, launch } from "./lib.mjs";

const { server, port } = await startServer();
const A = `http://127.0.0.1:${port}`;
const fails = [];
const check = (ok, msg) => {
  console.log((ok ? "  ok   " : "  FAIL ") + msg);
  if (!ok) fails.push(msg);
};

const { ctx, sw, extId, assertSilent } = await launch();
const tabIdOf = (url) => sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url);
const mk = async (title, extra = "", kind = "audio") => {
  const url = `${A}/case.html?kind=${kind}&nometer=1&title=${encodeURIComponent(title)}${extra}`;
  const p = await ctx.newPage();
  await p.goto(url);
  return { page: p, id: await tabIdOf(url), title };
};
const audibleWait = (id, want) => sw.evaluate(async ([id, want]) => {
  for (let i = 0; i < 50 && (await chrome.tabs.get(id)).audible !== want; i++) await new Promise((r) => setTimeout(r, 100));
  return (await chrome.tabs.get(id)).audible;
}, [id, want]);
const audible = (id) => sw.evaluate(async (id) => (await chrome.tabs.get(id)).audible, id);
// What the popup does when the slider moves: store it and tell the tab.
const setVol = (id, vol) => sw.evaluate(async ([id, vol]) => {
  await chrome.storage.session.set({ ["t" + id]: vol });
  await chrome.tabs.sendMessage(id, { type: "dial-vol", vol });
}, [id, vol]);
const setMuted = (id, muted) => sw.evaluate(([id, muted]) => chrome.tabs.update(id, { muted }), [id, muted]);
const errors = [];
const openPopup = async (tabId) => {
  const popup = await ctx.newPage();
  popup.on("pageerror", (e) => errors.push(e.message));
  popup.on("console", (m) => m.type() === "error" && !/favicon/.test(m.text()) && errors.push(m.text()));
  await popup.setViewportSize({ width: 300, height: 600 });
  await popup.goto(`chrome-extension://${extId}/popup.html?tab=${tabId}`);
  await popup.waitForSelector("#curName:not(:empty)");
  await popup.waitForTimeout(800);
  return popup;
};
const listed = (popup) => popup.evaluate(() => [...document.querySelectorAll("#list .row .tablink span")].map((s) => s.textContent));
const hint = (popup) => popup.evaluate(() => {
  const q = document.querySelector("#curQuiet");
  return { hint: !q.classList.contains("off"), black: document.querySelector("#curBar").classList.contains("silent") };
});

const low = await mk("Quiet three", "&autostart=1&a=1");
const zero = await mk("Quiet zero", "&autostart=1&a=2");
const muted = await mk("Quiet muted", "&autostart=1&a=3");
const paused = await mk("Will pause", "&autostart=1&a=4");
// Sound from a cross-origin embed (like a YouTube player on another site), nothing in the top frame.
const embed = await mk("Quiet embed", `&frame=${encodeURIComponent(`http://localhost:${port}/frame.html`)}&a=6`, "iframe");
const here = await mk("Here", "&a=5");
for (const t of [low, zero, muted, paused, embed]) check(await audibleWait(t.id, true), `${t.title}: audible at 100%`);
await assertSilent("5 tabs playing");

await setVol(low.id, 3);
await setVol(zero.id, 0);
await setVol(embed.id, 3);
await setMuted(muted.id, true);
await paused.page.evaluate(() => document.querySelector("audio").pause());
await audibleWait(paused.id, false);
await audibleWait(zero.id, false);
await audibleWait(low.id, false);
await audibleWait(embed.id, false);
// Chrome turns "audible" off a couple of seconds after the sound goes quiet.
await new Promise((r) => setTimeout(r, 2500));
console.log(`  chrome audible now: 3% ${await audible(low.id)}, 0% ${await audible(zero.id)}, muted ${await audible(muted.id)}, embed 3% ${await audible(embed.id)}, paused ${await audible(paused.id)}`);

{
  const popup = await openPopup(here.id);
  const names = await listed(popup);
  check(names.some((n) => n.endsWith(low.title)), `playing at 3% is listed (${JSON.stringify(names)})`);
  check(names.some((n) => n.endsWith(zero.title)), `playing at 0% is listed`);
  check(names.some((n) => n.endsWith(muted.title)), `playing muted is listed`);
  check(names.some((n) => n.endsWith(embed.title)), `embed playing at 3% is listed`);
  check(!names.some((n) => n.endsWith(paused.title)), `paused tab is not listed`);
  // Live: with this popup open, the listed 3% tab goes to 0% and must stay.
  await setVol(low.id, 0);
  await new Promise((r) => setTimeout(r, 3000));
  check((await listed(popup)).some((n) => n.endsWith(low.title)), `live: tab turned to 0% while the popup is open stays listed`);
  // Live: a listed tab that stops playing (and goes quiet) drops off.
  await zero.page.evaluate(() => document.querySelector("audio").pause());
  await muted.page.evaluate(() => document.querySelector("audio").pause());
  await setMuted(muted.id, false);
  await new Promise((r) => setTimeout(r, 3000));
  const after = await listed(popup);
  check(after.some((n) => n.endsWith(low.title)), `live: still-playing 0% tab still listed after others change (${JSON.stringify(after)})`);
  await popup.close();
  const again = await listed(await openPopup(here.id));
  check(!again.some((n) => n.endsWith(zero.title)) && !again.some((n) => n.endsWith(muted.title)), `stopped tabs drop off on the next open (${JSON.stringify(again)})`);
}

{
  await setVol(low.id, 3);
  await new Promise((r) => setTimeout(r, 2500));
  const popup = await openPopup(low.id);
  const h = await hint(popup);
  check(!h.hint && !h.black, `current tab playing at 3%: no hint, usual bar (${JSON.stringify(h)}, chrome audible ${await audible(low.id)})`);
  const h2 = await hint(await openPopup(paused.id));
  check(h2.hint && h2.black, `current tab paused: hint and black bar (${JSON.stringify(h2)})`);
}

await assertSilent("end");
check(errors.length === 0, `no popup errors${errors.length ? ": " + errors.join(" | ") : ""}`);
await ctx.close();
server.close();
console.log(fails.length ? `${fails.length} FAILED` : "ALL PASSED");
process.exit(fails.length ? 1 : 0);
