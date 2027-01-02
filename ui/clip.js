// Music videos behind everything else. The engine finds a song's official video and which moment of it belongs to which moment of the song; here it is shown silently and kept in step.
import { S, api, h } from "./core.js";
import { hd, onHd } from "./film.js";
import { artist, lib, music, onMusic, stream, title } from "./music.js";

export const CLIPS = { on: false, where: "stage", clear: .45 };
export const clips = () => ({ ...CLIPS, ...S.settings.ui?.look?.clips });
const WAIT = 1200;                                        // skipping through a list shouldn't look up every song on the way

class Clip {
  constructor() {
    this.v = h("video", { class: "clip", muted: true, playsInline: true, preload: "auto", disablePictureInPicture: true, "aria-hidden": "true" }); this.v.muted = true;
    this.known = new Map(); this.id = null; this.src = null; this.lag = .3; this.said = "";
    this.v.addEventListener("error", () => this.v.getAttribute("src") && this.broke());
    this.v.addEventListener("seeked", () => { if (this.sent) { this.lag = Math.min(2.5, Math.max(.05, (performance.now() - this.sent) / 1000)); this.sent = 0; } });
    onMusic((w) => { if (["song", "state"].includes(w)) this.use(); });
    onHd(() => { this.fell = null; this.drop(); this.use(); });
    document.addEventListener("visibilitychange", () => this.use());
    setInterval(() => this.step(), 150);
  }
  /** Called with what it's doing, for the Appearance panel. */
  watch(f) { this.ear = f; f(this.said); }
  say(t) { if (this.said === t) return; this.said = t; this.ear?.(t); }
  /** May a video be seen right now? */
  get seen() {
    const o = clips(), p = S.pages.player, stage = S.tab === "player" && p?.now;
    return o.on && !document.hidden && !S.small?.on && (stage ? !music.song?.vid : o.where === "all");
  }
  use() {
    const o = clips(), x = music.song, room = document.querySelector(".room");
    if (!this.v.isConnected) room?.append(this.v);
    this.v.style.setProperty("--clear", 1 - o.clear);
    if (!o.on) { this.say(""); this.id = this.failed = this.lost = null; return this.drop(); }
    if (!x) { this.say("Play a song to see it here."); this.id = null; return this.drop(); }
    if (this.id !== x.id) { this.id = x.id; this.since = performance.now(); this.failed = this.lost = null; this.drop(); this.tell(x); }
    if (!this.known.has(x.id) && !this.failed) this.say(music.playing ? `Looking for the video of ${title(x)}…` : `Press play to see the video of ${title(x)}`);
    if (!this.seen) return this.drop();
    this.show(x);
  }
  async find(x, ahead) {
    if (this.known.has(x.id)) return;
    if (x.vid) this.known.set(x.id, { v: x.web, map: [[0, 1e6, 0]] });
    else {
      if (this.busy === x.id) return;
      this.busy = x.id;
      try { this.known.set(x.id, await api("clipfind", { id: x.id, web: x.web || "", title: x.t || x.name || "", by: x.a || x.aa || "", secs: x.l || (x.id === music.song?.id ? music.dur : 0) || 0 })); }
      catch (e) { if (this.id === x.id) { this.say(`The video of ${title(x)} couldn't be loaded. ${e.message}`); this.failed = x.id; } return; } finally { if (this.busy === x.id) this.busy = null; }
    }
    if (ahead) { const v = this.known.get(x.id).v; if (v) api("streamopen", { v }).catch(() => {}); }
    if (this.id === x.id) { this.tell(x); this.use(); }
  }
  tell(x) { const k = this.known.get(x.id); if (k) this.say(k.v ? `Now playing: the video of ${title(x)}` : `${title(x)} by ${artist(x)} has no official video that matches this version, so your usual background is shown.`); }
  show(x) {
    const k = this.known.get(x.id), q = hd() && this.fell !== x.id ? "hd" : "normal";
    if (!k?.v || this.lost === x.id) return;
    const key = `${k.v}|${q}`; if (this.src === key) return;
    this.src = key; this.map = k.map; this.sent = 0; this.v.src = stream({ web: k.v }, q); this.v.load(); this.step();
  }
  drop() { if (!this.src) return; this.src = null; this.v.classList.remove("in"); document.body.classList.remove("clipped"); clearTimeout(this.gone); this.gone = setTimeout(() => { if (!this.src) { this.v.removeAttribute("src"); this.v.load(); } }, 700); this.v.pause(); }
  broke() {
    if (!this.src) return;
    const x = music.song; this.drop(); if (!x) return;
    if (hd() && this.fell !== x.id) { this.fell = x.id; return this.use(); }
    this.lost = x.id; this.say(`The video of ${title(x)} couldn't be loaded.`);
  }
  /** Where the video should be when the song is at `t`. Parts of the song that aren't in the video carry on from the part before. */
  at(t) { const m = this.map; let k = m[0]; for (const p of m) if (p[0] <= t + .02) k = p; return t + k[2]; }
  step() {
    const v = this.v, a = music.el, x = music.song;
    if (x && clips().on && music.playing) {
      if (this.known.has(x.id)) {                         // have the next one ready, so it's there when the song starts
        const n = lib.songs.get(music.queue[music.nextAt(true)]);
        if (n && n.id !== x.id && music.till - music.t < 60 && this.early !== n.id && !this.busy) { this.early = n.id; this.find(n, true); }
      } else if (this.failed !== x.id && this.busy !== x.id && this.id === x.id && performance.now() - this.since > WAIT) this.find(x);
    }
    if (!this.src || !a || music.loadedId !== x?.id) return;
    const to = this.at(a.currentTime), now = performance.now(), off = v.currentTime - to, inside = to > 0 && !(v.duration && to > v.duration - .4), fine = inside && v.readyState >= 2 && Math.abs(off) < 1.2;
    if (fine) { v.classList.add("in"); document.body.classList.add("clipped"); this.dim = 0; } else if (!inside) v.classList.remove("in"); else if (v.classList.contains("in")) { this.dim ||= now; if (now - this.dim > 900) v.classList.remove("in"); }
    if (!inside || a.paused || a.readyState < 3) {
      if (!v.paused) v.pause();
      const p = Math.max(0, to); if (v.readyState >= 1 && !v.seeking && Math.abs(v.currentTime - p) > .15 && !(v.duration && p > v.duration)) v.currentTime = p;
      return;
    }
    if (v.paused) v.play().catch(() => {});
    if (v.readyState < 1 || v.seeking) return;
    if (Math.abs(off) > .9) { if (now - (this.jumped || 0) > 700) { this.jumped = this.sent = now; v.currentTime = Math.min(to + this.lag * music.speed, (v.duration || 1e9) - .1); } return; }
    v.playbackRate = Math.abs(off) < .03 ? music.speed : music.speed * (1 - Math.max(-.25, Math.min(.25, off * .7)));       // nobody hears it, so it may hurry
  }
}
export const clip = new Clip();
