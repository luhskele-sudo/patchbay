// A song with a picture or a video behind it, saved as a video. The timeline and playback are the editor's own.
import { S, api, attempt, btn, clamp, clock, describe, emptyState, field, h, icon, onPrep, openTray, panel, pick, segmented, select, slider, toast, url } from "./core.js";
import { Editor, base } from "./editor.js";
import { Player } from "./player.js";
import { Timeline } from "./timeline.js";
import { level, opened, setLight } from "./motion.js";

const SHAPE = { "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1, "4:5": 4 / 5, "4:3": 4 / 3 };
const LONGEST = 3840;
const OUT = { format: "mp4", quality: "high", size: 1080 };   // kept while the window is open
const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/** Where the finished picture is drawn. */
class Board {
  constructor(box, page) {
    this.box = box; this.page = page; this.dirty = true;
    this.c = h("canvas", { "aria-label": "Preview", onclick: () => page.player.toggle() });
    this.ro = new ResizeObserver(() => { this.dirty = true; }); this.ro.observe(box);
    box.replaceChildren(this.c);
  }
  destroy() { this.ro.disconnect(); }
  draw() {
    const { page, c } = this, moving = page.keepUp();
    if (!this.dirty && !moving && !page.player.playing && page.player.t === this.last) return;
    this.dirty = false; this.last = page.player.t;
    const r = this.box.getBoundingClientRect(), dpr = devicePixelRatio || 1, g = c.getContext("2d");
    if (!r.width || !r.height) return;
    const cw = Math.round(r.width * dpr), ch = Math.round(r.height * dpr);
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cw, ch);
    if (!page.ready) return;
    const [W, H] = page.size(), pad = 14 * dpr, k = Math.min((cw - pad * 2) / W, (ch - pad * 2) / H);
    g.setTransform(k, 0, 0, k, (cw - W * k) / 2, (ch - H * k) / 2);
    page.compose(g, W, H);
    const a = 1 - page.fadeAlpha();
    if (a > .003) { g.globalAlpha = a; g.fillStyle = "#000"; g.fillRect(0, 0, W, H); g.globalAlpha = 1; }
  }
}

export class SongVideo extends Editor {
  constructor(back) {
    super("video", { label: "Edit a video", icon: "clapperboard", run: back });
    this.o = OUT; this.plain = true; this.wasClean = false; this.drop = "Drop a song, a picture or a video";
    this.el.dataset.tab = "-"; this.el.setAttribute("aria-label", "Song to video");
  }
  clean() { return false; }
  fresh() { return { ...base(), shape: "same", fit: "blur", color: "#000000", after: "loop", from: 0 }; }
  empty() {
    setLight("video", null); level(); opened(this.el, false);
    const song = btn("Choose a song", "music", attempt(() => this.chooseSong()), "main"), pic = btn(this.pic ? "Change the picture" : "Choose a picture or video", "image", attempt(() => this.choosePic()));
    this.el.replaceChildren(h("div", { class: "body", style: { "grid-row": "1/3", "padding-top": "20px" } }, emptyState({
      title: this.pic ? "Now choose the song" : "Turn a song into a video", tone: "video", left: ["song", "picture", "or video"], right: ["mp4", "mov", "webm"],
      text: this.pic ? `${this.pic.name} will be shown while it plays.` : "Put a picture or a video behind any song and save it as an MP4, MOV, MKV, WebM, AVI or WMV. If the song has a cover, you can start with that.",
      buttons: [song, pic, btn("Edit a video", "clapperboard", attempt(() => this.more.run()), "ghost")] })));
  }
  async chooseSong() { const [f] = await pick(["audio"], "Choose a song"); if (f) await this.accept([f]); }
  async choosePic() { const [f] = await pick(["image", "video"], "Choose a picture or a video"); if (f) await this.accept([f]); }
  async accept(files) {
    const songs = files.filter((f) => f.kind === "audio"), pics = files.filter((f) => f.kind !== "audio");
    if (songs.length > 1 || pics.length > 1) toast("One song and one picture or video at a time, so the first of each is used");
    if (pics[0]) await this.setPic(pics[0]);
    if (songs[0]) await this.load(songs[0]);
  }
  async load(f) {
    await super.load(f);
    if (this.f !== f || (this.pic && !this.own)) return;
    if (!f.cover) { if (this.own) this.dropPic(); return; }
    const c = await api("songcover", { id: f.id }).catch(() => null);         // a cover that can't be read is the same as none
    if (this.f === f && c && (!this.pic || this.own)) await this.setPic(c, true);
  }
  clear() {
    const f = this.f, pic = this.pic, own = this.own, p = JSON.stringify(this.p);
    clearTimeout(this.ct); this.token = {}; this.close(); this.dropPic(); this.empty();
    toast(`Closed ${f.name}`, false, { label: "Bring it back", run: attempt(async () => {
      if (this.f) return;
      if (pic) await this.setPic(pic, own);
      await this.load(f);
      if (this.f === f) { Object.assign(this.p, JSON.parse(p)); this.side(); this.changed(); this.commit(); }
    }) });
  }
  leave() { super.leave(); this.v?.pause(); }

  // ---------------------------------------------------------------- the picture
  get film() { return this.pic?.kind === "video"; }
  dropPic() { this.pt = {}; this.v?.pause(); this.pic = this.src = this.v = null; this.own = this.ready = false; this.redraw(); }
  redraw() { if (!this.f || !this.stage) return; this.side(); this.drawFoot(); this.blank(); this.stage.dirty = true; }
  async setPic(f, own = false) {
    this.dropPic();
    const my = this.pt;
    this.pic = f; this.own = own;
    if (this.p) this.p.from = 0;
    if (this.f) this.redraw(); else this.empty();
    onPrep(f.id, (p) => { if (p > .02 && this.pt === my && this.wait) this.wait.textContent = `Making a copy of the video your screen can play, ${Math.round(p * 100)}%`; });
    try {
      await api("prepare", { id: f.id });
      if (this.pt !== my) return;
      if (f.kind === "video") {
        const v = h("video", { playsInline: true, preload: "auto" }); v.muted = true; this.v = v;
        await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error("This video couldn't be played back")); v.src = url(`/media/${f.id}`); });
        v.onseeked = () => { if (this.stage) this.stage.dirty = true; };
        if (this.pt === my) this.src = v;
      } else { const im = new Image(); im.src = url(`/media/${f.id}`); await im.decode(); if (this.pt === my) this.src = im; }
      if (this.pt !== my) return;
      this.ready = true; this.redraw();
    } catch (e) {
      if (this.pt !== my) return;
      this.dropPic(); if (!this.f) this.empty();
      throw e;
    } finally { onPrep(f.id, null); }
  }
  // what the preview says while there is no picture to show
  blank() {
    this.wait = null;
    if (this.ready) this.note.replaceChildren();
    else if (this.pic) this.note.replaceChildren(h("div", { class: "busy" }, this.wait = h("p", {}, "Opening the picture")));
    else this.note.replaceChildren(h("div", { class: "svno" }, icon("image"), h("p", {}, "What should be shown while the song plays?"), btn("Choose a picture or video", "folder-open", attempt(() => this.choosePic()), "main")));
    if (this.expB) this.expB.disabled = !this.ready;
  }
  natural() { return this.pic?.kind === "image" && this.src ? [this.src.naturalWidth, this.src.naturalHeight] : [this.pic?.w || 16, this.pic?.h || 9]; }
  /** The finished size. Pictures may grow to fill it, videos in their own shape don't. */
  size() {
    const [w, hh] = this.natural(), same = this.p.shape === "same", ar = same ? w / hh : SHAPE[this.p.shape];
    let s = this.o.size;
    if (same && this.film && !this.pic.animated) s = Math.min(s, w, hh);
    const long = Math.min(LONGEST, s * Math.max(ar, 1 / ar)); s = long / Math.max(ar, 1 / ar);
    return ar >= 1 ? [even(long), even(s)] : [even(s), even(long)];
  }
  matches() { const [w, hh] = this.natural(), [W, H] = this.size(); return Math.abs((w / hh) / (W / H) - 1) < .01; }
  /** One frame in its finished size. The engine does the same to videos. */
  compose(g, W, H) {
    const { src, p } = this, [w, hh] = this.natural(), put = (c, bw, bh, k, at = 0) => c.drawImage(src, at + (bw - w * k) / 2, at + (bh - hh * k) / 2, w * k, hh * k);
    g.save(); g.beginPath(); g.rect(0, 0, W, H); g.clip();
    g.imageSmoothingQuality = "high"; g.fillStyle = p.color; g.fillRect(0, 0, W, H);
    if (this.matches()) g.drawImage(src, 0, 0, W, H);
    else if (p.fit === "fill") put(g, W, H, Math.max(W / w, H / hh));
    else {
      if (p.fit === "blur") {
        const bw = Math.ceil(W / 8), bh = Math.ceil(H / 8), s = Math.min(W, H) / 200, m = Math.ceil(s * 3), b = (this.soft ||= document.createElement("canvas"));
        b.width = bw; b.height = bh;
        const c = b.getContext("2d"); c.filter = `blur(${s}px)`; put(c, bw + m * 2, bh + m * 2, Math.max((bw + m * 2) / w, (bh + m * 2) / hh), -m);
        g.drawImage(b, 0, 0, W, H); g.fillStyle = "rgb(0 0 0/.25)"; g.fillRect(0, 0, W, H);
      }
      put(g, W, H, Math.min(W / w, H / hh));
    }
    g.restore();
  }
  fadeAlpha() {
    const p = this.p, o = this.player.toOut(this.player.t), d = this.player.outDur;
    return Math.min(1, p.fadeIn ? clamp(o / p.fadeIn, 0, 1) : 1, p.fadeOut ? clamp((d - o) / p.fadeOut, 0, 1) : 1);
  }
  /** Keep the video in step with the song. True while there may be a new frame to show. */
  keepUp() {
    const v = this.v, p = this.p;
    if (!this.ready || !v) return false;
    const D = v.duration || this.pic.duration, at = Math.max(0, this.player.t - p.start) + p.from, loop = p.after === "loop", over = !loop && at >= D - .05, want = loop ? at % D : Math.min(at, D - .05), on = this.player.playing && !over;
    let off = Math.abs(v.currentTime - want); if (loop) off = Math.min(off, D - off);
    v.loop = loop;
    if (on && v.paused) v.play().catch(() => {}); else if (!on && !v.paused) v.pause();
    if (!v.seeking && off > (on ? (D < 1 ? 9 : .25) : .03)) v.currentTime = want;
    return on || v.seeking;
  }

  // ---------------------------------------------------------------- layout
  build() {
    this._fo = null; this.syncs = [];
    const { f } = this, getP = () => this.p, setP = (x) => this.set(x), commit = () => this.commit();
    const head = this.header(btn("Change the song", "folder-open", attempt(() => this.chooseSong())));
    this.view = h("div", { class: "stage" });
    const inner = h("div", { style: { position: "absolute", inset: 0 } }); this.note = h("div");
    this.view.append(inner, this.note);
    this.media = document.createElement("audio"); this.media.preload = "auto";
    this.player = new Player(this.media, f.duration, getP);
    const tb = h("div", { class: "tl", style: { height: "104px" } });
    this.tl = new Timeline(tb, { D: f.duration, tone: "video", getP, setP, player: this.player, commit });
    this.stage = new Board(inner, this);
    this.panels = h("div", { class: "panels" }); this.foot = h("div", { class: "foot" });
    const body = h("div", { class: "body" }, this.view, this.transport(), tb, this.times());
    this.fixed = this.syncs.length;
    opened(this.el);
    this.el.replaceChildren(head, body, h("aside", { class: "side glass" }, this.panels, this.foot));
    this.redraw();
  }
  side() {
    const { p, pic, f } = this, put = (k) => (v) => { this.set({ [k]: v }); this.side(); this.commit(); };
    this.syncs.length = this.fixed;                                           // the panels are drawn anew, and so are the things that keep them up to date
    const max = Math.min(30, Math.max(1, Math.ceil(f.duration))), kids = [panel("Picture", true,
      h("div", { class: "svp" }, h("div", { class: "th" }, pic ? h("img", { src: url(`/thumb/${pic.id}`), alt: "" }) : icon("image")),
        h("div", { style: { "min-width": 0 } }, h("div", { class: "n" }, pic ? (this.own ? "The song's cover" : pic.name) : "Nothing chosen yet"), pic && h("div", { class: "dim small" }, this.own ? `${pic.w} × ${pic.h}` : describe(pic)))),
      btn(pic ? "Choose another picture or video" : "Choose a picture or video", "folder-open", attempt(() => this.choosePic()), "wide"),
      pic && f.cover && !this.own && btn("Use the song's cover", "disc-3", attempt(async () => this.setPic(await api("songcover", { id: f.id }), true)), "ghost wide"))];
    if (pic) kids.push(panel("Shape", true,
      field("Video shape", select(p.shape, [["same", "Same as the picture"], ["16:9", "16:9 wide, for YouTube"], ["9:16", "9:16 tall, for phones"], ["1:1", "1:1 square"], ["4:5", "4:5 portrait"], ["4:3", "4:3"]], put("shape"))),
      !this.matches() && field("Around the picture", select(p.fit, [["blur", "The picture itself, blurred"], ["color", "One colour"], ["fill", "Nothing, crop it to fill"]], put("fit"))),
      p.fit === "color" && !this.matches() && h("label", { class: "row" }, h("input", { type: "color", value: p.color, oninput: (e) => { this.set({ color: e.target.value }); this.commit(); } }), "Colour")));
    if (this.film) {
      const D = pic.duration, len = p.end - p.start;
      kids.push(panel("Video", true, D - .1 > .1 && this.sl("Start the video at", "from", 0, D - .1, .1, 0, "s"),
        field("If the song is longer", segmented(p.after, [["loop", "Start it again"], ["hold", "Hold the last frame"]], put("after"), "If the song is longer")),
        btn("End the song with the video", null, () => { this.set({ end: Math.min(f.duration, this.p.start + Math.max(.1, D - this.p.from)) }); this.commit(); }, "wide", { title: "Moves the end of the song to where the video runs out" }),
        h("p", { class: "dim small" }, `The video is ${clock(D, 0)} long, the song ${clock(len, 0)}. ${pic.acodec ? "The video's own sound is left out." : ""}`)));
    }
    kids.push(panel("Fades", true, this.sl("Fade in", "fadeIn", 0, max, .1, 0, "s"), this.sl("Fade out", "fadeOut", 0, max, .1, 0, "s"), h("p", { class: "dim small" }, "For the sound and the picture together.")));
    const top = this.panels.scrollTop; this.panels.replaceChildren(...kids); this.panels.scrollTop = top;
  }
  drawFoot() {
    const o = this.o;
    this.sumEl = h("div", { class: "sum" });
    this.expB = btn(`Export ${o.format.toUpperCase()}`, null, attempt(() => this.export()), "main wide", { title: "Ctrl+E", disabled: !this.ready });
    this.foot.replaceChildren(h("div", { class: "three" },
      field("Format", select(o.format, [["mp4", "MP4"], ["mov", "MOV"], ["mkv", "MKV"], ["webm", "WebM"], ["avi", "AVI"], ["wmv", "WMV"]], (v) => { o.format = v; this.drawFoot(); })),
      field("Size", select(o.size, [[2160, "2160p"], [1440, "1440p"], [1080, "1080p"], [720, "720p"], [480, "480p"]], (v) => { o.size = +v; this.stage.dirty = true; this.sum(); })),
      field("Quality", select(o.quality, [["high", "High"], ["balanced", "Balanced"], ["small", "Small file"]], (v) => { o.quality = v; }))), this.sumEl, this.expB);
    this.sum();
  }
  sum() {
    if (!this.sumEl || !this.player) return;
    this.sumEl.replaceChildren(h("span", {}, `${clock(this.player.outDur, 2)} long`), h("span", {}, this.ready ? this.size().join(" × ") : ""));
  }
  step(d) { super.step(d); if (this.f) this.side(); }
  async export() {
    if (!this.f || !this.ready) return;
    const { p, o } = this, [w, hh] = this.size(), q = { ...o, w, h: hh, fit: this.matches() ? "same" : p.fit };
    for (const k of ["start", "end", "fadeIn", "fadeOut", "curve", "color", "after", "from"]) q[k] = p[k];
    this.expB.disabled = true;
    try {
      if (!this.film) { const c = document.createElement("canvas"); c.width = w; c.height = hh; this.compose(c.getContext("2d"), w, hh); q.still = c.toDataURL("image/png"); }
      await api("songvideo", { id: this.f.id, pic: this.pic.id, params: q }); openTray(true);
    } finally { this.expB.disabled = !this.ready; }
  }
}
