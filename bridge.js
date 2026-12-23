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
  // Past 100%: page.js from before extra volume (still running in a tab open since an update)
  // ignores those values, so it gets 100% instead.
  const post = (vol) => {
    const v = Number(vol);
    window.dispatchEvent(new CustomEvent(EV, { detail: v > 100 && boost() === null ? 100 : v }));
  };
  // What page.js in this frame says about going past 100% ("ok", "click", "capped"), null if it doesn't answer.
  const boost = () => {
    let s = null;
    const on = (e) => (s = String(e.detail));
    window.addEventListener("dial-3f8a1c-say-boost", on);
    window.dispatchEvent(new Event("dial-3f8a1c-ask-boost"));
    window.removeEventListener("dial-3f8a1c-say-boost", on);
    return s;
  };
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

  // Whether page.js in this frame says it is playing (false if it doesn't answer).
  const playing = () => {
    let p = false;
    const on = (e) => (p = e.detail === true);
    window.addEventListener("dial-3f8a1c-say-play", on);
    window.dispatchEvent(new Event("dial-3f8a1c-ask-play"));
    window.removeEventListener("dial-3f8a1c-say-play", on);
    return p;
  };

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (!msg) return;
    if (msg.type === "dial-vol") post(msg.vol);
    if (msg.type === "dial-ping") reply(true);
    // Sent to every frame: only a playing one answers, so any playing frame (an embed too) wins.
    if (msg.type === "dial-playing" && playing()) reply(true);
    // Also sent to every frame: only a frame that can't go past 100% answers ("click" or "capped").
    if (msg.type === "dial-boost") {
      const s = boost();
      if (s === null && playing()) reply("capped");
      else if (s === "click" || s === "capped") reply(s);
    }
  });
  // Back/forward cache: messages sent while the page was stored were missed.
  window.addEventListener("pageshow", (e) => e.persisted && ask());
  ask();
})();
