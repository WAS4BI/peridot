// Builds ../test-shots/quiet-interactive.html: the real popup (popup.html, popup.css, popup.js and
// every locale, all inlined) running on a fake chrome API, with toggles for the tab states. It opens
// straight from disk (file://), plays no sound and needs no extension.
//   cd tests && node preview.mjs            build, then check it in a muted browser (screenshot too)
//   cd tests && node preview.mjs --build    only build
import path from "node:path";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { root, launch } from "./lib.mjs";

const shots = path.join(root, "test-shots");
mkdirSync(shots, { recursive: true });
const out = path.join(shots, "quiet-interactive.html");
const read = (f) => readFileSync(path.join(root, f), "utf8");

const locales = {};
for (const code of readdirSync(path.join(root, "_locales")).sort()) {
  const m = JSON.parse(read(`_locales/${code}/messages.json`));
  locales[code] = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.message]));
}
// The popup document, with its stylesheet and script inlined and the fake API first.
const popupDoc = read("popup.html")
  .replace('<link rel="stylesheet" href="popup.css">', () => `<style>${read("popup.css")}</style>`)
  .replace('<script src="popup.js"></script>', () =>
    `<script>window.chrome = parent.peridotHost.connect(window);</script>\n<script>${read("popup.js")}</script>`);
const json = (x) => JSON.stringify(x).replace(/<\//g, "<\\/");
const LANGS = { en: "English", es: "Español", pt_BR: "Português (Brasil)", fr: "Français", de: "Deutsch", ja: "日本語", ru: "Русский", zh_CN: "简体中文" };

const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Peridot: "Not playing right now" (interactive)</title>
<style>
body{margin:0;background:#101113;color:#e8e8ea;font:15px/1.5 system-ui,sans-serif;padding:32px 40px}
h1{font-size:22px;margin:0 0 4px}p.lead{color:#9a9ca3;margin:0 0 28px;max-width:720px}
.stage{display:flex;gap:36px;align-items:flex-start;flex-wrap:wrap}
iframe{width:300px;height:200px;border:0;border-radius:10px;box-shadow:0 6px 24px #0008;background:#17181b;display:block}
.panel{display:flex;flex-direction:column;gap:12px;min-width:260px}
h2{font-size:13px;color:#9a9ca3;font-weight:600;margin:0 0 2px;text-transform:uppercase;letter-spacing:.06em}
label.t{display:flex;align-items:center;gap:10px;cursor:pointer;user-select:none}
label.t input{appearance:none;width:34px;height:20px;border-radius:10px;background:#2c2f34;position:relative;margin:0;cursor:pointer;transition:background .2s}
label.t input::after{content:"";position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:#9a9ca3;transition:transform .2s,background .2s}
label.t input:checked{background:#3b4714}label.t input:checked::after{transform:translateX(14px);background:#b7d832}
label.t input:focus-visible,select:focus-visible{outline:2px solid #dcef7a;outline-offset:2px}
select{font:inherit;color:#e8e8ea;background:#202226;border:1px solid #2c2f34;border-radius:8px;padding:6px 10px}
.note{color:#9a9ca3;font-size:13px;max-width:300px;margin:6px 0 0}
</style></head><body>
<h1>Peridot: "Not playing right now"</h1>
<p class="lead">The real popup, running here with pretend tabs. Flip the switches to change what the tabs are doing; the popup updates live, like in Chrome. The slider, Mute and Reset work. Nothing plays any sound.</p>
<div class="stage">
  <iframe id="popup" title="Peridot popup"></iframe>
  <div class="panel">
    <h2>Current tab (Messages)</h2>
    <label class="t"><input type="checkbox" id="curPlaying"> Playing sound</label>
    <label class="t"><input type="checkbox" id="curMuted"> Muted</label>
    <label class="t"><input type="checkbox" id="curChrome"> Can't control (a Chrome page)</label>
    <h2 style="margin-top:10px">Other tab (Weekly sync)</h2>
    <label class="t"><input type="checkbox" id="otherPlaying" checked> Playing sound</label>
    <h2 style="margin-top:10px">Language</h2>
    <select id="lang">${Object.entries(LANGS).map(([c, n]) => `<option value="${c}">${n}</option>`).join("")}</select>
    <p class="note">Like in Chrome, a tab that stops playing stays in the list until the popup is opened again (changing the language reopens it).</p>
  </div>
</div>
<script>
const LOCALES = ${json(locales)};
const POPUP = ${json(popupDoc)};
const $ = (id) => document.getElementById(id);
const CUR = 1, OTHER = 2;
const PAGES = {
  web: { url: "https://messages.example.com/", title: "Messages", color: "#3fb950" },
  chrome: { url: "chrome://settings/", title: "Settings", color: "#8b9cff" },
};
const tabs = {
  [CUR]: { id: CUR, windowId: 1, active: true, audible: false, mutedInfo: { muted: false }, ...PAGES.web, favIconUrl: "x" },
  [OTHER]: { id: OTHER, windowId: 1, active: false, audible: true, mutedInfo: { muted: false }, url: "https://meet.example.com/abc", title: "Weekly sync with the whole product and design team", color: "#f0b429", favIconUrl: "x" },
};
const store = { ["t" + OTHER]: 60 };
let lang = "en";
let ears = null; // listeners of the popup now open

function square(color) {
  return "data:image/svg+xml," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><rect width='16' height='16' rx='4' fill='" + color + "'/></svg>");
}
const copy = (t) => JSON.parse(JSON.stringify(t));
function changed(id, change) {
  if (ears) for (const f of [...ears.updated]) f(id, change, copy(tabs[id]));
}
function sync() {
  $("curPlaying").checked = tabs[CUR].audible;
  $("curMuted").checked = tabs[CUR].mutedInfo.muted;
  $("curChrome").checked = tabs[CUR].url.startsWith("chrome:");
  $("otherPlaying").checked = tabs[OTHER].audible;
}

window.peridotHost = {
  connect(win) {
    const L = (ears = { updated: [], storage: [] });
    const ev = (list) => ({ addListener: (f) => list && list.push(f), removeListener() {} });
    const msgs = LOCALES[lang];
    return {
      i18n: {
        getUILanguage: () => lang.replace("_", "-"),
        getMessage: (k, subs = []) => (msgs[k] ?? LOCALES.en[k] ?? "").replace(/\\$(\\d)/g, (_, n) => subs[n - 1] ?? "").replace(/\\$\\$/g, "$"),
      },
      extension: { isAllowedFileSchemeAccess: async () => false },
      runtime: {
        openOptionsPage: async () => {},
        sendMessage: async () => {},
        getURL: (p) => {
          const u = new URL(p, "https://x").searchParams.get("pageUrl");
          const t = Object.values(tabs).find((t) => t.url === u);
          return square(t ? t.color : "#3a3d44");
        },
      },
      storage: {
        // Settings (extra volume): off, like a fresh install.
        local: { get: async () => ({}), set: async () => {}, onChanged: ev(null) },
        session: {
          get: async () => ({ ...store }),
          set: async (o) => {
            const ch = {};
            for (const [k, v] of Object.entries(o)) {
              ch[k] = { oldValue: store[k], newValue: v };
              store[k] = v;
            }
            for (const f of L.storage) f(ch, "session");
          },
          onChanged: ev(L.storage),
        },
      },
      tabs: {
        query: async (q = {}) => Object.values(tabs).filter((t) => !q.active || t.active).map(copy),
        get: async (id) => copy(tabs[id]),
        // The page answers only where Peridot can work (not on Chrome pages). "Are you playing?" is
        // answered only by a playing page (here: the tab's audible toggle), like bridge.js.
        sendMessage: async (id, msg) => {
          if (!/^https?:/.test(tabs[id].url)) throw new Error("Could not establish connection.");
          if (msg && msg.type === "dial-playing") return tabs[id].audible ? true : undefined;
          return true;
        },
        update: async (id, props) => {
          if ("muted" in props) {
            tabs[id].mutedInfo = { muted: props.muted };
            sync();
            changed(id, { mutedInfo: tabs[id].mutedInfo });
          }
          return copy(tabs[id]);
        },
        onUpdated: ev(L.updated),
        onRemoved: ev(null),
        onReplaced: ev(null),
      },
      scripting: { executeScript: async () => { throw new Error("Cannot access this page"); } },
      windows: { update: async () => ({}) },
    };
  },
};

const frame = $("popup");
function open() {
  ears = null;
  frame.srcdoc = POPUP;
}
// Keep the frame as tall as the popup.
frame.addEventListener("load", () => {
  const body = frame.contentDocument.body;
  new ResizeObserver(() => (frame.style.height = body.offsetHeight + "px")).observe(body);
});

$("curPlaying").onchange = (e) => {
  tabs[CUR].audible = e.target.checked;
  changed(CUR, { audible: e.target.checked });
};
$("otherPlaying").onchange = (e) => {
  tabs[OTHER].audible = e.target.checked;
  changed(OTHER, { audible: e.target.checked });
};
$("curMuted").onchange = (e) => {
  tabs[CUR].mutedInfo = { muted: e.target.checked };
  changed(CUR, { mutedInfo: tabs[CUR].mutedInfo });
};
$("curChrome").onchange = (e) => {
  Object.assign(tabs[CUR], e.target.checked ? PAGES.chrome : PAGES.web);
  changed(CUR, { url: tabs[CUR].url, status: "complete" });
};
$("lang").onchange = (e) => {
  lang = e.target.value;
  document.documentElement.lang = lang.replace("_", "-");
  open();
};
sync();
open();
</script>
</body></html>
`;
writeFileSync(out, html);
console.log("built", out);
if (process.argv.includes("--build")) process.exit(0);

// ---- check it in a muted browser ----
const fails = [];
const check = (ok, msg) => {
  console.log((ok ? "  ok   " : "  FAIL ") + msg);
  if (!ok) fails.push(msg);
};
const { ctx, assertSilent } = await launch({ extension: false, args: ["--mute-audio"], viewport: { width: 760, height: 560 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(out).href);
const pop = page.frameLocator("#popup");
const popFrame = () => page.frame({ url: /about:srcdoc/ }) || page.frames()[1];
await pop.locator("#curName:not(:empty)").waitFor();
const first = await popFrame().evaluate(() => document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.transitionProperty));
check(first.length === 0, `first paint: no transition running (${JSON.stringify(first)})`);
await page.waitForTimeout(400);
const view = () => popFrame().evaluate(() => {
  const q = document.querySelector("#curQuiet");
  const bar = document.querySelector("#curBar");
  return {
    name: document.querySelector("#curName").textContent,
    hint: getComputedStyle(q).visibility === "visible" ? q.textContent : null,
    opacity: getComputedStyle(q).opacity,
    height: q.getBoundingClientRect().height,
    black: bar.classList.contains("silent"),
    barShown: Boolean(bar.offsetParent),
    val: bar.querySelector(".val").textContent,
    rows: document.querySelectorAll(".row").length,
    others: !document.querySelector("#others").hidden,
    muteOn: document.querySelector("#curMute").getAttribute("aria-pressed"),
    heading: document.querySelector("h2").textContent,
  };
});
const after = async () => page.waitForTimeout(350);

let v = await view();
check(v.hint === "Not playing right now" && v.black && v.rows === 1, `opens silent, other tab listed (${JSON.stringify(v)})`);
await page.screenshot({ path: path.join(shots, "quiet-interactive.png") });

await page.click("label:has(#curPlaying)");
await after();
v = await view();
check(v.hint === null && !v.black && v.opacity === "0" && v.height === 0, `current tab playing: hint faded and folded away, usual bar (${JSON.stringify(v)})`);
await page.click("label:has(#curPlaying)");
await after();
v = await view();
check(v.hint !== null && v.black, `stops again: hint back (${JSON.stringify(v)})`);

// Drag the slider to about 40%.
const box = await pop.locator("#curBar input").boundingBox();
await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2);
await page.mouse.down();
await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2, { steps: 8 });
await page.mouse.up();
await after();
v = await view();
const pct = parseInt(v.val);
check(pct >= 35 && pct <= 45, `drag sets about 40% (${v.val})`);
await page.mouse.move(0, 0);
await page.screenshot({ path: path.join(shots, "quiet-interactive-40.png") });

await pop.locator("#curMute").click();
await after();
v = await view();
const sw = await page.isChecked("#curMuted");
check(v.muteOn === "true" && v.val === "Muted" && !v.black && v.hint === "Not playing right now" && sw, `silent + popup Mute: Muted bar, line stays, switch follows (${JSON.stringify(v)}, switch ${sw})`);
await page.mouse.move(0, 0);
await page.screenshot({ path: path.join(shots, "quiet-interactive-muted.png") });
// Muted and playing: like Chrome, the tab stays audible, so no line; the bar stays Muted.
await page.click("label:has(#curPlaying)");
await after();
v = await view();
check(v.muteOn === "true" && v.val === "Muted" && !v.black && v.hint === null, `playing + muted: Muted bar, no line (${JSON.stringify(v)})`);
await page.click("label:has(#curPlaying)");
await after();
v = await view();
check(v.muteOn === "true" && v.hint !== null, `muted, stops playing: line back, still Muted (${JSON.stringify(v)})`);
await page.click("label:has(#curMuted)");
await after();
v = await view();
check(v.muteOn === "false" && v.hint !== null && v.black, `Muted switch off: unmuted, line and black bar (${JSON.stringify(v)})`);

await pop.locator("#curReset").click();
await after();
v = await view();
check(parseInt(v.val) === 100, `Reset: back to 100% (${v.val})`);

await page.click("label:has(#curChrome)");
await after();
v = await view();
check(!v.barShown && v.hint === null && v.name === "Settings", `Chrome page: only Mute, no hint (${JSON.stringify(v)})`);
await page.click("label:has(#curChrome)");
await after();
v = await view();
check(v.barShown && v.hint !== null, `back to a web page: bar and hint (${JSON.stringify(v)})`);

await page.click("label:has(#otherPlaying)");
await after();
v = await view();
check(v.rows === 1, `other tab stops: stays listed while the popup is open, like Chrome (${v.rows})`);

await popFrame().evaluate(() => {
  const i = document.querySelector("#curBar input");
  i.value = "70";
  i.dispatchEvent(new Event("input", { bubbles: true }));
});
await after();
await page.selectOption("#lang", "ja");
await pop.locator("#curName:not(:empty)").waitFor();
await page.waitForTimeout(500);
v = await view();
check(v.heading === "現在のタブ" && v.hint === "現在は再生されていません" && !v.others, `Japanese, reopened: other tab no longer listed (${JSON.stringify(v)})`);
await page.click("label:has(#otherPlaying)");
await after();
await page.selectOption("#lang", "es");
await pop.locator("#curName:not(:empty)").waitFor();
await page.waitForTimeout(500);
v = await view();
check(v.hint === "No está sonando ahora" && v.rows === 1, `Spanish: hint and other tab (${JSON.stringify(v)})`);
check(parseInt(v.val) === 70, `volume kept across reopen (${v.val})`);
await page.screenshot({ path: path.join(shots, "quiet-interactive-es.png") });

await assertSilent("interactive preview");
check(errors.length === 0, `no page errors${errors.length ? ": " + errors.join(" | ") : ""}`);
await ctx.close();
console.log(fails.length ? `${fails.length} FAILED` : "ALL PASSED");
process.exit(fails.length ? 1 : 0);
