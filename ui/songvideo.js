// A song with a picture or a video behind it, saved as a video. The timeline and playback are the editor's own.
import { api, attempt, btn, clamp, clock, describe, emptyState, field, h, icon, iconBtn, jobs, onJob, onPrep, openTray, panel, pick, pickFolder, segmented, select, toast, url } from "./core.js";
import { Editor, base } from "./editor.js";
import { Player } from "./player.js";
import { Timeline } from "./timeline.js";
import { level, opened, setLight } from "./motion.js";

const SHAPE = { "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1, "4:5": 4 / 5, "4:3": 4 / 3 };
const LONGEST = 3840;
const OUT = { format: "mp4", quality: "high", size: 1080, zip: false };   // kept while the window is open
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

const picture = async (f) => { await api("prepare", { id: f.id }); const im = new Image(); im.src = url(`/media/${f.id}`); await im.decode(); return im; };

const SHARED = ["shape", "fit", "color", "after", "fadeIn", "fadeOut", "curve"];   // the same for every song in the list
const stem0 = (n) => n.replace(/\.[^.]+$/, ""), stem = (n) => stem0(n).toLowerCase().trim(), many = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const ended = (j) => ["done", "failed", "cancelled"].includes(j?.state);

/**
 * The page. this.items is the list of songs: { f, pic, own, p, job }, where p is what belongs to that song alone.
 * this.it is the one being looked at, and the editor's this.f and this.p are its song and settings.
 * With this.same every song shows this.common, and each keeps its own picture for later.
 */
export class SongVideo extends Editor {
  constructor(back) {
    super("video", { label: "Edit a video", icon: "clapperboard", run: back });
    this.o = OUT; this.plain = true; this.wasClean = false; this.drop = "Drop songs, pictures or a video";
    this.el.dataset.tab = "-"; this.el.setAttribute("aria-label", "Song to video");
    onJob((j) => { const it = this.items.find((x) => x.job === j.id); if (it) this.tell(it); });
  }
  clean() { return false; }
  fresh() { return { ...base(), shape: "same", fit: "blur", color: "#000000", after: "loop", from: 0, ...this.shared }; }
  empty() {
    this.items ||= []; this.loose ||= [];
    setLight("video", null); level(); opened(this.el, false);
    const n = this.loose.length, song = btn("Choose songs", "music", attempt(() => this.chooseSongs()), "main"), pic = btn(n ? "Change the picture" : "Choose a picture or video", "image", attempt(() => this.choosePic()));
    this.el.replaceChildren(h("div", { class: "body", style: { "grid-row": "1/3", "padding-top": "20px" } }, emptyState({
      title: n ? "Now choose the songs" : "Turn songs into videos", tone: "video", left: ["song", "picture", "or video"], right: ["mp4", "mov", "webm"],
      text: n > 1 ? `Your ${n} pictures will be matched to the songs.` : n ? `${this.loose[0].name} will be shown while they play.` : "Put a picture or a video behind one song or many, and save each as an MP4, MOV, MKV, WebM, AVI or WMV. Songs that have a cover can start with that.",
      buttons: [song, pic, btn("Edit a video", "clapperboard", attempt(() => this.more.run()), "ghost")] })));
  }
  async chooseSongs() { await this.accept(await pick(["audio"], "Choose one or more songs")); }
  async choosePic() { await this.accept(await pick(["image", "video"], "Choose a picture or a video")); }
  async chooseFolder() {
    const l = await pickFolder(), songs = l.filter((f) => f.kind === "audio"), pics = l.filter((f) => f.kind === "image");
    if (!songs.length) { if (l.length) toast("There are no songs in that folder", true); return; }
    await this.accept([...songs, ...(pics.length === 1 && !songs.some((f) => f.cover) ? pics : [])]);      // an album's picture often lies beside its songs
  }
  async accept(files) {
    const songs = files.filter((f) => f.kind === "audio").map((f) => ({ f, pic: null, own: false, p: null, job: null })), pics = files.filter((f) => f.kind !== "audio");
    if (!songs.length && !pics.length) return;
    if (!this.items.length && !songs.length) { this.loose = pics; this.empty(); return; }
    this.stash();
    const had = this.items.length, use = songs.length && !pics.length ? this.loose : pics; this.loose = [];
    this.items.push(...songs);
    if (use.length > 1 && this.items.length > 1) this.pair(use, songs.length ? songs : this.items);
    else if (use.length) {
      const [x] = use, to = songs.length ? songs[0] : this.it;
      if (use.length > 1) toast(`One song shows one picture, so ${x.name} is used`);
      if (songs.length > 1 && had) { for (const s of songs) this.give(s, x); this.each(); }
      else if (songs.length > 1 || (this.same && !songs.length)) { this.same = true; this.common = x; if (this.p) this.p.from = 0; }
      else { if (songs.length) this.each(); this.give(to, x); }
    } else if (had === 1 && this.it.pic && !this.it.own) { this.same = true; this.common = this.it.pic; }       // a picture chosen by hand is probably meant for these too
    if (songs.length) await this.select(songs[0]); else await this.show();
  }
  give(it, pic) { it.pic = pic; it.own = false; if (it.p) it.p.from = 0; if (it === this.it && this.p) this.p.from = 0; }
  /** Several pictures for several songs: by name where they match, and the rest in order. */
  pair(pics, items) {
    const left = [...pics], open = [];
    for (const it of items) { const k = left.findIndex((x) => stem(x.name) === stem(it.f.name)); if (k >= 0) this.give(it, left.splice(k, 1)[0]); else open.push(it); }
    for (const it of open) if (left.length) this.give(it, left.shift());
    this.each();
    toast(left.length ? `There were ${many(left.length, "picture")} more than songs` : "Matched the pictures to the songs. Pick a song in the list to change its picture", left.length > 0);
  }
  /** Back to a picture for each song. Songs that have none keep the shared one. */
  each() { if (!this.same) return; this.same = false; for (const it of this.items) if (!it.pic && !it.f.cover) { it.pic = this.common; it.own = false; } }

  // ---------------------------------------------------------------- the list
  stash() { if (this.it && this.p && this.f === this.it.f) { const { start, end, from } = this.p; this.it.p = { start, end, from }; this.shared = Object.fromEntries(SHARED.map((k) => [k, this.p[k]])); } }
  /** All settings of one song, whether or not it is the one on screen. */
  of(it) { return it === this.it && this.p ? this.p : { ...this.p, start: 0, end: it.f.duration, from: 0, ...it.p, ...(this.same ? { from: this.p.from } : {}) }; }
  shown(it) { return this.same ? this.common : it?.pic; }
  /** A song without a picture of its own starts with its cover. */
  async coverFor(it) {
    if (this.same || it.pic || !it.f.cover) return;
    const c = await (it.look ||= api("songcover", { id: it.f.id }).catch(() => null));                    // a cover that can't be read is the same as none
    if (!it.pic && c) { it.pic = c; it.own = true; } else if (!c) it.f.cover = false;
  }
  async select(it) {
    this.stash(); this.it = it;
    await this.load(it.f);
    if (this.it !== it) return;
    if (this.f !== it.f) {                                                    // it couldn't be opened
      this.items = this.items.filter((x) => x !== it); this.it = null;
      if (this.items.length) await this.select(this.items[0]);
      return;
    }
    await this.show();
  }
  async remove(it) {
    const i = this.items.indexOf(it); this.items.splice(i, 1);
    if (!this.items.length) { this.it = null; this.token = {}; this.close(); this.dropPic(); this.same = false; this.empty(); return; }
    if (this.items.length === 1 && this.same) { this.items[0].pic = this.common; this.items[0].own = false; this.same = false; }
    if (it === this.it) await this.select(this.items[Math.min(i, this.items.length - 1)]); else this.redraw();
  }
  clear() {
    this.stash();
    const was = { items: this.items, same: this.same, common: this.common, shared: this.shared }, it = this.it, n = this.items.length;
    clearTimeout(this.ct); this.token = {}; this.close(); this.dropPic(); this.items = []; this.it = this.common = null; this.same = false; this.shared = {}; this.empty();
    toast(n > 1 ? `Closed ${n} songs` : `Closed ${it.f.name}`, false, { label: "Bring it back", run: attempt(async () => { if (this.items.length) return; Object.assign(this, was); await this.select(it); }) });
  }
  leave() { super.leave(); this.v?.pause(); }
  /** The line under a song's name. */
  tell(it) {
    if (!it.m) return;
    const j = it.job && jobs.get(it.job), p = this.of(it), pic = this.shown(it) || (!this.same && it.f.cover);
    it.m.textContent = j && !ended(j) ? (j.state === "waiting" ? "Waiting" : `Exporting, ${Math.round(j.progress * 100)}%`) : j?.state === "failed" ? "Couldn't be saved" : !pic ? "Needs a picture" : clock(p.end - p.start, 0) + (j?.state === "done" ? ", saved" : "");
    it.m.className = "small " + (j?.state === "failed" || !pic ? "bad" : j?.state === "done" ? "good" : "dim");
  }
  rows() {
    return this.items.map((it) => {
      const pic = this.shown(it), src = pic?.id || (!this.same && it.f.cover && it.f.id), on = it === this.it;
      it.m = h("div", {}); this.tell(it);
      return h("div", { class: "fi" + (on ? " on" : "") }, h("button", { type: "button", "aria-pressed": on, onclick: attempt(() => !on && this.select(it)) }, h("div", { class: "th" }, src ? h("img", { src: url(`/thumb/${src}`), alt: "" }) : icon("image")),
        h("div", { style: { "min-width": 0 } }, h("div", { class: "n" }, stem0(it.f.name)), it.m)), iconBtn(`Remove ${it.f.name}`, "x", attempt(() => this.remove(it))));
    });
  }

  // ---------------------------------------------------------------- the picture
  get film() { return this.pic?.kind === "video"; }
  dropPic() { this.pt = {}; this.v?.pause(); this.pic = this.src = this.v = null; this.own = this.ready = false; }
  redraw() { if (!this.f || !this.stage) return; this.side(); this.drawFoot(); this.blank(); this.stage.dirty = true; }
  /** Put the current song's picture on screen. */
  async show() {
    const it = this.it; await this.coverFor(it);
    if (this.it !== it || !this.f) return;
    const f = this.shown(it), own = !this.same && it.own;
    if (f && f.id === this.pic?.id) { this.own = own; this.redraw(); return; }
    this.dropPic();
    if (!f) { this.redraw(); return; }
    const my = this.pt;
    this.pic = f; this.own = own; this.redraw();
    onPrep(f.id, (p) => { if (p > .02 && this.pt === my && this.wait) this.wait.textContent = `Making a copy of the video your screen can play, ${Math.round(p * 100)}%`; });
    try {
      if (f.kind === "video") {
        await api("prepare", { id: f.id });
        if (this.pt !== my) return;
        const v = h("video", { playsInline: true, preload: "auto" }); v.muted = true; this.v = v;
        await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error("This video couldn't be played back")); v.src = url(`/media/${f.id}`); });
        v.onseeked = () => { if (this.stage) this.stage.dirty = true; };
        if (this.pt === my) this.src = v;
      } else { const im = await picture(f); if (this.pt === my) this.src = im; }
      if (this.pt !== my) return;
      this.ready = true; this.redraw();
    } catch (e) {
      if (this.pt !== my) return;
      this.dropPic(); if (this.same) this.common = null; else { it.pic = null; it.own = false; }
      this.redraw(); throw e;
    } finally { onPrep(f.id, null); }
  }
  // what the preview says while there is no picture to show
  blank() {
    this.wait = null;
    if (this.ready) this.note.replaceChildren();
    else if (this.pic) this.note.replaceChildren(h("div", { class: "busy" }, this.wait = h("p", {}, "Opening the picture")));
    else this.note.replaceChildren(h("div", { class: "svno" }, icon("image"), h("p", {}, "What should be shown while the song plays?"), btn("Choose a picture or video", "folder-open", attempt(() => this.choosePic()), "main")));
    this.lock();
  }
  // these take what is on screen, or { pic, src, p } of another song
  natural({ pic, src } = this) { return pic?.kind === "image" && src ? [src.naturalWidth, src.naturalHeight] : [pic?.w || 16, pic?.h || 9]; }
  /** The finished size. Pictures may grow to fill it, videos in their own shape don't. */
  size(x = this) {
    const [w, hh] = this.natural(x), same = x.p.shape === "same", ar = same ? w / hh : SHAPE[x.p.shape];
    let s = this.o.size;
    if (same && x.pic?.kind === "video" && !x.pic.animated) s = Math.min(s, w, hh);
    const long = Math.min(LONGEST, s * Math.max(ar, 1 / ar)); s = long / Math.max(ar, 1 / ar);
    return ar >= 1 ? [even(long), even(s)] : [even(s), even(long)];
  }
  matches(x = this) { const [w, hh] = this.natural(x), [W, H] = this.size(x); return Math.abs((w / hh) / (W / H) - 1) < .01; }
  /** One frame in its finished size. The engine does the same to videos. */
  compose(g, W, H, x = this) {
    const { src, p } = x, [w, hh] = this.natural(x), put = (c, bw, bh, k, at = 0) => c.drawImage(src, at + (bw - w * k) / 2, at + (bh - hh * k) / 2, w * k, hh * k);
    g.save(); g.beginPath(); g.rect(0, 0, W, H); g.clip();
    g.imageSmoothingQuality = "high"; g.fillStyle = p.color; g.fillRect(0, 0, W, H);
    if (this.matches(x)) g.drawImage(src, 0, 0, W, H);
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
    Object.assign(this.p, this.it.p); this.hist = [JSON.stringify(this.p)];
    this._fo = null; this.syncs = [];
    const { f } = this, getP = () => this.p, setP = (x) => this.set(x), commit = () => this.commit();
    const head = this.header(btn("Add songs", "plus", attempt(() => this.chooseSongs())));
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
    const max = Math.min(30, Math.max(1, Math.ceil(f.duration))), n = this.items.length, list = h("div", { class: "svl" }, this.rows()), at = this.panels.querySelector(".svl")?.scrollTop || 0, kids = [panel(n > 1 ? `${n} songs` : "Song", true, list,
      h("div", { class: "row svadd" }, btn("Add songs", "plus", attempt(() => this.chooseSongs())), iconBtn("Add every song in a folder", "folder", attempt(() => this.chooseFolder()), ""))),
    panel("Picture", true,
      n > 1 && segmented(this.same ? "one" : "each", [["each", "One for each song"], ["one", "Same for all"]], attempt((v) => { if (v === "one") { this.same = true; this.common = this.pic || this.common; } else this.each(); return this.show(); }), "Picture"),
      h("div", { class: "svp" }, h("div", { class: "th" }, pic ? h("img", { src: url(`/thumb/${pic.id}`), alt: "" }) : icon("image")),
        h("div", { style: { "min-width": 0 } }, h("div", { class: "n" }, pic ? (this.own ? "The song's cover" : pic.name) : "Nothing chosen yet"), pic && h("div", { class: "dim small" }, this.own ? `${pic.w} × ${pic.h}` : describe(pic)))),
      btn(pic ? "Choose another picture or video" : "Choose a picture or video", "folder-open", attempt(() => this.choosePic()), "wide"),
      pic && f.cover && !this.own && !this.same && btn("Use the song's cover", "disc-3", attempt(() => { this.it.pic = null; return this.show(); }), "ghost wide"))];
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
    if (n > 1) kids.push(h("p", { class: "dim small svnote" }, "Shape and fades are used for every song. Trimming on the timeline is only for the song you're looking at."));
    const top = this.panels.scrollTop; this.panels.replaceChildren(...kids); this.panels.scrollTop = top; list.scrollTop = at;
  }
  drawFoot() {
    const o = this.o, n = this.items.length, zip = n > 1 && o.zip, F = o.format.toUpperCase();
    this.sumEl = h("div", { class: "sum" });
    this.expB = btn(n < 2 ? `Export ${F}` : zip ? `Export ${n} videos in a .zip` : `Export ${n} ${F} videos`, null, attempt(() => this.export()), "main wide", { title: "Ctrl+E" });
    this.foot.replaceChildren(h("div", { class: "three" },
      field("Format", select(o.format, [["mp4", "MP4"], ["mov", "MOV"], ["mkv", "MKV"], ["webm", "WebM"], ["avi", "AVI"], ["wmv", "WMV"]], (v) => { o.format = v; this.drawFoot(); })),
      field("Size", select(o.size, [[2160, "2160p"], [1440, "1440p"], [1080, "1080p"], [720, "720p"], [480, "480p"]], (v) => { o.size = +v; this.stage.dirty = true; this.sum(); })),
      field("Quality", select(o.quality, [["high", "High"], ["balanced", "Balanced"], ["small", "Small file"]], (v) => { o.quality = v; }))),
      ...(n > 1 ? [segmented(zip ? "zip" : "files", [["files", "Separate files"], ["zip", "One .zip file"]], (v) => { o.zip = v === "zip"; this.drawFoot(); }, "Save as")] : []), this.sumEl, this.expB,
      ...(n > 1 ? [btn("Export only this song", null, attempt(() => this.export([this.it])), "ghost wide")] : []));
    this.lock(); this.sum();
  }
  // one song waits for its picture; a list says which ones are missing when it is exported
  lock() { if (this.expB) this.expB.disabled = !!this.making || (this.items.length < 2 && !this.ready); }
  sum() {
    if (!this.sumEl || !this.player) return;
    const n = this.items.length, all = this.items.reduce((a, it) => { const p = this.of(it); return a + p.end - p.start; }, 0);
    this.sumEl.replaceChildren(h("span", {}, n > 1 ? `${n} videos, ${clock(all, 0)} in all` : `${clock(this.player.outDur, 2)} long`), h("span", {}, !this.ready || (n > 1 && !this.same && this.p.shape === "same") ? "" : this.size().join(" × ")));
    if (this.it) this.tell(this.it);
  }
  step(d) { super.step(d); if (this.f) this.side(); }
  key(e) { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e" && this.expB?.disabled) return true; return super.key(e); }
  /** What the engine needs to make one video. Stills that come out the same are only drawn and sent once. */
  async order(x, stills) {
    const { p, pic } = x;
    if (pic.kind !== "video") x.src = pic === this.pic && this.ready ? this.src : await picture(pic);
    const [w, hh] = this.size(x), fit = this.matches(x) ? "same" : p.fit, q = { format: x.o.format, quality: x.o.quality, w, h: hh, fit };
    for (const k of ["start", "end", "from", ...SHARED.slice(2)]) q[k] = p[k];
    if (pic.kind !== "video") {
      const key = [pic.id, w, hh, fit, p.color].join("|");
      if (!stills.has(key)) {
        const c = document.createElement("canvas"); c.width = w; c.height = hh; this.compose(c.getContext("2d"), w, hh, x);
        stills.set(key, (await api("songstill", { png: c.toDataURL("image/png") })).id);
      }
      q.still = stills.get(key);
    }
    return { id: x.it.f.id, pic: pic.id, params: q };
  }
  async export(items = [...this.items]) {
    if (!this.f || this.making) return;
    this.making = true; this.lock();
    try {
      for (const it of items) await this.coverFor(it);
      const bare = items.filter((it) => !this.shown(it));
      if (bare.length) {
        if (bare[0] !== this.it) await this.select(bare[0]);
        throw new Error(items.length < 2 ? "Choose a picture or a video first" : `${bare.length === 1 ? `${bare[0].f.name} needs` : `${bare.length} songs need`} a picture. Choose one, or use the same for all`);
      }
      // everything is noted down first, so changes made meanwhile don't end up in half of the videos
      const zip = items.length > 1 && this.o.zip, name = `${stem0(items[0].f.name)} and ${items.length - 1} more`, list = items.map((it) => ({ it, pic: this.shown(it), p: { ...this.of(it) }, o: { ...this.o } })), stills = new Map(), orders = [], lost = [];
      for (const [i, x] of list.entries()) {
        if (list.length > 1) this.expB.textContent = `Getting ready, ${i + 1} of ${list.length}`;
        const q = await this.order(x, stills).catch((e) => { throw new Error(`${x.it.f.name}: ${e.name === "EncodingError" ? "its picture couldn't be opened" : e.message}`); });
        x.src = null;
        if (zip) orders.push(q); else try { x.it.job = (await api("songvideo", q)).job.id; this.tell(x.it); } catch (e) { lost.push(e.message); }       // the other songs are still saved
      }
      if (zip) await api("songvideos", { name, items: orders });
      if (lost.length < list.length) openTray(true);
      if (lost.length) throw new Error(lost.length > 1 ? `${many(lost.length, "song")} couldn't be saved. ${lost[0]}` : lost[0]);
    } finally { this.making = false; if (this.f) this.drawFoot(); }
  }
}
