// Screenshots of extra volume: the popup with a tab past 100% (orange) and another tab that can't
// go past it (its note), and the settings page, in a few languages.
//   cd tests && node extra-shots.mjs [en es ja ...]     (no argument: en es ja)
// Screenshots go to ../test-shots/extra-<code>-popup.png and extra-<code>-settings.png.
// Silent like shots.mjs (see launch()).
import path from "node:path";
import { mkdirSync } from "node:fs";
import { root, startServer, launch } from "./lib.mjs";

const shots = path.join(root, "test-shots");
mkdirSync(shots, { recursive: true });
const codes = process.argv.slice(2).length ? process.argv.slice(2) : ["en", "es", "ja"];
const { server, port } = await startServer();
const A = `http://127.0.0.1:${port}`;
const fails = [];
const check = (ok, msg) => {
  console.log((ok ? "  ok   " : "  FAIL ") + msg);
  if (!ok) fails.push(msg);
};

for (const code of codes) {
  console.log(`[${code}]`);
  const { ctx, sw, extId, assertSilent } = await launch({ lang: code.replace("_", "-") });
  const errors = [];
  const watch = (p) => {
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("console", (m) => m.type() === "error" && !/favicon/.test(m.text()) && errors.push(m.text()));
  };
  await sw.evaluate(() => chrome.storage.local.set({ extra: true }));
  const tabIdOf = (url) => sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url);
  const setVol = (id, vol) => sw.evaluate(async ([id, vol]) => {
    await chrome.storage.session.set({ ["t" + id]: vol });
    await chrome.tabs.sendMessage(id, { type: "dial-vol", vol });
  }, [id, vol]);
  const open = async (kind) => {
    const url = `${A}/boost.html?kind=${kind}&nometer=1`;
    const p = await ctx.newPage();
    watch(p);
    await p.goto(url);
    await p.click("#start");
    await p.waitForFunction(() => window.started === true);
    return { p, id: await tabIdOf(url) };
  };
  const cur = await open("same");
  const other = await open("cross");
  await setVol(cur.id, 150);
  await setVol(other.id, 130);
  await cur.p.waitForTimeout(2500);
  await assertSilent("two tabs past 100%");

  const popup = await ctx.newPage();
  watch(popup);
  await popup.setViewportSize({ width: 300, height: 420 });
  await popup.goto(`chrome-extension://${extId}/popup.html?tab=${cur.id}`);
  await popup.waitForSelector("#list .row");
  await popup.waitForTimeout(2000);
  const st = await popup.evaluate(() => ({
    fill: document.querySelector("#curBar").style.getPropertyValue("--fill"),
    curNote: document.querySelector("#curReason").hidden,
    rowNote: document.querySelector("#list .row .reason").hidden ? "" : document.querySelector("#list .row .reason").textContent,
    over: [...document.querySelectorAll("h1,h2,p,a,.val,span,button,label")].filter((e) => e.offsetParent && e.getBoundingClientRect().right > document.body.getBoundingClientRect().right + 0.5).length,
  }));
  check(st.fill.includes("boost") && st.curNote, `${code}: current tab at 150% is orange, no note`);
  check(st.rowNote.length > 0, `${code}: the other tab says it can't go past 100% ("${st.rowNote}")`);
  check(st.over === 0, `${code}: nothing sticks out of the popup`);
  const h = await popup.evaluate(() => document.body.scrollHeight);
  await popup.setViewportSize({ width: 300, height: h });
  await popup.screenshot({ path: path.join(shots, `extra-${code}-popup.png`) });

  const opt = await ctx.newPage();
  watch(opt);
  await opt.setViewportSize({ width: 720, height: 360 });
  await opt.goto(`chrome-extension://${extId}/options.html`);
  await opt.waitForTimeout(400);
  const o = await opt.evaluate(() => ({
    title: document.title,
    on: document.querySelector("#extra").checked,
    kofi: document.querySelector(".kofi").href,
    kofiText: document.querySelector(".kofi").textContent.trim(),
    img: document.querySelector(".kofi img").naturalWidth,
  }));
  check(o.on, `${code}: settings page shows extra volume on`);
  check(o.kofi === "https://ko-fi.com/K3B428Z3ZF" && o.img > 0 && o.kofiText && !o.kofiText.includes("__MSG"), `${code}: Ko-fi button "${o.kofiText}" with its cup`);
  await opt.screenshot({ path: path.join(shots, `extra-${code}-settings.png`) });
  // Turning it off brings tabs past 100% back to 100%.
  await opt.click("#extra");
  await opt.waitForTimeout(500);
  const after = await sw.evaluate(async ([a, b]) => Object.values(await chrome.storage.session.get(["t" + a, "t" + b])), [cur.id, other.id]);
  check(after.every((v) => v === 100), `${code}: turning extra volume off sets tabs past 100% back to 100% (${after})`);
  check(errors.length === 0, `${code}: no errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  await ctx.close();
}
server.close();
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
