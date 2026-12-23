// Firefox runtime check of the Firefox build (dist/firefox, from pack.mjs): installs it as a temporary
// add-on in a headless Firefox with its own throwaway profile (never the user's), plays sound on local
// test pages and checks volume, mute, the popup and the pages Peridot can't reach. It also prints what
// Firefox reports (audible at low volume and when muted, favIconUrl) to compare with Chrome.
//   cd tests && node pack.mjs && node firefox.mjs
// FIREFOX=<path to firefox.exe> to use another build. Screenshots go to ../test-shots/firefox-*.png.
//
// Silent: media.cubeb.force_mock_context gives Firefox a fake audio backend, so nothing reaches the
// speakers while tabs still play; media.volume_scale=0 on top. On Windows the script checks that no
// process of this Firefox has an active audio session and stops if one does (Firefox opens one
// inactive session at startup, before any page plays; it stays inactive).
// CONTROL=1 is the check's own control, and runs nothing else: the real backend with a running
// AudioContext that has no source (a real output stream of silence), where the check must see an
// active session.
//
// Volumes are read by a small test-only add-on (firefox-probe/): its content script sees page objects
// through Firefox's Xray wrappers, so it reads the volume really applied to each element, not the
// page's own value that Peridot hands back to the page.
import { Builder, By } from "selenium-webdriver";
import firefox from "selenium-webdriver/firefox.js";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { root, here, startServer } from "./lib.mjs";

const build = path.join(root, "dist", "firefox");
if (!existsSync(path.join(build, "manifest.json"))) {
  console.log("no dist/firefox: run node pack.mjs first");
  process.exit(1);
}
const shots = path.join(root, "test-shots");
mkdirSync(shots, { recursive: true });
const control = Boolean(process.env.CONTROL);
const fails = [];
const check = (ok, msg) => {
  console.log((ok ? "  ok   " : "  FAIL ") + msg);
  if (!ok) fails.push(msg);
};
const note = (msg) => console.log("  info " + msg);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { server, port } = await startServer();
const A = `http://127.0.0.1:${port}`;
// Second origin for the cross-origin frame, and a small PDF for Firefox's PDF viewer.
const pdf = Buffer.from(
  "%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj " +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);
const other = http.createServer((req, res) => {
  if (req.url.startsWith("/doc.pdf")) {
    res.setHeader("content-type", "application/pdf");
    return res.end(pdf);
  }
  if (req.url === "/icon.png") {
    res.setHeader("content-type", "image/png");
    return res.end(readFileSync(path.join(root, "icons", "icon16.png")));
  }
  res.setHeader("content-type", "text/html");
  if (req.url === "/iconpage") return res.end(`<!doctype html><title>Http icon</title><link rel="icon" href="/icon.png">`);
  res.end(`<!doctype html><title>Frame</title><audio id="a" src="${A}/tone.wav" loop autoplay></audio>` +
    `<script>document.getElementById("a").volume = 0.5</script>`);
});
await new Promise((r) => other.listen(0, "127.0.0.1", r));
const B = `http://localhost:${other.address().port}`;

const profile = mkdtempSync(path.join(tmpdir(), "peridot-ff-"));
const PERIDOT = "0d1e2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b";
const PROBE = "9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a";
const opts = new firefox.Options()
  .addArguments("-headless", "-profile", profile, "-width=1100", "-height=900")
  .setPreference("media.autoplay.default", 0)
  .setPreference("media.autoplay.blocking_policy", 0)
  .setPreference("media.volume_scale", "0.0")
  .setPreference("media.cubeb.force_mock_context", !control)
  .setPreference("extensions.webextensions.uuids", JSON.stringify({ "peridot@was4bi": PERIDOT, "probe@peridot.test": PROBE }))
  // No update in the middle of a run: an update restart comes back without -headless.
  .setPreference("app.update.disabledForTesting", true)
  .setPreference("browser.shell.checkDefaultBrowser", false)
  .setPreference("datareporting.policy.dataSubmissionEnabled", false)
  .setPreference("toolkit.telemetry.reportingpolicy.firstRun", false);
if (process.env.FIREFOX) opts.setBinary(process.env.FIREFOX);
else if (process.platform === "win32") opts.setBinary("C:\\Program Files\\Mozilla Firefox\\firefox.exe");
// System access: lets WebDriver open and script moz-extension: and about: pages (the popup, the probe).
const service = new firefox.ServiceBuilder().addArguments("--allow-system-access");
const driver = await new Builder().forBrowser("firefox").setFirefoxOptions(opts).setFirefoxService(service).build();
process.on("uncaughtException", async (e) => {
  console.log(e);
  // A crashed Firefox can leave quit() hanging: don't wait for it long.
  await Promise.race([driver.quit().catch(() => {}), sleep(10000)]);
  process.exit(3);
});
process.on("unhandledRejection", (e) => process.emit("uncaughtException", e));
const caps = await driver.getCapabilities();
console.log(`Firefox ${caps.get("browserVersion")}, profile ${profile}`);

// Windows only: stop at once if this Firefox (or any of its child processes) opens a real audio session.
function audioSessions() {
  return execFileSync("powershell", [
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "audio-sessions.ps1"), "-Match", profile, "-Tree",
  ]).toString().trim();
}
async function assertSilent(when) {
  if (process.platform !== "win32") return;
  const s = audioSessions();
  console.log(`  audio check (${when}): ${s}`);
  if (control) return;
  // Firefox's main process keeps one inactive session (state 0) from startup, before any page plays;
  // a stream that really plays makes its session active (state 1).
  if (/:1\b/.test(s)) {
    console.log("ABORT: Firefox opened a real audio output");
    await driver.quit();
    process.exit(2);
  }
}

const handles = new Map(); // url -> window handle
async function open(url) {
  await driver.switchTo().newWindow("tab");
  await driver.get(url);
  const h = await driver.getWindowHandle();
  handles.set(url, h);
  return h;
}
const ctlUrl = `moz-extension://${PROBE}/ctl.html`;
// Runs fn(arg) in the probe's own page, which can use chrome.tabs and chrome.windows.
async function ctl(fn, arg) {
  await driver.switchTo().window(handles.get(ctlUrl));
  return driver.executeAsyncScript(
    `const done = arguments[arguments.length - 1];
     (${fn})(arguments[0]).then(done, (e) => done({ error: String(e) }));`,
    arg ?? null,
  );
}
const tabOf = (url) => ctl(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u) || null, url);
const tabById = (id) => ctl((id) => chrome.tabs.get(id), id);
async function waitTab(id, pred, ms = 5000) {
  let t;
  for (let i = 0; i < ms / 100; i++) {
    t = await tabById(id);
    if (pred(t)) return t;
    await sleep(100);
  }
  return t;
}
// Real volumes in a window (and optionally in its first frame), read by the probe.
async function probe(handle, frame = false) {
  await driver.switchTo().window(handle);
  if (frame) await driver.switchTo().frame(0);
  const r = await driver.executeScript(
    `window.dispatchEvent(new Event("peridot-probe")); return document.documentElement.dataset.probe || null;`,
  );
  await driver.switchTo().defaultContent();
  return r ? JSON.parse(r) : null;
}
const near = (a, b) => Math.abs(a - b) < 0.002;

// Peridot's popup as a tab, for tab id (like the Chrome tests: ?tab= skips the active-tab lookup).
let popupHandle = null;
async function popup(tabId) {
  const url = `moz-extension://${PERIDOT}/popup.html?tab=${tabId}`;
  if (!popupHandle) {
    await driver.switchTo().newWindow("tab");
    popupHandle = await driver.getWindowHandle();
  } else await driver.switchTo().window(popupHandle);
  await driver.get(url);
  await driver.wait(async () => (await driver.executeScript(`return document.querySelector("#curName").textContent`)) !== "", 5000);
  await sleep(700);
  return popupHandle;
}
const inPopup = async (js, ...args) => {
  await driver.switchTo().window(popupHandle);
  return driver.executeScript(js, ...args);
};
// What dragging the current tab's bar does.
const slide = (vol) => inPopup(`const i = document.querySelector("#curBar input"); i.value = String(arguments[0]); i.dispatchEvent(new Event("input"));`, vol);
const state = () => inPopup(`
  const q = (s) => document.querySelector(s);
  return {
    name: q("#curName").textContent,
    reason: q("#curReason").hidden ? null : q("#curReason").textContent,
    bar: Boolean(q("#curBar").offsetParent),
    val: q("#curBar .val").textContent,
    quiet: !q("#curQuiet").classList.contains("off"),
    rows: [...document.querySelectorAll("#list .row")].map((r) => ({
      name: r.querySelector(".tablink span").textContent,
      priv: r.classList.contains("priv"),
      val: r.querySelector(".val").textContent,
      img: r.querySelector(".fav img")?.getAttribute("src") || null,
    })),
    curImg: q("#curFav img")?.getAttribute("src") || null,
  };`);

// ---- control: the real backend, an output stream of silence ----
if (control) {
  console.log("before:", audioSessions());
  await driver.get(`${A}/case.html?kind=none&title=Control`);
  // An AudioContext with no source: a real output stream that carries only silence.
  await driver.executeScript(`window.ac = new AudioContext(); return window.ac.resume();`);
  await sleep(2500);
  const sessions = audioSessions();
  console.log("running:", sessions, await driver.executeScript("return window.ac.state"));
  await driver.quit();
  server.close();
  other.close();
  const ok = /:1\b/.test(sessions);
  console.log(ok ? "CONTROL ok: the check sees this Firefox's active audio session" : "CONTROL FAILED: no active session seen with the real backend");
  process.exit(ok ? 0 : 1);
}

// ---- a tab already playing before Peridot is installed ----
await driver.get("about:blank");
const early = `${A}/case.html?kind=audio&autostart=1&nometer=1&title=Early`;
const earlyH = await open(early);
await sleep(800);

await driver.installWebExtension(path.join(here, "firefox-probe"), { permanent: false, allowPrivateBrowsing: true });
const ext = await driver.installWebExtension(build, { permanent: false, allowPrivateBrowsing: true });
console.log("installed", ext.id ?? ext);
await open(ctlUrl);
await assertSilent("installed, one tab playing");

console.log("[already open tab]");
const earlyTab = await tabOf(early);
check(Boolean(earlyTab), "early tab found");
let t = await waitTab(earlyTab.id, (x) => x.audible);
check(t.audible === true, `early tab audible at 100% (audible=${t.audible})`);
await popup(earlyTab.id);
let s = await state();
check(s.bar && s.reason === null, `popup controls the early tab without a reload (reason: ${s.reason})`);
await slide(50);
await sleep(300);
let p = await probe(earlyH);
const want50 = 0.8 * 0.5 ** 2.5;
check(p && near(p[0].vol, want50), `early tab at 50%: element volume ${p && p[0].vol.toFixed(4)} (want ${want50.toFixed(4)})`);

console.log("[kinds]");
for (const kind of ["audio", "video", "iframe"]) {
  const url = `${A}/case.html?kind=${kind}&autostart=1&nometer=1&title=${kind}` + (kind === "iframe" ? `&frame=${encodeURIComponent(B + "/frame")}` : "");
  const h = await open(url);
  const tab = await tabOf(url);
  await waitTab(tab.id, (x) => x.audible);
  await popup(tab.id);
  await slide(30);
  await sleep(400);
  const own = { audio: 0.8, video: 0.7, iframe: 0.5 }[kind];
  const got = await probe(h, kind === "iframe");
  const want = own * 0.3 ** 2.5;
  check(got && got.length && near(got[0].vol, want), `${kind} at 30%: element volume ${got && got[0]?.vol.toFixed(4)} (want ${want.toFixed(4)})`);
  const page = kind === "iframe" ? null : await (async () => {
    await driver.switchTo().window(h);
    return driver.executeScript("return window.pageVolume()");
  })();
  if (page !== null) check(near(page, own), `${kind}: the page still reads its own volume ${page}`);
}

console.log("[audible, mute, low volume]");
const lowUrl = `${A}/case.html?kind=audio&autostart=1&nometer=1&title=Low`;
const lowH = await open(lowUrl);
const low = await tabOf(lowUrl);
t = await waitTab(low.id, (x) => x.audible);
note(`audible at 100%: ${t.audible}`);
await popup(low.id);
for (const v of [10, 3, 0]) {
  await slide(v);
  // Firefox keeps the sound icon (and audible) about 3 s after sound stops: wait past that.
  await sleep(4000);
  t = await tabById(low.id);
  note(`audible at ${v}% (4 s later): ${t.audible}`);
  s = await state();
  check(!s.quiet, `at ${v}% the current tab doesn't say "Not playing right now"`);
}
await slide(3);
// From another tab's popup, the turned-down tab is still listed as playing.
const blank = `${A}/case.html?kind=none&title=Quiet`;
await open(blank);
const blankTab = await tabOf(blank);
await popup(blankTab.id);
await sleep(800);
s = await state();
check(s.rows.some((r) => r.name === "Low"), `the tab at 3% stays in "Other tabs playing sound" (${s.rows.map((r) => r.name).join(", ")})`);
await popup(low.id);
await slide(100);
await inPopup(`document.querySelector("#curMute").click()`);
await sleep(4000);
t = await tabById(low.id);
check(t.mutedInfo && t.mutedInfo.muted === true, `Mute sets mutedInfo.muted (${JSON.stringify(t.mutedInfo)})`);
note(`audible while muted (4 s later): ${t.audible}`);
s = await state();
check(s.val === "Muted", `bar says ${s.val}`);
check(!s.quiet, `muted tab that still plays doesn't say "Not playing right now"`);
// Firefox drops "audible" on a muted tab: a fresh popup from another tab must still list it, to unmute.
await popup(blankTab.id);
s = await state();
check(s.rows.some((r) => r.name === "Low" && r.val === "Muted"), `muted tab stays in "Other tabs playing sound" (${s.rows.map((r) => r.name + " " + r.val).join(", ")})`);
await popup(low.id);
p = await probe(lowH);
check(p && near(p[0].vol, 0.8), `muting doesn't touch the element volume (${p && p[0].vol})`);
await inPopup(`document.querySelector("#curMute").click()`);
await sleep(500);
t = await tabById(low.id);
check(t.mutedInfo && t.mutedInfo.muted === false, "Unmute");
// Paused: drops off "audible" and the popup says it's not playing.
await driver.switchTo().window(lowH);
await driver.executeScript(`document.querySelector("audio").pause()`);
await waitTab(low.id, (x) => !x.audible);
await popup(low.id);
s = await state();
check(s.quiet, `paused tab says "Not playing right now"`);
await assertSilent("after mute and low volume");

console.log("[favicon]");
const fav = await tabOf(`${A}/case.html?kind=audio&autostart=1&nometer=1&title=audio`);
note(`favIconUrl of a page with a data: icon: ${String(fav.favIconUrl).slice(0, 60)}`);
// A page whose icon is a plain http URL.
const iconPage = `${B}/iconpage`;
await open(iconPage);
await sleep(800);
const iconTab = await tabOf(iconPage);
note(`favIconUrl of a page with an http icon: ${iconTab && String(iconTab.favIconUrl).slice(0, 60)}`);
await popup(fav.id);
s = await state();
check(Boolean(s.curImg) && s.curImg.startsWith("data:"), `popup shows the tab's own data: icon (${String(s.curImg).slice(0, 30)})`);

console.log("[pages Peridot can't reach]");
const fileHtml = path.join(profile, "local.html");
writeFileSync(fileHtml, "<!doctype html><title>Local file</title><p>file page</p>");
const cases = [
  ["about:robots", "reasonChrome"],
  ["about:support", "reasonChrome"],
  [`view-source:${A}/sample.html`, "reasonPage"],
  [`moz-extension://${PERIDOT}/popup.html?tab=-5`, "reasonPage"],
  [`${B}/doc.pdf`, "reasonPdf"],
  [pathToFileURL(fileHtml).href, "reasonFile"],
  ["about:blank", null],
];
const fx = JSON.parse(readFileSync(path.join(build, "_locales", "en", "messages.json"), "utf8"));
for (const [url, key] of cases) {
  await open(url);
  await sleep(1200);
  const all = await ctl(() => chrome.tabs.query({}));
  const tab = all.find((x) => x.url === url) || all.find((x) => x.url.startsWith(url.split("#")[0]) && x.url !== ctlUrl);
  if (!tab) {
    check(false, `${url}: tab not found`);
    continue;
  }
  if (url.startsWith("file:")) {
    await driver.switchTo().window(handles.get(url));
    // Firefox runs no extension content scripts in local files (the probe's neither).
    const ran = await driver.executeScript('window.dispatchEvent(new Event("peridot-probe")); return [Boolean(window[Symbol.for("dial-3f8a1c-page")]), Boolean(document.documentElement.dataset.probe)]');
    note(`file page: Peridot's page.js ran: ${ran[0]}, the probe's content script ran: ${ran[1]}`);
  }
  await popup(tab.id);
  s = await state();
  const want = key ? fx[key].message : null;
  check(s.reason === want && s.bar === !key, `${url}: ${s.reason ?? "volume bar"}`);
}
const texts = Object.values(fx).map((m) => m.message).join(" ");
check(!/Chrome|Web Store/.test(texts), "no Chrome wording in the build's English messages");

console.log("[private window]");
const privUrl = `${A}/case.html?kind=audio&autostart=1&nometer=1&title=Secret%20show`;
const w = await ctl((u) => chrome.windows.create({ incognito: true, url: u }), privUrl);
check(w && !w.error && w.incognito, `private window opened ${w && w.error ? w.error : ""}`);
await sleep(1500);
const privTab = (await ctl(() => chrome.tabs.query({}))).find((x) => x.incognito);
check(Boolean(privTab), "private tab visible to the add-ons");
if (privTab) {
  t = await waitTab(privTab.id, (x) => x.audible);
  await popup(blankTab.id);
  await sleep(800);
  s = await state();
  const row = s.rows.find((r) => r.priv);
  check(Boolean(row) && row.name === "Private tab", `private tab listed with its name hidden (${JSON.stringify(row)})`);
  await driver.switchTo().window(popupHandle);
  const r = await driver.executeScript(`
    const row = [...document.querySelectorAll("#list .row")].find((r) => r.classList.contains("priv"));
    row.querySelector("input").value = "40"; row.querySelector("input").dispatchEvent(new Event("input"));
    row.querySelector(".eye").click();
    return row.querySelector(".tablink span").textContent;`);
  check(r === "Secret show", `eye shows the name (${r})`);
  await sleep(400);
  let privH = null;
  for (const h of await driver.getAllWindowHandles()) {
    await driver.switchTo().window(h);
    if ((await driver.getCurrentUrl()) === privUrl) privH = h;
  }
  const got = privH && (await probe(privH));
  const want = 0.8 * 0.4 ** 2.5;
  check(got && near(got[0].vol, want), `private tab at 40% from a regular tab's popup: element volume ${got && got[0].vol.toFixed(4)} (want ${want.toFixed(4)})`);
}

// ---- extra volume: past 100% ----
// Firefox has no tab capture here, so this checks what the probe sees: a boosted element's own
// volume goes to 0 (its sound plays from Peridot's capture, which page.js only switches to once it
// measured sound on it), one Peridot can't boost keeps the page's volume (100%, never less), and the
// popup says so. boost.mjs measures the real output in Chromium.
console.log("[extra volume]");
{
  await popup(blankTab.id);
  await inPopup(`chrome.storage.local.set({ extra: true })`);
  for (const [kind, boosted] of [["same", true], ["video", true], ["cross", false], ["redirect", false], ["webrtc", false]]) {
    const url = `${A}/boost.html?kind=${kind}&nometer=1`;
    const h = await open(url);
    await driver.findElement(By.css("#start")).click();
    await driver.wait(async () => driver.executeScript("return window.started === true"), 5000);
    const tab = await tabOf(url);
    await popup(tab.id);
    await slide(150);
    await sleep(2500);
    const st = await state();
    const got = await probe(h);
    const max = await inPopup(`return document.querySelector("#curBar input").max`);
    if (boosted) {
      check(got && got[0].vol === 0 && !got[0].paused, `${kind} at 150%: plays from Peridot's capture (element volume ${got && got[0].vol})`);
      check(st.reason === null, `${kind} at 150%: no cap note`);
    } else {
      check(got && near(got[0].vol, 0.2) && !got[0].paused, `${kind} at 150%: stays at 100% (element volume ${got && got[0].vol})`);
      check(st.reason && st.reason.includes("100"), `${kind} at 150%: popup says it can't go past 100% (${st.reason})`);
    }
    check(max === "200" && st.val === "150%", `${kind}: slider goes to 200, shows ${st.val}`);
    await slide(50);
    await sleep(600);
    const half = await probe(h);
    check(half && near(half[0].vol, 0.2 * 0.5 ** 2.5), `${kind} back at 50%: element volume ${half && half[0].vol.toFixed(4)}`);
    await driver.switchTo().window(h);
    await driver.close();
    handles.delete(url);
    await driver.switchTo().window(popupHandle);
  }
  await popup(blankTab.id);
  await inPopup(`chrome.storage.local.set({ extra: false })`);
}

// ---- remember for this site, volume on the toolbar icon ----
console.log("[remember for this site, badge]");
{
  const u1 = `${A}/case.html?kind=audio&autostart=1&nometer=1&title=Site%20one`;
  const h1 = await open(u1);
  const t1 = await tabOf(u1);
  await popup(t1.id);
  await slide(40);
  await inPopup(`document.querySelector("#curRemember input").click()`);
  await sleep(500);
  const saved = await inPopup(`return chrome.storage.local.get("sites").then((r) => r.sites)`);
  check(saved && saved["127.0.0.1"] === 40, `remembered at 40%: ${JSON.stringify(saved)}`);
  const badge = await inPopup(`return chrome.action.getBadgeText({ tabId: arguments[0] })`, t1.id);
  check(badge === "40%", `the toolbar icon shows ${badge}`);
  const u2 = `${A}/case.html?kind=audio&autostart=1&nometer=1&title=Site%20two`;
  const h2 = await open(u2);
  await sleep(1500);
  const got = await probe(h2);
  const want = 0.8 * 0.4 ** 2.5;
  check(got && near(got[0].vol, want), `a new tab on the site opens at 40%: element volume ${got && got[0].vol.toFixed(4)} (want ${want.toFixed(4)})`);
  const t2 = await tabOf(u2);
  await driver.switchTo().window(h2);
  await driver.navigate().refresh();
  await sleep(1500);
  await popup(t1.id);
  const after = await inPopup(`return chrome.action.getBadgeText({ tabId: arguments[0] })`, t2.id);
  check(after === "40%", `the badge is back after Firefox loads the page again (${after})`);
  await inPopup(`return chrome.storage.local.set({ badge: false })`);
  await sleep(500);
  const off = await inPopup(`return chrome.action.getBadgeText({ tabId: arguments[0] })`, t1.id);
  check(off === "", `hidden from the settings switch (${JSON.stringify(off)})`);
  await inPopup(`return chrome.storage.local.set({ badge: true, sites: {} })`);
  for (const h of [h1, h2]) {
    await driver.switchTo().window(h);
    await driver.close();
  }
  handles.delete(u1);
  handles.delete(u2);
  await driver.switchTo().window(popupHandle);
}

console.log("[popup layout]");
await popup(blankTab.id);
await driver.manage().window().setRect({ width: 600, height: 900 });
const lay = await inPopup(`
  const body = document.body, bw = body.getBoundingClientRect().right, out = [];
  for (const e of document.querySelectorAll("h1,h2,p,a,.val,span,button,label")) {
    if (!e.offsetParent) continue;
    const b = e.getBoundingClientRect();
    if (b.right > bw + 0.5) out.push(e.tagName + "." + e.className + " right " + Math.round(b.right) + " > " + Math.round(bw));
  }
  for (const v of document.querySelectorAll(".bar .val:not(.ink)")) if (v.offsetParent && v.scrollWidth > v.clientWidth + 0.5) out.push("bar label " + v.textContent);
  return { width: body.getBoundingClientRect().width, font: getComputedStyle(body).fontFamily, out };`);
check(lay.width === 300, `popup body is ${lay.width}px wide`);
check(lay.out.length === 0, `nothing sticks out or is cut${lay.out.length ? ": " + lay.out.join(" | ") : ""}`);
note(`font: ${lay.font}`);
const shot = await driver.findElement(By.css("body")).takeScreenshot();
writeFileSync(path.join(shots, "firefox-popup.png"), Buffer.from(shot, "base64"));

await assertSilent("end");
await driver.quit();
server.close();
other.close();
rmSync(profile, { recursive: true, force: true });
console.log(fails.length ? `${fails.length} FAILED` : "ALL PASSED");
process.exit(fails.length ? 1 : 0);
