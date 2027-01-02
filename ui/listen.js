// The Player page: your songs, albums and playlists, and a full view of what is playing.
import { S, api, attempt, btn, check, clock, emptyState, field, go, h, icon, iconBtn, modal, segmented, select, slider, toast } from "./core.js";
import { BACKDROPS } from "./backdrop.js";
import { backdrop } from "./looks.js";
import { level, menu, move, setLight, still } from "./motion.js";
import { art, artist, lib, like, loadLibrary, music, onMusic, saveLists, title } from "./music.js";
import { Recap, Twins, pick, renew, smartEditor } from "./smart.js";
import { openLyricCard } from "./lyriccard.js";
import { Falling, LYRICS, dressLyrics, hush, singTo, words } from "./lyrfx.js";
import { Loop, movingFor } from "./moving.js";
import { playFace, progress, skipFace, stab } from "./skins.js";
import { ends, quickEdit, said } from "./quickedit.js";
import { small } from "./small.js";
import { soundPanel } from "./sound.js";
import { keep as keepLook, look, toLch } from "./themes.js";
import { Artists } from "./artists.js";
import { clip } from "./clip.js";
import { Film } from "./film.js";
import { Trackers } from "./trackers.js";

const SHOW = { cover: true, moving: true, titles: true, facts: false, lyrics: true, shape: "square", viz: "off", deep: true, size: 1, blur: true, auto: false, idle: true, remain: false };
const show = (k) => S.settings.ui?.stage?.[k] ?? SHOW[k];
let ktm;
function put(x) { S.settings.ui = { ...S.settings.ui, stage: { ...S.settings.ui?.stage, ...x } }; clearTimeout(ktm); ktm = setTimeout(() => api("settings", { ui: S.settings.ui }).catch(() => {}), 300); }
const order = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;
const count = (n, one, many = one + "s") => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const long = (s) => { const m = Math.round(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr ${m % 60} min`; };
const sum = (l) => l.reduce((a, x) => a + (x.l || 0), 0);
const icb = (tip, ic, fn, cls = "", p = {}) => iconBtn(tip, ic, fn, `ghost ${cls}`, p);

/** A cover, or a quiet stand-in where there is none. */
function pic(x, size = 160, cls = "") {
  const u = art(x, size), e = h("div", { class: `cv ${cls}` }, icon("music-4"));
  if (u) { const i = h("img", { src: u, alt: "", loading: "lazy", decoding: "async", draggable: false, onload: () => i.classList.add("in"), onerror: () => i.remove() }); e.append(i); if (i.complete) i.classList.add("in"); }
  return e;
}

/** A long list that only draws the rows in sight. */
export class Rows {
  constructor(draw, rh) { Object.assign(this, { draw1: draw, rh, list: [], from: -1, to: -1 }); this.top = h("div", { class: "vt" }); this.in = h("div", { class: "vin", role: "list" }); this.el = h("div", { class: "vl", onscroll: () => this.draw() }, this.top, this.in); new ResizeObserver(() => this.draw(true)).observe(this.el); }
  set(list, head = [], keep) { this.list = list; this.top.replaceChildren(...head); this.in.style.height = `${list.length * this.rh}px`; if (!keep) this.el.scrollTop = 0; this.draw(true); }
  draw(all) {
    if (!this.el.clientHeight) return;
    const t = this.el.scrollTop - this.in.offsetTop, a = Math.max(0, Math.floor(t / this.rh) - 5), b = Math.min(this.list.length, Math.ceil((t + this.el.clientHeight) / this.rh) + 5);
    if (!all && a === this.from && b === this.to) return;
    this.from = a; this.to = b;
    const had = this.in.contains(document.activeElement) ? document.activeElement.closest(".song")?.dataset.i : null;
    this.in.replaceChildren(...this.list.slice(a, b).map((x, i) => { const r = this.draw1(x, a + i); r.style.top = `${(a + i) * this.rh}px`; return r; }));
    if (had != null) this.in.querySelector(`[data-i="${had}"]`)?.focus({ preventScroll: true });
  }
  see(i) { const t = this.in.offsetTop + i * this.rh; if (t < this.el.scrollTop + 60 || t + this.rh > this.el.scrollTop + this.el.clientHeight - 110) this.el.scrollTop = t - this.el.clientHeight / 2; }
}

// ---------------------------------------------------------------- lyrics
const STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const secs = (m) => +m[1] * 60 + +m[2] + (m[3] ? +m[3] / 10 ** m[3].length : 0);
export function parseLyrics(text) {
  const out = []; let shift = 0;
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const o = raw.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/i); if (o) { shift = +o[1] / 1000; continue; }
    const at = [...raw.matchAll(STAMP)].filter((m, i, a) => i === 0 ? !raw.slice(0, m.index).trim() : m.index <= a[i - 1].index + a[i - 1][0].length + 1).map(secs);
    if (!at.length) continue;
    const body = raw.replace(STAMP, "").trim(), words = [];
    if (/<\d+:\d+/.test(body)) for (const m of body.matchAll(/<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>([^<]*)/g)) if (m[4]) words.push([secs(m), m[4]]);
    const t = body.replace(/<\d+:[\d.:]+>/g, "").replace(/\s+/g, " ").trim();
    for (const s of at) out.push({ t: Math.max(0, s - shift), text: t, words: words.length > 1 && at.length === 1 ? words : null });
  }
  if (!out.some((l) => l.text)) return { timed: false, lines: text.replace(/\r/g, "").replace(/^\s*\[[a-z]+:.*\]\s*$/gim, "").trim().split("\n").map((t) => ({ text: t.trim() })) };
  out.sort((a, b) => a.t - b.t);
  const keep = out.filter((l, i) => l.text || (out[i + 1] ? out[i + 1].t - l.t > 4 : false));       // short gaps don't need a pause of their own
  if (keep[0].t > 6 && keep[0].text) keep.unshift({ t: .01, text: "" });
  return { timed: true, lines: keep };
}

/** How the lyrics look, kept with what the big view shows. */
export const lyricLook = () => ({ ...LYRICS, ...S.settings.ui?.stage?.ly });
export function setLyricLook(x) { put({ ly: { ...lyricLook(), ...x } }); S.pages.player.restyle(); }

/** What can be hidden from Appearance: [name, what it's called, how to find it]. */
export const PARTS = {
  bar: ["Playback bar", [["shuffle", "Shuffle"], ["repeat", "Repeat"], ["time", "Position and times"], ["like", "Like"], ["volume", "Volume"], ["search", "Search"], ["sound", "Sound"], ["backs", "Background"], ["lyrics", "Lyrics"], ["queue", "Queue"], ["options", "What to show"], ["small", "Small player"], ["full", "Full screen"]]],
  tabs: ["Library tabs", [["folders", "Folders"], ["albums", "Albums"], ["artists", "Artists"], ["liked", "Liked"], ["lists", "Playlists"], ["recap", "Recap"]]],
  modes: ["Beside the Library", [["artists", "Artists"], ["trackers", "Trackers"]]],
  row: ["Song lists", [["album", "Album"], ["year", "Year"], ["heart", "Like"], ["length", "Length"]]],
};
export const hiddenParts = () => look("hide", ["bar.backs"]);                      // Background is in "What to show" too, which keeps the bar short
export function hidePart(k, off) { keepLook({ hide: off ? [...new Set([...hiddenParts(), k])] : hiddenParts().filter((x) => x !== k) }); S.pages.player.trim(); }

export class PlayerPage {
  constructor() {
    this.now = false; this.view = { k: "songs" }; this.sort = S.settings.ui?.stage?.sort || "title"; this.q = ""; this.sel = new Set(); this.found = new Map(); this.words = null; this.lineAt = -1;
    this.rows = new Rows((x, i) => this.row(x, i), 54);
    this.search = h("input", { type: "text", placeholder: "Search your music", "aria-label": "Search your music", oninput: () => { this.q = this.search.value; this.fill(); }, onkeydown: (e) => { if (e.key === "Escape") { if (this.q) { this.search.value = this.q = ""; this.fill(); } else this.search.blur(); e.stopPropagation(); } if (e.key === "Enter" && this.list?.length) { this.play(0); this.search.blur(); } } });
    this.kinds = segmented("songs", [["songs", "Songs"], ["folders", "Folders"], ["albums", "Albums"], ["artists", "Artists"], ["liked", "Liked"], ["lists", "Playlists"], ["recap", "Recap"]], (k) => { this.view = { k }; this.fill(); }, "What to show");
    this.sorter = select(this.sort, [["title", "By title"], ["artist", "By artist"], ["album", "By album"], ["added", "Recently added"], ["last", "Recently played"], ["plays", "Most played"], ["l", "Longest"]], (v) => { this.sort = v; put({ sort: v }); this.fill(); }, { "aria-label": "Order" });
    this.fsort = h("div", { class: "fsort", hidden: true });
    this.scan = h("span", { class: "scan dim small", hidden: true });
    this.tr = new Trackers(this); this.ar = new Artists(this); this.twins = new Twins(this); this.recap = new Recap(this); this.body = h("div", { class: "lbody" });
    this.libEl = h("div", { class: "library" }, h("div", { class: "head" }, this.scan, this.modes = segmented("library", [["library", "Library"], ["artists", "Artists"], ["trackers", "Trackers"]], (m) => this.mode(m), "Library, artists or trackers"), h("div", { class: "hend" }, h("label", { class: "seekbox" }, icon("search"), this.search), this.foldB = btn("Edit folders", "folder-plus", () => this.folders(), "", { "aria-label": "Edit folders" }))),
      this.tools = h("div", { class: "ltools" }, this.kinds, h("div", { class: "spc" }), this.fsort, this.sorter), this.body, this.ar.el, this.tr.el);
    this.stage();
    this.bar();
    this.el = h("section", { class: "page player", "data-tab": "player" }, this.libEl, this.nowEl, this.queueEl, this.barEl);
    this.trim();
    this.el.addEventListener("pointermove", () => this.wake()); document.querySelector(".tray")?.addEventListener("pointermove", () => this.now && S.tab === "player" && this.wake()); this.el.addEventListener("pointerdown", () => this.wake());
    onMusic((w) => { if (w === "next" || w === "prev") stab(w === "next" ? 1 : -1); else this.heard(w); });
    addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && this.full && !S.native) this.wide(false); });
    setInterval(() => this.tick(), 250);
    this.boot = new Promise((ok) => setTimeout(() => loadLibrary().then(() => music.recall()).catch((e) => toast(e.message, true)).then(ok), 60));
  }

  // ---------------------------------------------------------------- the shell
  /** Leave out the parts switched off in Appearance. */
  trim() {
    const off = new Set(hiddenParts()), hide = (e, k) => e?.classList.toggle("gone", off.has(k)), b = this.barEl, at = (w, v) => w.querySelector(`button[data-v="${v}"]`);
    for (const [k, e] of Object.entries({ shuffle: this.shB, repeat: this.rpB, time: b.querySelector(".seekw"), like: this.heart, volume: b.querySelector(".vw"), search: this.findB, sound: this.sndB, backs: this.backB, lyrics: this.lyB, queue: this.quB, options: this.optB, small: this.smB, full: this.fullB })) hide(e, `bar.${k}`);
    b.classList.toggle("short", off.has("bar.time"));
    for (const [k] of PARTS.tabs[1]) hide(at(this.kinds, k), `tabs.${k}`);
    for (const [k] of PARTS.modes[1]) hide(at(this.modes, k), `modes.${k}`);
    this.modes.classList.toggle("gone", PARTS.modes[1].every(([k]) => off.has(`modes.${k}`)));
    for (const [k] of PARTS.row[1]) this.el.classList.toggle(`nr-${k}`, off.has(`row.${k}`));
    if (off.has(`tabs.${this.view.k}`)) { this.view = { k: "songs" }; this.fill(); }
    if (off.has(`modes.${S.settings.ui?.stage?.mode}`)) this.mode("library");
    this.kinds.set(this.view.k); this.modes.set(this.apart ? S.settings.ui?.stage?.mode : "library");
  }
  mode(m) {
    this.apart = { trackers: this.tr, artists: this.ar }[m] || null; this.modes.set(m); this.libEl.classList.toggle("intr", !!this.apart); for (const x of [this.tr, this.ar]) x.el.hidden = x !== this.apart;
    this.libEl.classList.remove("over"); put({ mode: m });
    if (this.apart) this.apart.open(); else this.fill(true);
    this.paintLight(); level();
  }
  enter() { if (this.apart === undefined) this.mode(S.settings.ui?.stage?.mode || "library"); document.body.classList.toggle("onstage", this.now); if (this.now && !this.words && music.song) this.lyrics(); this.rows.draw(true); this.fill(true); this.paintLight(); this.wake(); this.sizeViz(); this.apart?.seen(); setTimeout(() => this.eyes()); }
  leave() { setTimeout(() => this.eyes()); if (this.full) this.wide(false); this.queue(false); document.body.classList.remove("idle", "onstage"); }
  open(on) {
    if (this.now === on) return;
    this.now = on;
    this.el.classList.toggle("now", on); document.body.classList.toggle("onstage", on && S.tab === "player");
    this.libEl.inert = on; this.nowEl.inert = !on; this.eyes();
    this.lyB.setAttribute("aria-pressed", on && show("lyrics"));
    this.paintLight(); level(); this.sizeViz(); this.wake();
    if (on) { this.follow(true); if (!this.words && music.song) this.lyrics(); } else { if (this.full) this.wide(false); this.queue(false); this.rows.draw(true); this.apart?.seen(); }
  }
  wide(on) {
    this.full = on; document.body.classList.toggle("cinema", on);
    if (S.native) api("window", { op: "full", on }).catch(() => {}); else if (on) document.documentElement.requestFullscreen?.().catch(() => {}); else if (document.fullscreenElement) document.exitFullscreen();
    if (on) this.open(true);
    this.fullB.replaceChildren(icon(on ? "minimize" : "maximize")); this.sizeViz();
  }
  wake() { document.body.classList.remove("idle"); clearTimeout(this.itm); this.itm = setTimeout(() => { if (S.tab === "player" && this.now && music.playing && show("idle") && !this.barEl.matches(":hover,:has(:focus-visible)") && !this.queueOn && !document.querySelector("dialog[open],.menu:popover-open,.pop:popover-open,.looks,.tray:hover,.tray.open")) document.body.classList.add("idle"); }, 3200); }
  async accept(files) {
    const { songs } = await api("libfrom", { ids: files.filter((f) => f.kind === "audio" || f.kind === "video").map((f) => f.id) });
    if (!songs.length) throw new Error("There's nothing to listen to in those files");
    for (const x of songs) if (!lib.songs.has(x.id)) lib.songs.set(x.id, x);
    await music.start(songs.map((x) => x.id), 0, false);
    this.open(true);
  }
  key(e) {
    const k = e.key, c = e.ctrlKey || e.metaKey;
    if (this.apart && !this.now && !this.queueOn && this.apart.key(e)) return true;
    if (c && k.toLowerCase() === "f" || (k === "/" && !c)) { this.palette(); return true; }
    if (c && k.toLowerCase() === "a" && !this.now && this.list) { this.sel = new Set(this.list.map((x) => x.id)); this.rows.draw(true); return true; }
    if (c || e.altKey) return false;
    if (k === "ArrowRight" || k === "ArrowLeft") { const d = k === "ArrowRight" ? 1 : -1; e.shiftKey ? (d > 0 ? music.next() : music.prev()) : music.seek(music.t + d * 5); return true; }
    if (this.now && (k === "ArrowUp" || k === "ArrowDown")) { music.setVol(music.vol + (k === "ArrowUp" ? .05 : -.05)); return true; }
    if (k === "Escape") { if (this.full) this.wide(false); else if (this.queueOn) this.queue(false); else if (this.now) this.open(false); else if (this.sel.size) { this.sel.clear(); this.rows.draw(true); } else if (this.view.id != null) this.back(); return true; }
    const f = { " ": () => music.toggle(), f: () => this.wide(!this.full), l: () => { this.open(true); this.set({ lyrics: !show("lyrics") }); }, q: () => this.queue(!this.queueOn), i: () => { this.open(true); this.set({ facts: !show("facts") }); }, m: () => music.mute(), e: () => this.sound(), w: () => small(), h: () => music.song && like(music.song),
      v: () => { this.open(true); const l = ["off", "bars", "wave", "ring"]; this.set({ viz: l[(l.indexOf(show("viz")) + 1) % 4] }); } }[k.toLowerCase()];
    if (!f) return false;
    f(); return true;
  }
  heard(w) {
    if (w === "frame") { this.drawViz(); this.sing(); this.pulse(); return; }
    if (w === "quiet") { this.drawViz(); return; }
    if (w === "scan") { const s = lib.scan; this.scan.hidden = !s; if (s) this.scan.textContent = `Reading ${s.done.toLocaleString()} of ${s.total.toLocaleString()}`; return; }
    if (w === "library") { this.scan.hidden = !lib.scan; this.groups = null; this.fill(true); if (music.song) this.drawSong(true); }
    if (w === "song") { this.drawSong(); this.lyrics(); this.rows.draw(true); this.drawQueue(); }
    if (w === "slept") this.sleepSet = "off";
    if (w === "sound") this.sndB.setAttribute("aria-pressed", music.shaped);
    if (w === "queue") this.drawQueue();
    if (w === "like") { this.rows.draw(true); if (this.view.k === "liked") this.fill(true); }
    if (["state", "queue", "volume", "like", "song"].includes(w)) this.drawBar();
    if (w === "state") { this.rows.draw(true); this.sing(true); }
  }
  /** Let the drawn play button feel the bass. */
  pulse() { if (S.tab === "player" && this.pp.classList.contains("drawn") && document.documentElement.dataset.bmove === "on") this.pp.style.setProperty("--beat", music.beat.toFixed(3)); }
  /** The buttons were changed in Appearance. */
  refit() { this.drawBar(); S.small?.redraw?.(); }
  tick() {
    if (this.sleepAt > 0 && Date.now() > this.sleepAt) this.sleepNow();
    if (S.tab === "player") this.time();
  }
  paintLight() { setLight("player", this.now ? art(music.song, 480) : null); this.inkFrom(art(music.song, 160)); }
  /** The liveliest colour in the cover, for the visualiser and the record's label. */
  async inkFrom(src) {
    const my = `${src}|${document.documentElement.dataset.theme}|${look("art", true)}`; if (this.inkSrc === my) return; this.inkSrc = my; let got = null;
    if (src && look("art", true)) try {
      const i = new Image(); i.src = src; await i.decode(); if (this.inkSrc !== my) return;
      const c = document.createElement("canvas"); c.width = c.height = 12; const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(i, 0, 0, 12, 12); const d = g.getImageData(0, 0, 12, 12).data; let best = 0;
      for (let k = 0; k < d.length; k += 4) { const hi = Math.max(d[k], d[k + 1], d[k + 2]), s = (hi - Math.min(d[k], d[k + 1], d[k + 2])) * (.35 + hi / 255); if (s > best) { best = s; got = [d[k], d[k + 1], d[k + 2]]; } }
      if (best > 34) { const [, a, b] = toLch(`rgb(${got})`); got = document.documentElement.dataset.theme === "light" ? `oklch(.5 ${Math.min(.16, a)} ${b})` : `oklch(.86 ${Math.min(.13, a)} ${b})`; } else got = null;
    } catch { got = null; }
    this.artInk = got; got ? document.documentElement.style.setProperty("--bart", got) : document.documentElement.style.removeProperty("--bart"); got ? this.nowEl.style.setProperty("--artc", got) : this.nowEl.style.removeProperty("--artc"); this.drawViz();
  }

  // ---------------------------------------------------------------- the library
  sorted(l, s = this.sort) {
    const by = { name: (a, b) => order(a.name, b.name), sub: (a, b) => order(a.dir, b.dir) || order(a.name, b.name), mt: (a, b) => (b.mt || 0) - (a.mt || 0) || order(a.name, b.name), sz: (a, b) => (b.sz || 0) - (a.sz || 0), title: (a, b) => order(title(a), title(b)), artist: (a, b) => order(a.aa || a.a || "\uffff", b.aa || b.a || "\uffff") || order(a.y || "", b.y || "") || order(a.al || "", b.al || "") || this.inAlbum(a, b), album: (a, b) => order(a.al || "\uffff", b.al || "\uffff") || this.inAlbum(a, b), added: (a, b) => (b.ad || 0) - (a.ad || 0) || order(a.name, b.name), last: (a, b) => (b.lp || 0) - (a.lp || 0), plays: (a, b) => (b.p || 0) - (a.p || 0) || order(title(a), title(b)), l: (a, b) => (b.l || 0) - (a.l || 0) }[s];
    return [...l].sort(by);
  }
  inAlbum(a, b) { return (parseInt(a.d) || 1) - (parseInt(b.d) || 1) || (parseInt(a.n) || 999) - (parseInt(b.n) || 999) || order(a.name, b.name); }
  match(l) {
    const w = this.q.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").split(/\s+/).filter(Boolean);
    if (!w.length) return l;
    return l.filter((x) => { const t = (x._t ??= [x.t, x.a, x.al, x.aa, x.g, x.y, x.name].filter(Boolean).join(" ").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")); return w.every((k) => t.includes(k)); });
  }
  gather() {
    if (this.groups) return this.groups;
    const al = new Map(), ar = new Map();
    for (const x of lib.songs.values()) {
      if (x.loose) continue;
      if (x.al) { const k = `${(x.aa || (x.a || "").split(", ")[0]).toLowerCase()}|${x.al.toLowerCase()}`; (al.get(k) || al.set(k, { id: k, name: x.al, by: x.aa || x.a || "", songs: [] }).get(k)).songs.push(x); }
      const w = x.aa || x.a; if (w) { const k = w.toLowerCase(); (ar.get(k) || ar.set(k, { id: k, name: w, songs: [] }).get(k)).songs.push(x); }
    }
    for (const g of al.values()) { g.songs.sort((a, b) => this.inAlbum(a, b)); g.pic = g.songs.find((x) => x.cv); g.y = g.songs.find((x) => x.y)?.y; g.ad = Math.max(...g.songs.slice(0, 50).map((x) => x.ad || 0)); if (new Set(g.songs.map((x) => x.a)).size > 1 && !g.songs.some((x) => x.aa)) g.by = "Various artists"; }
    for (const g of ar.values()) { g.songs.sort((a, b) => order(b.y || "", a.y || "") || order(a.al || "\uffff", b.al || "\uffff") || this.inAlbum(a, b)); g.pic = g.songs.find((x) => x.cv); g.albums = new Set(g.songs.map((x) => x.al).filter(Boolean)).size; }
    return (this.groups = { albums: [...al.values()], artists: [...ar.values()], ...this.tree() });
  }
  /** The folders in the library, each with the songs right in it and everything further inside. */
  tree() {
    const all = new Map(), key = (p) => p.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase(), tidy = (p) => p.replace(/[\\/]+$/, "");
    const node = (path) => { const k = key(path); return all.get(k) || all.set(k, { id: k, path: tidy(path), name: tidy(path).split(/[\\/]/).pop() || path, own: [], songs: [], subs: [], up: null }).get(k); };
    const tops = lib.folders.map((f) => { const n = node(f.path); n.away = !f.ok; n.top = true; return n; });
    const place = (dir) => {                        // the folder a song sits in, joined up to the one that was added
      const k = key(dir), had = all.get(k); if (had) return had;
      const n = node(dir);
      if (tops.some((t) => k.startsWith(t.id + "/"))) { n.up = place(tidy(dir).replace(/[\\/][^\\/]*$/, "")); n.up.subs.push(n); } else n.top = true;   // songs added one by one bring their folder along
      return n;
    };
    for (const x of lib.songs.values()) if (!x.loose && x.dir) { const n = place(x.dir); n.own.push(x); for (let u = n; u; u = u.up) u.songs.push(x); }
    for (const n of all.values()) { n.subs.sort((a, b) => order(a.name, b.name)); n.ad = n.songs.reduce((m, x) => Math.max(m, x.ad || 0), 0); n.pics = []; const seen = new Set(); for (const x of n.songs) if (x.cv && !seen.has(x.cv)) { seen.add(x.cv); if (n.pics.push(x) === 4) break; } }
    return { folders: [...all.values()] };
  }
  /** Go to a page of the library from anywhere. */
  show(v) { go("player"); this.open(false); if (this.apart) this.mode("library"); this.search.value = this.q = ""; this.view = v; this.fill(); }
  leaveTwins() { this.show({ k: "songs" }); }
  back() { this.view = this.view.via || { k: this.view.k }; this.fill(); }
  // ---- folders
  get pins() { return S.settings.ui?.stage?.pins || []; }
  pin(o) { const was = this.pins, on = !was.includes(o.id), set = (p) => { put({ pins: p }); this.fill(true); }; set(on ? [...was, o.id] : was.filter((k) => k !== o.id)); toast(on ? `${o.name} is now on the Folders page` : `Took ${o.name} off the Folders page`, false, { label: "Undo", run: () => set(was) }); }
  folderExtras(o) { return [!o.top && { label: this.pins.includes(o.id) ? "Take off the Folders page" : "Keep on the Folders page", icon: "star", run: () => this.pin(o) }].filter(Boolean); }
  /** The order menu for Folders. Every folder remembers its own. */
  drawOrder(k, opts, def) {
    const all = S.settings.ui?.stage?.fs || {}, now = opts.some((o) => o[0] === all[k]?.[0]) ? all[k] : [def, false], set = (v) => { put({ fs: { ...S.settings.ui?.stage?.fs, [k]: v } }); this.fill(); };
    this.fsort.replaceChildren(select(now[0], opts, (v) => set([v, false]), { "aria-label": "Order" }), icb(now[1] ? "Back to the usual direction" : "Turn the order around", "arrow-up-down", () => set([now[0], !now[1]]), "tg", { "aria-pressed": !!now[1] }));
    return now;
  }
  folderPage(g, card, keep, songs) {
    const v = this.view, q = this.q.trim().toLowerCase(), hit = (o) => !q || o.name.toLowerCase().includes(q), sub = (o) => (o.away ? "Not connected" : count(o.songs.length, "song"));
    if (v.id == null) {
      const [s, rev] = this.drawOrder("", [["name", "By name"], ["added", "Recently added"], ["n", "Most songs"], ["l", "Longest"], ["plays", "Most played"]], "name"), n = (o) => o.songs.reduce((a, x) => a + (x.p || 0), 0);
      const l = g.folders.filter((o) => (q ? hit(o) : o.top || this.pins.includes(o.id))).sort({ name: (a, b) => order(a.name, b.name), added: (a, b) => b.ad - a.ad, n: (a, b) => b.songs.length - a.songs.length, l: (a, b) => sum(b.songs) - sum(a.songs), plays: (a, b) => n(b) - n(a) }[s]);
      if (rev) l.reverse();
      return l.map((o) => card(o, o.up ? `${sub(o)}, in ${o.up.name}` : sub(o), false, o.pics));
    }
    const o = g.folders.find((x) => x.id === v.id); if (!o) return void this.back();
    const deep = show("deep") || !o.subs.length, list = deep ? o.songs : o.own, up = []; for (let u = o.up; u; u = u.up) up.unshift(u.name);
    const [s, rev] = this.drawOrder(o.id, [["name", "By file name"], ...(deep && o.subs.length ? [["sub", "By subfolder"]] : []), ["title", "By title"], ["artist", "By artist"], ["album", "By album"], ["added", "Recently added"], ["mt", "Newest files"], ["last", "Recently played"], ["plays", "Most played"], ["l", "Longest"], ["sz", "Largest"]], deep && o.subs.length ? "sub" : "name");
    const l = this.sorted(list, s); if (rev) l.reverse();
    this.where = s === "sub" ? o : null;
    const head = this.cover(o.name, up.join(" / "), l, o.pics.length === 4 ? o.pics : o.pics.slice(0, 1), null, false, "", this.folderExtras(o)), subs = o.subs.filter(hit);
    if (o.subs.length) { const w = segmented(deep ? "all" : "own", [["all", "Everything inside"], ["own", "Just this folder"]], (x) => { put({ deep: x === "all" }); this.fill(); }, "Which songs to show"); head.querySelector(".row").append(w); }
    songs(l, [head, subs.length > 0 && h("div", { class: "fsubs" }, subs.map((x) => h("button", { type: "button", class: "fsub", onclick: () => { this.view = { k: "folders", id: x.id, via: v }; this.fill(); }, oncontextmenu: (e) => { e.preventDefault(); this.songMenu(e, this.sorted(x.songs, "name"), null, this.folderExtras(x)); } }, x.pics.length ? pic(x.pics[0]) : h("div", { class: "cv" }, icon("folder")), h("span", {}, h("b", {}, x.name), h("span", { class: "dim" }, sub(x))))))].filter(Boolean), true);
  }
  fill(keep) {
    if (this.apart) return;
    if (S.tab !== "player" && keep) return;
    if (!lib.loaded) { this.body.replaceChildren(); return; }
    const all = [...lib.songs.values()].filter((x) => !x.loose), v = this.view, g = this.gather();
    this.tools.hidden = this.search.parentNode.hidden = !all.length && !lib.lists.length;
    if (!all.length && !lib.scan && !lib.busy) {
      this.body.replaceChildren(emptyState({ title: lib.folders.length ? "No songs in there yet" : "Play the music on this computer", text: lib.folders.length ? "Your folder has no songs Patchbay can read. Add another, or drop files here to play them." : "Add the folder you keep your songs in. Patchbay reads their tags and covers, and leaves the files where they are.", tone: "player", left: ["FLAC", "MP3", "M4A", "OPUS"], right: ["Albums", "Lyrics", "Queue"], buttons: [btn("Add a folder", "folder-plus", attempt(() => this.addFolder()), "main"), lib.folders.length > 0 && btn("Edit folders", "folder", () => this.folders())].filter(Boolean) }));
      this.list = []; return;
    }
    if (v.k !== "twins") this.twins.close();
    this.kinds.set(v.k === "twins" ? "songs" : v.k); this.list = null; this.where = null; this.fsort.hidden = v.k !== "folders";
    const inside = v.id != null, songs = (l, head = [], fixed) => { this.list = fixed ? this.match(l) : this.sorted(this.match(l)); this.fixed = fixed; this.numbered = v.k === "albums" && inside; this.body.classList.toggle("inalbum", this.numbered); if (this.rows.el.parentNode !== this.body) this.body.replaceChildren(this.rows.el); this.rows.set(this.list, this.list.length || head.length ? [...head, ...(!this.list.length ? [this.none()] : [])] : [this.none()], keep); };
    this.sorter.hidden = (inside && v.k !== "liked") || v.k === "lists" || ["artists", "folders", "recap", "twins"].includes(v.k);
    this.search.parentNode.classList.toggle("gone", v.k === "recap" || v.k === "twins");
    if (v.k === "recap" || v.k === "twins") { this.list = []; const p = v.k === "recap" ? this.recap : this.twins; if (this.body.firstChild !== p.el) { this.body.replaceChildren(p.el); p.open(); } else if (!keep) p.open(); return; }
    if (v.k === "songs") return songs(all);
    if (v.k === "liked") return songs(all.filter((x) => x.k));
    if (inside && v.k !== "folders") {
      if (v.k === "lists") { const p = lib.lists.find((x) => x.id === v.id); if (!p) return this.back(); if (p.rule) p.songs = pick(p.rule).map((x) => x.id); const l = p.songs.map((i) => lib.songs.get(i)).filter(Boolean); return songs(l, [this.cover(p.name, "", l, l.filter((x) => x.cv).slice(0, 4), p)], true); }
      const o = g[v.k].find((x) => x.id === v.id); if (!o) return this.back();
      return songs(o.songs, [this.cover(o.name, v.k === "albums" ? o.by : "", o.songs, [o.pic], null, v.k === "artists", o.y)], true);
    }
    const st = keep ? this.body.querySelector(".cards")?.scrollTop : 0;
    let cards, q = this.q.toLowerCase();
    const card = (o, sub, round, pics) => h("div", { class: "card", "data-k": o.id }, h("button", { type: "button", class: "cb" + (round ? " round" : ""), "aria-label": o.name, onclick: () => { this.view = { k: v.k, id: o.id }; this.fill(); }, oncontextmenu: (e) => { e.preventDefault(); this.songMenu(e, o.songs, o.list, v.k === "folders" ? this.folderExtras(o) : []); } }, pics?.length === 4 ? h("div", { class: "cv four" }, pics.map((x) => pic(x, 160))) : pic(pics?.[0] || o.pic, 480)),
      o.songs.length > 0 && h("button", { type: "button", class: "cp", "aria-label": `Play ${o.name}`, onclick: () => music.start(o.songs.map((x) => x.id)) }, icon("play")), h("b", {}, o.name), h("span", { class: "dim" }, sub));
    if (v.k === "folders") { cards = this.folderPage(g, card, keep, songs); if (!cards) return; }
    else if (v.k === "albums") {
      const s = this.sort, l = g.albums.filter((o) => !q || (o.name + " " + o.by).toLowerCase().includes(q));
      l.sort(s === "artist" ? (a, b) => order(a.by, b.by) || order(a.y || "", b.y || "") : s === "added" ? (a, b) => b.ad - a.ad : s === "l" ? (a, b) => sum(b.songs) - sum(a.songs) : s === "plays" ? (a, b) => b.songs.reduce((n, x) => n + (x.p || 0), 0) - a.songs.reduce((n, x) => n + (x.p || 0), 0) : s === "last" ? (a, b) => Math.max(...b.songs.map((x) => x.lp || 0)) - Math.max(...a.songs.map((x) => x.lp || 0)) : (a, b) => order(a.name, b.name));
      cards = l.map((o) => card(o, o.by || "Unknown artist"));
    } else if (v.k === "artists") cards = g.artists.filter((o) => !q || o.name.toLowerCase().includes(q)).sort((a, b) => order(a.name, b.name)).map((o) => card(o, count(o.songs.length, "song"), true));
    else {
      renew(); cards = lib.lists.filter((o) => !q || o.name.toLowerCase().includes(q)).map((p) => { const l = p.songs.map((i) => lib.songs.get(i)).filter(Boolean); return card({ id: p.id, name: p.name, songs: l, list: p }, p.rule ? `${count(l.length, "song")}, smart` : count(l.length, "song"), false, [...new Map(l.filter((x) => x.cv).map((x) => [x.cv, x])).values()].slice(0, 4)); });
      cards.unshift(h("div", { class: "card" }, h("button", { type: "button", class: "cb newc", onclick: () => this.nameList([]) }, h("div", { class: "cv" }, icon("plus"))), h("b", {}, "New playlist")), h("div", { class: "card" }, h("button", { type: "button", class: "cb newc", "aria-label": "New smart playlist", onclick: () => smartEditor(null, (p) => this.show({ k: "lists", id: p.id })) }, h("div", { class: "cv" }, icon("list-filter"))), h("b", {}, "New smart playlist"), h("span", { class: "dim" }, "Fills itself")), h("div", { class: "card" }, h("button", { type: "button", class: "cb newc", "aria-label": "Open a playlist file", onclick: attempt(() => this.importList()) }, h("div", { class: "cv" }, icon("file-input"))), h("b", {}, "Open a playlist file"), h("span", { class: "dim" }, "M3U, M3U8 or PLS")));
    }
    const box = h("div", { class: "cards" }, cards.length ? cards : this.none());
    this.body.replaceChildren(box); if (st) box.scrollTop = st;
  }
  none() { return h("p", { class: "nil dim" }, this.q ? `Nothing matches “${this.q}”` : this.view.k === "liked" ? "Songs you like show up here. Press the heart beside one." : this.view.k === "lists" ? "Right-click any song and choose Add to a playlist." : this.view.k === "folders" && this.view.id != null ? "No songs right in this folder. They're in the folders inside it." : lib.scan || lib.busy ? "Reading your songs" : "Nothing here"); }
  cover(name, by, l, pics, list, round, y, extra) {
    return h("div", { class: "chead" }, icb("Back", "arrow-left", () => this.back(), "backb"), pics.length === 4 ? h("div", { class: "cv big four" }, pics.map((x) => pic(x, 160))) : pic(pics[0], 480, "big" + (round ? " round" : "")),
      h("div", { class: "ct" }, h("h2", {}, name), by && h("p", {}, by), h("p", { class: "dim" }, [y, count(l.length, "song"), l.length && long(sum(l))].filter(Boolean).join(", ")),
        h("div", { class: "row wrap" }, btn("Play", "play", () => music.start(l.map((x) => x.id), 0, false), "main", { disabled: !l.length }), btn("Shuffle", "shuffle", () => music.start(l.map((x) => x.id), 0, true), "", { disabled: !l.length }), icb("More", "ellipsis", (e) => this.songMenu(e, l, list, extra)))));
  }
  row(x, i) {
    const on = music.song?.id === x.id, r = h("div", { class: "song" + (on ? " on" : "") + (on && music.playing ? " going" : "") + (this.sel.has(x.id) ? " sel" : ""), "data-i": i, role: "listitem", tabIndex: 0,
      onclick: (e) => { if (e.target.closest("button")) return; this.choose(i, e); }, ondblclick: (e) => { if (!e.target.closest("button")) this.play(i); }, draggable: this.arranging(), ...this.dragRow(x, i), onkeydown: (e) => { if (e.target !== r) return; if (e.altKey && e.key.startsWith("Arrow") && this.arranging()) { const j = i + (e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0); if (j !== i && j >= 0 && j < this.list.length) { this.arrange([x.id], this.list[j].id, j > i); this.rows.see(j); this.rows.draw(true); this.rows.in.querySelector(`[data-i="${j}"]`)?.focus({ preventScroll: true }); } } else if (e.key === "Delete") this.takeOut(this.sel.has(x.id) ? [...this.sel] : [x.id]); else if (e.key === "Enter") this.play(i); else if (e.key === "ArrowDown" || e.key === "ArrowUp") { const j = i + (e.key === "ArrowDown" ? 1 : -1); if (j >= 0 && j < this.list.length) { this.rows.see(j); this.rows.draw(); this.rows.in.querySelector(`[data-i="${j}"]`)?.focus({ preventScroll: true }); } } else return; e.preventDefault(); e.stopPropagation(); },
      oncontextmenu: (e) => { e.preventDefault(); if (!this.sel.has(x.id)) this.choose(i, {}); this.songMenu(e, this.sel.size > 1 ? this.list.filter((s) => this.sel.has(s.id)) : [x], this.listNow()); } },
      h("button", { type: "button", class: "ca", tabIndex: -1, "aria-label": on && music.playing ? "Pause" : `Play ${title(x)}`, onclick: () => (on ? music.toggle() : this.play(i)) }, this.numbered ? h("span", { class: "no" }, parseInt(x.n) || i + 1) : pic(x), h("i", { class: "eqz" }, h("i"), h("i"), h("i")), icon(on && music.playing ? "pause" : "play")),
      h("div", { class: "a" }, h("b", {}, title(x), x.ex === "1" && h("em", { class: "ex", title: "Explicit" }, "E"), x.ed && h("i", { class: "qed", title: said(x) }, icon("scissors"))), h("span", {}, artist(x))), h("span", { class: "b" }, this.where ? this.under(x) : x.al || ""), h("span", { class: "y" }, x.y || ""),
      icb(x.k ? "Unlike" : "Like", "heart", () => like(x), "hb" + (x.k ? " liked" : "")), h("span", { class: "d" }, clock(x.l || 0, 0)), icb("More", "ellipsis", (e) => this.songMenu(e, [x], this.listNow()), "mb"));
    return r;
  }
  // ---- putting a playlist in order
  arranging() { return !!this.listNow() && !this.listNow().rule && !this.q.trim(); }
  arrange(ids, by, after) {
    const p = this.listNow(), s = new Set(ids); if (!p || s.has(by)) return;
    const held = p.songs.filter((i) => s.has(i)); p.songs = p.songs.filter((i) => !s.has(i)); p.songs.splice(p.songs.indexOf(by) + (after ? 1 : 0), 0, ...held); saveLists(); this.fill(true);
  }
  dragRow(x, i) {
    if (!this.arranging()) return {};
    const clear = () => this.rows.in.querySelectorAll(".over").forEach((o) => o.classList.remove("over", "low"));
    return { ondragstart: (e) => { this.held = this.sel.has(x.id) ? this.list.filter((s) => this.sel.has(s.id)).map((s) => s.id) : [x.id]; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", title(x)); const r = e.currentTarget; requestAnimationFrame(() => r.classList.add("drag")); }, ondragend: (e) => { this.held = null; clear(); this.rows.draw(true); },
      ondragover: (e) => { if (!this.held) return; e.preventDefault(); const r = e.currentTarget, c = r.getBoundingClientRect(); clear(); if (this.held.includes(x.id)) return; r.classList.add("over"); r.classList.toggle("low", e.clientY > c.top + c.height / 2); }, ondrop: (e) => { if (!this.held) return; e.preventDefault(); e.stopPropagation(); const c = e.currentTarget.getBoundingClientRect(), ids = this.held; this.held = null; this.arrange(ids, x.id, e.clientY > c.top + c.height / 2); } };
  }
  /** The Delete key: out of the playlist when one is open, otherwise out of the library. */
  takeOut(ids) {
    const p = this.listNow(); if (!p) return this.forget(ids);
    if (p.rule) return toast("This playlist fills itself. Change its rules to leave songs out");
    const was = p.songs, s = new Set(ids), n = was.filter((i) => s.has(i)).length; if (!n) return; p.songs = was.filter((i) => !s.has(i)); this.sel.clear(); saveLists();
    toast(`Took ${count(n, "song")} out of ${p.name}`, false, { label: "Undo", run: () => { p.songs = was; saveLists(); } });
  }
  async forget(ids) {
    ids = ids.filter((i) => lib.songs.has(i) && !lib.songs.get(i).loose); if (!ids.length) return;
    const one = ids.length === 1 && title(lib.songs.get(ids[0]));
    await api("libforget", { ids }).catch((e) => toast(e.message, true)); for (const i of ids) lib.songs.delete(i); this.sel.clear(); music.drop(ids); this.groups = null; this.fill(true);
    toast(`Took ${one || count(ids.length, "song")} out of the library. The ${ids.length === 1 ? "file is" : "files are"} still on your computer`, false, { label: "Undo", run: attempt(() => api("libreturn", { ids })) });
  }
  async importList() {
    const r = await api("libimport"); if (!r.name) return;
    if (!r.ids.length) throw new Error(`None of the songs in ${r.name} could be found on this computer`);
    await loadLibrary(); const p = { id: Date.now().toString(36), name: r.name, songs: r.ids }; lib.lists.push(p); saveLists(); this.view = { k: "lists", id: p.id }; this.fill();
    toast(`Added ${r.name} with ${count(r.ids.length, "song")}` + (r.lost.length ? `. ${count(r.lost.length, "song")} couldn't be found, such as ${r.lost[0]}` : ""));
  }
  /** Where a song sits inside the open folder. */
  under(x) { return x.dir.slice(this.where.path.length).split(/[\\/]/).filter(Boolean).join(" / "); }
  listNow() { return this.view.k === "lists" && this.view.id != null ? lib.lists.find((p) => p.id === this.view.id) : null; }
  choose(i, e) {
    const id = this.list[i].id;
    if (e.shiftKey && this.last != null) { const [a, b] = [Math.min(i, this.last), Math.max(i, this.last)]; this.sel = new Set(this.list.slice(a, b + 1).map((x) => x.id)); } else if (e.ctrlKey || e.metaKey) { this.sel.has(id) ? this.sel.delete(id) : this.sel.add(id); this.last = i; } else { this.sel = new Set([id]); this.last = i; }
    this.rows.draw(true);
  }
  play(i) { return music.start(this.list.map((x) => x.id), i); }
  songMenu(e, l, list, extra = []) {
    if (!l.length) return;
    if (l.some((x) => x.web)) return;
    const ids = l.map((x) => x.id), one = l.length === 1 && l[0], n = one ? "" : ` (${l.length})`, r = e.clientX || e.clientY ? null : e.target.closest("button,.song").getBoundingClientRect(), many = 200;
    const send = (page, fn) => attempt(async () => { if (l.length > many) throw new Error(`Choose ${many} songs or fewer`); const f = []; for (const x of l) { const g = await api("libopen", { id: x.id }); if (g.error) throw new Error(g.error); f.push(g); } go(page); await fn(f); });
    menu(e.clientX || r.left, e.clientY || r.bottom + 4, [
      { label: `Play${n}`, icon: "play", run: () => music.start(ids, 0, false) }, { label: "Play next", icon: "list-music", run: () => { music.add(ids, true); toast(`${one ? title(one) : count(l.length, "song")} will play next`); } }, { label: "Add to the queue", icon: "list-plus", run: () => { music.add(ids); toast(`Added ${one ? title(one) : count(l.length, "song")} to the queue`); } }, null,
      one && { label: one.k ? "Unlike" : "Like", icon: "heart", run: () => like(one) }, { label: "Add to a playlist", icon: "library-big", run: () => this.toList(ids) }, list && !list.rule && this.view.id != null && { label: "Take out of this playlist", icon: "minus", run: () => { const s = new Set(ids); list.songs = list.songs.filter((i) => !s.has(i)); saveLists(); } },
      list && { label: list.rule ? "Edit smart playlist" : "Rename playlist", icon: "pencil", run: () => (list.rule ? smartEditor(list) : this.nameList(null, list)) }, list && { label: "Export playlist file", icon: "file-down", run: attempt(async () => { const f = await api("libplaylist", { name: list.name, ids: list.songs }); toast(`Saved ${f.name}`, false, { label: "Open folder", run: () => api("reveal") }); }) }, list && { label: "Delete playlist", icon: "trash-2", run: () => { const at = lib.lists.indexOf(list); lib.lists.splice(at, 1); saveLists(); toast(`Deleted ${list.name}`, false, { label: "Undo", run: () => { lib.lists.splice(at, 0, list); saveLists(); } }); } }, ...extra, null,
      one && { label: "Quick edit", icon: "scissors", on: !!one.ed, run: () => quickEdit(one) },
      l.every((x) => !x.vid) && { label: `${l.some((x) => x.mv) ? "Change" : "Add"} moving cover${n}`, icon: "film", run: () => movingFor(l) },
      { label: `Edit tags${n}`, icon: "tag", run: attempt(async () => { const f = []; if (l.length > 2000) throw new Error("Choose 2,000 songs or fewer"); for (const x of l) f.push((await api("libopen", { id: x.id })).id); await S.pages.tags.use(f); }) },
      { label: `Convert${n}`, icon: "arrow-left-right", run: send("convert", (f) => S.pages.convert.accept(f)) }, one && { label: "Edit the sound", icon: "audio-lines", run: send("audio", (f) => S.pages.audio.load(f[0])) }, { label: `Put in the Studio${n}`, icon: "layers", run: send("audio", (f) => S.pages.audio.beside(f)) },
      l.length <= 2 && { label: one ? "Check quality" : "Compare quality", icon: "chart-spline", run: send("spectrum", (f) => S.pages.spectrum.accept(f)) }, one && { label: "All details", icon: "scan-search", run: send("details", (f) => S.pages.details.accept(f)) }, one && !one.loose && this.view.k !== "folders" && { label: "Go to its folder", icon: "folder-open", run: () => { const o = this.gather().folders.find((f) => f.own.includes(one)); if (!o) return; go("player"); this.open(false); if (this.apart) this.mode("library"); this.search.value = this.q = ""; this.view = { k: "folders", id: o.id }; this.fill(); } }, one && { label: "Show in folder", icon: "folder", run: attempt(() => api("libreveal", { id: one.id })) }, !list && l.some((x) => !x.loose) && null, !list && l.some((x) => !x.loose) && { label: `Remove from the library${n}`, icon: "circle-off", run: () => this.forget(ids) }].filter((x) => x !== false && x !== undefined && x !== ""));
  }
  /** Choose a playlist for these songs. With `then`, whoever asked puts them in. */
  toList(ids, then) {
    const add = (p) => { if (then) { d.close(); return then(p); } const have = new Set(p.songs), more = ids.filter((i) => !have.has(i) && !lib.songs.get(i)?.loose); p.songs.push(...more); saveLists(); d.close(); toast(more.length ? `Added ${count(more.length, "song")} to ${p.name}` : `Already in ${p.name}`); };
    const d = modal("Add to a playlist", h("div", { class: "pickl" }, lib.lists.filter((p) => !p.rule).map((p) => h("button", { type: "button", class: "pl", onclick: () => add(p) }, icon("list-music"), h("span", {}, p.name), h("span", { class: "dim small" }, count(p.songs.length, "song"))))), btn("New playlist", "plus", () => { d.close(); this.nameList(then ? [] : ids, null, then); }, lib.lists.length ? "" : "main"));
  }
  nameList(ids, p, then) {
    const i = h("input", { type: "text", value: p?.name || "", placeholder: "Late drives", "aria-label": "Playlist name", onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); ok(); } } });
    const ok = () => { const n = i.value.trim(); if (!n) return i.focus(); if (p) p.name = n; else { p = { id: Date.now().toString(36), name: n, songs: ids.filter((x) => !lib.songs.get(x)?.loose) }; lib.lists.push(p); if (!then) toast(`Made ${n}`); } saveLists(); d.close(); then?.(p); };
    const d = modal(p ? "Rename playlist" : "New playlist", field("Name", i), h("div", { class: "row" }, btn(p ? "Rename" : "Make playlist", "check", ok, "main")));
    i.focus(); i.select();
  }
  async addFolder() { const r = await api("libadd"); lib.folders = r.folders; lib.busy = true; this.fill(); return r; }
  folders() {
    const box = h("div", { class: "pickl" }), draw = () => box.replaceChildren(...(lib.folders.length ? lib.folders.map((f) => h("div", { class: "pl" }, icon("folder"), h("span", { title: f.path }, f.path), !f.ok && h("span", { class: "dim small" }, "Not connected"), icb("Remove from the library", "x", attempt(async () => { await api("libdrop", { path: f.path }); await loadLibrary(); draw(); })))) : [h("p", { class: "dim" }, "No folders yet.")]));
    draw();
    const back = h("div", { class: "row", hidden: !lib.skipped }, h("span", { class: "dim small" }, `${count(lib.skipped || 0, "song")} taken out by hand`), btn("Bring them back", "undo-2", attempt(async () => { const r = await api("libreturn"); back.hidden = true; toast(`Bringing back ${count(r.count, "song")}`); }), "sm"));
    const d = modal("Library folders", h("p", { class: "dim" }, "Patchbay looks through these folders and anything inside them. Removing one leaves its files alone. New songs show up by themselves."), box, back, h("div", { class: "row wrap" }, btn("Add a folder", "folder-plus", attempt(async () => { await this.addFolder(); draw(); }), "main"), btn("Look again", "refresh-cw", attempt(async () => { await api("libscan"); toast("Looking for new and changed songs"); })), btn("Find duplicates", "copy-check", () => { d.close(); this.show({ k: "twins" }); }, "", { disabled: !lib.songs.size })));
  }

  // ---------------------------------------------------------------- find anything
  palette() {
    const list = h("div", { class: "pr", role: "listbox" }); let at = 0, items = [];
    const input = h("input", { type: "text", placeholder: "Find a song, folder, album, artist or playlist", "aria-label": "Find", oninput: () => fill() });
    const d = h("dialog", { class: "palette glass", "aria-label": "Find" }, h("label", { class: "pf" }, icon("search"), input), list);
    const mark = () => { [...list.querySelectorAll("button")].forEach((b, i) => b.toggleAttribute("aria-selected", i === at)); list.querySelectorAll("button")[at]?.scrollIntoView({ block: "nearest" }); };
    const fill = () => {
      const was = this.q; this.q = input.value; const g = this.gather(), q = this.q.trim().toLowerCase(), all = [...lib.songs.values()].filter((x) => !x.web);
      const songs = (q ? this.match(all).sort((a, b) => !title(a).toLowerCase().startsWith(q) - !title(b).toLowerCase().startsWith(q)) : all.filter((x) => x.lp).sort((a, b) => b.lp - a.lp)).slice(0, 7), pickG = (l) => (q ? l.filter((o) => o.name.toLowerCase().includes(q)).slice(0, 3) : []);
      this.q = was;
      const open = (k, id) => () => { this.open(false); this.search.value = this.q = ""; this.view = { k, id }; this.fill(); };
      items = [...songs.map((x) => ({ p: pic(x), a: title(x), b: artist(x), run: () => music.start([x.id, ...this.sorted(all.filter((y) => y.id !== x.id && !y.loose)).map((y) => y.id)], 0, false), g: q ? "Songs" : "Played lately" })), ...pickG(g.albums).map((o) => ({ p: pic(o.pic), a: o.name, b: o.by, run: open("albums", o.id), g: "Albums" })), ...pickG(g.artists).map((o) => ({ p: pic(o.pic, 160, "round"), a: o.name, b: count(o.songs.length, "song"), run: open("artists", o.id), g: "Artists" })), ...pickG(g.folders.filter((o) => o.songs.length)).map((o) => ({ p: o.pics[0] ? pic(o.pics[0]) : h("div", { class: "cv" }, icon("folder")), a: o.name, b: count(o.songs.length, "song"), run: open("folders", o.id), g: "Folders" })), ...pickG(lib.lists).map((o) => ({ p: h("div", { class: "cv" }, icon("list-music")), a: o.name, b: count(o.songs.length, "song"), run: open("lists", o.id), g: "Playlists" })),
        ...(q ? [["Find duplicates", "Songs you have more than once", "copy-check", () => this.show({ k: "twins" })], ["Recap", "What you listened to", "chart-no-axes-column", () => this.show({ k: "recap" })], ["Sound", "Equaliser and effects", "sliders-vertical", () => this.sound()], ...(music.song && !music.song.web ? [["Quick edit", "Start, end and volume of the song that's playing", "scissors", () => quickEdit(music.song)]] : []), ["New smart playlist", "Fills itself", "list-filter", () => smartEditor(null, (p) => this.show({ k: "lists", id: p.id }))]].filter((c) => `${c[0]} ${c[1]}`.toLowerCase().includes(q)).map(([a, b, ic, run]) => ({ p: h("div", { class: "cv" }, icon(ic)), a, b, run, g: "Do something" })) : []),
        ...(q ? [{ p: h("div", { class: "cv" }, icon("download")), a: `Look for “${input.value.trim()}” online`, b: "Opens Grab", run: () => { const t = input.value.trim(); go("grab"); S.pages.grab.ask(t); }, g: "" }] : [])];
      let head = null; at = 0;
      list.replaceChildren(...items.flatMap((o) => [o.g !== head && (head = o.g) && h("b", { class: "ph" }, o.g), h("button", { type: "button", role: "option", tabIndex: -1, onclick: () => { d.close(); o.run(); }, onpointermove: () => { const i = items.indexOf(o); if (i !== at) { at = i; mark(); } } }, o.p, h("span", {}, h("b", {}, o.a), h("span", { class: "dim" }, o.b)))]).filter(Boolean));
      mark();
    };
    d.addEventListener("keydown", (e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { at = (at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % Math.max(1, items.length); mark(); e.preventDefault(); } else if (e.key === "Enter" && items[at]) { e.preventDefault(); d.close(); items[at].run(); } });
    d.addEventListener("close", () => { this.el.classList.remove("dimmed"); setTimeout(() => d.remove(), 240); }); d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
    document.body.append(d); d.showModal(); this.el.classList.add("dimmed"); fill();
  }

  // ---------------------------------------------------------------- what is playing
  stage() {
    this.pics = h("div", { class: "pics" }); this.tt = h("h2", {}); this.aa = h("p", {});
    this.artEl = h("button", { type: "button", class: "pArt", "aria-label": "Play or pause", onclick: () => music.toggle() }, h("i", { class: "disc" }), this.pics);
    this.factsEl = h("dl", {});
    this.lines = h("div", { class: "lines" });
    this.lyEl = h("div", { class: "lyr", tabIndex: -1, onwheel: () => this.loose(), onpointerdown: (e) => { if (e.pointerType === "touch") this.loose(); } }, this.lines);
    this.lyTools = h("div", { class: "lyt" }); dressLyrics(this.lyEl, lyricLook());
    this.viz = h("canvas", { class: "viz", "aria-hidden": "true" });
    this.film = new Film(this); this.loop = new Loop(this.pics, () => this.now && S.tab === "player" && show("cover") && !music.song?.vid && !S.small?.on);
    this.nowEl = h("div", { class: "nowp", inert: true, oncontextmenu: (e) => { if (!music.song || e.target.closest("input,.filmt")) return; e.preventDefault(); this.songMenu(e, [music.song]); }, ondblclick: (e) => { if (!e.target.closest("button,.lyr p,.filmt")) this.wide(!this.full); } }, this.viz,
      h("div", { class: "lead" }, h("div", { class: "fold1 fc" }, h("div", {}, this.artEl)), h("div", { class: "fold1 ft" }, h("div", { class: "ti" }, this.tt, this.aa)), h("div", { class: "fold1 ff" }, h("div", {}, this.factsEl))), this.wordsEl = h("div", { class: "words" }, this.lyEl, this.lyTools),
      this.film.el, h("div", { class: "nothing" }, h("h2", {}, "Nothing playing"), h("p", { class: "dim" }, "Pick a song from your library, or drop one here."), btn("Browse your music", "library-big", () => this.open(false))));
    this.qList = h("div", { class: "ql" }); this.qHead = h("span", { class: "dim small" });
    this.queueEl = h("aside", { class: "queue glass", "aria-label": "Queue", inert: true }, h("div", { class: "lh" }, h("div", {}, h("h2", {}, "Next up"), this.qHead), icb("Save as a playlist", "list-plus", () => music.queue.length && this.nameList([...new Set(music.queue)])), icb("Clear what's next", "trash-2", () => { const was = music.queue, cur = was[music.at]; if (was.length < 2) return; music.queue = [cur]; music.at = 0; music.plain = null; music.keep(); this.drawQueue(); toast("Cleared the queue", false, { label: "Undo", run: () => { const c = music.queue[music.at]; music.queue = was; music.at = Math.max(0, was.indexOf(c)); music.keep(); this.drawQueue(); } }); }), icb("Close", "x", () => this.queue(false))), this.qList);
    this.falling = new Falling(this.wordsEl); this.set({}, true);
    new ResizeObserver(() => { this.sizeViz(); this.falling.size(); this.follow(true); }).observe(this.nowEl);
  }
  /** Moving pictures only run while they can be seen. */
  eyes() { this.film.use(); this.loop.use(); clip.use(); }
  /** Show or hide parts of the view. Everything else moves over to use the room. */
  set(x, quiet) {
    if (!quiet) put(x);
    const c = this.nowEl.classList, s = (k) => show(k);
    for (const k of ["cover", "titles", "facts", "lyrics", "blur"]) c.toggle(`no-${k}`, !s(k));
    this.nowEl.dataset.shape = s("shape"); this.nowEl.dataset.viz = s("viz"); this.nowEl.style.setProperty("--ls", s("size"));
    this.lyB?.setAttribute("aria-pressed", s("lyrics") && this.now);
    if (!quiet) { this.loop.use(); this.sizeViz(); this.drawFacts(); setTimeout(() => { this.follow(true); this.sizeViz(); }, 460); if (x.lyrics && !this.words) this.lyrics(); }
  }
  drawSong(soft) {
    const x = music.song;
    this.nowEl.classList.toggle("empty0", !x); this.eyes();
    this.miniDraw();
    if (!x) { this.pics.replaceChildren(); this.paintLight(); this.time(); return; }
    this.tt.replaceChildren(title(x), x.ex === "1" ? h("em", { class: "ex", title: "Explicit" }, "E") : ""); this.aa.textContent = artist(x);
    const key = x.cv || x.pic || "none"; if (this.picKey !== key || !soft) {
      this.picKey = key; const p = pic(x, 1200, "bigc"), old = [...this.pics.children].filter((o) => o !== this.loop.v); this.pics.append(p);
      if (old.length) { move(p, [{ opacity: 0, transform: "scale(1.035)" }, { opacity: 1, transform: "none" }], { duration: 520 }); setTimeout(() => old.forEach((o) => o.remove()), still() ? 0 : 560); }
    }
    this.drawFacts(); this.paintLight(); this.time();
  }
  drawFacts() {
    const x = music.song; if (!x) return;
    const codec = { "MPEG LAYER 3": "MP3" }[String(x.c || "").toUpperCase()] || x.c || x.e?.toUpperCase();
    const f = [["Album", x.al], ["Year", x.y], ["Genre", x.g], ["Track", x.n && `${x.n.replace("/", " of ")}${x.d ? `, disc ${x.d.replace("/", " of ")}` : ""}`], ["Format", [codec, x.b && `${Math.round(x.b > 5000 ? x.b / 1000 : x.b)} kbps`].filter(Boolean).join(", ")], ["Sound", [x.r && `${x.r / 1000} kHz`, x.bits > 0 && `${x.bits} bit`, x.ch && ({ 1: "mono", 2: "stereo" }[x.ch] || `${x.ch} channels`)].filter(Boolean).join(", ")], ["Tempo", x.bpm && `${x.bpm} BPM`], ["Key", x.key], ["Label", x.lab], ["Written by", x.com], ["Played", x.p ? count(x.p, "time") : ""]].filter((f) => f[1]);
    this.factsEl.replaceChildren(...f.flatMap(([a, b]) => [h("dt", {}, a), h("dd", {}, String(b))]));
  }

  // ---- lyrics on stage
  /** The look was changed in Appearance: build the lines again where they are. */
  restyle() {
    const o = lyricLook(), was = this.styled; dressLyrics(this.lyEl, o); this.styled = `${o.fill}${o.back}`; this.falling.clear(); this.lyEl.style.removeProperty("--beat");
    if (this.words?.lines.length && was !== this.styled) this.words.lines.forEach((l, i) => l.text && l.el && this.line(l, i));
    this.sing(true); setTimeout(() => this.follow(true), 60);
  }
  line(l, i) { const w = words(l, this.words.lines[i + 1]?.t ?? l.t + 6, this.words.timed ? lyricLook() : { fill: "line", back: lyricLook().back }); l.el.replaceChildren(...(Array.isArray(w) ? w : [w])); }
  async lyrics() {
    const x = music.song, my = (this.ly = (this.ly || 0) + 1);
    this.words = null; this.lineAt = -1; this.free = 0;
    if (!x) return this.lines.replaceChildren();
    if (S.tab !== "player" || !this.now) return this.lines.replaceChildren();
    let r = this.found.get(x.id);
    if (!r) { try { r = await api("liblyrics", { id: x.id }); } catch { r = { text: "" }; } }
    if (my !== this.ly) return;
    if (!r.text?.trim() && show("auto") && show("lyrics")) { this.wordsNote("Looking for lyrics"); const g = await api("libfindlyrics", { title: title(x), artist: x.a || "", length: x.l || 0 }).catch(() => ({ found: [] })); if (my !== this.ly) return; const b = g.found.find((f) => f.off < 4); if (b) { r = { text: b.text, from: "found" }; this.found.set(x.id, r); } }
    this.putLyrics(r);
  }
  wordsNote(t, ...more) { this.words = { timed: false, lines: [] }; this.lyEl.className = "lyr lnote"; this.lines.replaceChildren(h("div", { class: "lynone" }, h("p", { class: "dim" }, t), more)); this.drawTools({}); }
  putLyrics(r) {
    if (!r.text?.trim()) return this.wordsNote("No lyrics with this song", btn("Find lyrics", "search", attempt(() => this.findLyrics())));
    const w = (this.words = parseLyrics(r.text)); this.lineAt = -1; this.falling.clear();
    this.lyEl.className = `lyr ${w.timed ? "timed" : "plain"}`;
    this.lines.replaceChildren(...w.lines.map((l, i) => { const p = h("p", { class: l.text ? "" : w.timed ? "rest" : "br", onclick: w.timed ? () => { music.seek(l.t - (music.song.nu || 0)); music.play(); this.free = 0; } : null }, !l.text && w.timed ? [h("i"), h("i"), h("i")] : ""); l.el = p; if (l.text) this.line(l, i); return p; }));
    this.drawTools(r); this.lyEl.scrollTop = 0; this.sing(true); this.follow(true);
  }
  drawTools(r) {
    const x = music.song, timed = this.words?.timed, nudge = (d) => { x.nu = +(((x.nu || 0) + d).toFixed(2)); api("libnudge", { id: x.id, by: x.nu }).catch(() => {}); this.lineAt = -1; this.sing(true); say.textContent = off(); }, off = () => (x.nu ? `${x.nu > 0 ? "+" : "−"}${Math.abs(x.nu).toFixed(2)} s` : "On time"), say = h("span", { class: "nu", title: "Lyrics timing for this song" }, x ? off() : "");
    this.lyTools.replaceChildren(...[r.from === "found" && btn("Keep these lyrics", "save", (e) => { const b = e.currentTarget.getBoundingClientRect(); const save = (how, what) => attempt(async () => { await api("libkeeplyrics", { id: x.id, how, text: r.text }); this.found.delete(x.id); x.ly = true; toast(what); this.drawTools({}); }); menu(b.left, b.bottom + 6, [{ label: "In the song's tags", icon: "tag", run: save("tag", "Lyrics saved in the song") }, { label: "In a file beside it (.lrc)", icon: "file-down", run: save("file", "Lyrics saved beside the song") }]); }, "sm"),
      this.words?.lines.some((l) => l.text) && icb("Make a lyric card", "message-square-quote", () => openLyricCard(x, this.words.lines, this.lineAt)), this.words?.lines.length > 0 && icb("Change how lyrics look", "palette", () => S.openLooks("words")), this.words?.lines.length > 0 && icb("Find other lyrics", "search", attempt(() => this.findLyrics(true))), timed && h("div", { class: "row nud" }, icb("Lyrics earlier", "minus", () => nudge(.1)), say, icb("Lyrics later", "plus", () => nudge(-.1)))].filter(Boolean));
  }
  async findLyrics(choose) {
    const x = music.song; if (!x) return;
    const ask = async (t, a) => (await api("libfindlyrics", { title: t, artist: a, length: x.l || 0 })).found, use = (f) => { const r = { text: f.text, from: "found" }; this.found.set(x.id, r); if (music.song === x) this.putLyrics(r); };
    if (!choose) { this.wordsNote("Looking for lyrics"); let l = []; try { l = await ask(title(x), x.a || ""); } catch (e) { if (music.song === x) this.wordsNote(e.message, btn("Try again", "refresh-cw", attempt(() => this.findLyrics()))); return; } if (music.song !== x) return; if (l[0]?.off < 4) return use(l[0]); this.wordsNote(l.length ? "No close match for this version" : "No lyrics found for this song", btn("Search yourself", "search", attempt(() => this.findLyrics(true)))); return; }
    const t = h("input", { type: "text", value: title(x), "aria-label": "Title" }), a = h("input", { type: "text", value: x.a || "", "aria-label": "Artist" }), box = h("div", { class: "pickl tall" });
    const run = async () => { box.replaceChildren(h("p", { class: "dim" }, "Looking")); try { const l = await ask(t.value, a.value); box.replaceChildren(...(l.length ? l.map((f) => h("button", { type: "button", class: "pl", onclick: () => { use(f); d.close(); } }, h("span", {}, `${f.artist}, ${f.title}`, h("small", { class: "dim" }, f.album)), h("span", { class: "dim small" }, clock(f.secs, 0)), h("span", { class: "tagb" + (f.timed ? " on" : "") }, f.timed ? "Timed" : "Text only"))) : [h("p", { class: "dim" }, "Nothing found. Try fewer words.")])); } catch (e) { box.replaceChildren(h("p", { class: "bad" }, e.message)); } };
    for (const i of [t, a]) i.onkeydown = (e) => { if (e.key === "Enter") run(); };
    const d = modal("Find lyrics", h("div", { class: "row twof" }, field("Title", t), field("Artist", a), btn("Search", "search", run)), box, h("p", { class: "dim small" }, `From LRCLIB, a free public collection. This song is ${clock(x.l || 0, 0)} long.`));
    run();
  }
  sing(force) {
    if (!this.now || !this.words?.timed || S.tab !== "player" || !show("lyrics")) return;
    const t = music.t + (music.song?.nu || 0) + .12, l = this.words.lines; let k = this.lineAt;
    if (force || k < 0 || l[k].t > t || (l[k + 1] && l[k + 1].t <= t)) { let a = 0, b = l.length; while (a < b) { const m = (a + b) >> 1; l[m].t <= t ? (a = m + 1) : (b = m); } k = a - 1; }
    const o = lyricLook();
    if (k !== this.lineAt || force) {
      this.lineAt = k;
      l.forEach((x, i) => { const d = Math.abs(i - Math.max(0, k)); x.el.classList.toggle("on", i === k); x.el.classList.toggle("was", i < k); x.el.style.setProperty("--d", Math.min(6, d)); if (i !== k) hush(x); });
      this.follow();
    }
    const c = l[k]; if (!c) return;
    if (o.beat) this.lyEl.style.setProperty("--beat", music.playing ? music.beat.toFixed(3) : 0);
    const word = singTo(c, t, o.fill === "sweep");
    if (o.falls !== "off" && music.playing && !force && (c.text || o.falls === "snow")) { if (word || !c.toks || o.falls === "snow") { const st = getComputedStyle(c.el); this.falling.feed(o.falls, word, c.el, { c: st.getPropertyValue("--lyc") && st.color, plain: getComputedStyle(this.nowEl).color }); } }
    if (!c.text) { const u = (t - c.t) / Math.max(1, (l[k + 1]?.t ?? c.t + 8) - c.t); c.el.querySelectorAll("i").forEach((d, i) => d.style.setProperty("--u", Math.max(0, Math.min(1, u * 3 - i)))); }
  }
  loose() { this.free = performance.now() + 3500; this.lyEl.classList.add("free"); clearTimeout(this.ftm); this.ftm = setTimeout(() => { this.lyEl.classList.remove("free"); this.follow(); }, 3550); cancelAnimationFrame(this.glide); }
  follow(jump) {
    if (!this.words?.timed || (this.free && performance.now() < this.free)) return;
    const e = this.words.lines[Math.max(0, this.lineAt)]?.el; if (!e || !this.lyEl.clientHeight) return;
    const box = this.lyEl, to = e.offsetTop + e.offsetHeight / 2 - box.clientHeight * .42, from = box.scrollTop;
    cancelAnimationFrame(this.glide);
    if (jump || still() || Math.abs(to - from) > 2400) { box.scrollTop = to; return; }
    const t0 = performance.now(), run = (n) => { const u = Math.min(1, (n - t0) / 620), k = 1 - (1 - u) ** 4; box.scrollTop = from + (to - from) * k; if (u < 1) this.glide = requestAnimationFrame(run); };
    this.glide = requestAnimationFrame(run);
  }

  // ---- the picture of the sound
  sizeViz() { const c = this.viz, k = Math.min(2, devicePixelRatio); if (!this.now || !c.clientWidth) return; const w = Math.round(c.clientWidth * k), hh = Math.round(c.clientHeight * k); if (c.width !== w || c.height !== hh) { c.width = w; c.height = hh; } this.vk = k; this.artAt = null; this.drawViz(); }
  drawViz() {
    const mode = show("viz"), c = this.viz;
    if (!this.now || S.tab !== "player" || !c.width) return;
    const g = c.getContext("2d"); g.clearRect(0, 0, c.width, c.height);
    if (mode === "off" || !music.bins) return;
    const k = this.vk, W = c.width / k, H = c.height / k, b = music.bins, st = document.documentElement.style, ink = (this.ink ??= {}), tone = this.artInk || st.getPropertyValue("--player");
    if (ink.for !== tone) { ink.for = tone; ink.c = tone; }
    g.save(); g.scale(k, k); g.fillStyle = g.strokeStyle = ink.c;
    const bands = (n) => { const o = (this.bands?.length === n ? this.bands : (this.bands = new Float32Array(n))); for (let i = 0; i < n; i++) { const lo = Math.floor(2 * 320 ** (i / n)), hi = Math.max(lo + 1, Math.floor(2 * 320 ** ((i + 1) / n))); let m = 0; for (let j = lo; j < hi; j++) m = Math.max(m, b[j]); const v = music.playing ? (m / 255) ** 1.5 : 0; o[i] += (v - o[i]) * (v > o[i] ? .5 : .14); } return o; };
    if (mode === "bars") {
      const n = Math.min(110, Math.floor(W / 12)), v = bands(n), s = W / n, w = Math.max(2, s * .56);
      for (let i = 0; i < n; i++) { const y = 3 + v[i] * Math.min(240, H * .3); g.globalAlpha = .16 + .5 * v[i]; g.beginPath(); g.roundRect(i * s + (s - w) / 2, H - y, w, y + 8, w / 2); g.fill(); }
    } else if (mode === "wave") {
      const t = (this.wavb ??= new Uint8Array(1024)); music.ana.getByteTimeDomainData(t);
      let z = 0; for (let i = 1; i < 512; i++) if (t[i - 1] < 128 && t[i] >= 128) { z = i; break; }                 // start on a rising edge so the line stands still
      for (const [a, amp, w] of [[.14, 1.7, 7], [.28, 1.3, 3.5], [.85, 1, 1.75]]) { g.globalAlpha = a; g.lineWidth = w; g.lineJoin = "round"; g.beginPath(); for (let i = 0; i <= 256; i++) { const u = i / 256, e = Math.sin(Math.PI * u) ** .8, y = H * .8 + ((t[z + i * 2 - (i * 2 + z > 1023 ? 512 : 0)] - 128) / 128) * 105 * amp * e; i ? g.lineTo(u * W, y) : g.moveTo(0, y); } g.stroke(); }
    } else {
      if (!this.artAt || (this.ringN = (this.ringN || 0) + 1) % 12 === 0) { const r = (show("shape") === "round" ? this.artEl : this.pics).getBoundingClientRect(), p = c.getBoundingClientRect(); this.artAt = show("cover") && r.width > 40 ? [r.left - p.left + r.width / 2, r.top - p.top + r.height / 2, r.width / 2] : [W / 2, H * .45, Math.min(W, H) * .2]; }
      const [cx, cy, R] = this.artAt, n = 72, v = bands(n), round = show("shape") !== "square" && show("cover");
      g.lineCap = "round"; g.lineWidth = 3;
      for (let i = 0; i < n * 2; i++) {
        const j = i < n ? i : n * 2 - 1 - i, a = -Math.PI / 2 + ((i + .5) / (n * 2)) * Math.PI * 2, x = Math.cos(a), y = Math.sin(a), m = v[j], base = R * (round || !show("cover") ? 1 : 1 / Math.max(Math.abs(x), Math.abs(y))) + 12, len = 2 + m * Math.min(74, R * .42);
        g.globalAlpha = .2 + .75 * m; g.beginPath(); g.moveTo(cx + x * base, cy + y * base); g.lineTo(cx + x * (base + len), cy + y * (base + len)); g.stroke();
      }
    }
    g.restore();
  }

  // ---------------------------------------------------------------- the control bar
  bar() {
    const styles = (e) => { e.preventDefault(); e.stopPropagation(); menu(e.clientX, e.clientY, [{ label: "Change these buttons", icon: "palette", run: () => S.openLooks("btns") }]); };
    this.shB = icb("Shuffle", "shuffle", () => music.toggleShuffle(), "tg"); this.rpB = icb("Repeat", "repeat", () => music.cycleRepeat(), "tg");
    this.pp = h("button", { type: "button", class: "pp", "aria-label": "Play", title: "Play or pause (Space)", oncontextmenu: styles, onclick: () => (music.song ? music.toggle() : this.list?.length && this.play(0)) });
    this.pvB = icb("Previous", "skip-back", () => music.prev(), "sk", { oncontextmenu: styles }); this.nxB = icb("Next", "skip-forward", () => music.next(), "sk", { oncontextmenu: styles });
    this.t0 = h("span", { class: "tm" }, "0:00"); this.t1 = h("button", { type: "button", class: "tm", title: "Time left or full length", onclick: () => { put({ remain: !show("remain") }); this.time(); } }, "0:00");
    this.seekI = h("input", { type: "range", class: "ln", min: 0, max: 1000, step: 1, value: 0, "aria-label": "Position", oninput: () => { this.held = true; this.seekI.style.setProperty("--f", `${this.seekI.value / 10}%`); this.t0.textContent = clock(this.seekI.value / 1000 * music.dur, 0); }, onchange: () => { this.held = false; music.seek(this.seekI.value / 1000 * music.dur); this.seekI.blur(); } });
    this.volB = icb("Mute (M)", "volume-2", () => music.mute());
    this.volI = h("input", { type: "range", class: "ln vol", min: 0, max: 100, step: 1, "aria-label": "Volume", oninput: () => music.setVol(this.volI.value / 100), onchange: () => this.volI.blur() });
    this.volI.addEventListener("wheel", (e) => { e.preventDefault(); music.setVol(music.vol - Math.sign(e.deltaY) * .04); }, { passive: false });
    this.lyB = icb("Lyrics (L)", "mic-vocal", () => { if (!this.now) { this.open(true); if (!show("lyrics")) this.set({ lyrics: true }); } else this.set({ lyrics: !show("lyrics") }); }, "tg");
    this.quB = icb("Queue (Q)", "list-music", () => this.queue(!this.queueOn), "tg"); this.fullB = icb("Full screen (F)", "maximize", () => this.wide(!this.full));
    this.heart = icb("Like (H)", "heart", () => music.song && like(music.song), "hb");
    this.who = h("button", { type: "button", class: "who", "aria-label": "Show what's playing", onclick: () => this.open(true), oncontextmenu: (e) => { e.preventDefault(); if (music.song) this.songMenu(e, [music.song]); } });
    this.upB = icb("Library", "chevron-down", () => this.open(!this.now), "up");
    this.barEl = h("div", { class: "deckbar glass" }, this.upB, this.who, h("div", { class: "trs" }, this.shB, this.pvB, this.pp, this.nxB, this.rpB), h("div", { class: "seekw" }, this.t0, this.seekI, this.t1), this.heart, h("div", { class: "vw" }, this.volB, this.volI),
      h("div", { class: "xt" }, this.findB = icb("Search (/)", "search", () => this.palette()), this.sndB = icb("Sound (E)", "sliders-vertical", () => this.sound(), "tg"), this.backB = icb("Background", "palette", (e) => this.backs(e), "ns"), this.lyB, this.quB, this.optB = icb("What to show", "sliders-horizontal", (e) => this.options(e), "ns"), this.smB = icb("Small player (W)", "picture-in-picture-2", () => small()), this.fullB));
    this.smB.hidden = !S.native;                   // a browser window can't stay on top
    this.set({}, true); this.drawBar();
  }
  drawBar() {
    const p = music.playing, x = music.song, swap = (b, ic) => { if (b.dataset.ic !== ic) { b.dataset.ic = ic; b.replaceChildren(icon(ic)); } };
    playFace(this.pp, p); skipFace(this.pvB, -1); skipFace(this.nxB, 1); this.pp.setAttribute("aria-label", p ? "Pause" : "Play");
    swap(this.rpB, music.repeat === "one" ? "repeat-1" : "repeat"); this.rpB.setAttribute("aria-pressed", music.repeat !== "off"); this.rpB.dataset.tip = { off: "Repeat", all: "Repeating the queue", one: "Repeating this song" }[music.repeat]; this.shB.setAttribute("aria-pressed", !!music.shuffled); this.quB.setAttribute("aria-pressed", !!this.queueOn);
    swap(this.volB, music.muted || !music.vol ? "volume-x" : music.vol < .45 ? "volume-1" : "volume-2"); this.volI.value = music.muted ? 0 : music.vol * 100; this.volI.style.setProperty("--f", `${this.volI.value}%`);
    this.heart.classList.toggle("liked", !!x?.k); this.heart.hidden = !x || x.loose; this.barEl.classList.toggle("off", !x); this.nowEl.classList.toggle("going", p); this.pp.classList.toggle("wait", music.waiting);
    if (this.whoFor !== x?.id || !x) { this.whoFor = x?.id; this.who.replaceChildren(...(x ? [pic(x), h("span", {}, h("b", {}, title(x)), h("span", { class: "dim" }, artist(x)))] : [h("div", { class: "cv" }, icon("music-4")), h("span", {}, h("b", {}, "Nothing playing"), h("span", { class: "dim" }, "Double-click a song"))])); }
    this.time(); this.miniDraw();
  }
  time() { if (this.held) return; const d = music.dur, a = music.from, b = music.till, t = Math.min(music.t, b), f = d ? t / d : 0, g = b > a ? Math.max(0, t - a) / (b - a) : 0; this.t0.textContent = clock(Math.floor(t), 0); this.t1.textContent = show("remain") && d ? `−${clock(Math.ceil(b - t), 0)}` : clock(b, 0); ends(this.seekI); this.seekI.value = f * 1000; this.seekI.style.setProperty("--f", `${f * 100}%`); progress(this.pp, g); const m = document.querySelector(".rail .mini .pp"); m && progress(m, g); }
  /** The small player in the sidebar, for when another page is open. */
  miniDraw() {
    const m = document.querySelector(".rail .mini"); if (!m) return;
    const x = music.song; m.hidden = !x; if (!x) return;
    if (m.dataset.for !== x.id + (x.cv || "")) { m.dataset.for = x.id + (x.cv || ""); m.replaceChildren(h("button", { type: "button", class: "cvb", "aria-label": "Show what's playing", title: `${title(x)}, ${artist(x)}`, onclick: () => { go("player"); this.open(true); } }, pic(x)), h("div", { class: "t" }, h("b", {}, title(x)), h("span", {}, artist(x))), h("button", { type: "button", class: "pp", onclick: () => music.toggle() }), h("button", { type: "button", class: "nx", "aria-label": "Next song", onclick: () => music.next() })); }
    const b = m.querySelector(".pp"); playFace(b, music.playing); skipFace(m.querySelector(".nx"), 1); b.setAttribute("aria-label", music.playing ? "Pause" : "Play");
  }
  backs(e) { const b = e.currentTarget.getBoundingClientRect(), on = look("back", "smoke"); menu(b.left - 60, b.top - 12, [...BACKDROPS.map(([k, n, ic]) => ({ label: n, icon: ic, on: on === k, run: () => backdrop(k) })), null, { label: "More looks", icon: "swatch-book", run: () => S.openLooks("back") }], "cols"); }
  sound() { soundPanel(this.sndB.offsetWidth ? this.sndB.getBoundingClientRect() : { right: this.barEl.getBoundingClientRect().right - 40 }); }
  options(e) {
    const at = e.currentTarget.getBoundingClientRect(), t = (l, k, n) => check(l, show(k), (v) => this.set({ [k]: v }), n);
    const p = h("div", { class: "pop glass", popover: "auto" }, h("h3", {}, "Show"), t("Cover", "cover"), t("Moving covers", "moving"), t("Title and artist", "titles"), t("Song details", "facts"), t("Lyrics", "lyrics"),
      h("h3", {}, "Cover"), segmented(show("shape"), [["square", "Square"], ["vinyl", "Vinyl"], ["round", "Round"]], (v) => this.set({ shape: v }), "Cover shape"), h("h3", {}, "Visualiser"), segmented(show("viz"), [["off", "Off"], ["bars", "Bars"], ["wave", "Wave"], ["ring", "Ring"]], (v) => this.set({ viz: v }), "Visualiser"),
      h("h3", {}, "Lyrics"), slider({ label: "Size", min: .6, max: 1.6, step: .05, def: 1, scale: 100, digits: 0, unit: "%", get: () => show("size"), set: (v) => this.set({ size: v }) }), t("Soften the other lines", "blur"), t("Look for missing lyrics", "auto", "Sends the title and artist to LRCLIB"), btn("More lyric styles", "palette", () => { p.hidePopover(); S.openLooks("words"); }, "sm"),
      field("Background", select(look("back", "smoke"), BACKDROPS.map(([k, n]) => [k, n]), (v) => backdrop(v))),
      h("h3", {}, "Playing"), t("Hide the controls when idle", "idle"),
      field("Stop playing", select(this.sleepSet || "off", [["off", "Never"], ["song", "After this song"], ["15", "In 15 minutes"], ["30", "In 30 minutes"], ["60", "In an hour"]], (v) => { this.sleepSet = v; this.sleepAt = v === "off" || v === "song" ? 0 : Date.now() + v * 60000; music.stopAfter = v === "song"; })));
    document.body.append(p); p.addEventListener("toggle", (x) => { if (x.newState === "closed") setTimeout(() => p.remove(), 200); }); p.showPopover();
    p.style.left = `${Math.max(8, Math.min(innerWidth - p.offsetWidth - 8, at.right - p.offsetWidth + 40))}px`; p.style.top = `${Math.max(8, at.top - p.offsetHeight - 14)}px`;
  }
  /** Before closing. */
  wrap() { return music.note(); }
  sleepNow() { this.sleepAt = 0; this.sleepSet = "off"; music.stopAfter = false; music.pause(); }

  // ---------------------------------------------------------------- the queue
  queue(on) { this.queueOn = on; this.el.classList.toggle("q", on); this.queueEl.inert = !on; this.quB.setAttribute("aria-pressed", on); this.wake(); if (on) this.drawQueue(); }
  drawQueue() {
    if (!this.queueOn) return;
    const q = music.queue, a = Math.max(0, music.at), b = Math.min(q.length, a + 250), left = q.slice(a + 1).map((i) => lib.songs.get(i)).filter(Boolean);
    this.qHead.textContent = left.length ? `${count(left.length, "song")}, ${long(sum(left))}` : "";
    const row = (k) => {
      const x = lib.songs.get(q[k]); if (!x) return null; const cur = k === music.at;
      const r = h("div", { class: "qr" + (cur ? " cur" : ""), "data-k": k, draggable: !cur, tabIndex: 0, ondblclick: () => music.jump(k), onkeydown: (e) => { if (e.target !== r) return; if (e.key === "Enter") music.jump(k); else if (e.key === "Delete") music.remove(k); else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { const j = k + (e.key === "ArrowUp" ? -1 : 1); if (j > music.at && j < q.length && k > music.at) { music.move(k, j); this.qList.querySelector(`[data-k="${j}"]`)?.focus(); } } else return; e.preventDefault(); e.stopPropagation(); },
        ondragstart: (e) => { this.drag = k; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", title(x)); requestAnimationFrame(() => r.classList.add("drag")); }, ondragend: () => { r.classList.remove("drag"); this.drag = null; this.qList.querySelectorAll(".over").forEach((o) => o.classList.remove("over", "low")); },
        ondragover: (e) => { if (this.drag == null || cur) return; e.preventDefault(); const c = r.getBoundingClientRect(); this.qList.querySelectorAll(".over").forEach((o) => o !== r && o.classList.remove("over", "low")); r.classList.add("over"); r.classList.toggle("low", e.clientY > c.top + c.height / 2); }, ondrop: (e) => { if (this.drag == null || cur) return; e.preventDefault(); e.stopPropagation(); const low = r.classList.contains("low"); let to = k + (low ? 1 : 0); if (this.drag < to) to--; const f = this.drag; this.drag = null; music.move(f, Math.max(music.at + 1, to)); } },
        h("button", { type: "button", class: "ca", "aria-label": `Play ${title(x)}`, tabIndex: -1, onclick: () => (cur ? music.toggle() : music.jump(k)) }, pic(x), icon("play")), h("div", { class: "a" }, h("b", {}, title(x)), h("span", { class: "dim" }, artist(x))), h("span", { class: "d dim" }, clock(x.l || 0, 0)), icb("Take out", "x", () => music.remove(k)));
      return r;
    };
    const out = []; for (let k = a; k < b; k++) out.push(row(k));
    if (!q.length) out.push(h("p", { class: "nil dim" }, "The queue is empty. Play something from your library.")); else if (b < q.length) out.push(h("p", { class: "nil dim small" }, `and ${(q.length - b).toLocaleString()} more`));
    const st = this.qList.scrollTop; this.qList.replaceChildren(...out.filter(Boolean)); this.qList.scrollTop = st;
  }
}
