# Chrome Web Store listing (draft)

**Name:** Peridot: Volume Control per Tab

**Summary (132 chars max):**
Volume control for each Chrome tab. Turn one tab down, mute another, and see every tab playing sound.

**Category:** Tools (alternative: Accessibility)

**Language:** English

## Description

Peridot gives every Chrome tab its own volume control. Turn down the loud one, mute the noisy one, and leave the rest alone.

THE TAB YOU'RE ON
- One wide bar, from 0 to 100%, or up to 200% with Extra volume.
- Remember for this site: it opens at this volume every time.
- Mute in one click. Unmute and it comes back where it was.
- Reset to 100% in one click.

EVERY OTHER TAB PLAYING SOUND
- See them all in one list, across all your windows.
- Each one has its own bar and mute button. No need to switch tabs.
- Click a tab's name to jump to it.

IT STAYS OUT OF THE WAY
- No "this tab is being shared" banner: Peridot doesn't capture your tabs.
- The site's own volume slider keeps working.
- A tab keeps its volume when you reload it or browse around in it.
- Works with music and video players, sound inside embedded frames, and browser games.

SETTINGS (the gear in the popup)
- Extra volume: bars go up to 200% and turn orange past 100%. Some sites stay at 100%, mostly calls and protected music, and the popup says so.
- The tab's volume on the toolbar icon when it isn't 100%, green, or orange past 100%. Can be turned off.
- Remembered sites, each with a Remove button.
- A Ko-fi button, if you'd like to support Peridot.

PRIVATE
- No account, no ads, no tracking, no network requests.
- Nothing is saved to disk except your settings and the sites you choose to remember, and a tab's volume is forgotten when you close it.
- Works in private (incognito) windows too, once you turn on "Allow in Incognito" for Peridot. Private tabs show with their name hidden until you click the eye.
- Source code: https://github.com/WAS4BI/peridot

Good to know: On Chrome's own pages and the Web Store, only mute works.

Like Peridot? Buy me a coffee: https://ko-fi.com/K3B428Z3ZF

Also from me: Spinel, dark mode for Google Docs, Sheets, Slides and every other website: https://chromewebstore.google.com/detail/spinel-dark-mode-for-goog/phohgcgapnggmiffjfilmnokhmgepljo

Also available for Firefox: https://addons.mozilla.org/firefox/addon/peridot-volume-control/

## Screenshots (1280x800, in store/screenshots)

1. The popup over a music site: the current tab at 72% and three other tabs playing sound.
2. The list of other tabs playing sound, enlarged, with a caption.
3. The current tab muted, enlarged, with a caption.
4. A regular tab and a private (incognito) tab in the list, the private one with its name hidden and the eye to show it, with a caption.

## Promo art

- store/icon-store-128.png (store icon)
- store/promo-small-440x280.png (small promo tile)
- store/promo-marquee-1400x560.png (marquee promo tile)

## Package

dist/peridot-0.2.6.zip, made by `cd tests && node pack.mjs` (only the extension files).

## Single purpose (for the review form)

Peridot lets the user set the volume of each browser tab and mute tabs, from one popup that lists
the tabs playing sound.

## Privacy policy URL

PRIVACY.md in the repo (link its GitHub page once the repo is public).
