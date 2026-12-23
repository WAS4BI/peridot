// Private (incognito) tabs: builds ../test-shots/private-interactive.html, the real popup (popup.html,
// popup.css, popup.js and every locale, all inlined) on a fake chrome API with a private tab in the list,
// switches to make any tab private, and candidate private accents to pick from. It opens straight from
// disk (file://), plays no sound and needs no extension. Then checks it in a browser started with
// --mute-audio: a private tab's name is not in the page until its eye is clicked, is after, and stays
// shown through a live tab update. Screenshots: ../test-shots/private-*.png.
//   cd tests && node private.mjs            build, check, screenshots
//   cd tests && node private.mjs --build    only build
import path from "node:path";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { root, launch } from "./lib.mjs";

const shots = path.join(root, "test-shots");
mkdirSync(shots, { recursive: true });
const out = path.join(shots, "private-interactive.html");
const read = (f) => readFileSync(path.join(root, f), "utf8");

const locales = {};
for (const code of readdirSync(path.join(root, "_locales")).sort()) {
  const m = JSON.parse(read(`_locales/${code}/messages.json`));
  locales[code] = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.message]));
}
const popupDoc = read("popup.html")
  .replace('<link rel="stylesheet" href="popup.css">', () => `<style>${read("popup.css")}</style>`)
  .replace('<script src="popup.js"></script>', () =>
    `<script>window.chrome = parent.peridotHost.connect(window);</script>\n<script>${read("popup.js")}</script>`);
const json = (x) => JSON.stringify(x).replace(/<\//g, "<\\/");
const LANGS = { en: "English", es: "Español", pt_BR: "Português (Brasil)", fr: "Français", de: "Deutsch", ja: "日本語", ru: "Русский", zh_CN: "简体中文" };
// Candidate private accents. Violet is the one in popup.css; the others are alternatives.
// acc: level, ink: number over it, rest: track, dim: level when silent, hi: focus and hover.
const PALETTES = {
  violet: { label: "Violet (amethyst)", acc: "#b99cff", ink: "#170d2e", rest: "#3a2d5e", dim: "#2b2147", hi: "#d9caff" },
  teal: { label: "Steel teal", acc: "#6cc7cf", ink: "#06221f", rest: "#1f4a4f", dim: "#163538", hi: "#b0e6ea" },
  rose: { label: "Rose (magenta)", acc: "#f58cc4", ink: "#2b0a1d", rest: "#5a2442", dim: "#3f1830", hi: "#fbc4e1" },
};

const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Peridot: private tabs (interactive)</title>
<style>
body{margin:0;background:#101113;color:#e8e8ea;font:15px/1.5 system-ui,sans-serif;padding:32px 40px}
h1{font-size:22px;margin:0 0 4px}p.lead{color:#9a9ca3;margin:0 0 28px;max-width:760px}
.stage{display:flex;gap:36px;align-items:flex-start;flex-wrap:wrap}
iframe{width:300px;height:200px;border:0;border-radius:10px;box-shadow:0 6px 24px #0008;background:#17181b;display:block}
.panel{display:flex;flex-direction:column;gap:10px;min-width:260px}
h2{font-size:13px;color:#9a9ca3;font-weight:600;margin:10px 0 2px;text-transform:uppercase;letter-spacing:.06em}
h2:first-child{margin-top:0}
label.t{display:flex;align-items:center;gap:10px;cursor:pointer;user-select:none}
label.t input{appearance:none;width:34px;height:20px;border-radius:10px;background:#2c2f34;position:relative;margin:0;cursor:pointer;transition:background .2s}
label.t input::after{content:"";position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:#9a9ca3;transition:transform .2s,background .2s}
label.t input:checked{background:#3b4714}label.t input:checked::after{transform:translateX(14px);background:#b7d832}
label.t input:focus-visible,select:focus-visible,.pal input:focus-visible+span{outline:2px solid #dcef7a;outline-offset:2px}
select{font:inherit;color:#e8e8ea;background:#202226;border:1px solid #2c2f34;border-radius:8px;padding:6px 10px}
.pal{display:flex;flex-direction:column;gap:6px}
.pal label{display:flex;align-items:center;gap:10px;cursor:pointer}
.pal input{position:absolute;opacity:0}
.pal span{display:flex;align-items:center;gap:10px;padding:4px 10px 4px 4px;border:1px solid #2c2f34;border-radius:8px}
.pal input:checked+span{border-color:#9a9ca3;background:#202226}
.sw{width:44px;height:20px;border-radius:5px;display:block}
.note{color:#9a9ca3;font-size:13px;max-width:300px;margin:6px 0 0}
</style></head><body>
<h1>Peridot: private tabs</h1>
<p class="lead">The real popup, running here with pretend tabs. A private (incognito) tab gets its own color and its name stays hidden until you click the eye next to it. Clicking the hidden name still jumps to the tab. Flip the switches to change the tabs; pick a color for private tabs on the right. Nothing plays any sound.</p>
<div class="stage">
  <iframe id="popup" title="Peridot popup"></iframe>
  <div class="panel">
    <h2>Current tab (Meet)</h2>
    <label class="t"><input type="checkbox" id="p1"> Playing sound</label>
    <label class="t"><input type="checkbox" id="m1"> Muted</label>
    <label class="t"><input type="checkbox" id="i1"> Private</label>
    <h2>Teams tab</h2>
    <label class="t"><input type="checkbox" id="p2"> Playing sound</label>
    <label class="t"><input type="checkbox" id="i2"> Private</label>
    <h2>Radio tab</h2>
    <label class="t"><input type="checkbox" id="p3"> Playing sound</label>
    <label class="t"><input type="checkbox" id="i3"> Private</label>
  </div>
  <div class="panel">
    <h2>Private color</h2>
    <div class="pal" id="pal">${Object.entries(PALETTES).map(([k, p], i) =>
      `<label><input type="radio" name="pal" value="${k}"${i ? "" : " checked"}><span><i class="sw" style="background:linear-gradient(to right,${p.acc} 0 60%,${p.rest} 60%)"></i>${p.label}</span></label>`).join("")}</div>
    <h2>Language</h2>
    <select id="lang">${Object.entries(LANGS).map(([c, n]) => `<option value="${c}">${n}</option>`).join("")}</select>
    <p class="note">Shown names last only while the popup is open: changing the language reopens it, and private names are hidden again.</p>
  </div>
</div>
<script>
const LOCALES = ${json(locales)};
const PALETTES = ${json(PALETTES)};
const POPUP = ${json(popupDoc)};
const $ = (id) => document.getElementById(id);
const tabs = {
  1: { id: 1, windowId: 1, active: true, audible: true, incognito: false, mutedInfo: { muted: false }, url: "https://meet.example.com/abc-defg", title: "Weekly sync", color: "#3fb950", favIconUrl: "x" },
  2: { id: 2, windowId: 2, active: true, audible: true, incognito: true, mutedInfo: { muted: false }, url: "https://teams.example.com/call/42", title: "Interview: senior designer, round 2", color: "#7b83eb", favIconUrl: "x" },
  3: { id: 3, windowId: 1, active: false, audible: true, incognito: false, mutedInfo: { muted: false }, url: "https://live.radio-station-of-the-far-north.example.com/stream", title: "Morning jazz", color: "#f0b429", favIconUrl: "x" },
};
const store = { t2: 60 };
let lang = "en";
let palette = "violet";
let ears = null; // listeners of the popup now open
window.calls = []; // what the popup asked Chrome to do (tabs.update, windows.update)

function square(color) {
  return "data:image/svg+xml," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><rect width='16' height='16' rx='4' fill='" + color + "'/></svg>");
}
const copy = (t) => JSON.parse(JSON.stringify(t));
function changed(id, change) {
  if (ears) for (const f of [...ears.updated]) f(id, change, copy(tabs[id]));
}
function sync() {
  for (const id of [1, 2, 3]) {
    $("p" + id).checked = tabs[id].audible;
    $("i" + id).checked = tabs[id].incognito;
  }
  $("m1").checked = tabs[1].mutedInfo.muted;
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
        query: async (q = {}) => Object.values(tabs).filter((t) => !q.active || (t.active && t.windowId === 1)).map(copy),
        get: async (id) => copy(tabs[id]),
        sendMessage: async () => true,
        update: async (id, props) => {
          calls.push(["tabs.update", id, props]);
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
      scripting: { executeScript: async () => {} },
      windows: { update: async (id, props) => (calls.push(["windows.update", id, props]), {}) },
    };
  },
};

const frame = $("popup");
function paintPalette() {
  const doc = frame.contentDocument;
  if (!doc || !doc.head) return;
  const p = PALETTES[palette];
  let s = doc.getElementById("palette");
  if (!s) doc.head.append((s = Object.assign(doc.createElement("style"), { id: "palette" })));
  s.textContent = ".priv{--acc:" + p.acc + ";--acc-ink:" + p.ink + ";--acc-rest:" + p.rest + ";--acc-dim:" + p.dim + ";--acc-hi:" + p.hi + "}";
}
function open() {
  ears = null;
  frame.srcdoc = POPUP;
}
frame.addEventListener("load", () => {
  paintPalette();
  const body = frame.contentDocument.body;
  new ResizeObserver(() => (frame.style.height = body.offsetHeight + "px")).observe(body);
});

for (const id of [1, 2, 3]) {
  $("p" + id).onchange = (e) => {
    tabs[id].audible = e.target.checked;
    changed(id, { audible: e.target.checked });
  };
  // A real tab never changes between private and not; here the popup just repaints it.
  $("i" + id).onchange = (e) => {
    tabs[id].incognito = e.target.checked;
    changed(id, { title: tabs[id].title });
  };
}
$("m1").onchange = (e) => {
  tabs[1].mutedInfo = { muted: e.target.checked };
  changed(1, { mutedInfo: tabs[1].mutedInfo });
};
$("pal").onchange = (e) => {
  palette = e.target.value;
  paintPalette();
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
const { ctx, assertSilent } = await launch({ extension: false, args: ["--mute-audio"], viewport: { width: 1000, height: 640 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(out).href);
const pop = page.frameLocator("#popup");
const popFrame = () => page.frame({ url: /about:srcdoc/ }) || page.frames()[1];
const after = () => page.waitForTimeout(350);
const TITLE = "Interview: senior designer, round 2";
const HOST = "teams.example.com";
await pop.locator(".row").first().waitFor();
await after();

// Everything about the Teams row, and whether its title or address is anywhere in the popup's DOM.
const row = () => popFrame().evaluate(([title, host]) => {
  const r = [...document.querySelectorAll(".row")].find((r) => r.querySelector(".eye:not([hidden])"));
  const dom = document.documentElement.outerHTML;
  if (!r) return { found: false };
  const eye = r.querySelector(".eye");
  window.eyeMark ??= eye; // to prove the button is never rebuilt
  return {
    found: true,
    name: r.querySelector(".tablink span").textContent,
    leak: dom.includes(title) || dom.includes(host),
    priv: r.classList.contains("priv"),
    glyph: r.querySelector(".fav").classList.contains("glyph"),
    img: Boolean(r.querySelector(".fav img")),
    pressed: eye.getAttribute("aria-pressed"),
    label: eye.getAttribute("aria-label"),
    title: eye.title,
    linkTitle: r.querySelector(".tablink").title,
    sameEye: window.eyeMark === eye,
    fill: getComputedStyle(r.querySelector(".bar")).getPropertyValue("--fill").trim(),
    rows: document.querySelectorAll(".row").length,
  };
}, [TITLE, HOST]);
const crop = async (name) => {
  await page.mouse.move(0, 0);
  await page.locator("#popup").screenshot({ path: path.join(shots, name) });
};

let r = await row();
check(r.found && r.rows === 2 && r.priv && r.glyph && !r.img, `private row listed with the private look and glyph (${JSON.stringify(r)})`);
check(r.name === "Private tab" && !r.leak, `hidden: placeholder name, title and address not in the DOM (${r.name}, leak ${r.leak})`);
check(r.pressed === "false" && r.label === "Show name" && r.title === "Show name" && r.linkTitle === "Go to this tab", `hidden: eye says Show name, link tooltip leaks nothing (${r.label} / ${r.linkTitle})`);
await crop("private-hidden.png");
await page.screenshot({ path: path.join(shots, "private-interactive.png") });

// The hidden name still jumps to the tab.
await pop.locator(".row .tablink").first().click();
await after();
const calls = await page.evaluate(() => window.calls.splice(0));
check(calls.some((c) => c[0] === "tabs.update" && c[1] === 2 && c[2].active) && calls.some((c) => c[0] === "windows.update" && c[1] === 2), `hidden name click jumps to the tab (${JSON.stringify(calls)})`);

await pop.locator(".row .eye:not([hidden])").click();
await after();
r = await row();
check(r.name === TITLE && r.leak && !r.glyph && r.img && r.priv, `eye clicked: real name and icon (${r.name})`);
check(r.pressed === "true" && r.label === "Hide name" && r.sameEye, `eye says Hide name, same button (${r.label}, same ${r.sameEye})`);
await crop("private-revealed.png");

// A live update from Chrome (title change, onUpdated) repaints but keeps it shown, same button.
await page.evaluate(() => {
  tabs[2].title = "Interview: senior designer, round 2 (recording)";
  changed(2, { title: tabs[2].title });
});
await after();
r = await row();
check(r.name.endsWith("(recording)") && r.pressed === "true" && r.sameEye && !r.glyph, `after tabs.onUpdated: still shown, new title, same button (${r.name})`);

await pop.locator(".row .eye:not([hidden])").click();
await after();
r = await row();
check(r.name === "Private tab" && !r.leak && r.glyph && r.pressed === "false", `eye clicked again: hidden again, nothing left in the DOM (${r.name}, leak ${r.leak})`);

// The current tab private and silent: private silent bar (black track, violet level and number).
await page.click("label:has(#i1)");
await page.click("label:has(#p1)");
await after();
await page.waitForTimeout(300);
const cur = await popFrame().evaluate(() => {
  const bar = document.querySelector("#curBar");
  return {
    name: document.querySelector("#curName").textContent,
    priv: document.querySelector(".cur").classList.contains("priv") && bar.parentElement.classList.contains("priv"),
    silent: bar.classList.contains("silent"),
    text: getComputedStyle(bar.querySelector(".val")).color,
    hint: getComputedStyle(document.querySelector("#curQuiet")).visibility,
    eye: !document.querySelector("#curEye").hidden,
  };
});
check(cur.name === "Private tab" && cur.priv && cur.silent && cur.text === "rgb(185, 156, 255)" && cur.hint === "visible" && cur.eye,
  `current tab private and silent: hidden name, violet silent bar, quiet line (${JSON.stringify(cur)})`);
await crop("private-silent.png");
await page.click("label:has(#p1)");
await page.click("label:has(#m1)");
await after();
await page.waitForTimeout(300);
await crop("private-muted.png");
await page.click("label:has(#m1)");
await after();

// Palettes: current tab private and playing, the Teams row shown.
await pop.locator(".row .eye:not([hidden])").click();
for (const k of ["violet", "teal", "rose"]) {
  await page.check(`#pal input[value=${k}]`);
  await page.waitForTimeout(400);
  const fill = await popFrame().evaluate(() => getComputedStyle(document.querySelector("#curBar")).getPropertyValue("--fill").trim());
  check(fill.length > 0, `palette ${k}: bar fill ${fill}`);
  await crop(`private-palette-${k}.png`);
}

// The site: a bubble on the icon, on hover and on keyboard focus, inside the popup's edges.
const tipOf = (sel) => popFrame().evaluate((sel) => {
  const fav = document.querySelector(sel);
  const tip = document.getElementById(fav.getAttribute("aria-describedby"));
  const b = tip.getBoundingClientRect();
  return {
    role: tip.getAttribute("role"), text: tip.textContent, shown: getComputedStyle(tip).visibility === "visible",
    left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), width: document.documentElement.clientWidth,
  };
}, sel);
await page.check("#pal input[value=violet]");
await page.click("label:has(#i1)"); // current tab regular again
await after();
await popFrame().evaluate(() => {
  window.tipRuns = [];
  document.addEventListener("transitionrun", (e) => e.target.classList.contains("tip") && window.tipRuns.push(e.propertyName));
});
await pop.locator("#curFav").hover();
await page.waitForTimeout(80);
const mid = await popFrame().evaluate(() => getComputedStyle(document.querySelector("#curFav + .tip")).transform);
await page.waitForTimeout(300);
const runs = await popFrame().evaluate(() => window.tipRuns.splice(0));
check(runs.includes("transform") && runs.includes("opacity") && mid !== "none", `the bubble pops: transform and opacity animate (${JSON.stringify(runs)}, mid ${mid})`);
let tip = await tipOf("#curFav");
check(tip.role === "tooltip" && tip.text === "meet.example.com" && tip.shown && tip.left >= 0 && tip.right <= tip.width && tip.top >= 0,
  `hover the current tab's icon: site bubble, inside the popup (${JSON.stringify(tip)})`);
await page.locator("#popup").screenshot({ path: path.join(shots, "site-tooltip.png") });
const radio = ".row:last-child .fav";
await pop.locator(radio).hover();
await page.waitForTimeout(300);
tip = await tipOf(radio);
const open = await popFrame().evaluate(() => document.querySelectorAll(".tip.show").length);
check(open === 1, `moving from one icon to another: one bubble only (${open})`);
check(tip.text.startsWith("live.radio-station") && tip.shown && tip.left >= 0 && tip.right <= tip.width,
  `hover a row icon with a long site, at the left edge: clamped inside (${JSON.stringify(tip)})`);
await page.locator("#popup").screenshot({ path: path.join(shots, "site-tooltip-row.png") });
await page.mouse.move(0, 0);
await page.waitForTimeout(300);
check(!(await tipOf(radio)).shown, "mouse leaves: bubble gone");
await pop.locator("#curFav").focus();
await page.waitForTimeout(300);
check((await tipOf("#curFav")).shown, "keyboard focus on the icon: bubble shown");
await pop.locator("#curFav").press("Escape");
await page.waitForTimeout(300);
check(!(await tipOf("#curFav")).shown, "Escape: bubble gone");
// Hidden private row: the bubble says Private tab, not the site.
await pop.locator(".row .eye:not([hidden])[aria-pressed=true]").click();
await after();
await pop.locator(".row:first-child .fav").hover();
await page.waitForTimeout(300);
tip = await tipOf(".row:first-child .fav");
r = await row();
check(tip.text === "Private tab" && tip.shown && !r.leak, `hidden private tab: bubble says Private tab, site not in the DOM (${JSON.stringify(tip)})`);
await page.locator("#popup").screenshot({ path: path.join(shots, "site-tooltip-private.png") });
await page.mouse.move(0, 0);

// A regular tab keeps the green, no eye.
const reg = await popFrame().evaluate(() => {
  const r = [...document.querySelectorAll(".row")].find((r) => r.querySelector(".eye[hidden]"));
  return { priv: r.classList.contains("priv"), name: r.querySelector(".tablink span").textContent };
});
check(!reg.priv && reg.name === "Morning jazz", `regular row stays regular (${JSON.stringify(reg)})`);

// Language: reopens, names hidden again, translated placeholder.
await page.selectOption("#lang", "es");
await pop.locator(".row").first().waitFor();
await after();
const es = await popFrame().evaluate(() => ({
  row: document.querySelector(".row .tablink span").textContent,
  eye: document.querySelector(".row .eye").getAttribute("aria-label"),
}));
check(es.row === "Pestaña privada" && es.eye === "Mostrar nombre", `Spanish, reopened: hidden again (${JSON.stringify(es)})`);
await crop("private-es.png");

await assertSilent("private preview");
check(errors.length === 0, `no page errors${errors.length ? ": " + errors.join(" | ") : ""}`);
await ctx.close();
console.log(fails.length ? `${fails.length} FAILED` : "ALL PASSED");
process.exit(fails.length ? 1 : 0);
