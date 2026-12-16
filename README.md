# Peridot

Volume for each Chrome tab. Turn one tab down, mute another, and see every tab that is
playing sound in one place.

Peridot used to be called Dial.

Get it from the [Chrome Web Store](https://chromewebstore.google.com/detail/fdololcioabnicdkbnfpecplojebdjog).

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/K3B428Z3ZF)

Plain JavaScript, Manifest V3, no build step.

## Install from source (load unpacked)

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and pick this folder (the one with `manifest.json`).
3. Pin Peridot from the puzzle-piece menu so the gem icon stays in the toolbar.

Pages that were already open keep working: Peridot adds its script to them when it is installed,
reloaded or updated (and the popup does it for any tab it finds without one).

## Using it

The popup shows:

- **Current tab**: a volume bar from 0 to 100%, a **Mute** button and a **Reset to 100%** button.
- **Other tabs playing sound**, in every window, each with its own bar, mute and reset (only
  shown while another tab plays sound).
  Click a tab's name to jump to it. The list updates while the popup is open.
- **Private (incognito) tabs** too, once you turn on **Allow in Incognito** in Peridot's details
  page. A private tab shows with its name hidden until you click the eye next to it.

A tab keeps its volume when you reload it or go to another page in it. Volumes are forgotten
when the tab closes or Chrome restarts.

Chrome's own pages (`chrome://`), the Web Store and the PDF viewer can't be turned down by
extensions; Peridot shows only Mute there, with the reason. Local files need "Allow access to file
URLs" in Peridot's details page.

## How it works

- A small script runs in each page (and its frames) before the page's own code. It scales the
  page's audio and video elements by the tab's volume, while the page still reads back its own
  value, so a site's own volume slider keeps working.
- Web Audio (games, some players) goes through an extra gain node in front of the speakers.
- Mute uses Chrome's own tab mute, so it works on any tab.
- No tab capture, so there's no "this tab is being shared" indicator and other tabs work without
  visiting them.

## Permissions

- `tabs`: list the other tabs that are playing sound, with their titles and icons.
- `storage`: remember each tab's volume while the tab is open (session storage, never on disk).
- `favicon`: show each tab's site icon, read from Chrome's own cache so the popup doesn't contact
  any site.
- Content script on all sites: needed to change the volume of any page you visit.
- `scripting` and access to all sites: add that same script to tabs that were already open when
  Peridot was installed or updated, so they don't need a reload. Chrome shows no extra warning
  for these: the content script already asks for all sites.

Peridot doesn't collect, send or store any browsing data outside your own browser. See
[PRIVACY.md](PRIVACY.md).

## Testing

`tests/` has a Playwright script that loads the extension into Playwright's own Chromium (not
your Chrome), plays sound on local test pages (an `<audio>` element, a detached `new Audio()`,
a `<video>`, a cross-origin iframe and a Web Audio oscillator) and measures the tab's real output
by capturing the tab's audio. It also checks mute, the list of playing tabs and takes popup
screenshots.

The test browser is silent: it runs with `--disable-audio-output`, which gives Chrome a fake
output device (`--mute-audio` would also silence the capture and Chrome's "playing sound"
flag). On Windows the scripts check that the browser never opens a real audio session and stop
if it does.

```sh
cd tests
npm install
npx playwright install chromium
node shots.mjs            # the checks, plus popup screenshots in test-shots/ (ignored by git)
node reinject.mjs         # tabs open before install, reload or turning Peridot on work without a reload
node i18n.mjs             # every locale: keys, Web Store lengths, popup per language (test-shots/i18n-<code>.png)
node pack.mjs             # dist/peridot-<version>.zip for the Web Store, dist/peridot-<version>-firefox.zip for AMO
node firefox.mjs          # the Firefox build (after pack.mjs) in a headless, silent Firefox with a throwaway profile
```

The Firefox build is the same code with a Firefox manifest (made by `pack.mjs`: background
scripts instead of a service worker, no `favicon` permission, the gecko id) and Firefox wording
for a few messages (`firefox/messages.json`). `firefox.mjs` needs Firefox 128 or later installed
(`FIREFOX=<path>` for another build) and fetches geckodriver through Selenium the first time. Lint
the build with `npx web-ext lint --source-dir ../dist/firefox`.

`HEADED=1 node shots.mjs` shows the browser.

## Known gaps

- In a tab that was already open when Peridot was installed, a detached `new Audio()` or a Web
  Audio graph that was already playing is only caught when it starts again.

- Sound that starts before the page learns its volume (the first few milliseconds after a
  reload) plays at the page's own level.
- Audio and video elements inside closed shadow roots that start on their own (autoplay,
  without `play()` from script) are only caught once the volume changes again.
- Plugins and sound from browser features outside the page (for example the PDF viewer) are
  only affected by Mute.

## License

All rights reserved. The code is public so you can read and review it, but no permission is
granted to copy, modify or redistribute it. See [LICENSE](LICENSE).
