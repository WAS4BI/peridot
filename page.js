// Main world: scales the page's own audio by Peridot's factor.
// Media elements play at (page volume x factor) while the page keeps reading its own value.
// Web Audio goes through a gain node inserted in front of each context's destination.
(() => {
  // Keep these names stable: after an update the page.js already in open tabs keeps running,
  // and the new bridge.js talks to it through them.
  const EV = "dial-3f8a1c-vol";
  const ASK = "dial-3f8a1c-ask"; // bridge.js asks for the current slider percent
  const SAY = "dial-3f8a1c-say"; // page.js answers on this one
  const ASK_PLAY = "dial-3f8a1c-ask-play"; // bridge.js asks whether this frame is playing
  const SAY_PLAY = "dial-3f8a1c-say-play";

  // Injected again into a tab that already has it (extension installed, reloaded or updated while
  // the tab was open): the first copy stays in charge, patching twice would apply the factor twice.
  const ONCE = Symbol.for("dial-3f8a1c-page");
  // Set by the copy that answers ASK_PLAY, so exactly one copy answers.
  const PLAY = Symbol.for("dial-3f8a1c-play");
  // Copies from before this guard existed: their volume getter is recognisable.
  const before = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "volume");
  if (window[ONCE] || (before && before.get && String(before.get).includes("pageVol.has(this)"))) {
    // An older copy is in charge and never answers ASK_PLAY: answer from the document's media
    // elements (its getter returns the page's own volume). Web Audio isn't visible from here.
    if (!window[PLAY]) {
      Object.defineProperty(window, PLAY, { value: true });
      window.addEventListener(ASK_PLAY, () => {
        const on = [...document.querySelectorAll("audio,video")].some((el) => !el.paused && !el.ended && !el.muted && el.volume > 0);
        window.dispatchEvent(new CustomEvent(SAY_PLAY, { detail: on }));
      });
    }
    return;
  }
  Object.defineProperty(window, ONCE, { value: true });
  Object.defineProperty(window, PLAY, { value: true });

  // Hearing is roughly logarithmic: slider percent used directly as gain would put nearly all the
  // audible change below 20%. Raising it to this power spreads it out (50% = -15 dB, 20% = -35 dB).
  const CURVE = 2.5;

  let factor = 1;
  let percent = 100;

  // ---- media elements ----
  const proto = HTMLMediaElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, "volume");
  const pageVol = new WeakMap();
  const seen = new WeakSet();
  const known = new Set(); // WeakRefs to every element we've touched

  function track(el) {
    if (seen.has(el)) return;
    seen.add(el);
    known.add(new WeakRef(el));
    if (!pageVol.has(el)) pageVol.set(el, desc.get.call(el));
  }
  function apply(el) {
    track(el);
    const want = pageVol.get(el) * factor;
    if (desc.get.call(el) !== want) desc.set.call(el, want);
  }

  const acc = {
    get volume() {
      return pageVol.has(this) ? pageVol.get(this) : desc.get.call(this);
    },
    set volume(v) {
      const n = Number(v);
      // Let the native setter throw the right error for bad values.
      if (!(n >= 0 && n <= 1) || !(this instanceof HTMLMediaElement)) return desc.set.call(this, v);
      track(this);
      pageVol.set(this, n);
      desc.set.call(this, n * factor);
    },
  };
  const a = Object.getOwnPropertyDescriptor(acc, "volume");
  Object.defineProperty(proto, "volume", {
    get: a.get,
    set: a.set,
    enumerable: desc.enumerable,
    configurable: true,
  });

  // Catch elements when they start, including detached new Audio().
  const play = proto.play;
  proto.play = {
    play() {
      if (this instanceof HTMLMediaElement) apply(this);
      return play.apply(this, arguments);
    },
  }.play;
  window.addEventListener("play", (e) => e.target instanceof HTMLMediaElement && apply(e.target), true);

  // ---- Web Audio ----
  const gains = new WeakMap(); // destination node -> our gain node
  const gainRefs = new Set();
  let connect = null;
  if (window.AudioNode && window.AudioDestinationNode && window.GainNode) {
    connect = AudioNode.prototype.connect;
    const disconnect = AudioNode.prototype.disconnect;
    const Offline = window.OfflineAudioContext;
    const Gain = window.GainNode;
    const Dest = window.AudioDestinationNode;

    const gainFor = (dest) => {
      if (Offline && dest.context instanceof Offline) return null;
      let g = gains.get(dest);
      if (!g) {
        g = new Gain(dest.context, { gain: factor });
        connect.call(g, dest);
        gains.set(dest, g);
        gainRefs.add(new WeakRef(g));
      }
      return g;
    };

    AudioNode.prototype.connect = {
      connect(target) {
        if (target instanceof Dest) {
          const g = gainFor(target);
          if (g) {
            const args = Array.from(arguments);
            args[0] = g;
            connect.apply(this, args);
            return target;
          }
        }
        return connect.apply(this, arguments);
      },
    }.connect;
    AudioNode.prototype.disconnect = {
      disconnect(target) {
        if (target instanceof Dest && gains.has(target)) {
          const args = Array.from(arguments);
          args[0] = gains.get(target);
          return disconnect.apply(this, args);
        }
        return disconnect.apply(this, arguments);
      },
    }.disconnect;
  }

  // ---- factor updates from bridge.js ----
  function setFactor(f) {
    if (!(f >= 0 && f <= 1) || f === factor) return;
    factor = f;
    for (const ref of known) {
      const el = ref.deref();
      if (el) apply(el);
      else known.delete(ref);
    }
    for (const el of document.querySelectorAll("audio,video")) apply(el);
    for (const ref of gainRefs) {
      const g = ref.deref();
      if (!g) {
        gainRefs.delete(ref);
        continue;
      }
      const t = g.context.currentTime;
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(g.gain.value, t);
      g.gain.setTargetAtTime(f, t, 0.015);
    }
  }
  window.addEventListener(EV, (e) => {
    const p = Number(e.detail);
    if (!(p >= 0 && p <= 100)) return;
    percent = p;
    setFactor((p / 100) ** CURVE);
  });
  window.addEventListener(ASK, () => window.dispatchEvent(new CustomEvent(SAY, { detail: percent })));

  // Is this frame making sound before Peridot's factor? Chrome's "audible" follows the output, so a
  // tab turned down to 3% or 0% stops counting as audible while it still plays.
  // Media: playing and not silenced by the page itself. Web Audio has no paused state (many sites
  // keep an idle context running), so a running context only counts once Peridot has turned it down.
  function playing() {
    const els = new Set(document.querySelectorAll("audio,video"));
    for (const ref of known) {
      const el = ref.deref();
      if (el) els.add(el);
    }
    for (const el of els) {
      const vol = pageVol.has(el) ? pageVol.get(el) : desc.get.call(el);
      if (!el.paused && !el.ended && !el.muted && vol > 0) return true;
    }
    if (factor < 1) {
      for (const ref of gainRefs) {
        const g = ref.deref();
        if (g && g.context.state === "running") return true;
      }
    }
    return false;
  }
  window.addEventListener(ASK_PLAY, () => window.dispatchEvent(new CustomEvent(SAY_PLAY, { detail: playing() })));
})();
