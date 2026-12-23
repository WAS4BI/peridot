// Remember volume per site and the volume on the toolbar icon, with Playwright's Chromium and Peridot
// loaded unpacked, local pages only (the site is 127.0.0.1). Measures real output like shots.mjs.
//   cd tests && node site.mjs
// Silent like shots.mjs (see launch()).
import { startServer, launch } from "./lib.mjs";

const { server, port } = await startServer();
const A = `http://127.0.0.1:${port}`;
const SITE = "127.0.0.1";
const { ctx, extId, assertSilent, allowIncognito } = await launch();
const sw = await allowIncognito();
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tabIdOf = (url) => sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url);
const local = (k) => sw.evaluate(async (k) => (await chrome.storage.local.get(k))[k], k);
const badgeOf = (id) => sw.evaluate(async (id) => ({
  text: await chrome.action.getBadgeText({ tabId: id }),
  color: await chrome.action.getBadgeBackgroundColor({ tabId: id }),
}), id);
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
async function openPage(q) {
  const url = `${A}/boost.html?kind=same&${q}`;
  const page = await ctx.newPage();
  watch(page, q);
  await page.goto(url);
  await page.click("#start");
  await page.waitForFunction(() => window.started === true);
  return { page, url, id: await tabIdOf(url) };
}
async function openPopup(id) {
  const p = await ctx.newPage();
  watch(p, "popup");
  await p.setViewportSize({ width: 300, height: 400 });
  await p.goto(`chrome-extension://${extId}/popup.html?tab=${id}`);
  await p.waitForSelector("#curName:not(:empty)");
  await p.waitForTimeout(500);
  return p;
}
const slide = (p, v) => p.evaluate((v) => {
  const i = document.querySelector("#curBar input");
  i.value = String(v);
  i.dispatchEvent(new Event("input", { bubbles: true }));
}, v);
const remember = (p) => p.evaluate(() => {
  const l = document.querySelector("#curRemember");
  return { shown: !l.hidden, on: l.querySelector("input").checked };
});

console.log("[remember for this site]");
const one = await openPage("a=1");
const full = await level(one.page);
let pop = await openPopup(one.id);
check((await remember(pop)).shown && !(await remember(pop)).on, "the switch shows on a web page, off");
await slide(pop, 50);
await pop.click("#curRemember");
await sleep(300);
check((await local("sites"))?.[SITE] === 50, `turned on at 50%: saved ${JSON.stringify(await local("sites"))}`);
await slide(pop, 30);
await sleep(600);
check((await local("sites"))?.[SITE] === 30, `moving the bar keeps the site's volume: ${JSON.stringify(await local("sites"))}`);
await pop.close();
// The popup closed right after a move: the site still gets the new volume.
pop = await openPopup(one.id);
await slide(pop, 35);
await sleep(100);
await pop.close();
await sleep(400);
check((await local("sites"))?.[SITE] === 35, `popup closed 100 ms after a move: still saved ${JSON.stringify(await local("sites"))}`);
pop = await openPopup(one.id);
await slide(pop, 30);
await pop.close();
await sleep(400);
await one.page.bringToFront();
check(Math.abs(db((await level(one.page)) / full) + 26.14) < 1, "that tab plays at 30%");

// Another tab on the same site opens at the remembered volume.
const two = await openPage("a=2");
const at = await level(two.page);
await sw.evaluate(async (id) => {
  await chrome.storage.session.set({ ["t" + id]: 100 });
  await chrome.tabs.sendMessage(id, { type: "dial-vol", vol: 100 });
}, two.id);
const ref = await level(two.page);
check(Math.abs(db(at / ref) + 26.14) < 1, `a new tab on the site opens at 30% (${db(at / ref)} dB)`);
await assertSilent("two tabs");

console.log("[badge]");
await sleep(300);
const b1 = await badgeOf(one.id);
check(b1.text === "30%" && b1.color.join() === "183,216,50,255", `a tab at 30% shows "30%" in green (${b1.text}, ${b1.color})`);
check((await badgeOf(two.id)).text === "", "a tab at 100% shows nothing");
await sw.evaluate(() => chrome.storage.local.set({ extra: true }));
pop = await openPopup(two.id);
await slide(pop, 150);
await sleep(300);
const b2 = await badgeOf(two.id);
check(b2.text === "150%" && b2.color.join() === "255,155,61,255", `past 100% it's orange (${b2.text}, ${b2.color})`);
await one.page.reload();
await one.page.click("#start");
await sleep(500);
// Tab two moved the remembered site to 150%, so tab one loads its page again at 150%.
const b3 = await badgeOf(one.id);
check(b3.text === "150%", `reloaded, a tab on the site takes its remembered 150%, and the badge says so (${b3.text})`);

console.log("[settings page]");
const opt = await ctx.newPage();
watch(opt, "settings");
await opt.setViewportSize({ width: 720, height: 600 });
await opt.goto(`chrome-extension://${extId}/options.html`);
await opt.waitForTimeout(400);
const rows = await opt.evaluate(() => [...document.querySelectorAll("#sites li")].map((li) => li.textContent));
check(rows.length === 1 && rows[0].includes(SITE) && rows[0].includes("150"), `the site is listed with its volume (${rows})`);
await opt.screenshot({ path: "../test-shots/site-settings.png" });
await opt.click("#badge");
await sleep(400);
check((await badgeOf(one.id)).text === "" && (await badgeOf(two.id)).text === "", "turning the icon volume off clears every badge");
await opt.click("#badge");
await sleep(400);
check((await badgeOf(one.id)).text === "150%", "turning it back on shows them again");
await opt.click("#sites li button");
await sleep(400);
check(Object.keys((await local("sites")) || {}).length === 0, "Remove forgets the site");
check(await opt.evaluate(() => !document.querySelector("#sitesEmpty").hidden), "the empty line shows");
await pop.reload();
await pop.waitForTimeout(500);
check(!(await remember(pop)).on, "the popup switch is off after removing");
await pop.screenshot({ path: "../test-shots/site-popup.png" });

console.log("[extra off, private tabs]");
await sw.evaluate((s) => chrome.storage.local.set({ extra: false, sites: { [s]: 150 } }), SITE);
const three = await openPage("a=3");
await sleep(300);
check(await sw.evaluate(async (id) => (await chrome.storage.session.get("t" + id))["t" + id], three.id) === 100, "with extra volume off a site remembered at 150% opens at 100%");
const privUrl = `${A}/boost.html?kind=same&a=4`;
await sw.evaluate((url) => chrome.windows.create({ incognito: true, url }), privUrl);
let privId = null;
for (let i = 0; i < 50 && !privId; i++) privId = (await tabIdOf(privUrl)) ?? (await sleep(100), null);
await sleep(500);
const ppop = await openPopup(privId);
check(!(await remember(ppop)).shown, "no remember switch on a private tab");
const privVol = await sw.evaluate(async (id) => (await chrome.storage.session.get("t" + id))["t" + id], privId);
check(privVol === undefined, `a private tab on a remembered site keeps its own volume (stored: ${privVol})`);
await slide(ppop, 40);
await sleep(400);
check((await local("sites"))?.[SITE] === 150, `moving a private tab's bar doesn't change the remembered site (${JSON.stringify(await local("sites"))})`);

check(errors.length === 0, `no errors${errors.length ? ": " + errors.join(" | ") : ""}`);
await ctx.close();
server.close();
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
