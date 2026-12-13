// Translations check: every locale has every key, Web Store length limits, and the popup in each
// language (Chromium started with --lang=<code>) shows no missing string and nothing overflowing.
//   cd tests && node i18n.mjs [es ja de ...]     (no argument: all locales)
// Popup screenshots go to ../test-shots/i18n-<code>.png. Silent like shots.mjs (see launch()).
import path from "node:path";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { root, startServer, launch } from "./lib.mjs";

const shots = path.join(root, "test-shots");
mkdirSync(shots, { recursive: true });
const fails = [];
const check = (ok, msg) => {
  console.log((ok ? "  ok   " : "  FAIL ") + msg);
  if (!ok) fails.push(msg);
};

// ---- static: keys, placeholders, Web Store limits ----
const dir = path.join(root, "_locales");
const read = (code) => JSON.parse(readFileSync(path.join(dir, code, "messages.json"), "utf8"));
const codes = readdirSync(dir).sort();
const en = read("en");
const subs = (s) => (s.match(/\$\d/g) || []).sort().join();
const LIMITS = { extName: 75, extShortName: 12, extDescription: 132 };
console.log("[messages]");
const table = [];
for (const code of codes) {
  const m = read(code);
  const missing = Object.keys(en).filter((k) => !m[k] || !m[k].message.trim());
  const extra = Object.keys(m).filter((k) => !(k in en));
  const badSubs = Object.keys(en).filter((k) => m[k] && subs(m[k].message) !== subs(en[k].message));
  check(!missing.length && !extra.length && !badSubs.length,
    `${code}: ${Object.keys(m).length} keys${missing.length ? ", missing " + missing : ""}${extra.length ? ", extra " + extra : ""}${badSubs.length ? ", placeholders differ in " + badSubs : ""}`);
  const row = { code };
  for (const [k, max] of Object.entries(LIMITS)) {
    const len = [...(m[k]?.message || "")].length;
    row[k] = len;
    check(len <= max, `${code}: ${k} ${len}/${max}`);
  }
  table.push(row);
}
console.table(table);

// ---- popup in each language ----
const want = process.argv.slice(2).length ? process.argv.slice(2) : codes;
const { server, port } = await startServer();
const A = `http://127.0.0.1:${port}`;

for (const code of want) {
  const lang = code.replace("_", "-");
  console.log(`[popup ${code}]`);
  const msgs = read(code);
  const { ctx, sw, extId, assertSilent } = await launch({ lang });
  const errors = [];
  const tabIdOf = (url) => sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url);
  const mk = async (title, icon, extra = "") => {
    const url = `${A}/case.html?kind=audio&autostart=1&nometer=1&title=${encodeURIComponent(title)}&icon=${encodeURIComponent(icon)}${extra}`;
    const p = await ctx.newPage();
    await p.goto(url);
    return { page: p, id: await tabIdOf(url) };
  };

  // Current tab: a chrome:// page (only Mute, with its reason). Others: two playing tabs, one muted.
  const o1 = await mk("Weekly sync with the whole product and design team", "#f0b429", "&a=1");
  const o2 = await mk("Just Chatting", "#a371f7", "&a=2");
  await sw.evaluate(async (ids) => {
    for (let i = 0; i < 50; i++) {
      const t = await Promise.all(ids.map((id) => chrome.tabs.get(id)));
      if (t.every((x) => x.audible)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  }, [o1.id, o2.id]);
  await sw.evaluate(async ([a, b]) => {
    await chrome.storage.session.set({ ["t" + a]: 60 });
    await chrome.tabs.update(b, { muted: true });
  }, [o1.id, o2.id]);
  const chromePage = await ctx.newPage();
  await chromePage.goto("chrome://version");
  const cid = await tabIdOf("chrome://version/");
  await assertSilent(`${code}, 2 tabs playing`);

  const popup = await ctx.newPage();
  popup.on("pageerror", (e) => errors.push(e.message));
  popup.on("console", (m) => m.type() === "error" && !/favicon/.test(m.text()) && errors.push(m.text()));
  await popup.setViewportSize({ width: 300, height: 600 });
  await popup.goto(`chrome-extension://${extId}/popup.html?tab=${cid}`);
  await popup.waitForSelector("#curName:not(:empty)");
  await popup.waitForFunction(() => document.querySelectorAll(".row").length === 2);
  await popup.waitForTimeout(500);

  const r = await popup.evaluate(() => {
    const body = document.body;
    const bw = body.getBoundingClientRect().right;
    const texts = [...document.querySelectorAll("h1,h2,p,a,.val,span")].filter((e) => e.offsetParent && e.textContent.trim());
    const overflow = [];
    for (const e of [...texts, ...document.querySelectorAll("button,label")]) {
      const b = e.getBoundingClientRect();
      if (b.right > bw + 0.5) overflow.push(`${e.tagName}.${e.className} "${e.textContent.trim().slice(0, 30)}" right ${Math.round(b.right)} > ${Math.round(bw)}`);
    }
    // Text inside a bar must fit the bar (no clipping).
    for (const v of document.querySelectorAll(".bar .val:not(.ink)")) {
      if (v.scrollWidth > v.clientWidth + 0.5) overflow.push(`bar label "${v.textContent}" ${v.scrollWidth} > ${v.clientWidth}`);
    }
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) overflow.push("page scrolls sideways");
    const attrs = [...document.querySelectorAll("[title],[aria-label]")].flatMap((e) => [e.title, e.getAttribute("aria-label")]).filter((x) => x !== null && x !== "");
    const empties = [...document.querySelectorAll("[data-i18n],[title],[aria-label]")].filter((e) =>
      (e.hasAttribute("data-i18n") && !e.textContent.trim()) || e.getAttribute("title") === "" || e.getAttribute("aria-label") === "");
    return {
      ui: chrome.i18n.getUILanguage(),
      lang: document.documentElement.lang,
      text: document.body.innerText,
      attrs,
      overflow,
      empties: empties.map((e) => e.outerHTML.slice(0, 80)),
      heading: document.querySelector("h2").textContent,
      reason: document.querySelector("#curReason").textContent,
      blocked: {
        bar: Boolean(document.querySelector("#curBar").offsetParent),
        reset: Boolean(document.querySelector("#curReset").offsetParent),
        label: document.querySelector("#curMute .lbl").offsetParent ? document.querySelector("#curMute .lbl").textContent : null,
      },
      others: Boolean(document.querySelector("#others").offsetParent),
      muted: document.querySelector(".row .mute.on")?.closest(".row").querySelector(".val").textContent,
    };
  });
  const self = await sw.evaluate(() => chrome.management.getSelf());
  check(r.ui.toLowerCase().startsWith(lang.toLowerCase().slice(0, 2)), `UI language ${r.ui} (html lang="${r.lang}")`);
  // Chrome collapses whitespace in the name, so the fr no-break space (U+00A0) before ":" loads as a plain space.
  check(self.name === msgs.extName.message.replace(/\s+/g, " "), `extension name: ${self.name}`);
  check(self.description === msgs.extDescription.message, `extension description resolved (${[...self.description].length} chars)`);
  check(r.heading === msgs.currentTab.message, `heading "${r.heading}"`);
  check(r.reason === msgs.reasonChrome.message, `chrome:// reason "${r.reason}"`);
  check(r.muted === msgs.muted.message, `muted label "${r.muted}"`);
  check(!r.blocked.bar && !r.blocked.reset && r.blocked.label === msgs.mute.message, `chrome:// page shows only Mute, labelled "${r.blocked.label}"`);
  check(r.others, "other tabs section shown while other tabs play");
  const all = r.text + " " + r.attrs.join(" ");
  check(!/__MSG_/.test(all), "no __MSG_ placeholder shown");
  check(!/\$\d/.test(all), "no unfilled $1");
  check(r.empties.length === 0, `no empty strings${r.empties.length ? ": " + r.empties.join(" | ") : ""}`);
  check(r.overflow.length === 0, `nothing overflows${r.overflow.length ? ": " + r.overflow.join(" | ") : ""}`);
  if (code !== "en") {
    const leftovers = Object.keys(en).filter((k) => !k.startsWith("ext") && k !== "actionTitle" && k !== "percent" && en[k].message !== msgs[k].message && all.includes(en[k].message));
    check(leftovers.length === 0, `no English left${leftovers.length ? ": " + leftovers : ""}`);
  }
  check(errors.length === 0, `no popup errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  await popup.locator("body").screenshot({ path: path.join(shots, `i18n-${code}.png`) });
  await ctx.close();
}

server.close();
console.log(fails.length ? `${fails.length} FAILED` : "ALL PASSED");
process.exit(fails.length ? 1 : 0);
