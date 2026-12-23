// Plays the selection with every sound setting applied live.
import { S, clamp, url } from "./core.js";

export const BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const Q = 1.41;
let ctx, room, ready;

export function audioCtx() {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: "interactive" });
    ready = Promise.all([
      ctx.audioWorklet.addModule("/ui/pitch.js"),
      fetch(url("/room")).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((b) => { room = b; }),
    ]);
  }
  return ctx;
}
export const fadeShape = { linear: (x) => x, smooth: (x) => (1 - Math.cos(Math.PI * x)) / 2, slow: (x) => x * x };

export class Player {
  constructor(el, D, getP) {
    this.el = el; this.D = D; this.p = getP; this.loop = true; this.wired = false; this.ontick = null;
    el.addEventListener("ended", () => this._end());
    this.timer = setInterval(() => this._guard(), 25);
  }
  get t() { return this.el.currentTime; }
  get playing() { return !this.el.paused; }
  get range() { const p = this.p(); return p.mode === "cut" ? [0, this.D] : [p.start, p.end]; }
  get outDur() { const p = this.p(), l = p.end - p.start; return (p.mode === "cut" ? this.D - l : l) / p.speed; }
  toOut(t) { // source time to time in the finished file
    const p = this.p();
    if (p.mode === "cut") return (t < p.start ? t : Math.max(p.start, t - (p.end - p.start))) / p.speed;
    return (t - p.start) / p.speed;
  }
  async wire() {
    if (this.wired) return;
    this.wired = true;
    const c = audioCtx();
    await ready;
    const src = c.createMediaElementSource(this.el);
    this.pitch = new AudioWorkletNode(c, "pitch", { outputChannelCount: [2] });
    this.mono = new GainNode(c);
    this.bands = BANDS.map((f) => new BiquadFilterNode(c, { type: "peaking", frequency: Math.min(f, c.sampleRate / 2 - 1), Q }));
    this.pre = new GainNode(c);
    const conv = new ConvolverNode(c, { disableNormalization: true, buffer: room });
    this.wet = new GainNode(c, { gain: 0 });
    this.level = new GainNode(c);
    this.fade = new GainNode(c);
    let n = src;
    for (const x of [this.pitch, this.mono, ...this.bands, this.pre]) n = n.connect(x);
    this.pre.connect(this.level);
    this.pre.connect(conv).connect(this.wet).connect(this.level);
    this.level.connect(this.fade).connect(c.destination);
    this.apply();
  }
  apply() {
    const p = this.p(), el = this.el;
    const rate = clamp(p.speed, .0625, 16);
    if (el.playbackRate !== rate) el.playbackRate = rate;
    el.preservesPitch = !p.vinyl;
    el.muted = !!p.mute;
    if (!this.pitch) return;
    const at = ctx.currentTime;
    this.pitch.parameters.get("ratio").setValueAtTime(2 ** (p.pitch / 12), at);
    this.bands.forEach((b, i) => b.gain.setTargetAtTime(p.eq[i], at, .02));
    this.wet.gain.setTargetAtTime(p.reverb * S.irScale, at, .02);
    this.level.gain.setTargetAtTime(10 ** (p.gain / 20), at, .02);
    this.mono.channelCount = p.mono ? 1 : 2;
    this.mono.channelCountMode = "explicit";
  }
  fadeAt(t) {
    const p = this.p(), o = this.toOut(t), d = this.outDur, s = fadeShape[p.curve] || fadeShape.linear;
    let g = 1;
    if (p.fadeIn > 0) g = Math.min(g, s(clamp(o / p.fadeIn, 0, 1)));
    if (p.fadeOut > 0) g = Math.min(g, s(clamp((d - o) / p.fadeOut, 0, 1)));
    return g;
  }
  async play() {
    S.hush.forEach((f) => f());
    await this.wire();
    if (ctx.state !== "running") await ctx.resume();
    const [a, b] = this.range;
    if (this.t < a - .02 || this.t >= b - .03) this.el.currentTime = a;
    this.apply();
    await this.el.play().catch(() => {});
    this.ontick?.();
  }
  pause() { this.el.pause(); this.ontick?.(); }
  toggle() { this.playing ? this.pause() : this.play(); }
  seek(t) { this.el.currentTime = clamp(t, 0, Math.max(0, this.D - .001)); this.ontick?.(); }
  _end() {
    if (this.loop && this.p().end > 0) { this.el.currentTime = this.range[0]; this.el.play().catch(() => {}); } else this.pause();
  }
  _guard() {
    if (!this.playing) return;
    const p = this.p(), [a, b] = this.range, t = this.t;
    if (p.mode === "cut" && t >= p.start - .012 && t < p.end) {
      if (p.end >= this.D - .02) return this._stopOrLoop(a);
      this.el.currentTime = p.end;
    } else if (t >= b - .012 && b < this.D - .02) this._stopOrLoop(a);
    if (this.fade) this.fade.gain.setTargetAtTime(this.fadeAt(t), ctx.currentTime, .008);
  }
  _stopOrLoop(a) { this.el.currentTime = a; if (!this.loop) this.pause(); }
  destroy() { clearInterval(this.timer); this.el.pause(); this.el.removeAttribute("src"); this.el.load(); this.fade?.disconnect(); }
}
