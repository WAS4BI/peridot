// Main world: scales the page's own audio by Peridot's factor.
// Media elements play at (page volume x factor) while the page keeps reading its own value.
// Web Audio goes through a gain node inserted in front of each context's destination.
// Past 100% (extra volume), a media element can't go louder than volume 1, so its sound is played
// from a capture of the element instead (see "boost" below), only once that capture is proven to
// carry the sound, and undone at once when it stops doing so.
(() => {
  // Keep these names stable: after an update the page.js already in open tabs keeps running,
  // and the new bridge.js talks to it through them.
  const EV = "dial-3f8a1c-vol";
  const ASK = "dial-3f8a1c-ask"; // bridge.js asks for the current slider percent
  const SAY = "dial-3f8a1c-say"; // page.js answers on this one
  const ASK_PLAY = "dial-3f8a1c-ask-play"; // bridge.js asks whether this frame is playing
  const SAY_PLAY = "dial-3f8a1c-say-play";
  const ASK_BOOST = "dial-3f8a1c-ask-boost"; // bridge.js asks whether this frame can go past 100%
  const SAY_BOOST = "dial-3f8a1c-say-boost";
  const MAX = 200; // highest slider percent (extra volume on)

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
  // Native volume of an element: the page's own value scaled down by the factor (never past 1).
  // A boosted element plays through Peridot's capture instead: native 0, the level is on its gain.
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
    // On the element itself, so a detached new Audio() (never in the document) is boosted too,
    // also after it moves on to another track.
    el.addEventListener("playing", () => apply(el));
  }
  function apply(el) {
    track(el);
    const b = boosts.get(el);
    const want = b ? 0 : pageVol.get(el) * scale(el);
    if (desc.get.call(el) !== want) desc.set.call(el, want);
    if (b) level(el, b);
    else if (factor > 1 && !el.paused) boost(el);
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
      const b = boosts.get(this);
      desc.set.call(this, b ? 0 : n * scale(this));
      if (b) level(this, b);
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

  // Elements the page itself plays through Web Audio: the gain in front of the destination already
  // boosts them, and a capture would bypass the page's own audio graph.
  // Their own volume stays the page's value, or they'd be turned down twice.
  const webEls = new WeakSet();
  const scale = (el) => (webEls.has(el) ? 1 : Math.min(factor, 1));
  const pageRoutes = (el) => {
    if (!(el instanceof HTMLMediaElement)) return;
    unboost(el);
    webEls.add(el);
    apply(el);
  };
  if (window.AudioContext && AudioContext.prototype.createMediaElementSource) {
    const cmes = AudioContext.prototype.createMediaElementSource;
    AudioContext.prototype.createMediaElementSource = {
      createMediaElementSource(el) {
        pageRoutes(el);
        return cmes.apply(this, arguments);
      },
    }.createMediaElementSource;
  }
  if (window.MediaElementAudioSourceNode) {
    window.MediaElementAudioSourceNode = new Proxy(window.MediaElementAudioSourceNode, {
      construct(target, args, nt) {
        if (args[1]) pageRoutes(args[1].mediaElement);
        return Reflect.construct(target, args, nt);
      },
    });
  }

  // ---- boost: media elements past 100% ----
  // The element's sound is captured (captureStream: before its volume and mute, and it keeps playing
  // to the speakers) and played from Peridot's own AudioContext at (page volume x factor), while the
  // element's own output goes to 0. Fully reversible: drop the capture and set the volume back.
  // Never silent: the switch only happens once the capture, measured on the very path that will
  // play it, carries sound. Sources it can't carry stay at 100% ("capped"), with no change at all:
  // cross-origin files without CORS (Chrome throws, Firefox captures silence), protected (DRM) media,
  // calls and other MediaStreams, and anything else that measures silent. A new source (loadstart),
  // a capture track that ends or the factor going back to 100% or less undoes it first, so a source
  // change can't go silent either.
  // Only the standard captureStream: older Firefox has just mozCaptureStream, whose effect on the
  // element's own output isn't the standard one. There the slider goes past 100% but the site stays
  // at 100% and says so.
  const capture = proto.captureStream;
  // Taken now, before the page can replace them.
  const AC = window.AudioContext;
  const MS = window.MediaStream;
  const Gain0 = window.GainNode;
  const Analyser = window.AnalyserNode;
  const StreamSource = window.MediaStreamAudioSourceNode;
  // In Chrome a new capture of an element silences the older ones (their tracks stay "live"). So a
  // page capturing an element itself (recording, streaming it) ends Peridot's boost of it first, and
  // an element the page is capturing is never boosted.
  const pageCaptures = new WeakMap(); // element -> the page's own capture
  for (const name of ["captureStream", "mozCaptureStream"]) {
    const orig = proto[name];
    if (!orig) continue;
    proto[name] = {
      [name]() {
        if (!(this instanceof HTMLMediaElement)) return orig.apply(this, arguments);
        unboost(this);
        const s = orig.apply(this, arguments);
        pageCaptures.set(this, s);
        return s;
      },
    }[name];
  }
  const pageCapturing = (el) => {
    const s = pageCaptures.get(el);
    return Boolean(s && s.getTracks().some((t) => t.readyState === "live"));
  };
  const disconnect0 = window.AudioNode && AudioNode.prototype.disconnect;
  const boosts = new WeakMap(); // element -> { stream, src, gain, an, quiet }
  const boostRefs = new Set(); // one WeakRef per element ever boosted
  const trying = new WeakSet();
  const listening = new WeakSet(); // elements with Peridot's own listeners for undoing a boost
  const failed = new WeakMap(); // element -> { src: currentSrc, tries, retry: may work later }
  let bctx = null;
  let needClick = false; // the browser keeps Peridot's AudioContext suspended until the page is used
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const audibleEl = (el) => !el.paused && !el.ended && !el.muted && (pageVol.has(el) ? pageVol.get(el) : desc.get.call(el)) > 0;

  function level(el, b) {
    const g = el.muted ? 0 : pageVol.get(el) * factor;
    const t = b.gain.context.currentTime;
    b.gain.gain.cancelScheduledValues(t);
    b.gain.gain.setTargetAtTime(g, t, 0.015);
  }
  function unboost(el) {
    const b = boosts.get(el);
    if (!b) return;
    boosts.delete(el);
    desc.set.call(el, pageVol.get(el) * scale(el));
    disconnect0.call(b.gain);
    disconnect0.call(b.src);
    for (const t of b.stream.getTracks()) t.stop();
  }
  function fail(el, retry) {
    const f = failed.get(el);
    const tries = f && f.src === el.currentSrc ? f.tries + 1 : 1;
    failed.set(el, { src: el.currentSrc, tries, retry });
    // Silent for now (a quiet moment, or a source that never captures with sound): try again later, less and less often.
    if (retry) setTimeout(() => factor > 1 && !el.paused && boost(el), Math.min(30000, 3000 * 2 ** (tries - 1)));
  }
  async function boost(el) {
    if (boosts.has(el) || trying.has(el) || webEls.has(el) || !audibleEl(el)) return;
    if (!capture || !AC || !MS || !Gain0 || !Analyser || !StreamSource || !connect) return fail(el, false);
    const f = failed.get(el);
    if (f && f.src === el.currentSrc && !f.retry) return;
    // Protected (DRM) media: never captured with sound. A call or any other MediaStream: a capture
    // can hand back the stream's own tracks, and stopping those would end the call's sound for good.
    if (el.mediaKeys || el.srcObject instanceof MS) return fail(el, false);
    if (pageCapturing(el)) return;
    trying.add(el);
    let stream = null;
    try {
      if (!bctx) bctx = new AC();
      if (bctx.state !== "running") await Promise.race([bctx.resume(), sleep(300)]);
      needClick = bctx.state !== "running";
      if (needClick) return;
      const from = el.currentSrc;
      try {
        stream = capture.call(el);
      } catch (_) {
        return fail(el, false); // Chrome: cross-origin data without CORS
      }
      for (const t of stream.getVideoTracks()) t.stop();
      const track = stream.getAudioTracks()[0];
      if (!track) return fail(el, true);
      const src = new StreamSource(bctx, { mediaStream: new MS([track]) });
      const an = new Analyser(bctx, { fftSize: 2048 });
      connect.call(src, an);
      const buf = new Float32Array(an.fftSize);
      let heard = false;
      for (let i = 0; i < 15 && !heard; i++) {
        await sleep(100);
        an.getFloatTimeDomainData(buf);
        heard = buf.some((x) => x !== 0);
      }
      if (!heard) {
        disconnect0.call(src);
        if (el.currentSrc === from && audibleEl(el)) fail(el, true);
        return;
      }
      // Anything changed while listening: start over next time.
      if (factor <= 1 || el.currentSrc !== from || track.readyState !== "live" || boosts.has(el) || webEls.has(el) || pageCapturing(el)) {
        disconnect0.call(src);
        return;
      }
      const gain = new Gain0(bctx, { gain: 0 });
      connect.call(src, gain);
      connect.call(gain, bctx.destination);
      // The analyser stays on: the watchdog below checks the capture keeps carrying sound.
      const b = { stream, src, gain, an, quiet: 0 };
      stream = null;
      boosts.set(el, b);
      if (!listening.has(el)) boostRefs.add(new WeakRef(el));
      failed.delete(el);
      if (!listening.has(el)) {
        listening.add(el);
        // A new source starts loading (it may not be capturable): back to the element's own output first.
        el.addEventListener("loadstart", () => unboost(el));
        el.addEventListener("emptied", () => unboost(el));
        el.addEventListener("volumechange", () => boosts.has(el) && level(el, boosts.get(el)));
      }
      track.addEventListener("ended", () => boosts.get(el) === b && unboost(el));
      apply(el);
      watch();
    } catch (_) {
      fail(el, false);
    } finally {
      if (stream) for (const t of stream.getTracks()) t.stop();
      trying.delete(el);
    }
  }
  // Watchdog: a boosted element whose capture goes fully silent for a second while the element
  // plays (something else captured it, or anything unforeseen) goes back to its own output at once,
  // and is boosted again once its capture carries sound. Real silence in the sound itself costs
  // nothing: nothing is heard either way, and the boost comes back with the sound.
  let watching = 0;
  const wbuf = new Float32Array(2048);
  function watch() {
    if (watching) return;
    watching = setInterval(() => {
      let any = false;
      // Peridot's AudioContext stopped running (the browser suspended or closed it): every boosted
      // element goes back to its own output, and is boosted again once it can be.
      const down = bctx.state !== "running";
      for (const ref of boostRefs) {
        const el = ref.deref();
        const b = el && boosts.get(el);
        if (!b) {
          if (!el) boostRefs.delete(ref);
          continue;
        }
        if (down) {
          unboost(el);
          fail(el, true);
          continue;
        }
        any = true;
        if (el.paused) continue;
        b.an.getFloatTimeDomainData(wbuf);
        b.quiet = wbuf.some((x) => x !== 0) ? 0 : b.quiet + 1;
        if (b.quiet >= 2) {
          unboost(el);
          fail(el, true);
        }
      }
      if (!any) {
        clearInterval(watching);
        watching = 0;
        // Nothing boosted: no need for a running AudioContext (resumed by the next boost).
        if (bctx.state === "running") bctx.suspend().catch(() => {});
      }
    }, 500);
  }

  // The page was clicked or typed in: the browser now lets Peridot's AudioContext start.
  const retryAfterGesture = () => {
    if (!needClick || factor <= 1) return;
    needClick = false;
    for (const el of liveEls()) if (!el.paused) boost(el);
  };
  window.addEventListener("pointerdown", retryAfterGesture, true);
  window.addEventListener("keydown", retryAfterGesture, true);

  function liveEls() {
    const els = new Set(document.querySelectorAll("audio,video"));
    for (const ref of known) {
      const el = ref.deref();
      if (el) els.add(el);
    }
    return els;
  }
  // Past 100%: "ok" when everything playing here really goes past it (or nothing plays), "click"
  // while the browser waits for the page to be used, "capped" when a source plays at 100% at most.
  function boostState() {
    if (factor <= 1) return "ok";
    let st = "ok";
    for (const el of liveEls()) {
      if (!audibleEl(el) || boosts.has(el) || webEls.has(el) || trying.has(el)) continue;
      if (needClick) return "click";
      const f = failed.get(el);
      if ((f && f.src === el.currentSrc) || pageCapturing(el)) st = "capped";
    }
    return st;
  }
  window.addEventListener(ASK_BOOST, () => window.dispatchEvent(new CustomEvent(SAY_BOOST, { detail: boostState() })));

  // ---- factor updates from bridge.js ----
  function setFactor(f) {
    if (!(f >= 0 && f <= (MAX / 100) ** CURVE) || f === factor) return;
    factor = f;
    if (f <= 1) {
      for (const ref of boostRefs) {
        const el = ref.deref();
        if (el) unboost(el);
        else boostRefs.delete(ref);
      }
    }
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
    if (!(p >= 0 && p <= MAX)) return;
    percent = p;
    setFactor((p / 100) ** CURVE);
  });
  window.addEventListener(ASK, () => window.dispatchEvent(new CustomEvent(SAY, { detail: percent })));

  // Is this frame making sound before Peridot's factor? Chrome's "audible" follows the output, so a
  // tab turned down to 3% or 0% stops counting as audible while it still plays.
  // Media: playing and not silenced by the page itself. Web Audio has no paused state (many sites
  // keep an idle context running), so a running context only counts once Peridot has turned it down.
  function playing() {
    for (const el of liveEls()) {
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
