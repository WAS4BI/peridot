// Test page for extra volume (boost.mjs): plays one kind of source after Start and measures what
// the tab really outputs through a capture of its own audio (like case.js).
// ?kind= same | detached | video | cors | cross | redirect | webrtc | pagewa | webaudio
const q = new URLSearchParams(location.search);
const kind = q.get("kind");
document.title = "boost " + kind;
const other = `http://localhost:${location.port}`;
const OWN = 0.2; // the page's own volume: 150% of it stays below full scale
let el = null;

async function startSource() {
  if (kind === "webaudio") {
    const c = new AudioContext();
    const o = c.createOscillator();
    const g = c.createGain();
    g.gain.value = OWN * 0.5;
    o.connect(g).connect(c.destination);
    o.start();
    return;
  }
  el = document.createElement(kind === "video" ? "video" : "audio");
  el.loop = true;
  if (kind === "same" || kind === "detached" || kind === "video" || kind === "pagewa") el.src = "/tone.wav";
  if (kind === "cors") {
    el.crossOrigin = "anonymous";
    el.src = other + "/tone.wav?cors=1";
  }
  if (kind === "cross") el.src = other + "/tone.wav";
  if (kind === "redirect") el.src = "/redirect.wav";
  if (kind === "webrtc") {
    // A call: the other side's audio arrives over WebRTC and plays from an element's srcObject.
    const c = new AudioContext();
    const o = c.createOscillator();
    const g = c.createGain();
    g.gain.value = 0.5;
    const d = c.createMediaStreamDestination();
    o.connect(g).connect(d);
    o.start();
    const p1 = new RTCPeerConnection();
    const p2 = new RTCPeerConnection();
    p1.onicecandidate = (e) => e.candidate && p2.addIceCandidate(e.candidate);
    p2.onicecandidate = (e) => e.candidate && p1.addIceCandidate(e.candidate);
    const got = new Promise((r) => (p2.ontrack = (e) => r(e.streams[0])));
    p1.addTrack(d.stream.getAudioTracks()[0], d.stream);
    await p1.setLocalDescription(await p1.createOffer());
    await p2.setRemoteDescription(p1.localDescription);
    await p2.setLocalDescription(await p2.createAnswer());
    await p1.setRemoteDescription(p2.localDescription);
    el.srcObject = await got;
  }
  // A detached new Audio() is never in the document.
  if (kind !== "detached") document.getElementById("slot").append(el);
  el.volume = OWN;
  if (kind === "pagewa") {
    // The page plays the element through its own Web Audio graph (an equalizer, a visualizer).
    const c = new AudioContext();
    c.createMediaElementSource(el).connect(c.destination);
  }
  await el.play();
}
// Switches the playing element to another source, like a player going to the next track.
window.switchTo = async (src) => {
  el.src = src === "cross" ? other + "/tone.wav" : src === "next" ? "/tone.wav?next" : "/tone.wav";
  await el.play();
};
// The page captures its own element (recording it, streaming it somewhere).
window.pageCapture = () => {
  window.captured = el.captureStream();
  return window.captured.getAudioTracks().length;
};
window.pageVolume = () => (el ? el.volume : null);

async function startMeter() {
  const s = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: { echoCancellation: false, autoGainControl: false, noiseSuppression: false },
    preferCurrentTab: true,
  });
  const c = new AudioContext();
  const an = c.createAnalyser();
  an.fftSize = 4096;
  c.createMediaStreamSource(s).connect(an);
  const buf = new Float32Array(an.fftSize);
  window.rms = () => {
    an.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const x of buf) sum += x * x;
    return Math.sqrt(sum / buf.length);
  };
}
document.getElementById("start").onclick = async () => {
  if (!q.get("nometer")) await startMeter(); // Firefox headless has no tab capture
  await startSource();
  window.started = true;
};
