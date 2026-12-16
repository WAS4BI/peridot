// Quiet tabs stay listed: Chrome's "audible" follows the real output level, so a tab Peridot turned
// down (3%, 0%) or that is muted can stop counting as audible while it still plays. Such a tab must
// stay in "Other tabs playing sound" and, as the current tab, must not say "Not playing right now".
// A tab that really stopped (paused) still drops off. A private (incognito) tab turned down to 3% stays
// listed too, from a regular tab's popup, with its name hidden.
//   cd tests && node lowvol.mjs
// Silent like shots.mjs (see launch()).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { startServer, launch, root } from "./lib.mjs";

const { server, port } = await startServer();
const A = `http://127.0.0.1:${port}`;
const fails = [];
const check = (ok, msg) => {
  console.log((ok ? "  ok   " : "  FAIL ") + msg);
  if (!ok) fails.push(msg);
};

const { ctx, extId, assertSilent, allowIncognito } = await launch();
// Like a user who turned on "Allow in Incognito" for Peridot. Reloads Peridot, so before any tab.
const sw = await allowIncognito();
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
// A private tab, opened in an incognito window (Playwright doesn't drive it; Peridot's worker does).
const privUrl = `${A}/case.html?kind=audio&nometer=1&autostart=1&title=${encodeURIComponent("Secret call")}&a=7`;
await sw.evaluate((url) => chrome.windows.create({ incognito: true, url }), privUrl);
const priv = { id: null, title: "Secret call" };
for (let i = 0; i < 50 && !priv.id; i++) priv.id = await tabIdOf(privUrl) ?? (await new Promise((r) => setTimeout(r, 100)), null);
check(await sw.evaluate(async (id) => (await chrome.tabs.get(id)).incognito, priv.id), "private tab is in an incognito window");
for (const t of [low, zero, muted, paused, embed, priv]) check(await audibleWait(t.id, true), `${t.title}: audible at 100%`);
await assertSilent("6 tabs playing");

await setVol(low.id, 3);
await setVol(zero.id, 0);
await setVol(embed.id, 3);
await setVol(priv.id, 3);
await setMuted(muted.id, true);
await paused.page.evaluate(() => document.querySelector("audio").pause());
await audibleWait(paused.id, false);
await audibleWait(zero.id, false);
await audibleWait(low.id, false);
await audibleWait(embed.id, false);
await audibleWait(priv.id, false);
// Chrome turns "audible" off a couple of seconds after the sound goes quiet.
await new Promise((r) => setTimeout(r, 2500));
console.log(`  chrome audible now: 3% ${await audible(low.id)}, 0% ${await audible(zero.id)}, muted ${await audible(muted.id)}, embed 3% ${await audible(embed.id)}, private 3% ${await audible(priv.id)}, paused ${await audible(paused.id)}`);

{
  const popup = await openPopup(here.id);
  const names = await listed(popup);
  check(names.some((n) => n.endsWith(low.title)), `playing at 3% is listed (${JSON.stringify(names)})`);
  check(names.some((n) => n.endsWith(zero.title)), `playing at 0% is listed`);
  check(names.some((n) => n.endsWith(muted.title)), `playing muted is listed`);
  check(names.some((n) => n.endsWith(embed.title)), `embed playing at 3% is listed`);
  check(!names.some((n) => n.endsWith(paused.title)), `paused tab is not listed`);
  // The private tab at 3%: listed, private look, name and site hidden (not anywhere in the popup).
  const p = await popup.evaluate(([title, host]) => {
    const r = [...document.querySelectorAll("#list .row")].find((r) => r.classList.contains("priv"));
    return r && {
      name: r.querySelector(".tablink span").textContent,
      eye: !r.querySelector(".eye").hidden,
      glyph: r.querySelector(".fav").classList.contains("glyph"),
      leak: document.documentElement.outerHTML.includes(title) || document.documentElement.outerHTML.includes(host),
    };
  }, [priv.title, "a=7"]);
  check(p && p.name === "Private tab" && p.eye && p.glyph && !p.leak, `private tab playing at 3% is listed from a regular tab, name hidden (${JSON.stringify(p)})`);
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
await ctx.close();

// ---- an older page.js already in charge (a tab left open across the update to this version) ----
// The old copy (0.2.3, from git) keeps the tab and never answers "is it playing": the new copy must
// answer for it, once. And two new copies in one tab: still one answer.
console.log("[older page.js in charge]");
{
  const oldPage = execFileSync("git", ["show", "1800985:page.js"], { cwd: root }).toString();
  const newPage = readFileSync(path.join(root, "page.js"), "utf8");
  const { ctx, assertSilent, loadExtension } = await launch({ extension: false });
  const old = await ctx.newPage();
  const oldUrl = `${A}/case.html?kind=audio&nometer=1&autostart=1&title=${encodeURIComponent("Old copy")}&a=8`;
  await old.goto(oldUrl);
  await old.addScriptTag({ content: oldPage }); // as if Peridot 0.2.3 had put it there
  const extId = await loadExtension(); // installs this version: onInstalled adds the new scripts to the open tab
  const xsw = ctx.serviceWorkers().find((w) => w.url().includes(extId)) || await ctx.waitForEvent("serviceworker", { predicate: (w) => w.url().includes(extId) });
  const xid = async (url) => {
    for (let i = 0; i < 50; i++) {
      const id = await xsw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url);
      if (id) return id;
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const oldId = await xid(oldUrl);
  const fresh = await ctx.newPage();
  const freshUrl = `${A}/case.html?kind=audio&nometer=1&autostart=1&title=${encodeURIComponent("Twice")}&a=9`;
  await fresh.goto(freshUrl);
  const freshId = await xid(freshUrl);
  const hereX = await ctx.newPage();
  const hereUrl = `${A}/case.html?kind=audio&nometer=1&title=Here&a=10`;
  await hereX.goto(hereUrl);
  const hereId = await xid(hereUrl);
  await fresh.waitForTimeout(1500);
  await fresh.addScriptTag({ content: newPage }); // a second new copy in the same tab
  // Every answer page.js copies give to one question, in the main world.
  const answers = (page) => page.evaluate(() => {
    const got = [];
    const on = (e) => got.push(e.detail);
    window.addEventListener("dial-3f8a1c-say-play", on);
    window.dispatchEvent(new Event("dial-3f8a1c-ask-play"));
    window.removeEventListener("dial-3f8a1c-say-play", on);
    return got;
  });
  const sv = (id, vol) => xsw.evaluate(async ([id, vol]) => {
    await chrome.storage.session.set({ ["t" + id]: vol });
    await chrome.tabs.sendMessage(id, { type: "dial-vol", vol });
  }, [id, vol]);
  check(await old.evaluate(() => window[Symbol.for("dial-3f8a1c-play")] === true), "old tab: the new copy stood down and set the play marker");
  await sv(oldId, 3);
  await sv(freshId, 3);
  const audibleX = (id) => xsw.evaluate(async (id) => (await chrome.tabs.get(id)).audible, id);
  for (let i = 0; i < 50 && ((await audibleX(oldId)) || (await audibleX(freshId))); i++) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 2500));
  const level = await old.evaluate(() => document.querySelector("audio").volume);
  check(level === 0.8, `old copy in charge: the page still reads its own volume (${level})`);
  check(JSON.stringify(await answers(old)) === "[true]", `old copy in charge, playing at 3%: one answer, playing (${JSON.stringify(await answers(old))}, chrome audible ${await audibleX(oldId)})`);
  check(JSON.stringify(await answers(fresh)) === "[true]", `two new copies, playing at 3%: one answer, playing (${JSON.stringify(await answers(fresh))})`);
  const pop = async (tabId) => {
    const p = await ctx.newPage();
    p.on("pageerror", (e) => errors.push(e.message));
    await p.setViewportSize({ width: 300, height: 600 });
    await p.goto(`chrome-extension://${extId}/popup.html?tab=${tabId}`);
    await p.waitForSelector("#curName:not(:empty)");
    await p.waitForTimeout(800);
    return p;
  };
  const names = await listed(await pop(hereId));
  check(names.includes("Old copy") && names.includes("Twice"), `old-copy tab and twice-injected tab at 3% are listed (${JSON.stringify(names)})`);
  const h = await hint(await pop(oldId));
  check(!h.hint && !h.black, `old-copy tab as the current tab at 3%: no hint (${JSON.stringify(h)})`);
  await old.evaluate(() => document.querySelector("audio").pause());
  await fresh.evaluate(() => document.querySelector("audio").pause());
  check(JSON.stringify(await answers(old)) === "[false]" && JSON.stringify(await answers(fresh)) === "[false]", `paused: one answer each, not playing (${JSON.stringify(await answers(old))} ${JSON.stringify(await answers(fresh))})`);
  await assertSilent("older page.js");
  await ctx.close();
}

check(errors.length === 0, `no popup errors${errors.length ? ": " + errors.join(" | ") : ""}`);
server.close();
console.log(fails.length ? `${fails.length} FAILED` : "ALL PASSED");
process.exit(fails.length ? 1 : 0);
