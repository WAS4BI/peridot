// Isolated world: passes the tab's volume from the extension to page.js.
(() => {
  // Run again by background.js or the popup in a tab that already has it: keep one live copy.
  // A copy left behind by a reload or update of the extension is dead (no runtime id) and is replaced.
  const ONCE = Symbol.for("dial-3f8a1c-bridge");
  const prev = window[ONCE];
  if (prev && prev()) return;
  const rt = chrome.runtime;
  Object.defineProperty(window, ONCE, { value: () => Boolean(rt && rt.id), configurable: true });

  const EV = "dial-3f8a1c-vol";
  const ASK = "dial-3f8a1c-ask";
  const SAY = "dial-3f8a1c-say";
  const post = (vol) => window.dispatchEvent(new CustomEvent(EV, { detail: Number(vol) }));
  // The percent page.js is applying now (events are synchronous), or null if it doesn't answer.
  const current = () => {
    let p = null;
    const on = (e) => (p = Number(e.detail));
    window.addEventListener(SAY, on);
    window.dispatchEvent(new Event(ASK));
    window.removeEventListener(SAY, on);
    return p;
  };
  const ask = () =>
    chrome.runtime
      .sendMessage({ type: "dial-get" })
      .then((r) => {
        if (!r) return;
        if (r.vol !== undefined) return post(r.vol);
        // Nothing stored but page.js has a volume: the extension was reloaded or updated (that
        // empties session storage) while this tab stayed open. Keep the volume instead of jumping to 100%.
        const p = current();
        if (p !== null && p !== 100) return chrome.runtime.sendMessage({ type: "dial-set", vol: p });
      })
      .catch(() => {});

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (!msg) return;
    if (msg.type === "dial-vol") post(msg.vol);
    if (msg.type === "dial-ping") reply(true);
  });
  // Back/forward cache: messages sent while the page was stored were missed.
  window.addEventListener("pageshow", (e) => e.persisted && ask());
  ask();
})();
