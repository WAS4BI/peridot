// Builds dist/peridot-<version>.zip with only the extension files, for the Web Store upload, and
// dist/peridot-<version>-firefox.zip for addons.mozilla.org (unzipped copy in dist/firefox/, for
// web-ext lint and firefox.mjs). Uses the system tar (bsdtar on Windows 10+ and macOS writes zip with -a).
//   cd tests && node pack.mjs
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { root } from "./lib.mjs";

const manifest = JSON.parse(readFileSync(path.join(root, "manifest.json"), "utf8"));
const { version } = manifest;
const files = [
  "manifest.json", "background.js", "bridge.js", "page.js", "popup.html", "popup.css", "popup.js",
  "options.html", "options.css", "options.js", "icons/kofi-cup.svg",
  "icons/icon16.png", "icons/icon32.png", "icons/icon48.png", "icons/icon128.png",
  "_locales",
];
const out = path.join(root, "dist", `peridot-${version}.zip`);
mkdirSync(path.dirname(out), { recursive: true });
rmSync(out, { force: true });
const tar = process.platform === "win32" ? path.join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
execFileSync(tar, ["-a", "-c", "-f", out, ...files], { cwd: root });
console.log("wrote", out);
console.log(execFileSync(tar, ["-t", "-f", out]).toString().trim());

// ---- Firefox: same files, a Firefox manifest and the Firefox wording from firefox/messages.json ----
const fx = structuredClone(manifest);
fx.permissions = fx.permissions.filter((p) => p !== "favicon"); // Chrome only (popup.js uses tab.favIconUrl there)
fx.background = { scripts: [manifest.background.service_worker] };
for (const cs of fx.content_scripts) delete cs.match_origin_as_fallback; // not supported by Firefox
fx.browser_specific_settings = {
  gecko: {
    id: "peridot@was4bi", // permanent: AMO and every install know Peridot by it
    strict_min_version: "128.0", // MAIN-world content scripts and scripting world: "MAIN"
    data_collection_permissions: { required: ["none"] },
  },
};
const stage = path.join(root, "dist", "firefox");
rmSync(stage, { recursive: true, force: true });
for (const f of files) cpSync(path.join(root, f), path.join(stage, f), { recursive: true });
writeFileSync(path.join(stage, "manifest.json"), JSON.stringify(fx, null, 2) + "\n");
const { _comment, ...overrides } = JSON.parse(readFileSync(path.join(root, "firefox", "messages.json"), "utf8"));
const subs = (s) => (s.match(/\$\d/g) || []).sort().join();
for (const [code, msgs] of Object.entries(overrides)) {
  const file = path.join(stage, "_locales", code, "messages.json");
  const m = JSON.parse(readFileSync(file, "utf8"));
  for (const [k, text] of Object.entries(msgs)) {
    if (!m[k] || subs(m[k].message) !== subs(text)) throw new Error(`firefox/messages.json: ${code}.${k} has no match in _locales`);
    m[k].message = text;
  }
  writeFileSync(file, JSON.stringify(m, null, 2) + "\n");
}
const fxOut = path.join(root, "dist", `peridot-${version}-firefox.zip`);
rmSync(fxOut, { force: true });
execFileSync(tar, ["-a", "-c", "-f", fxOut, ...files], { cwd: stage });
console.log("wrote", fxOut);
