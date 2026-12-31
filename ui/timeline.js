// The waveform and filmstrip, with handles for trimming and fading.
import { clamp, clock } from "./core.js";
import { fadeShape } from "./player.js";

const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const RULER = 22;

export class Timeline {
  constructor(box, { D, tone, getP, setP, player, commit }) {
    Object.assign(this, { box, D, tone, p: getP, set: setP, player, commit });
    this.c = document.createElement("canvas");
    this.c.setAttribute("aria-label", "Timeline. Use the Start and End boxes to trim with the keyboard");
    box.replaceChildren(this.c);
    this.g = this.c.getContext("2d");
    this.v0 = 0; this.v1 = D; this.hover = null; this.dirty = true; this.chase = true; this.away = false;
    this.ro = new ResizeObserver(() => { this.dirty = true; });
    this.ro.observe(box);
    this.c.addEventListener("pointerdown", (e) => this.down(e));
    this.c.addEventListener("pointermove", (e) => this.move(e));
    this.c.addEventListener("pointerleave", () => { this.hover = null; this.dirty = true; });
    this.c.addEventListener("dblclick", (e) => this.dbl(e));
    this.c.addEventListener("wheel", (e) => this.wheel(e), { passive: false });
    this.c.addEventListener("mousedown", (e) => { if (e.button === 1) e.preventDefault(); });      // the middle button moves the view
  }
  destroy() { this.ro.disconnect(); }
  setPeaks(buf, pps) { this.peaks = buf.byteLength ? new Uint8Array(buf) : null; this.pps = pps; this.dirty = true; }
  setStrip(img) { this.strip = img; this.dirty = true; }
  x(t) { return ((t - this.v0) / (this.v1 - this.v0)) * this.W; }
  t(x) { return this.v0 + (x / this.W) * (this.v1 - this.v0); }
  zoom(k, at) {
    const span = this.v1 - this.v0, n = clamp(span * k, Math.min(.05, this.D), this.D);
    at ??= (this.hover && this.t(this.hover.x)) ?? (!this.player.playing && this.sees() ? this.player.t : this.v0 + span / 2);
    this.hold();
    const f = (at - this.v0) / span;
    this.v0 = clamp(at - f * n, 0, this.D - n); this.v1 = this.v0 + n; this.dirty = true;
  }
  sees() { const t = this.player.t; return t >= this.v0 && t <= this.v1; }
  /** The view was moved by hand while playing, so it stays put instead of running after the playhead. */
  hold() { if (this.player.playing) this.away = true; }
  get following() { return this.chase && !this.away; }
  follow() {
    this.chase = !this.following; this.away = false; this.dirty = true;
    if (this.chase && !this.sees()) this.pan(this.player.t - this.v0 - (this.v1 - this.v0) * .05);
  }
  pan(dt) { const s = this.v1 - this.v0; this.v0 = clamp(this.v0 + dt, 0, this.D - s); this.v1 = this.v0 + s; this.dirty = true; }
  wheel(e) {
    e.preventDefault();
    const s = this.v1 - this.v0;
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { this.hold(); this.pan(((e.deltaX || e.deltaY) / this.W) * s); }
    else this.zoom(Math.exp(clamp(e.deltaY, -120, 120) * .0025), this.t(e.offsetX));
  }
  // where the fades sit in source time
  fades() {
    const p = this.p(), cut = p.mode === "cut", a = cut ? 0 : p.start, b = cut ? this.D : p.end;
    return { a, b, i: Math.min(b, a + p.fadeIn * p.speed), o: Math.max(a, b - p.fadeOut * p.speed) };
  }
  hit(x, y) {
    const p = this.p(), f = this.fades(), bar = this.H - 9;
    if (this.v1 - this.v0 < this.D - 1e-6 && y > bar) return "scroll";
    if (y > RULER && y < RULER + 24) {                       // fade dots sit just inside the handles
      const xi = this.x(f.i) + 20, xo = this.x(f.o) - 20;
      if (Math.abs(x - xi) < 11) return "fadeIn";
      if (Math.abs(x - xo) < 11) return "fadeOut";
    }
    const ds = Math.abs(x - this.x(p.start)), de = Math.abs(x - this.x(p.end));
    if (Math.min(ds, de) < 10) return ds < de || (ds === de && x < this.x(p.start)) ? "start" : "end";
    return "seek";
  }
  down(e) {
    if (e.button === 1) {
      e.preventDefault(); this.c.setPointerCapture(e.pointerId); this.drag = "hand"; this.hx = e.offsetX; this.c.style.cursor = "grabbing";
      const up = () => { this.c.removeEventListener("pointerup", up); this.c.removeEventListener("pointercancel", up); this.drag = null; this.c.style.cursor = ""; this.dirty = true; };
      this.c.addEventListener("pointerup", up); this.c.addEventListener("pointercancel", up);
      return;
    }
    if (e.button || this.drag) return;
    this.c.setPointerCapture(e.pointerId);
    this.drag = e.shiftKey ? "select" : this.hit(e.offsetX, e.offsetY);
    this.anchor = this.t(e.offsetX); this.sx = e.offsetX; this.sv = this.v0;
    if (this.drag === "seek") this.player.seek(this.anchor);
    const up = () => { this.c.removeEventListener("pointerup", up); this.c.removeEventListener("pointercancel", up); if (!["seek", "scroll"].includes(this.drag)) this.commit(); this.drag = null; this.dirty = true; };
    this.c.addEventListener("pointerup", up); this.c.addEventListener("pointercancel", up);
  }
  move(e) {
    const x = e.offsetX, t = clamp(this.t(x), 0, this.D), p = this.p();
    this.hover = { x, t };
    this.dirty = true;
    if (!this.drag) {
      const k = this.hit(x, e.offsetY);
      this.c.style.cursor = { seek: "text", scroll: "grab", fadeIn: "pointer", fadeOut: "pointer" }[k] || "ew-resize";
      return;
    }
    const f = this.fades(), min = .02;
    switch (this.drag) {
      case "seek": this.player.seek(t); break;
      case "hand": this.hold(); this.pan(((this.hx - x) / this.W) * (this.v1 - this.v0)); this.hx = x; break;
      case "scroll": this.hold(); this.pan(this.sv + ((x - this.sx) / this.W) * this.D - this.v0); break;
      case "start": this.set({ start: Math.min(t, p.end - min) }); if (!this.player.playing) this.player.seek(this.p().start); break;
      case "end": this.set({ end: Math.max(t, p.start + min) }); if (!this.player.playing) this.player.seek(this.p().end); break;
      case "select": { const a = Math.min(t, this.anchor), b = Math.max(t, this.anchor); if (b - a > min) this.set({ start: Math.max(0, a), end: b }); break; }
      case "fadeIn": this.set({ fadeIn: clamp((this.t(x - 20) - f.a) / p.speed, 0, this.player.outDur) }); break;
      case "fadeOut": this.set({ fadeOut: clamp((f.b - this.t(x + 20)) / p.speed, 0, this.player.outDur) }); break;
    }
  }
  dbl(e) {
    const k = this.hit(e.offsetX, e.offsetY);
    if (k === "fadeIn" || k === "fadeOut") { this.set({ [k]: 0 }); this.commit(); }
    if (k === "seek") { this.v0 = 0; this.v1 = this.D; this.dirty = true; }
  }
  draw() {
    const t = this.player.t;
    if (!this.dirty && t === this.last) return;
    // follow the playhead when zoomed in, unless the view was moved by hand
    if (this.player.playing !== this.was) { this.was = this.player.playing; if (this.was) this.away = !this.sees(); }
    if (this.player.playing && this.following && !this.drag && t !== this.last && (t > this.v1 || t < this.v0)) this.pan(t - this.v0 - (this.v1 - this.v0) * .05);
    this.last = t; this.dirty = false;
    const r = this.box.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    const W = (this.W = r.width), H = (this.H = r.height), g = this.g;
    if (!W || !H) return;
    if (this.c.width !== Math.round(W * dpr) || this.c.height !== Math.round(H * dpr)) { this.c.width = Math.round(W * dpr); this.c.height = Math.round(H * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const col = { tone: css(`--${this.tone}`), well: css("--well"), text: css("--text"), dim: css("--dim"), line: css("--ctl2"), bg: css("--veil"), ink: css("--solid"), bad: css("--bad") };
    g.clearRect(0, 0, W, H);
    // ruler
    g.font = "11px UI, sans-serif"; g.fillStyle = col.dim; g.textBaseline = "middle";
    const span = this.v1 - this.v0, step = [.01, .02, .05, .1, .2, .5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600].find((s) => (s / span) * W > 66) || 7200;
    for (let k = Math.ceil(this.v0 / step) * step; k <= this.v1; k += step) {
      const x = this.x(k);
      g.fillRect(Math.round(x), RULER - 5, 1, 5);
      if (x < W - 34) g.fillText(clock(k, step < .1 ? 2 : step < 1 ? 1 : 0), x + 8, 9);
    }
    const zoomed = span < this.D - 1e-6, top = RULER, bot = H - (zoomed ? 10 : 0);
    let wt = top;
    if (this.strip) {
      const sh = this.peaks ? Math.min(56, (bot - top) * .56) : bot - top, n = 24, fw = this.strip.width / n, tw = (fw / this.strip.height) * sh;
      g.save(); g.beginPath(); g.rect(0, top, W, sh); g.clip();
      for (let x = -((this.v0 / span) * W % tw); x < W; x += tw) {
        const k = clamp(Math.floor((this.t(x + tw / 2) / this.D) * n), 0, n - 1);
        g.drawImage(this.strip, k * fw, 0, fw, this.strip.height, x, top, tw + .5, sh);
      }
      g.restore();
      wt = top + sh;
    }
    const p = this.p(), a = this.x(p.start), b = this.x(p.end), cut = p.mode === "cut";
    const kept = (x) => cut !== (x >= a && x < b);
    if (this.peaks) {
      const mid = (wt + bot) / 2, amp = (bot - wt) / 2 - (this.strip ? 3 : 10), N = this.peaks.length / 2;
      const gain = 10 ** (p.gain / 20);
      const on = new Path2D(), off = new Path2D(), paint = g.createLinearGradient(0, mid - amp, 0, mid + amp);
      paint.addColorStop(0, col.tone); paint.addColorStop(.5, `color-mix(in oklab, ${col.tone} 72%, ${col.text})`); paint.addColorStop(1, col.tone);
      for (let x = 0; x < W; x++) {
        const i0 = Math.floor(this.t(x) * this.pps), i1 = Math.max(i0 + 1, Math.ceil(this.t(x + 1) * this.pps));
        if (i0 >= N) break;
        let lo = 255, hi = 0;
        for (let i = i0; i < Math.min(i1, N); i++) { const l = this.peaks[i * 2], u = this.peaks[i * 2 + 1]; if (l < lo) lo = l; if (u > hi) hi = u; }
        const k = kept(x), fg = k ? gain * this.player.fadeAt(this.t(x)) : 1;
        const u = clamp(((hi - 128) / 127) * fg, -1, 1), l = clamp(((lo - 128) / 128) * fg, -1, 1);
        (k ? on : off).rect(x, mid - u * amp - .5, 1, Math.max(1, (u - l) * amp + 1));
      }
      g.globalAlpha = .45; g.fillStyle = col.dim; g.fill(off);
      g.globalAlpha = 1; g.fillStyle = paint; g.fill(on);
    } else if (!this.strip) { g.fillStyle = col.line; g.fillRect(0, (wt + bot) / 2, W, 1); }
    // veil over what will be left out
    g.fillStyle = col.bg; g.globalAlpha = 1;
    if (cut) g.fillRect(a, top, b - a, bot - top); else { g.fillRect(0, top, Math.max(0, a), bot - top); g.fillRect(b, top, W - b, bot - top); }
    g.globalAlpha = 1;
    // fade curves
    const f = this.fades(), sh = fadeShape[p.curve] || fadeShape.linear;
    g.strokeStyle = col.text; g.lineWidth = 2;
    const curve = (x0, x1, up) => {
      if (Math.abs(x1 - x0) < 2) return;
      g.beginPath();
      for (let k = 0; k <= 30; k++) { const q = k / 30, y = bot - 2 - sh(up ? q : 1 - q) * (bot - top - 12); g[k ? "lineTo" : "moveTo"](x0 + (x1 - x0) * q, y); }
      g.stroke();
    };
    curve(this.x(f.a), this.x(f.i), true); curve(this.x(f.o), this.x(f.b), false);
    const dot = (x) => { g.beginPath(); g.arc(x, top + 12, 6, 0, 7); g.fillStyle = col.text; g.fill(); g.lineWidth = 2; g.strokeStyle = col.ink; g.stroke(); };
    dot(this.x(f.i) + 20); dot(this.x(f.o) - 20);
    // the selection is framed, with a grip at each end; the frame turns red when that part is being cut out
    const rim = cut ? col.bad : col.tone, gw = 11;
    g.fillStyle = rim;
    const fa = clamp(a, 0, W), fb = clamp(b, 0, W);
    if (fb > fa) { g.fillRect(fa, top, fb - fa, 2); g.fillRect(fa, bot - 2, fb - fa, 2); }
    for (const [x, s] of [[a, 1], [b, -1]]) {
      if (x < -6 || x > W + 6) continue;
      const hx = clamp(s > 0 ? x - gw + 3 : x - 3, 0, W - gw);
      g.fillStyle = rim; g.beginPath(); g.roundRect(hx, top, gw, bot - top, s > 0 ? [6, 0, 0, 6] : [0, 6, 6, 0]); g.fill();
      g.fillStyle = col.ink; g.globalAlpha = .75; g.beginPath(); g.roundRect(hx + gw / 2 - 1, (top + bot) / 2 - 9, 2, 18, 1); g.fill(); g.globalAlpha = 1;
    }
    // playhead
    const px = this.x(t);
    if (px >= -1 && px <= W + 1) {
      g.fillStyle = col.text; g.shadowColor = "rgba(0,0,0,.5)"; g.shadowBlur = 5; g.fillRect(px - 1, 6, 2, bot - 6);
      g.beginPath(); g.roundRect(px - 5, 1, 10, 13, [5, 5, 5, 5]); g.fill(); g.shadowBlur = 0;
    }
    if (this.hover && (!this.drag || this.drag === "seek")) {
      const s = clock(this.hover.t, 2), w = g.measureText(s).width + 10, x = clamp(this.hover.x - w / 2, 0, W - w);
      g.fillStyle = col.text; g.beginPath(); g.roundRect(x, 1, w, 18, 9); g.fill(); g.fillStyle = col.ink; g.fillText(s, x + 5, 10);
    }
    if (zoomed) {
            g.fillStyle = col.line; g.beginPath(); g.roundRect((this.v0 / this.D) * W, H - 7, Math.max(18, (span / this.D) * W), 6, 3); g.fill();
    }
  }
}
