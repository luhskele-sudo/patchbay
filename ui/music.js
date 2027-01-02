// The Player's engine: the library, the queue, two decks that can overlap, and how loud the music is right now.
import { PLAIN, Rack, limiter, shaped } from "./fx.js";
import { KEY, S, api, clamp, onNews, toast, url } from "./core.js";

export const lib = { songs: new Map(), folders: [], lists: [], busy: false, loaded: false, scan: null };
const hex = (t) => [...new TextEncoder().encode(t)].map((b) => b.toString(16).padStart(2, "0")).join("");
/** Where the sound or picture of something from an artist page comes from, without saving it. */
export const stream = (x, q = "sound") => `${url(`/stream/${hex(x.web)}`)}&q=${q}`;
export const art = (x, s = 160) => (x?.pic ? url(`/webart/${hex(x.pic)}`) : x?.cv ? `/art/${x.cv}?k=${encodeURIComponent(KEY)}&s=${s}` : null);
export const title = (x) => x?.t || x?.name || "Untitled";
export const artist = (x) => x?.a || x?.aa || "Unknown artist";

const ears = new Set();
export const onMusic = (f) => { ears.add(f); return () => ears.delete(f); };
const tell = (what) => ears.forEach((f) => f(what));

export async function loadLibrary() {
  const was = lib.songs, r = await api("library"), loose = [...lib.songs.values()].filter((x) => x.loose);
  lib.songs = new Map(r.songs.map((x) => [x.id, x])); for (const x of loose) if (!lib.songs.has(x.id)) lib.songs.set(x.id, x);
  Object.assign(lib, { folders: r.folders, skipped: r.skipped || 0, lists: Array.isArray(r.lists) ? r.lists : [], busy: r.busy, loaded: true });
  if (!r.busy) lib.scan = null;
  music.moved(was);
  tell("library");
}
let again;
onNews("library", (m) => {
  if (m.ready) { lib.scan = null; clearTimeout(again); again = setTimeout(() => loadLibrary().catch(() => {}), 120); } else { lib.scan = m; tell("scan"); }
});
// files that were renamed or moved have new ids; whatever pointed at the old ones follows
onNews("moved", ({ ids }) => {
  const to = (l) => l && [...new Set(l.map((i) => ids[i] || i))];
  for (const [a, b] of Object.entries(ids)) { const x = lib.songs.get(a); if (x) { lib.songs.delete(a); lib.songs.set(b, { ...x, id: b }); } }
  for (const p of lib.lists) p.songs = to(p.songs);
  music.queue = music.queue.map((i) => ids[i] || i); music.plain = to(music.plain) || null;
  if (ids[music.loadedId]) music.loadedId = ids[music.loadedId];
  music.decks?.forEach((d) => { if (ids[d.id]) d.id = ids[d.id]; });
  tell("library"); tell("queue"); music.keep();
});
let writing = Promise.resolve();
export const saveLists = () => { writing = writing.then(() => api("liblists", { lists: lib.lists })).catch(() => {}); tell("library"); };      // one after the other, or an older list could be written last
export async function like(x) { if (x.loose) return; x.k = !x.k; tell("like"); await api("liblike", { id: x.id, on: x.k }); }

/** Where a song starts and stops playing: the ends of its file, unless a quick edit says otherwise. `d` is the file's length, if that's known. */
export function span(x, d = x?.l || 0) {
  const a = Math.max(0, x?.ed?.s || 0), b = x?.ed?.e || 0, s = d && a > d - 1 ? 0 : a;        // the file may have been swapped for a shorter one
  return [s, b > s + .5 && (!d || b < d) ? b : d];
}
const file = (x) => (x.web ? stream(x) : `${url(`/song/${x.id}`)}&v=${x.mt || 0}x${x.sz || 0}`);
const loud = new Map();                             // how much each song is turned up or down for even volume
class Music {
  constructor() {
    this.queue = []; this.at = -1; this.plain = null; this.repeat = "off"; this.vol = .85; this.muted = false; this.fade = 0; this.counted = false; this.decks = null; this.deck = 0; this.fails = 0; this.beat = 0;
    this.sound = { ...PLAIN }; this.even = false; this.heard = 0;
  }
  get song() { return lib.songs.get(this.queue[this.at]) || null; }
  get el() { return this.decks?.[this.deck].el; }
  get playing() { return !!this.el && !this.el.paused && !this.el.ended && !this.el.error; }
  /** Is it still on its way? */
  get waiting() { return this.playing && !!this.song?.web && (this.el.readyState < 3 || !!this.held); }
  get t() { const d = this.decks?.[this.deck]; return d && this.loadedId === this.song?.id ? d.at ?? d.el.currentTime : this.within(this.resume); }
  get dur() { const d = this.el?.duration; return this.loadedId === this.song?.id && isFinite(d) && d > 0 ? d : this.song?.l || 0; }
  get from() { return span(this.song, this.dur)[0]; }
  get till() { return span(this.song, this.dur)[1]; }
  /** A moment in the song, or its start if that part is left out. */
  within(t) { const [a, b] = span(this.song, this.dur); return t > a && (!b || t < b - .05) ? t : a; }
  /** Put a deck at a moment, as soon as it knows its file. */
  cue(d, t) { if (d.el.readyState > 0) { d.at = null; if (Math.abs(d.el.currentTime - t) > .005) d.el.currentTime = t; } else d.at = t; }
  wire() {
    if (this.decks) return;
    const c = this.ctx = new AudioContext({ latencyHint: "playback" });
    this.master = new GainNode(c); this.ana = new AnalyserNode(c, { fftSize: 2048, smoothingTimeConstant: .78, minDecibels: -88, maxDecibels: -18 });
    this.rack = new Rack(c); this.rack.out.connect(this.ana); this.ana.connect(this.master).connect(c.destination);
    this.decks = [0, 1].map(() => {
      const el = new Audio(); el.preload = "auto"; el.preservesPitch = true;
      const gain = new GainNode(c); const level = new GainNode(c); c.createMediaElementSource(el).connect(level).connect(gain).connect(this.rack.in);
      const d = { el, gain, level, id: null, at: null };
      el.addEventListener("loadedmetadata", () => { if (d.at !== null) this.cue(d, d.at); });
      el.addEventListener("ended", () => { if (this.decks[this.deck] === d) this.ended(); });
      el.addEventListener("error", () => { if (this.decks[this.deck] === d && el.getAttribute("src")) this.broke(); else d.id = null; });
      for (const k of ["play", "pause", "seeked", "durationchange", "waiting", "playing", "loadstart", "canplay"]) el.addEventListener(k, () => { if (this.decks[this.deck] === d) this.state(); });
      return d;
    });
    this.volume(); this.tone();
    setInterval(() => this.watch(), 200);
  }
  // ---- how it sounds
  get speed() { return this.sound.on ? this.sound.speed : 1; }
  /** Change some of the sound settings. */
  shape(o) { this.sound = { ...this.sound, ...o }; this.tone(); this.keep(); tell("sound"); }
  get shaped() { return shaped(this.sound); }
  tone() {
    if (!this.decks) return;
    for (const { el } of this.decks) { el.defaultPlaybackRate = el.playbackRate = this.speed; el.preservesPitch = !this.sound.tape; }
    this.rack.set(this.sound).catch(() => {});
  }
  /** Even volume: bring every song to the level streaming services use, without letting quiet ones clip. */
  setEven(on) { this.even = on; this.keep(); this.decks?.forEach((d) => this.weigh(d, true)); tell("sound"); }
  weigh(d, glide) {
    const id = d.id, up = 10 ** ((lib.songs.get(id)?.ed?.g || 0) / 20); this.guard(d, up > 1);
    const to = (g) => { if (d.id !== id) return; g *= up; const t = this.ctx.currentTime; d.level.gain.cancelScheduledValues(t); if (glide) d.level.gain.setTargetAtTime(g, t, .25); else d.level.gain.setValueAtTime(g, t); };
    if (!this.even || !id || lib.songs.get(id)?.web) return to(1);
    const known = loud.get(id);
    if (known !== undefined) return to(known);
    to(.5);                                       // most songs are about this much louder than the target
    glide = true;
    api("libloud", { id }).then((r) => { const g = r.lufs == null ? 1 : 10 ** (Math.min(-14 - r.lufs, Math.max(0, -1 - (r.peak ?? 0))) / 20); loud.set(id, clamp(g, .05, 4)); if (this.even) to(loud.get(id)); }).catch(() => {});
  }
  /** A song turned up by hand goes through a limiter, so its loudest parts don't break up. */
  guard(d, on) {
    if (!!d.guarded === on) return;
    d.guarded = on; if (on && !d.cap) { d.cap = limiter(this.ctx); d.cap.out.connect(d.gain); }
    d.level.disconnect(); d.level.connect(on ? d.cap.in : d.gain);
  }
  /** A quick edit: where a song starts (s) and stops (e), in seconds, and how much louder it plays (g), in dB. Null takes it off. The file stays as it is. */
  async edit(x, ed) {
    const r = await api("libedit", { id: x.id, ...ed }); x = lib.songs.get(x.id) || x;
    if (r.ed) x.ed = r.ed; else delete x.ed;
    this.decks?.forEach((d) => d.id === x.id && this.weigh(d, true)); this.ready = null;
    if (this.song === x) { this.mend(); if (this.loadedId === x.id) { const d = this.decks[this.deck], t = this.within(this.t); if (t !== this.t) this.cue(d, t); } }
    tell("library"); tell("state");
  }
  /** Something to try an edit with, before it's kept. It sounds the way the Player would play it. */
  tryout(x) {
    this.wire(); const c = this.ctx, el = new Audio(); el.preload = "auto"; el.src = file(x);
    const g = new GainNode(c), cap = limiter(c), src = c.createMediaElementSource(el), base = this.even ? loud.get(x.id) ?? 1 : 1; src.connect(g); let on = null;
    const turn = (db) => { const up = db > 0; if (up !== on) { on = up; g.disconnect(); g.connect(up ? cap.in : this.rack.in); } g.gain.setTargetAtTime(base * 10 ** (db / 20), c.currentTime, .02); };
    cap.out.connect(this.rack.in); el.defaultPlaybackRate = el.playbackRate = this.speed; el.preservesPitch = !this.sound.tape;
    return { el, turn, play: async () => { if (c.state !== "running") await c.resume(); await el.play().catch(() => {}); }, end: () => { el.pause(); el.removeAttribute("src"); el.load(); src.disconnect(); g.disconnect(); cap.out.disconnect(); } };
  }
  volume() { if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : this.vol ** 2, this.ctx.currentTime, .02); }
  setVol(v) { this.vol = clamp(v, 0, 1); this.muted = false; this.volume(); this.keep(); tell("volume"); }
  mute() { this.muted = !this.muted; this.volume(); tell("volume"); }

  // ---- choosing what plays
  /** Play a list from one of its songs. */
  async start(ids, k = 0, shuffle = null) {
    ids = ids.filter((i) => lib.songs.has(i));
    if (!ids.length) return;
    const first = ids[clamp(k, 0, ids.length - 1)];
    this.queue = [...ids]; this.at = this.queue.indexOf(first); this.plain = null;
    if (shuffle ?? this.shuffled) this.mix(true, shuffle === true && k === 0);
    this.shuffled = shuffle ?? this.shuffled;
    this.resume = 0;
    tell("queue");
    await this.load(true);
  }
  mix(on, any) {                                  // shuffle what is left, keeping the present song where it is
    if (on) {
      this.plain = [...this.queue];
      const now = any ? this.queue[Math.floor(Math.random() * this.queue.length)] : this.queue[this.at], rest = this.queue.filter((x) => x !== now);
      for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
      this.queue = [now, ...rest]; this.at = 0;
    } else if (this.plain) { const now = this.queue[this.at], have = new Set(this.queue); this.queue = [...this.plain.filter((x) => have.has(x)), ...this.queue.filter((x) => !this.plain.includes(x))]; this.at = Math.max(0, this.queue.indexOf(now)); this.plain = null; }
  }
  toggleShuffle() { this.shuffled = !this.shuffled; this.mix(this.shuffled); this.ready = null; this.keep(); tell("queue"); }
  cycleRepeat() { this.repeat = { off: "all", all: "one", one: "off" }[this.repeat]; this.ready = null; this.keep(); tell("queue"); }
  add(ids, next) {
    ids = ids.filter((i) => lib.songs.has(i));
    if (!this.queue.length) return this.start(ids, 0, false);
    this.queue.splice(next ? this.at + 1 : this.queue.length, 0, ...ids); this.ready = null;
    this.keep(); tell("queue");
  }
  remove(k) {
    if (k === this.at) { if (this.queue.length === 1) return this.clear(); const was = this.playing; this.queue.splice(k, 1); if (this.at >= this.queue.length) this.at = 0; this.resume = 0; this.load(was); } else { this.queue.splice(k, 1); if (k < this.at) this.at--; }
    this.ready = null; this.keep(); tell("queue");
  }
  /** Take songs out wherever they are, such as when they leave the library. */
  drop(ids) {
    const s = new Set(ids), cur = this.queue[this.at], hit = s.has(cur), next = hit && this.queue.slice(this.at + 1).find((i) => !s.has(i));
    if (!this.queue.some((i) => s.has(i))) return;
    const was = this.playing, q = this.queue.filter((i) => !s.has(i)); this.plain = this.plain?.filter((i) => !s.has(i)) || null;
    if (!q.length) return this.clear();
    this.queue = q; this.at = Math.max(0, q.indexOf(hit ? next : cur)); this.ready = null;
    if (hit) { this.resume = 0; this.load(was); }
    this.keep(); tell("queue");
  }
  move(a, b) { const [x] = this.queue.splice(a, 1); this.queue.splice(b, 0, x); if (a === this.at) this.at = b; else if (a < this.at && b >= this.at) this.at--; else if (a > this.at && b <= this.at) this.at++; this.ready = null; this.keep(); tell("queue"); }
  clear() { this.pause(); this.queue = []; this.at = -1; this.plain = null; this.loadedId = null; this.decks?.forEach((d) => { d.el.removeAttribute("src"); d.id = null; }); this.keep(); tell("queue"); tell("song"); tell("state"); }
  nextAt(auto) {
    if (!this.queue.length) return -1;
    if (auto && this.repeat === "one") return this.at;
    return this.at + 1 < this.queue.length ? this.at + 1 : this.repeat === "all" || !auto ? 0 : -1;
  }
  async jump(k) { if (k < 0 || k >= this.queue.length) return; this.at = k; this.resume = 0; await this.load(true); }
  next() { tell("next"); return this.jump(this.nextAt(false)); }
  prev() { tell("prev"); return this.t - this.from > 4 || this.queue.length < 2 ? this.seek(0) : this.jump((this.at - 1 + this.queue.length) % this.queue.length); }

  /** Songs whose files were just rewritten, such as with a new cover, are opened again where they were: the sound no longer starts at the same place in the file. */
  moved(was) {
    this.decks?.forEach((d, i) => {
      const a = was.get(d.id), b = lib.songs.get(d.id), el = d.el;
      if (!a || !b || b.web || (a.mt === b.mt && a.sz === b.sz)) return;
      if (i !== this.deck || this.loadedId !== b.id) { if (el.paused) { d.id = null; this.ready = null; } return; }
      const t = el.currentTime, on = this.playing; d.id = null; this.put(d, b); this.cue(d, t);
      if (on) el.play().catch(() => {});
    });
  }
  // ---- playing it
  // the address changes with the file, or the window would mix what it kept of the old file with the new one
  put(d, x) { if (d.id === x.id && !d.el.error) return; d.id = x.id; d.at = null; d.el.src = file(x); d.el.load(); this.weigh(d); }
  async load(play) {
    const x = this.song;
    if (!x) return;
    this.wire(); this.note();
    const d = this.decks[this.deck], o = this.decks[1 - this.deck];
    o.el.pause(); clearTimeout(this.over); clearTimeout(this.cut); this.cut = 0;
    if (o.id === x.id && !o.el.error && d.id !== x.id) { d.el.pause(); this.deck = 1 - this.deck; } else this.put(d, x);
    const n = this.decks[this.deck];
    n.gain.gain.cancelScheduledValues(0); n.gain.gain.value = 1;
    this.loadedId = x.id; this.counted = false; this.ready = null;
    this.cue(n, this.within(this.resume));
    this.resume = 0;
    this.card(); this.keep(); tell("song");
    if (play) await this.play();
  }
  async play() {
    if (!this.song) return;
    if (this.loadedId !== this.song.id) return this.load(true);
    for (const p of [S.pages[S.tab]]) { p?.player?.pause?.(); p?.audio?.pause?.(); }
    if (this.ctx.state !== "running") await this.ctx.resume();
    await this.el.play().then(() => { this.fails = 0; }).catch(() => {});
    this.pump();
  }
  pause() { this.decks?.forEach((d) => d.el.pause()); this.note(); this.keep(); }
  /** Write down what was listened to, for the recap. A second or two of skipping through doesn't count. */
  note() {
    const s = Math.round(this.heard), id = this.heardOf, done = this.finished; this.heard = 0; this.finished = 0;
    if (id && (s >= 5 || done) && !lib.songs.get(id)?.loose) return api("libheard", { id, s, p: done || 0 }).catch(() => {});
  }
  toggle() { if (this.playing) this.pause(); else return this.play(); }
  seek(t) { const a = this.from; t = clamp(t, a, Math.max(a, this.till - .05)); this.mend(); if (this.loadedId !== this.song?.id) this.resume = t; else this.cue(this.decks[this.deck], t); tell("state"); }
  state() { this.rack?.run(this.playing); if ("mediaSession" in navigator) { navigator.mediaSession.playbackState = this.playing ? "playing" : "paused"; try { navigator.mediaSession.setPositionState({ duration: this.till || 0, position: Math.min(this.t, this.till || 0), playbackRate: this.speed }); } catch { /* not known yet */ } } tell("state"); }
  broke() {
    const x = this.song; this.decks[this.deck].id = null;
    if (x.web) return this.lost(x);
    toast(`${title(x)} couldn't be played, so it was skipped`, true);
    if (++this.fails > 3 || this.queue.length < 2) return this.state();
    this.jump(this.nextAt(false));
  }
  /** A stream that wouldn't play. One missing song is skipped, but without internet the rest would go the same way. */
  async lost(x) {
    const at = this.t; let why = "";
    try { await api("streamopen", { v: x.web }); } catch (e) { why = e.message; }
    if (this.song !== x) return;
    if (at > 1 && !why && this.again !== x.id) { this.again = x.id; this.resume = at; return this.load(true); }        // the connection dropped: pick it up where it was
    const all = /internet|sign-in|a break|yt-dlp|took too long/i.test(why) || !why;
    this.loadedId = null; this.resume = at; this.el.pause();
    if (all || ++this.fails > 3 || this.queue.length < 2) { toast(`${title(x)} couldn't be played. ${why || "The connection was cut off. Press play to try again"}`, true); tell("song"); return this.state(); }
    toast(`${title(x)} was skipped. ${why}`, true); this.resume = 0; this.jump(this.nextAt(false));
  }
  ended() { const k = this.stopAfter ? -1 : this.nextAt(true); if (this.stopAfter) { this.stopAfter = false; tell("slept"); this.at = Math.max(0, this.at); this.loadedId = null; this.keep(); tell("song"); tell("state"); return; } if (k < 0) { this.resume = 0; this.at = 0; this.loadedId = null; this.keep(); tell("song"); tell("state"); return; } this.at = k; if (this.repeat === "one") { this.counted = false; this.cue(this.decks[this.deck], this.from); this.el.play(); return; } this.load(true); }
  /** Stop at the end a quick edit set, with a fade too short to notice, so it doesn't click. */
  close(left) {
    const d = this.decks[this.deck], id = d.id, g = d.gain.gain, t = this.ctx.currentTime, wait = Math.max(.01, left);
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.setValueAtTime(g.value, t + Math.max(0, wait - .04)); g.linearRampToValueAtTime(0, t + wait);
    this.cut = setTimeout(() => {
      if (this.decks[this.deck] !== d || d.id !== id || !this.playing || this.till - this.t > .1) return this.mend();
      this.cut = 0; d.el.pause(); g.cancelScheduledValues(0); g.setValueAtTime(1, this.ctx.currentTime + .05); this.ended();
    }, wait * 1000);
  }
  mend() { if (!this.cut) return; clearTimeout(this.cut); this.cut = 0; const g = this.decks[this.deck].gain.gain; g.cancelScheduledValues(0); g.value = 1; }
  watch() {
    const at = performance.now(), gone = Math.min(2, (at - (this.last || at)) / 1000); this.last = at;
    if (!this.playing) return;
    if (this.heardOf !== this.loadedId) { this.note(); this.heardOf = this.loadedId; }
    this.heard += gone;
    const [from, till] = span(this.song, this.dur), left = (till - this.t) / this.speed, x = this.song;
    if (!this.counted && this.t - from > Math.min(240, (till - from) * .5)) { this.counted = true; this.again = null; this.finished = (this.finished || 0) + 1; x.p = (x.p || 0) + 1; x.lp = Date.now() / 1000; if (!x.loose) api("libplayed", { id: x.id }).catch(() => {}); }
    if (till < this.dur && left < .3 && !this.cut) this.close(left);
    if (this.stopAfter) return;
    const k = this.nextAt(true), n = lib.songs.get(this.queue[k]);
    if (!n || n.id === x.id) return;
    const o = this.decks[1 - this.deck];
    if (left < Math.max(n.web ? 50 : 12, this.fade + 8) && this.ready !== n.id) { this.ready = n.id; this.put(o, n); this.cue(o, span(n)[0]); }      // have the next one waiting, so there is no gap
    if (this.fade > 0 && left < this.fade && left > .25 && !this.cut && till - from > this.fade * 3 && o.id === n.id && o.el.readyState >= 3) {
      const d = this.decks[this.deck], at = this.ctx.currentTime, long = left, curve = (f) => Float32Array.from({ length: 32 }, (_, i) => f(i / 31));
      d.gain.gain.setValueCurveAtTime(curve((u) => Math.cos(u * Math.PI / 2)), at, long); o.gain.gain.setValueCurveAtTime(curve((u) => Math.sin(u * Math.PI / 2)), at, long);
      this.deck = 1 - this.deck; this.at = k; this.loadedId = n.id; this.counted = false; this.ready = null; this.cue(o, span(n)[0]); o.el.play().catch(() => {});
      this.over = setTimeout(() => { d.el.pause(); d.gain.gain.cancelScheduledValues(0); d.gain.gain.value = 1; }, long * 1000 + 60);
      this.card(); this.keep(); tell("song"); tell("state");
    }
  }
  /** Follows the bass while something is playing, for the background and the visualisers. */
  pump() {
    if (this.raf) return;
    const b = this.bins ??= new Uint8Array(this.ana.frequencyBinCount);
    const step = () => {
      this.raf = 0;
      if (!this.playing && this.beat < .004) { this.beat = 0; if (S.drop) S.drop.beat = 0; tell("quiet"); return; }
      this.ana.getByteFrequencyData(b);
      let s = 0; for (let i = 1; i < 8; i++) s += b[i];
      const v = this.playing ? (s / 7 / 255) ** 2.2 : 0;
      this.slow = (this.slow ?? v) * .985 + v * .015;
      const hit = clamp((v - this.slow * .82) * 2.6, 0, 1);
      this.beat += (hit - this.beat) * (hit > this.beat ? .32 : .07);
      if (S.drop) S.drop.beat = S.settings.ui?.look?.beat === false ? 0 : this.beat;
      tell("frame");
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }
  /** Windows' own media keys and pop-up. */
  card() {
    const x = this.song; if (!("mediaSession" in navigator) || !x) return;
    const m = navigator.mediaSession;
    m.metadata = new MediaMetadata({ title: title(x), artist: x.a || "", album: x.al || "", artwork: art(x) ? [{ src: new URL(art(x, 480), location).href, sizes: "480x480", type: "image/jpeg" }] : [] });
    if (this.keys) return;
    this.keys = true;
    for (const [k, f] of [["play", () => this.play()], ["pause", () => this.pause()], ["nexttrack", () => this.next()], ["previoustrack", () => this.prev()], ["seekto", (e) => this.seek(e.seekTime)]]) try { m.setActionHandler(k, f); } catch { /* older engine */ }
  }
  // ---- remembered between visits
  keep() {
    clearTimeout(this.tm);
    this.tm = setTimeout(() => {
      const cap = 10000, song = (i) => !lib.songs.get(i)?.loose, from = Math.max(0, Math.min(this.at - 100, this.queue.length - cap)), q = this.queue.slice(from, from + cap).filter(song), plain = this.shuffled && this.plain && this.plain.length <= cap ? this.plain.filter(song) : null;
      S.settings.ui = { ...S.settings.ui, music: { ...S.settings.ui?.music, queue: q, plain, id: this.song && !this.song.loose ? this.song.id : null, t: Math.round(this.t), vol: this.vol, repeat: this.repeat, shuffled: !!this.shuffled, fade: this.fade, sound: this.sound, even: this.even } };
      api("settings", { ui: S.settings.ui }).catch(() => {});
    }, 600);
  }
  recall() {
    const m = S.settings.ui?.music; if (!m) return;
    Object.assign(this, { vol: m.vol ?? this.vol, repeat: m.repeat || "off", shuffled: !!m.shuffled, fade: m.fade || 0, sound: { ...PLAIN, ...m.sound }, even: !!m.even }); tell("sound");
    const q = (m.queue || []).filter((i) => lib.songs.has(i));
    if (q.length && !this.queue.length) { this.queue = q; this.plain = m.plain?.filter((i) => lib.songs.has(i)) || null; this.at = Math.max(0, q.indexOf(m.id)); this.resume = m.id && q.includes(m.id) ? m.t || 0 : 0; }
    tell("queue"); tell("song"); tell("state"); tell("volume");
  }
}
export const music = new Music();
S.hush.push(() => music.playing && music.pause());
setInterval(() => { if (music.playing) music.keep(); }, 15000);
