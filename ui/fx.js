// Sound effects as one chain of parts. The Player hears it live, and the same chain can work through a file.
// Only the parts in use are connected, so with everything off the sound passes through untouched.

export const BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const PLAIN = {
  on: true, eq: Array(10).fill(0),
  speed: 1, tape: true, pitch: 0,
  reverb: 0, size: .5, echo: 0, gap: .36, muffle: 0, thin: 0, warm: 0, wobble: 0, crackle: 0, orbit: 0, spin: 10, width: 1, vocals: 0,
  night: 0, balance: 0,
};
const rnd = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** The sound of a room: from a small one (0) to a cathedral (1). */
function room(c, size) {
  const long = .5 + 5.5 * size ** 1.6, wait = .004 + .03 * size, n = Math.ceil((long + wait) * c.sampleRate), b = c.createBuffer(2, n, c.sampleRate), r = rnd(7);
  let all = 0;
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch), from = Math.floor(wait * c.sampleRate); let y = 0;
    for (let i = from; i < n; i++) {
      const t = (i - from) / (n - from), k = .75 - .6 * t;               // high notes die away first
      y += ((r() * 2 - 1) - y) * k; d[i] = y * Math.exp(-6.9 * t) * Math.min(1, (i - from) / (.006 * c.sampleRate)); all += d[i] ** 2;
    }
  }
  const g = 1 / Math.sqrt(all / 2);
  for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < n; i++) d[i] *= g; }
  return b;
}
function dust(c) {
  const n = c.sampleRate * 7, b = c.createBuffer(2, n, c.sampleRate), r = rnd(21), L = b.getChannelData(0), R = b.getChannelData(1);
  let y = 0;
  for (let i = 0; i < n; i++) { y += ((r() * 2 - 1) - y) * .25; L[i] = y * .006; R[i] = y * .006; }
  for (let k = 0; k < 150; k++) {
    const at = Math.floor(r() * (n - 400)), loud = .03 + .3 * r() ** 5, side = r(), len = 12 + r() * 60;
    for (let i = 0; i < 300; i++) { const v = (r() * 2 - 1) * loud * Math.exp(-i / len); L[at + i] += v * (.5 + side / 2); R[at + i] += v * (1 - side / 2); }
  }
  return b;
}
const loaded = new WeakMap();
const shifter = (c) => { if (!loaded.has(c)) loaded.set(c, c.audioWorklet.addModule("/ui/pitch.js")); return loaded.get(c); };

/** Which parts these settings need, in the order the sound goes through them. */
const USES = {
  eq: (p) => p.eq.some(Boolean), pitch: (p) => Math.abs(p.pitch) > .01, image: (p) => p.width !== 1 || p.vocals > 0, tone: (p) => p.muffle > 0 || p.thin > 0, tape: (p) => p.warm > 0,
  wobble: (p) => p.wobble > 0, echo: (p) => p.echo > 0, room: (p) => p.reverb > 0, orbit: (p) => p.orbit > 0, dust: (p) => p.crackle > 0, night: (p) => p.night > 0, side: (p) => p.balance !== 0,
};
export const active = (p) => (p?.on === false ? [] : Object.keys(USES).filter((k) => USES[k](p)));
export const shaped = (p) => p?.on !== false && (active(p).length > 0 || p.speed !== 1);

/** Keeps added loudness from breaking up. The part Chromium adds back on top is taken off again. */
export function limiter(c) { const d = new DynamicsCompressorNode(c, { threshold: -2, knee: 2, ratio: 20, attack: .002, release: .12 }), g = new GainNode(c, { gain: .89 }); d.connect(g); return { in: d, out: g, set: () => {} }; }

export class Rack {
  constructor(c) {
    this.c = c; this.in = new GainNode(c); this.out = new GainNode(c); this.made = {}; this.sig = null; this.running = false;
    this.in.connect(this.out);
  }
  /** Take on new settings. Moving a slider glides; switching a part on or off dips the sound for an instant, so it doesn't click. */
  async set(p, now) {
    this.p = p;
    const list = active(p), sig = list.join();
    if (list.includes("pitch")) await shifter(this.c);
    if (this.p !== p) return;
    if (sig === this.sig) return this.tune(list);
    this.sig = sig; clearTimeout(this.tm);
    if (now || !this.running) return this.wire(list);
    const g = this.out.gain, t = this.c.currentTime;
    g.cancelScheduledValues(t); g.setTargetAtTime(0, t, .006);
    this.tm = setTimeout(() => { this.wire(list); const u = this.c.currentTime; g.cancelScheduledValues(u); g.setTargetAtTime(1, u, .012); }, 32);
  }
  wire(list) {
    this.in.disconnect(); for (const m of Object.values(this.made)) m.out.disconnect();
    let n = this.in;
    for (const k of list) { const m = this.made[k] ??= this[`_${k}`](); n.connect(m.in); n = m.out; }
    if (list.length) { const m = this.made.cap ??= this._cap(); n.connect(m.in); n = m.out; }
    n.connect(this.out);
    this.tune(list, true);
  }
  tune(list, now) {
    const t = this.c.currentTime, to = (a, v) => (now ? a.setValueAtTime(v, t) : a.setTargetAtTime(v, t, .025));
    for (const k of list) this.made[k].set(this.p, to);
  }
  /** Record crackle should stop when the song does. */
  run(on) { this.running = on; if (this.made.dust) this.made.dust.set(this.p, (a, v) => a.setTargetAtTime(v, this.c.currentTime, .03)); }

  // ---- the parts
  _eq() {
    const c = this.c, pre = new GainNode(c), bands = BANDS.map((f) => new BiquadFilterNode(c, { type: "peaking", frequency: Math.min(f, c.sampleRate / 2 - 1), Q: 1.41 }));
    let n = pre; for (const b of bands) n = n.connect(b);
    return { in: pre, out: n, set: (p, to) => { bands.forEach((b, i) => to(b.gain, p.eq[i])); to(pre.gain, 10 ** (-Math.max(0, ...p.eq) * .4 / 20)); } };       // some of the boost comes off again, so loud songs have room
  }
  _pitch() { const n = new AudioWorkletNode(this.c, "pitch", { outputChannelCount: [2] }), r = n.parameters.get("ratio"); return { in: n, out: n, set: (p) => r.setValueAtTime(2 ** (p.pitch / 12), this.c.currentTime) }; }
  // middle and sides apart: how wide it is, and how much of what sits in the middle (usually the voice) stays
  _image() {
    const c = this.c, g = (gain) => new GainNode(c, { gain }), start = new GainNode(c, { channelCount: 2, channelCountMode: "explicit" }), split = new ChannelSplitterNode(c, { numberOfOutputs: 2 }), join = new ChannelMergerNode(c, { numberOfInputs: 2 });
    const mid = g(.5), side = g(.5), flip = g(-1), w = g(1), neg = g(-1), keep = g(1), low = new BiquadFilterNode(c, { type: "lowpass", frequency: 170 }), under = g(0);
    start.connect(split); split.connect(mid, 0); split.connect(mid, 1); split.connect(side, 0); split.connect(flip, 1); flip.connect(side);
    side.connect(w); w.connect(join, 0, 0); w.connect(neg); neg.connect(join, 0, 1);
    for (const m of [mid.connect(keep), mid.connect(low).connect(under)]) { m.connect(join, 0, 0); m.connect(join, 0, 1); }
    return { in: start, out: join, set: (p, to) => { to(w.gain, p.width); to(keep.gain, 1 - p.vocals); to(under.gain, p.vocals); } };
  }
  _tone() {
    const c = this.c, f = (type) => new BiquadFilterNode(c, { type, Q: .6 }), a = f("highpass"), b = f("highpass"), d = f("lowpass"), e = f("lowpass"), top = c.sampleRate / 2 - 1;
    a.connect(b).connect(d).connect(e);
    return { in: a, out: e, set: (p, to) => { for (const x of [a, b]) to(x.frequency, 10 * 90 ** p.thin); for (const x of [d, e]) to(x.frequency, Math.min(top, 21000 * (260 / 21000) ** p.muffle)); } };
  }
  _tape() {
    const s = new WaveShaperNode(this.c, { oversample: "2x" }), g = new GainNode(this.c); let was;
    s.connect(g);
    return { in: s, out: g, set: (p, to) => { const k = 1 + 5 * p.warm; if (k !== was) { was = k; s.curve = Float32Array.from({ length: 2049 }, (_, i) => Math.tanh(k * (i / 1024 - 1)) / Math.tanh(k)); } to(g.gain, 1 / (1 + p.warm * 1.9)); } };
  }
  _wobble() {
    const c = this.c, d = new DelayNode(c, { maxDelayTime: .1, delayTime: .012 }), a = new GainNode(c), b = new GainNode(c), o = new OscillatorNode(c, { frequency: .55 }), q = new OscillatorNode(c, { frequency: 5.3 });
    o.connect(a).connect(d.delayTime); q.connect(b).connect(d.delayTime); o.start(); q.start();
    return { in: d, out: d, set: (p, to) => { to(a.gain, .0036 * p.wobble); to(b.gain, .00016 * p.wobble); } };
  }
  _echo() {
    const c = this.c, a = new GainNode(c), out = new GainNode(c), d = new DelayNode(c, { maxDelayTime: 2 }), back = new GainNode(c), soft = new BiquadFilterNode(c, { type: "lowpass", frequency: 4200, Q: .5 }), wet = new GainNode(c);
    a.connect(out); a.connect(d); d.connect(soft).connect(back).connect(d); soft.connect(wet).connect(out);
    return { in: a, out, set: (p, to) => { to(d.delayTime, p.gap); to(back.gain, .25 + .45 * p.echo); to(wet.gain, .85 * p.echo); } };
  }
  _room() {
    const c = this.c, a = new GainNode(c), out = new GainNode(c), dry = new GainNode(c), wet = new GainNode(c); let v, was;
    a.connect(dry).connect(out); wet.connect(out);
    return { in: a, out, set: (p, to) => {
      const s = Math.round(p.size * 20) / 20;
      if (s !== was) { was = s; const n = new ConvolverNode(c, { disableNormalization: true, buffer: room(c, s) }); a.connect(n).connect(wet); if (v) { const o = v; a.disconnect(o); o.disconnect(); } v = n; }
      to(dry.gain, 1 - .45 * p.reverb); to(wet.gain, 1.1 * p.reverb);
    } };
  }
  _orbit() {
    const c = this.c, a = new GainNode(c), out = new GainNode(c), dry = new GainNode(c), wet = new GainNode(c), pan = new PannerNode(c, { panningModel: "HRTF", distanceModel: "linear", rolloffFactor: 0 });
    const x = new OscillatorNode(c), z = new OscillatorNode(c, { periodicWave: c.createPeriodicWave([0, 1], [0, 0], { disableNormalization: true }) });
    x.connect(pan.positionX); z.connect(pan.positionZ); const t = c.currentTime + .01; x.start(t); z.start(t);
    a.connect(dry).connect(out); a.connect(pan).connect(wet).connect(out);
    return { in: a, out, set: (p, to) => { for (const o of [x, z]) o.frequency.setValueAtTime(1 / p.spin, c.currentTime); to(dry.gain, 1 - p.orbit); to(wet.gain, 1.35 * p.orbit); } };
  }
  _dust() {
    const c = this.c, a = new GainNode(c), g = new GainNode(c, { gain: 0 }), s = new AudioBufferSourceNode(c, { buffer: dust(c), loop: true });
    s.connect(g).connect(a); s.start();
    return { in: a, out: a, set: (p, to) => to(g.gain, this.running ? .9 * p.crackle : 0) };
  }
  _night() { const d = new DynamicsCompressorNode(this.c, { knee: 14, attack: .008, release: .28 }), g = new GainNode(this.c); d.connect(g); return { in: d, out: g, set: (p, to) => { to(g.gain, 10 ** (.35 * p.night)); to(d.threshold, -10 - 32 * p.night); to(d.ratio, 2 + 5 * p.night); } }; }
  _side() { const s = new StereoPannerNode(this.c); return { in: s, out: s, set: (p, to) => to(s.pan, p.balance) }; }
  _cap() { return limiter(this.c); }
}

// ---------------------------------------------------------------- ready-made sounds
const fx = (o) => ({ ...PLAIN, ...o });
export const EFFECTS = [
  ["Slowed + reverb", "snail", fx({ speed: .85, reverb: .36, size: .6 })],
  ["Sped up", "rabbit", fx({ speed: 1.22 })],
  ["8D", "orbit", fx({ orbit: .9, spin: 9, reverb: .16, size: .4 })],
  ["Lo-fi", "cassette-tape", fx({ speed: .95, muffle: .34, warm: .45, wobble: .45, crackle: .4 })],
  ["Underwater", "fish", fx({ muffle: .72, wobble: .4, reverb: .28, size: .35 })],
  ["Next room", "door-closed", fx({ muffle: .58, reverb: .2, size: .25, width: .3 })],
  ["Phone call", "phone", fx({ thin: .74, muffle: .4, warm: .55, width: 0 })],
  ["Concert", "church", fx({ reverb: .42, size: .8, width: 1.25 })],
  ["Old record", "disc-3", fx({ crackle: .7, warm: .3, wobble: .22, thin: .35, muffle: .2 })],
  ["Dream", "cloud-moon", fx({ echo: .34, gap: .42, reverb: .38, size: .7, muffle: .16 })],
  ["No vocals", "mic-vocal", fx({ vocals: 1 })],
  ["Distorted", "zap", fx({ warm: 1, thin: .2 })],
];
export const CURVES = {
  Flat: Array(10).fill(0), "Bass boost": [6, 6.5, 5, 2.5, 0, 0, 0, 0, 0, 0], "Deep bass": [9, 7, 3, 0, -1, 0, 0, 0, 0, 0], "Less bass": [-9, -7, -4, -2, 0, 0, 0, 0, 0, 0], "Treble boost": [0, 0, 0, 0, 0, 0, 1.5, 3.5, 5, 6],
  "Voice forward": [-4, -3, -2, 0, 1.5, 3, 4, 3, 1, 0], Rap: [6, 5, 2, 0, -1, 1, 2, 2, 2.5, 2], Electronic: [5.5, 4.5, 1, 0, -2, 1, 0, 2, 4, 5], Warm: [1, 2, 3, 2.5, 1, 0, -1, -2, -2.5, -3], "Loud and bright": [5, 4, 1.5, -1, -2, -1, 1.5, 3.5, 4.5, 5],
  "Small speakers": [-6, 0, 5, 4, 1, 0, 1, 2, 2, 1], "Easy on the ears": [0, 0, 0, 0, 0, 0, -2, -3.5, -3, -2],
};
