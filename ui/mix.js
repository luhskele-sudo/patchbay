// The Studio's engine: plays a project live, and runs the very same parts to write it to a file.
import { api, clamp, url } from "./core.js";
import { hit } from "./drums.js";
import { PLAIN, Rack, active } from "./fx.js";

export const uid = () => Math.random().toString(36).slice(2, 9);
export const newProject = () => ({ name: "", rate: 48000, bpm: 120, beat: 0, snap: true, vol: 0, loop: null, tracks: [] });
export const newTrack = (name) => ({ id: uid(), name, vol: 0, pan: 0, mute: false, solo: false, fx: { ...PLAIN, eq: [...PLAIN.eq] }, clips: [] });
export const newClip = (o) => ({ id: uid(), kind: "audio", name: "", at: 0, in: 0, len: 0, gain: 0, fi: 0, fo: 0, speed: 1, tape: true, pitch: 0, reverse: false, ...o });
export const endOf = (P) => Math.max(0, ...P.tracks.flatMap((t) => t.clips.map((c) => c.at + c.len)));
export const stepLen = (P) => 15 / P.bpm;
export const heard = (P, t) => !t.mute && (t.solo || !P.tracks.some((x) => x.solo));
const PIECE = 5, db = (v) => 10 ** (v / 20);

// ---------------------------------------------------------------- sound that's ready to mix
const stems = new Map(), pieces = new Map();
let room = 70;                                           // pieces kept at hand, about 2 MB each
const nameOf = (P, c) => [c.file, P.rate, c.speed, c.speed !== 1 && c.tape, c.pitch, c.reverse].join("|");
/** The sound behind a clip, with its speed and pitch worked in. Asking twice gives the same promise. */
export function stemOf(P, c) {
  const n = nameOf(P, c);
  if (!stems.has(n)) {
    const p = (async () => {
      const r = await api("mixstem", { id: c.file, rate: P.rate, speed: c.speed, tape: c.tape, pitch: c.pitch, reverse: c.reverse });
      return { ...r, dur: r.frames / r.rate, peaks: new Uint8Array(await (await fetch(url(`/mixpeaks/${r.key}`))).arrayBuffer()) };
    })();
    stems.set(n, p);
    p.then((r) => { p.now = r; }, () => stems.delete(n));
  }
  return stems.get(n);
}
export const stemNow = (P, c) => stems.get(nameOf(P, c))?.now;
export async function raw(stem, from, frames) {
  const r = await fetch(`${url(`/mixpcm/${stem.key}`)}&a=${from}&n=${frames}`);
  if (!r.ok) throw new Error("Part of this project's sound couldn't be read. Open the project again");
  return new Float32Array(await r.arrayBuffer());
}
function piece(stem, i) {
  const n = `${stem.key}:${i}`;
  let p = pieces.get(n);
  if (p) pieces.delete(n);                               // used just now, so it goes to the back of the line
  else {
    const size = PIECE * stem.rate;
    p = raw(stem, i * size, size).then((f) => {
      const len = f.length / 2, L = new Float32Array(len), R = new Float32Array(len);
      for (let k = 0; k < len; k++) { L[k] = f[k * 2]; R[k] = f[k * 2 + 1]; }
      return [L, R];
    });
    p.catch(() => pieces.delete(n));
  }
  pieces.set(n, p);
  while (pieces.size > room) pieces.delete(pieces.keys().next().value);
  return p;
}

// ---------------------------------------------------------------- fades
const smooth = (x) => (1 - Math.cos(Math.PI * x)) / 2, even = (x) => Math.sin((Math.PI / 2) * x), TINY = .003;
/** A clip's fades as they'll sound: its own, a crossfade where it overlaps its neighbour, or a few milliseconds where a cut would click. */
export function fadesOf(P, t, c) {
  const end = c.at + c.len, o = { fi: Math.min(c.fi, c.len), fo: Math.min(c.fo, c.len), xi: false, xo: false };
  const stem = c.kind === "audio" && stemNow(P, c);
  let before = false, after = false;
  for (const x of t.clips) {
    if (x === c) continue;
    const e = x.at + x.len;
    if (x.at < c.at && e > c.at + 1e-6 && e < end) { const w = e - c.at; if (w > o.fi) { o.fi = w; o.xi = true; } }
    if (x.at > c.at && x.at < end - 1e-6 && e > end) { const w = end - x.at; if (w > o.fo) { o.fo = w; o.xo = true; } }
    if (x.kind === "audio" && x.file === c.file && x.speed === c.speed && x.pitch === c.pitch && x.reverse === c.reverse && x.gain === c.gain) {
      if (Math.abs(e - c.at) < 1e-4 && Math.abs(x.in + x.len - c.in) < 1e-4) before = true;
      if (Math.abs(x.at - end) < 1e-4 && Math.abs(c.in + c.len - x.in) < 1e-4) after = true;
    }
  }
  if (stem) {
    if (!o.fi && c.in > 1e-4 && !before) o.fi = Math.min(TINY, c.len / 2);
    if (!o.fo && c.in + c.len < stem.dur - 1e-4 && !after) o.fo = Math.min(TINY, c.len / 2);
  }
  return o;
}
export const gainAt = (f, c, x) => { // x is seconds into the clip
  let g = 1;
  if (f.fi && x < f.fi) g *= (f.xi ? even : smooth)(clamp(x / f.fi, 0, 1));
  if (f.fo && x > c.len - f.fo) g *= (f.xo ? even : smooth)(clamp((c.len - x) / f.fo, 0, 1));
  return g;
};

// ---------------------------------------------------------------- the desk everything runs through
class Desk {
  constructor(ctx, P) {
    this.c = ctx; this.P = P; this.chains = new Map(); this.playing = false;
    this.main = new GainNode(ctx); this.gate = new GainNode(ctx); this.gate.connect(this.main);
  }
  /** Bring every track's volume, side and effects up to date. */
  async tune(now) {
    const { P, c } = this, to = (a, v) => (now ? (a.value = v) : a.setTargetAtTime(v, c.currentTime, .015));
    for (const [id, x] of this.chains) if (!P.tracks.some((t) => t.id === id)) { x.pan.disconnect(); this.chains.delete(id); }
    await Promise.all(P.tracks.map((t) => {
      let x = this.chains.get(t.id);
      if (!x) {
        x = { rack: new Rack(c), vol: new GainNode(c), pan: new StereoPannerNode(c), ana: new AnalyserNode(c, { fftSize: 1024 }) };
        x.rack.out.connect(x.vol).connect(x.pan).connect(this.gate); x.pan.connect(x.ana);
        this.chains.set(t.id, x); x.vol.gain.value = heard(P, t) ? db(t.vol) : 0;
      }
      to(x.vol.gain, heard(P, t) ? db(t.vol) : 0); to(x.pan.pan, t.pan);
      x.rack.run(this.playing);
      return x.rack.set({ ...t.fx, eq: [...t.fx.eq] }, now);
    }));
    to(this.main.gain, db(P.vol));
  }
  lap(t0, from, to) { return { t0, from, to, clips: new Map(), dead: false, nodes: new Set() }; }
  play1(lap, buf, when, into) {
    const n = new AudioBufferSourceNode(this.c, { buffer: buf });
    n.connect(into); n.start(Math.max(0, when)); lap.nodes.add(n); n.over = when + buf.duration; n.onended = () => this.done(lap, n);
    return n;
  }
  done(lap, n) { if (lap.nodes.delete(n)) { n.onended = null; n.disconnect(); n.buffer = null; } }
  /** Line up everything from where this lap has got to until `until`, both in project time. */
  async feed(lap, until) {
    const { P } = this, R = P.rate, F = (s) => Math.round(s * R), wait = [];
    until = Math.min(until, lap.to);
    for (const t of P.tracks) {
      const chain = this.chains.get(t.id);
      if (!chain) continue;
      for (const c of t.clips) {
        if (c.at >= until || c.at + c.len <= lap.from) continue;
        let s = lap.clips.get(c.id);
        if (!s) { s = { out: this.voice(lap, t, c, chain.rack.in), next: null }; lap.clips.set(c.id, s); }
        if (c.kind === "beat") this.beats(lap, c, s, until); else wait.push(this.sound(lap, c, s, until, F));
      }
    }
    if (this.click && P.bpm) {
      const b = 60 / P.bpm;
      for (let k = Math.max(lap.clicked ?? -1e9, Math.ceil((lap.from - P.beat) / b - 1e-6)); P.beat + k * b < until; k++) { if (this.click.on) this.play1(lap, k % 4 ? this.click.lo : this.click.hi, lap.t0 + P.beat + k * b - lap.from, this.main); lap.clicked = k + 1; }
    }
    await Promise.all(wait);
  }
  /** The volume line of one clip. */
  voice(lap, t, c, into) {
    const f = fadesOf(this.P, t, c), a = new GainNode(this.c, { gain: db(c.gain) }), b = new GainNode(this.c), at = (x) => lap.t0 + x - lap.from, curve = (fn, from, len, w) => { const n = clamp(Math.ceil(len * 400), 2, 4000); return Float32Array.from({ length: n + 1 }, (_, i) => fn(clamp(from + (i / n) * w, 0, 1))); };
    a.connect(b).connect(into);
    const g = db(c.gain), s0 = Math.max(lap.from, c.at), up = f.xi ? even : smooth, down = f.xo ? even : smooth;
    if (f.fi && s0 < c.at + f.fi - 1e-4) { const p = (s0 - c.at) / f.fi, len = c.at + f.fi - s0; a.gain.value = g * up(p); a.gain.setValueCurveAtTime(curve((x) => g * up(x), p, len, 1 - p), at(s0), len); }
    if (f.fo) { const fs = Math.max(s0, c.at + c.len - f.fo), len = c.at + c.len - fs, p = len / f.fo; if (len > 1e-4) { b.gain.value = s0 >= fs ? down(p) : 1; b.gain.setValueCurveAtTime(curve(down, p, len, -p), at(fs), len); } }
    return a;
  }
  async sound(lap, c, s, until, F) {
    const stem = stemNow(this.P, c) || await stemOf(this.P, c), R = this.P.rate, size = PIECE * R;
    if (lap.dead) return;
    const from = F(lap.from), at = F(c.at), off = F(c.in), last = Math.min(off + F(c.len), stem.frames, off + F(lap.to) - at);
    s.next ??= Math.max(off, off + from - at);
    const jobs = [];
    while (s.next < last && at + s.next - off < F(until)) {
      const i = Math.floor(s.next / size), a = s.next, b = Math.min(last, (i + 1) * size);
      s.next = b;
      jobs.push(piece(stem, i).then((d) => {
        if (lap.dead) return;
        let x = a - i * size; const y = Math.min(b - i * size, d[0].length);
        let when = Math.round(lap.t0 * R) + at + a - off - from;
        if (!this.offline) { const late = Math.round((this.c.currentTime + .004) * R) - when; if (late > 0) { x += late; when += late; } }
        if (x >= y) return;
        const buf = new AudioBuffer({ numberOfChannels: 2, length: y - x, sampleRate: R });
        buf.copyToChannel(x || y < d[0].length ? d[0].subarray(x, y) : d[0], 0); buf.copyToChannel(x || y < d[1].length ? d[1].subarray(x, y) : d[1], 1);
        this.play1(lap, buf, when / R, s.out);
      }));
    }
    await Promise.all(jobs);
  }
  beats(lap, c, s, until) {
    const d = stepLen(this.P), zero = c.at - c.in, end = Math.min(until, c.at + c.len) - 1e-6;
    s.next ??= Math.ceil((Math.max(lap.from, c.at) - zero) / d - 1 - 1e-6);
    for (; zero + s.next * d < end; s.next++) {
      const k = ((s.next % c.steps) + c.steps) % c.steps, when = zero + (s.next + (s.next % 2 ? c.swing * .5 : 0)) * d;
      if (when < Math.max(lap.from, c.at) - 1e-6 || when > c.at + c.len) continue;
      for (const row in c.rows) {
        const v = c.rows[row][k]; if (!v) continue;
        const h = hit(c.kit, row, this.P.rate, row === "bass" ? c.notes?.[k] || 0 : 0), buf = new AudioBuffer({ numberOfChannels: 1, length: h.length, sampleRate: this.P.rate });
        buf.copyToChannel(h, 0);
        const g = new GainNode(this.c, { gain: v * db(c.vols?.[row] || 0) }); g.connect(s.out);
        const n = this.play1(lap, buf, lap.t0 + when - lap.from, g);
        if (row === "bass") { if (s.bass) try { s.bass.stop(lap.t0 + when - lap.from + .004); } catch { /* already over */ } s.bass = n; }      // a new 808 note ends the one before
      }
    }
  }
  kill(lap, t) { lap.dead = true; for (const n of lap.nodes) { try { n.stop(t); } catch { /* never started */ } } }
}

// ---------------------------------------------------------------- live
export class Live extends Desk {
  constructor(P) {
    super(new AudioContext({ sampleRate: P.rate, latencyHint: "interactive" }), P);
    this.main.connect(this.c.destination);
    this.ana = new AnalyserNode(this.c, { fftSize: 2048 }); this.main.connect(this.ana);
    this.laps = []; this.at = 0; this.turn = 0; this.busy = false;
    const blip = (hz) => { const n = Math.round(P.rate * .04), b = new AudioBuffer({ numberOfChannels: 1, length: n, sampleRate: P.rate }), d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = .4 * Math.sin((2 * Math.PI * hz * i) / P.rate) * Math.exp(-i / (P.rate * .008)); return b; };
    this.click = { on: false, hi: blip(1800), lo: blip(1200) };
    this.c.suspend();
  }
  place(t) { for (let i = this.laps.length - 1; i >= 0; i--) { const l = this.laps[i]; if (t >= l.t0 || !i) return clamp(l.from + t - l.t0, l.from, l.to); } return this.at; }
  get t() { return this.playing && this.laps.length ? this.place(this.c.currentTime) : this.at; }
  limit(from) { const L = this.P.loop; return L?.on && from < L.b - .01 ? L.b : Infinity; }
  /** Start at a time, or without one: carry on from here with whatever has changed. */
  async play(want) {
    const turn = ++this.turn, fresh = !this.playing || want != null, from = want ?? this.t;
    this.busy = true;
    try {
      if (this.c.state !== "running") await this.c.resume();
      if (this.turn !== turn) return;
      const keep = this.playing && !fresh;
      this.playing = true; if (!keep) { this.at = from; clearInterval(this.tm); this.cut(); this.laps = []; }    // the playhead waits at the new spot, not the old one
      await this.tune(!keep);
      const quiet = this.lap(0, from, this.limit(from));                    // get the first seconds ready before anything starts
      await Promise.all(this.P.tracks.flatMap((t) => t.clips.filter((c) => c.kind === "audio" && c.at < from + 2 && c.at + c.len > from).map(async (c) => { const s = await stemOf(this.P, c), i = Math.max(0, Math.floor((c.in + Math.max(0, from - c.at)) / PIECE)); await piece(s, i); if ((i + 1) * PIECE < s.dur) await piece(s, i + 1); })));
      if (this.turn !== turn || quiet.dead) return;
      const t0 = Math.ceil((this.c.currentTime + .07) * this.P.rate) / this.P.rate, start = keep && this.laps.length ? this.place(t0) : from;
      for (const l of this.laps) this.kill(l, t0);
      const g = this.gate.gain; g.cancelScheduledValues(0); g.setValueAtTime(1, this.c.currentTime);
      const l = this.lap(t0, start, this.limit(start));
      this.laps = [l];
      clearInterval(this.tm); this.tm = setInterval(() => this.pump(), 150);
      this.pump();
    } catch (e) { if (this.turn === turn) this.pause(); throw e; } finally { if (this.turn === turn) this.busy = false; }
  }
  pump() {
    const now = this.c.currentTime, far = now + 3.5;
    while (this.laps.length > 1 && now >= this.laps[1].t0 + .1) this.laps.shift().dead = true;
    let l = this.laps.at(-1);
    for (let k = 0; k < 40; k++) {
      this.feed(l, l.from + far - l.t0).catch(() => {});
      const over = l.t0 + l.to - l.from, L = this.P.loop;
      if (!(over < far) || !L?.on || L.b - L.a < .02) break;
      l = this.lap(over, L.a, L.b); this.laps.push(l);
    }
    if (l.to === Infinity && this.t > endOf(this.P) + .05) { this.pause(); this.at = endOf(this.P); this.onend?.(); }
  }
  /** Something in the arrangement changed. */
  again() { if (this.playing) return this.play(); this.tune().catch(() => {}); }
  cut() { const g = this.gate.gain, t = this.c.currentTime; g.cancelScheduledValues(0); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + .015); for (const l of this.laps) this.kill(l, t + .02); }
  pause() {
    if (!this.playing) return;
    this.turn++; this.at = this.t; this.playing = false; this.busy = false; clearInterval(this.tm);
    this.cut(); this.laps = [];
    for (const x of this.chains.values()) x.rack.run(false);
    clearTimeout(this.rest); this.rest = setTimeout(() => { if (!this.playing) this.c.suspend(); }, 7000);        // an echo may still be ringing
  }
  seek(t) { t = Math.max(0, t); if (this.playing) return this.play(t); this.at = t; }
  level(ana) { const b = (this.buf ??= new Float32Array(1024)); ana.getFloatTimeDomainData(b); let m = 0; for (const v of b) { const a = Math.abs(v); if (a > m) m = a; } return m; }
  close() { this.pause(); clearTimeout(this.rest); this.c.close(); }
}

// ---------------------------------------------------------------- to a file
export const ring = (P) => (P.tracks.some((t) => { const a = active(t.fx); return a.includes("room") || a.includes("echo"); }) ? 8 : P.tracks.some((t) => t.clips.some((c) => c.kind === "beat")) ? 2 : 0);
/** Make the mix from a to b and pass it to `sink` a second at a time. Gives back how loud its loudest moment is. */
export async function render(P, a, b, o) {
  if (b - a > 9000) throw new Error("A mix can be up to two and a half hours long");
  // with no echo, effect or drum hit that rings on, a long mix can be made a minute at a time, which needs far less memory
  const plain = P.tracks.every((t) => !heard(P, t) || (!active(t.fx).length && t.clips.every((c) => c.kind === "audio"))), PART = 60;
  if (!plain && b - a > 3600) throw new Error("With effects or beats, a mix can be up to an hour long. Take them off, or save it in two parts");
  if (!plain || b - a <= PART * 1.5) return part(P, a, b, o);
  const R = P.rate, F0 = Math.round(a * R), F1 = Math.round(b * R); let peak = 0;
  for (let f = F0; f < F1;) {
    const to = F1 - f < PART * 1.5 * R ? F1 : f + PART * R, lo = (f - F0) / (F1 - F0), w = (to - f) / (F1 - F0);
    peak = Math.max(peak, await part(P, f / R, to / R, { ...o, on: (p) => o.on?.(lo + p * w) }));
    f = to;
  }
  return peak;
}
async function part(P, a, b, { sink, on, stop }) {
  const R = P.rate, frames = Math.round((b - a) * R) + (ring(P) * R | 0), HOP = 4;
  await Promise.all(P.tracks.filter((t) => heard(P, t)).flatMap((t) => t.clips.filter((c) => c.kind === "audio").map((c) => stemOf(P, c))));
  const c = new OfflineAudioContext({ numberOfChannels: 1, length: frames, sampleRate: R }), desk = new Desk(c, { ...P, tracks: P.tracks.filter((t) => heard(P, t)).map((t) => ({ ...t, solo: false })) });
  desk.offline = true; desk.playing = true;
  await c.audioWorklet.addModule("/ui/tap.js");
  const tap = new AudioWorkletNode(c, "tap", { processorOptions: { frames }, channelCount: 2, channelCountMode: "explicit", outputChannelCount: [1] });
  desk.main.connect(tap).connect(c.destination);
  let sent = Promise.resolve(), peak = 0, fail = null, dead = false, over;
  const ended = new Promise((ok) => { over = ok; });
  tap.port.onmessage = ({ data }) => { if (dead) return; if (data.b) sent = sent.then(() => sink(data.b)); else { peak = data.peak; over(); } sent.catch((e) => { fail ??= e; }); };
  await desk.tune(true);
  const lap = desk.lap(0, a, b);
  await desk.feed(lap, a + HOP * 2);
  room = 24;
  let bail; const gone = new Promise((_, no) => { bail = no; });
  for (let t = HOP; t < frames / R; t += HOP) c.suspend(t).then(async () => {
    try {
      if (stop?.()) throw new Error("stopped");
      for (const n of [...lap.nodes]) if (n.over < t - .1) desk.done(lap, n);
      on?.(t / (frames / R));
      await desk.feed(lap, a + t + HOP * 2); await sent;
      if (fail) throw fail;
      c.resume();
    } catch (e) { bail(e); }
  });
  try {
    await Promise.race([c.startRendering(), gone]);
    await Promise.race([ended, new Promise((_, no) => setTimeout(() => no(new Error("The mix didn't finish. Try again")), 20000))]);
  } catch (e) { dead = true; await sent.catch(() => {}); throw e; } finally { room = 70; }
  await sent; if (fail) throw fail;
  return peak;
}

// ---------------------------------------------------------------- finding the beat
/** Works out a song's tempo, and where its first beat falls. */
export async function tempo(stem) {
  const R = stem.rate, secs = Math.min(70, stem.dur), from = Math.max(0, Math.min(stem.dur - secs, stem.dur * .2)), f = await raw(stem, Math.floor(from * R), Math.floor(secs * R)), HZ = 200, hop = R / HZ, n = Math.floor(f.length / 2 / hop);
  if (n < HZ * 4) return null;
  const on = new Float32Array(n); let lp = 0, l0 = -9, h0 = -9; const k = 1 - Math.exp((-2 * Math.PI * 160) / R);
  for (let i = 0; i < n; i++) {
    let lo = 1e-7, hi = 1e-7;
    for (let j = Math.floor(i * hop); j < Math.floor((i + 1) * hop); j++) { const x = (f[j * 2] + f[j * 2 + 1]) / 2; lp += (x - lp) * k; lo += lp * lp; hi += (x - lp) ** 2; }
    const l = Math.log10(lo / hop + 1e-6), h = Math.log10(hi / hop + 1e-6);
    on[i] = Math.max(0, l - l0) * 1.4 + Math.max(0, h - h0); l0 = l0 * .5 + l * .5; h0 = h0 * .5 + h * .5;
  }
  let mean = 0; for (const x of on) mean += x / n; for (let i = 0; i < n; i++) on[i] -= mean;
  const read = (x) => { const i = Math.floor(x); return i + 1 < n ? on[i] + (on[i + 1] - on[i]) * (x - i) : 0; };
  const max = Math.min(n - 1, HZ * 24), ac = new Float32Array(max + 2); for (let L = 1; L <= max; L++) { let s = 0; for (let i = 0; i + L < n; i++) s += on[i] * on[i + L]; ac[L] = s / (n - L); }
  const look = (x) => { const i = Math.floor(x); return i < max ? ac[i] + (ac[i + 1] - ac[i]) * (x - i) : 0; };
  const score = (bpm, m) => { const L = (60 / bpm) * HZ; let s = 0, w = 0; for (let j = 1; j <= m && j * L < max; j++) { s += look(j * L) * (j % 4 ? 1 : 1.6); w += j % 4 ? 1 : 1.6; } return (s / w) * Math.exp(-.5 * (Math.log2(bpm / 125) / .75) ** 2); };
  let best = 0, bpm = 0; for (let b = 68; b <= 185; b += .25) { const s = score(b, 12); if (s > best) { best = s; bpm = b; } }
  if (!bpm || best < ac.reduce((a, x) => Math.max(a, x), 0) * .06) return null;
  let top = -1, fine = bpm; for (let b = bpm - .6; b <= bpm + .6; b += .02) { const s = score(b, 48); if (s > top) { top = s; fine = b; } }
  if (Math.abs(fine - Math.round(fine)) < .09) fine = Math.round(fine); else fine = Math.round(fine * 100) / 100;
  const L = (60 / fine) * HZ; let ph = 0, hs = -1e9; for (let p = 0; p < L; p++) { let s = 0; for (let x = p; x < n; x += L) s += Math.max(read(x), read(x + 1)); if (s > hs) { hs = s; ph = p; } }
  return { bpm: fine, first: (from + ph / HZ) % (60 / fine) };
}
