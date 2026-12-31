// Music videos. The sound is a song like any other, so every control works on it; the picture is kept in step with it here.
import { S, api, h, segmented, toast } from "./core.js";
import { art, artist, music, onMusic, stream, title } from "./music.js";

const HD = "HD can take longer to start and to skip through, and may pause on a slow connection.";
export const hd = () => S.settings.ui?.artists?.hd === true;
const ears = new Set();
/** Called when the choice between Normal and HD changes. */
export const onHd = (f) => ears.add(f);
function setHd(on) {
  S.settings.ui = { ...S.settings.ui, artists: { ...S.settings.ui?.artists, hd: on } };
  api("settings", { ui: S.settings.ui }).catch(() => {}); ears.forEach((f) => f());
}
/** The choice between a light picture and a sharp one, with what HD costs. */
export function quality() {
  const note = h("p", { class: "dim small" }), say = () => { note.textContent = hd() ? HD : "Normal is up to 360p and starts soonest. HD is up to 1080p, but may be slower."; };
  say();
  return h("div", { class: "snote" }, segmented(hd() ? "hd" : "normal", [["normal", "Normal"], ["hd", "HD"]], (v) => { setHd(v === "hd"); say(); }, "Video quality"), note);
}

export class Film {
  constructor(page) {
    this.page = page; this.for = null;
    this.v = h("video", { muted: true, playsInline: true, preload: "auto", disablePictureInPicture: true, "aria-hidden": "true" }); this.v.muted = true;
    this.pic = h("img", { class: "still", alt: "", draggable: false }); this.t = h("b", {}); this.a = h("span", {}); this.note = h("p", {}); this.oops = h("p", { class: "oops", hidden: true });
    this.seg = segmented(hd() ? "hd" : "normal", [["normal", "Normal"], ["hd", "HD"]], (v) => { setHd(v === "hd"); const b = document.activeElement; if (b && !b.matches(":focus-visible")) b.blur(); }, "Video quality");
    this.el = h("div", { class: "film", onclick: (e) => { if (!e.target.closest(".filmq")) music.toggle(); } }, this.v, this.pic, h("i", { class: "spin1" }), this.oops, h("div", { class: "filmt" }, h("div", { class: "ti2" }, this.t, this.a), h("div", { class: "filmq" }, this.seg, this.note)));
    this.v.addEventListener("error", () => this.v.getAttribute("src") && this.broke());
    ears.add(() => { this.seg.set(hd() ? "hd" : "normal"); this.fell = null; this.use(true); });
    onMusic((w) => { if (["song", "state"].includes(w) && this.for) this.step(); });
    document.addEventListener("visibilitychange", () => this.use());
    setInterval(() => this.step(), 120);
  }
  /** Load the picture for what is playing, but only while somebody can see it. */
  use(again) {
    const x = music.song, film = !!x?.vid, seen = film && this.page.now && S.tab === "player" && !document.hidden && !S.small?.on, q = hd() && this.fell !== x?.id ? "hd" : "normal", key = seen ? `${x.id}|${q}` : null;
    this.page.nowEl.classList.toggle("film1", film);
    if (film) { this.t.textContent = title(x); this.a.textContent = artist(x); const p = art(x); if (this.pic.getAttribute("src") !== p) this.pic.src = p; }
    this.note.textContent = hd() ? HD : ""; this.note.hidden = !hd();
    if (this.for === key && !again) return;
    if (this.for === key && this.v.getAttribute("src") && !this.v.error) return;
    this.free(); this.for = key; this.el.classList.remove("in"); this.oops.hidden = true; this.jumps = 0; this.lag = 0;
    if (!key) { this.v.removeAttribute("src"); this.v.load(); return; }
    this.v.src = stream(x, q); this.v.load(); this.since = performance.now(); this.step();
  }
  broke() {
    const x = music.song; if (!x?.vid) return;
    if (hd() && this.fell !== x.id) { this.fell = x.id; toast("HD didn't work for this video, so it's playing in normal quality"); return this.use(true); }
    this.free(); this.el.classList.remove("in", "wait"); this.oops.textContent = "The picture couldn't be loaded, but the sound keeps playing."; this.oops.hidden = false; this.v.removeAttribute("src");
  }
  /** Hold the sound for a moment while the picture loads, so that they start together. */
  hold(a) { if (music.held === a) return; this.free(); music.held = a; this.at = performance.now(); a.playbackRate = 0; music.state(); }
  free() { const a = music.held; if (!a) return; music.held = null; a.playbackRate = music.speed; music.state(); }
  step() {
    const v = this.v, a = music.el, x = music.song;
    if (!this.for || !v.getAttribute("src") || !a || music.loadedId !== x?.id) { if (music.held) this.free(); return; }
    if (music.held && music.held !== a) this.free();
    const over = v.duration && a.currentTime > v.duration - .35, ready = v.readyState >= 3 && !v.seeking, off = v.currentTime - a.currentTime, now = performance.now();
    if (v.readyState >= 2 && !this.el.classList.contains("in")) this.el.classList.add("in");
    this.el.classList.toggle("wait", !over && (!ready || a.readyState < 3) && !a.paused);
    if (a.paused || a.readyState < 3 || a.seeking) {                                    // the sound isn't moving, so the picture waits for it
      if (!v.paused) v.pause();
      if (music.held && a.paused) this.free();
      if (!v.seeking && v.readyState >= 1 && !over && Math.abs(off) > .12) v.currentTime = a.currentTime;
      return;
    }
    if (over) { this.free(); return; }
    if (!v.seeking && v.readyState >= 1 && Math.abs(off) > .5) {                         // too far apart to catch up by playing faster
      if (!music.held && now - (this.sunk || 0) < 9000 && (this.jumps = (this.jumps || 0) + 1) > 2) this.lag = 1; else if (now - (this.sunk || 0) > 9000) { this.jumps = 0; this.lag = 0; }
      this.sunk = now; v.currentTime = a.currentTime + (music.held ? 0 : this.lag); this.hold(a); return;
    }
    if (!ready) {                                                                       // still loading: wait together, but never for long
      if (music.held ? now - this.at > 9000 : now - (this.gave || 0) < 12000) { if (music.held) { this.gave = now; this.free(); } } else this.hold(a);
      if (v.paused) v.play().catch(() => {});
      return;
    }
    if (music.held) this.free();
    if (v.paused) v.play().catch(() => {});
    v.playbackRate = Math.abs(off) < .03 ? music.speed : music.speed * (1 - Math.max(-.12, Math.min(.12, off * .6)));
  }
}
