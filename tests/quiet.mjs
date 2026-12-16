// The "not playing right now" hint: a current tab that makes no sound shows a grey line under its
// name, muted or not; the bar shows the volume (black with green text when silent and not muted,
// the Muted bar when muted). A playing tab has no line, muted or not. Also takes the before/after screenshots.
//   cd tests && node quiet.mjs [path to an older Peridot folder for quiet-before.png]
// Screenshots go to ../test-shots/quiet-*.png. Silent like shots.mjs (see launch()).
import path from "node:path";
import { mkdirSync } from "node:fs";
import { root, startServer, launch } from "./lib.mjs";

const shots = path.join(root, "test-shots");
mkdirSync(shots, { recursive: true });
const before = process.argv[2] ? path.resolve(process.argv[2]) : null;
const { server, port } = await startServer();
const A = `http://127.0.0.1:${port}`;
const fails = [];
const check = (ok, msg) => {
  console.log((ok ? "  ok   " : "  FAIL ") + msg);
  if (!ok) fails.push(msg);
};

// One silent current tab ("Messages") and one other tab playing (a call). Returns a popup on the
// current tab plus helpers to start and stop its sound.
async function scene({ lang = "en-US", extRoot = root } = {}) {
  const { ctx, sw, extId, assertSilent } = await launch({ lang, extRoot });
  const errors = [];
  const tabIdOf = (url) => sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url);
  const mk = async (title, icon, extra) => {
    const url = `${A}/case.html?kind=audio&nometer=1&title=${encodeURIComponent(title)}&icon=${encodeURIComponent(icon)}${extra}`;
    const p = await ctx.newPage();
    await p.goto(url);
    return { page: p, id: await tabIdOf(url) };
  };
  const audible = (id, want) => sw.evaluate(async ([id, want]) => {
    for (let i = 0; i < 50 && (await chrome.tabs.get(id)).audible !== want; i++) await new Promise((r) => setTimeout(r, 100));
    return (await chrome.tabs.get(id)).audible;
  }, [id, want]);
  const call = await mk("Weekly sync with the whole product and design team", "#f0b429", "&autostart=1&a=1");
  const cur = await mk("Messages", "#3fb950", "&a=2");
  await audible(call.id, true);
  await sw.evaluate(async (id) => chrome.storage.session.set({ ["t" + id]: 60 }), call.id);
  await assertSilent(`${lang}, 1 tab playing`);
  const popup = await ctx.newPage();
  popup.on("pageerror", (e) => errors.push(e.message));
  popup.on("console", (m) => m.type() === "error" && !/favicon/.test(m.text()) && errors.push(m.text()));
  await popup.setViewportSize({ width: 300, height: 600 });
  await popup.goto(`chrome-extension://${extId}/popup.html?tab=${cur.id}`);
  await popup.waitForSelector("#curName:not(:empty)");
  // First paint is not animated: no CSS transition running right after open (nor a moment later).
  const runningNow = () => popup.evaluate(() => document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.transitionProperty));
  const firstAnims = [...(await runningNow())];
  await popup.waitForFunction(() => document.querySelectorAll(".row").length === 1);
  await popup.waitForTimeout(150);
  firstAnims.push(...(await runningNow()));
  // Every transition the hint line starts from now on, to prove the flips animate.
  await popup.evaluate(() => {
    window.quietRuns = [];
    document.querySelector("#curQuiet")?.addEventListener("transitionrun", (e) => e.target.id === "curQuiet" && window.quietRuns.push(e.propertyName));
  });
  await popup.mouse.move(0, 0);
  await popup.waitForTimeout(500);
  const view = () => popup.evaluate(() => {
    const q = document.querySelector("#curQuiet");
    const bar = document.querySelector("#curBar");
    const input = bar.querySelector("input");
    return {
      hint: q ? (getComputedStyle(q).visibility === "visible" ? q.textContent : null) : "(no hint element)",
      opacity: q && getComputedStyle(q).opacity,
      height: q && q.getBoundingClientRect().height,
      black: bar.classList.contains("silent"),
      text: getComputedStyle(bar.querySelector(".val")).color,
      disabled: input.disabled,
      muted: document.querySelector("#curMute").getAttribute("aria-pressed") === "true",
      val: bar.querySelector(".val").textContent,
    };
  });
  const shot = (name) => popup.locator("body").screenshot({ path: path.join(shots, name) });
  const play = async () => {
    await cur.page.click("#start");
    return audible(cur.id, true);
  };
  const stop = async () => {
    await cur.page.evaluate(() => document.querySelector("audio").pause());
    return audible(cur.id, false);
  };
  const runs = () => popup.evaluate(() => window.quietRuns.splice(0));
  return { ctx, sw, popup, cur, view, shot, play, stop, errors, assertSilent, firstAnims, runs };
}

if (before) {
  console.log(`[before: ${before}]`);
  const s = await scene({ extRoot: before });
  await s.shot("quiet-before.png");
  console.log("  quiet-before.png", JSON.stringify(await s.view()));
  await s.ctx.close();
}

console.log("[after, en]");
{
  const s = await scene();
  const v1 = await s.view();
  const GREEN = "rgb(183, 216, 50)";
  check(s.firstAnims.length === 0, `first paint: no transition running (${JSON.stringify(s.firstAnims)})`);
  check(v1.hint === "Not playing right now" && v1.black && v1.text === GREEN && !v1.disabled, `silent tab: hint and black bar with green text, still enabled (${JSON.stringify(v1)})`);
  await s.shot("quiet-after.png");

  // Muted while silent: the line stays, the bar goes to Muted.
  await s.popup.click("#curMute");
  await s.popup.waitForTimeout(600);
  await s.popup.mouse.move(0, 0);
  const m1 = await s.view();
  check(m1.hint === "Not playing right now" && m1.muted && !m1.black && m1.val === "Muted", `silent + muted: line stays, Muted bar (${JSON.stringify(m1)})`);
  await s.shot("quiet-after-muted.png");
  await s.popup.click("#curMute");
  await s.popup.waitForTimeout(600);
  const m2 = await s.view();
  check(m2.hint === "Not playing right now" && m2.black && !m2.muted, `unmuted again: line and black bar (${JSON.stringify(m2)})`);

  // Live: start the sound with the popup open and the hint goes away.
  // Cleared before the sound starts: the popup can repaint before play() sees "audible".
  await s.runs(); // drop the mute flips above
  check(await s.play(), "current tab starts playing");
  await s.popup.waitForFunction(() => document.querySelector("#curQuiet").classList.contains("off"), null, { timeout: 5000 }).catch(() => {});
  await s.popup.waitForTimeout(400);
  const v2 = await s.view();
  const r2 = await s.runs();
  check(v2.hint === null && !v2.black && v2.text !== GREEN, `playing: no hint, usual bar (${JSON.stringify(v2)})`);
  check(r2.includes("opacity") && r2.includes("grid-template-rows"), `playing: the line fades and folds away (${JSON.stringify(r2)})`);
  check(v2.opacity === "0" && v2.height === 0, `playing: after the transition the line is invisible and takes no room (opacity ${v2.opacity}, height ${v2.height})`);
  await s.assertSilent("2 tabs playing");
  await s.shot("quiet-after-playing.png");

  // Muted while playing: Chrome keeps it audible, so no line, and the Muted bar.
  await s.popup.click("#curMute");
  await s.popup.waitForTimeout(600);
  const v3 = await s.view();
  check(v3.hint === null && v3.muted && !v3.black && v3.val === "Muted", `playing + muted: no line, Muted bar (${JSON.stringify(v3)})`);
  await s.shot("quiet-after-playing-muted.png");
  await s.popup.click("#curMute");

  // Stops again: the hint comes back.
  await s.runs();
  check((await s.stop()) === false, "current tab stops playing");
  await s.popup.waitForFunction(() => !document.querySelector("#curQuiet").classList.contains("off"), null, { timeout: 5000 }).catch(() => {});
  await s.popup.mouse.move(0, 0);
  await s.popup.waitForTimeout(400);
  const v4 = await s.view();
  const r4 = await s.runs();
  check(v4.hint === "Not playing right now" && v4.black, `stops: hint and black bar back (${JSON.stringify(v4)})`);
  check(r4.includes("opacity") && r4.includes("grid-template-rows") && v4.opacity === "1" && v4.height > 10, `stops: the line fades and unfolds back in (${JSON.stringify(r4)}, opacity ${v4.opacity}, height ${v4.height})`);
  check(s.errors.length === 0, `no popup errors${s.errors.length ? ": " + s.errors.join(" | ") : ""}`);
  await s.ctx.close();
}

for (const [code, want] of [["es", "No está sonando ahora"], ["ja", "現在は再生されていません"]]) {
  console.log(`[after, ${code}]`);
  const s = await scene({ lang: code });
  const v = await s.view();
  check(v.hint === want, `${code}: hint "${v.hint}"`);
  await s.shot(`quiet-after-${code}.png`);
  await s.ctx.close();
}

server.close();
console.log(fails.length ? `${fails.length} FAILED` : "ALL PASSED");
process.exit(fails.length ? 1 : 0);
