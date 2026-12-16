// Isolated world: Firefox shows page objects here through Xray wrappers, which skip the page's own
// changes to HTMLMediaElement.prototype. So el.volume here is the volume really applied (page's own
// volume x Peridot's factor), while the page itself reads back only its own value.
window.addEventListener("peridot-probe", () => {
  const els = [...document.querySelectorAll("audio,video")];
  document.documentElement.dataset.probe = JSON.stringify(els.map((el) => ({ vol: el.volume, paused: el.paused })));
});
