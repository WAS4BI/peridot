// Shared by the test scripts: a local page server and a silent Chromium with Peridot loaded.
import { chromium } from "playwright";
import http from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, "..");

// 440 Hz sine as 16-bit mono WAV.
function toneWav(seconds = 4, rate = 44100, amp = 0.5) {
  const n = seconds * rate;
  const b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVE", 8);
  b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(amp * 32767 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  return b;
}

// Serves tests/pages plus /tone.wav (?cors=1 adds a CORS header) and /redirect.wav. Returns the port.
export async function startServer() {
  const tone = toneWav();
  const types = { ".html": "text/html", ".js": "text/javascript" };
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, "http://x").pathname;
    if (p === "/tone.wav") {
      res.setHeader("content-type", "audio/wav");
      if (req.url.includes("cors=1")) res.setHeader("access-control-allow-origin", "*");
      return res.end(tone);
    }
    // Same-origin address that redirects to the other test origin (localhost), without CORS.
    if (p === "/redirect.wav") {
      res.statusCode = 302;
      res.setHeader("location", `http://localhost:${server.address().port}/tone.wav`);
      return res.end();
    }
    try {
      const file = path.join(here, "pages", path.basename(p));
      const body = readFileSync(file);
      res.setHeader("content-type", types[path.extname(file)] || "application/octet-stream");
      res.end(body);
    } catch (_) {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { server, port: server.address().port };
}

// Chromium with Peridot loaded, silent: --disable-audio-output gives Chrome a fake output device,
// so nothing reaches the speakers while tabs still count as audible and tab capture still works
// (--mute-audio would silence both).
// lang: Chrome UI language (also what chrome.i18n uses), e.g. "ja" or "pt-BR".
// extension: false starts without Peridot; loadExtension() then installs it while tabs are open.
// extRoot: load Peridot from another folder (e.g. a checkout of an older version, for before/after shots).
export async function launch({ viewport = { width: 900, height: 600 }, args = [], lang = "en-US", extension = true, extRoot = root } = {}) {
  const profile = mkdtempSync(path.join(tmpdir(), "peridot-test-"));
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: !process.env.HEADED,
    viewport,
    locale: lang,
    ignoreDefaultArgs: ["--mute-audio", ...(extension ? [] : ["--disable-extensions"])],
    args: [
      "--disable-audio-output",
      `--lang=${lang}`,
      ...(extension ? [`--disable-extensions-except=${extRoot}`, `--load-extension=${extRoot}`] : ["--enable-unsafe-extension-debugging"]),
      "--autoplay-policy=no-user-gesture-required",
      "--auto-accept-this-tab-capture",
      ...args,
    ],
  });
  let sw = null;
  let extId = null;
  if (extension) {
    [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent("serviceworker");
    extId = new URL(sw.url()).host;
  }
  // Installs Peridot the way "Load unpacked" does (fires onInstalled). Returns its id.
  async function loadExtension() {
    const cdp = await ctx.browser().newBrowserCDPSession();
    const { id } = await cdp.send("Extensions.loadUnpacked", { path: extRoot });
    return id;
  }

  // Turns on "Allow in Incognito" for Peridot (and developer mode, without which Chrome disables an
  // unpacked extension when it reloads). Chrome reloads the extension: call it before opening test
  // tabs. Returns the new service worker.
  async function allowIncognito() {
    const page = await ctx.newPage();
    await page.goto("chrome://extensions/");
    const next = ctx.waitForEvent("serviceworker", { predicate: (w) => w.url().includes(extId), timeout: 15000 });
    await page.evaluate((id) => new Promise((r) =>
      chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, () =>
        chrome.developerPrivate.updateExtensionConfiguration({ extensionId: id, incognitoAccess: true }, r))), extId);
    sw = await next;
    await page.close();
    return sw;
  }

  // Windows only: stop at once if this browser ever opens a real audio output session.
  async function assertSilent(when) {
    if (process.platform !== "win32") return;
    const s = execFileSync("powershell", [
      "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "audio-sessions.ps1"), "-Match", profile,
    ]).toString().trim();
    console.log(`  audio check (${when}): ${s}`);
    if (!/audio sessions: \[\]/.test(s)) {
      console.log("ABORT: the test browser opened a real audio output");
      await ctx.close();
      process.exit(2);
    }
  }
  return { ctx, sw, extId, profile, assertSilent, loadExtension, allowIncognito };
}
