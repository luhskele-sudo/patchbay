// Brushes. A stroke is gathered on a canvas of its own and laid over the layer as it was, so going over the same spot twice doesn't darken it.
import { canvas, copyCanvas, cutBox, outward, touched, union } from "./pxdoc.js";
import { FILTERS, blur, hexRGB } from "./pxpixels.js";

export const TIPS = {
  soft: { name: "Soft", hard: 0, gap: 10 }, round: { name: "Hard", hard: 96, gap: 8 }, pixel: { name: "Pixel", hard: 100, gap: 10, pixel: true },
  chalk: { name: "Chalk", hard: 80, gap: 14, grain: .75, turn: true }, spray: { name: "Spray", hard: 60, gap: 9, dots: 90, turn: true }, pen: { name: "Calligraphy", hard: 95, gap: 4, flat: .22, angle: -40 }, marker: { name: "Marker", hard: 92, gap: 4, flat: .55, angle: 15 }, leaves: { name: "Scatter", hard: 90, gap: 60, scatter: 1.4, vary: .7, turn: true },
};
const tips = new Map();
/** One dab of the brush in one colour, drawn large enough to be scaled down smoothly. */
export function tip(kind, hard, color, size) {
  const T = TIPS[kind] || TIPS.soft, n = Math.min(1024, Math.max(48, 2 ** Math.ceil(Math.log2(size * 1.2)))), key = `${kind}|${hard}|${color}|${n}`;
  if (tips.has(key)) return tips.get(key);
  const c = canvas(n, n), g = c.getContext("2d"), im = g.createImageData(n, n), d = im.data, [r, gg, b] = hexRGB(color), H = hard / 100, R = n / 2 - 1; let s = 11; const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const flat = T.flat || 1, dots = T.dots ? Array.from({ length: T.dots }, () => { const a = rnd() * 6.283, q = Math.sqrt(rnd()) * R * .95; return [Math.cos(a) * q, Math.sin(a) * q, R * (.02 + .05 * rnd()), .4 + .6 * rnd()]; }) : null;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const X = x + .5 - n / 2, Y = (y + .5 - n / 2) / flat, q = Math.hypot(X, Y) / R; let a = 0;
    if (dots) { for (const [u, v, e, k] of dots) if ((X - u) ** 2 + (Y - v) ** 2 < e * e) { a = k; break; } }
    else if (q < 1) { const t = q <= H ? 0 : (q - H) / (1 - H); a = H > .99 ? 1 : (1 - t * t) ** 2; if (H > .9) a = Math.min(1, (1 - q) * R * flat); }
    if (T.grain && a) { const G = rnd(); a *= G > T.grain ? 0 : .35 + .65 * rnd(); }
    const k = (y * n + x) * 4; d[k] = r; d[k + 1] = gg; d[k + 2] = b; d[k + 3] = a * 255;
  }
  g.putImageData(im, 0, 0); if (tips.size > 24) tips.delete(tips.keys().next().value); tips.set(key, c); return c;
}

let tmp = null; const area = (w, h) => { if (!tmp || tmp.width < w || tmp.height < h) tmp = canvas(Math.max(w, tmp?.width || 0), Math.max(h, tmp?.height || 0)); const g = tmp.getContext("2d"); g.reset(); return g; };
const greyOf = (hex) => { const [r, g, b] = hexRGB(hex); return (.299 * r + .587 * g + .114 * b) / 255; };

/** Lays something over a layer or its mask as it was before, keeping to the selection. Used by strokes, fills and gradients alike. */
export class Overlay {
  constructor(E, { mode = "paint", color = "#000000", opacity = 1, blend = "source-over", through = null } = {}) {
    const d = E.doc, l = d.cur, mask = d.onMask && !!l.mask; Object.assign(this, { E, mode, opacity, blend, through, mask, l, grey: greyOf(color) });
    this.s = d.paintable(l, mask); this.c = this.s.c; this.g = this.c.getContext("2d"); this.x = this.s.m[4]; this.y = this.s.m[5]; this.old = copyCanvas(this.c); this.all = null;
  }
  /** `r` in the layer's own pixels; `from` draws the new paint for that area at 0, 0. */
  lay(r, from) {
    r = cutBox(outward(r), { x: 0, y: 0, w: this.c.width, h: this.c.height }); if (!r) return;
    const { g, E } = this, t = area(r.w, r.h), sel = E.doc.sel; this.all = union(this.all, r);
    from(t, r);
    if (this.through) { t.globalCompositeOperation = "source-in"; this.through(t, r, this); }
    if (sel) { t.globalCompositeOperation = "destination-in"; t.drawImage(sel.c, -(r.x + this.x), -(r.y + this.y)); }
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip(); g.globalCompositeOperation = "copy"; g.drawImage(this.old, 0, 0); g.globalAlpha = this.opacity;
    const put = (op, k = 1) => { g.globalAlpha = this.opacity * k; g.globalCompositeOperation = op; g.drawImage(tmp, 0, 0, r.w, r.h, r.x, r.y, r.w, r.h); };
    if (this.mask) { if (this.mode === "erase") put("source-over"); else if (this.through) put("source-atop"); else { put("destination-out"); if (this.grey < 1) put("lighter", 1 - this.grey); } }
    else if (this.mode === "erase") put("destination-out"); else if (this.l.alock || this.mode === "tone") { put("source-atop"); } else put(this.blend);
    g.restore(); touched(this.c); E.dirty({ x: r.x + this.x, y: r.y + this.y, w: r.w, h: r.h });
  }
  undo() { if (!this.all) return; const g = this.g, r = this.all; g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip(); g.globalCompositeOperation = "copy"; g.drawImage(this.old, 0, 0); g.restore(); touched(this.c); this.E.dirty(null); }
  patch() { const r = this.all; if (!r) return []; const c = canvas(r.w, r.h); c.getContext("2d").drawImage(this.old, -r.x, -r.y); return [{ to: this.c, x: r.x, y: r.y, c }]; }
}
/** Fill the whole selection (or layer) with whatever `paint` draws, in picture pixels. */
export function flood(E, paint, o = {}) { const v = o.over || new Overlay(E, o), b = E.doc.sel?.box, r = b ? { x: b.x - v.x, y: b.y - v.y, w: b.w, h: b.h } : { x: 0, y: 0, w: v.c.width, h: v.c.height }; v.lay(r, (g, q) => { g.translate(-q.x - v.x, -q.y - v.y); paint(g); g.setTransform(1, 0, 0, 1, 0, 0); }); return v; }

export class Stroke extends Overlay {
  constructor(E, b, o) {
    super(E, o); this.b = b; this.T = TIPS[b.tip] || TIPS.soft; this.buf = canvas(this.c.width, this.c.height); this.q = this.buf.getContext("2d"); this.color = o.mode === "erase" || o.through ? "#000000" : o.color; this.left = 0; this.last = null; this.lines = b.mirror ? [b.mirror] : [];
  }
  dab(x, y, p) {
    const { b, T, q } = this; let n = Math.max(1, b.size * (b.press ? p : 1)); if (T.vary) n *= 1 - T.vary * Math.random();
    if (T.scatter) { x += (Math.random() - .5) * 2 * T.scatter * b.size; y += (Math.random() - .5) * 2 * T.scatter * b.size; }
    if (T.pixel) { const s = Math.max(1, Math.round(n)), X = Math.floor(x - (s - 1) / 2), Y = Math.floor(y - (s - 1) / 2); q.globalAlpha = 1; q.fillStyle = this.color; q.fillRect(X, Y, s, s); return { x: X, y: Y, w: s, h: s }; }
    const t = tip(b.tip, b.hard, this.color, n), a = ((T.angle || 0) * Math.PI) / 180 + (T.turn ? Math.random() * 6.283 : 0);
    q.globalAlpha = b.flow / 100; if (a) { q.save(); q.translate(x, y); q.rotate(a); q.drawImage(t, -n / 2, -n / 2, n, n); q.restore(); } else q.drawImage(t, x - n / 2, y - n / 2, n, n);
    const e = n * .75 + 1; return { x: x - e, y: y - e, w: 2 * e, h: 2 * e };
  }
  /** Goes on to this point, in picture pixels. */
  to(x, y, p = 1) {
    const { b, T } = this, D = this.E.doc, put = (X, Y, P) => { let r = this.dab(X - this.x, Y - this.y, P); if (b.mirror === "x" || b.mirror === "xy") r = union(r, this.dab(D.w - X - this.x, Y - this.y, P)); if (b.mirror === "y" || b.mirror === "xy") r = union(r, this.dab(X - this.x, D.h - Y - this.y, P)); if (b.mirror === "xy") r = union(r, this.dab(D.w - X - this.x, D.h - Y - this.y, P)); return r; };
    let r = null; const L = this.last;
    if (!L) r = put(x, y, p);
    else {
      const d = Math.hypot(x - L.x, y - L.y), gap = Math.max(T.pixel ? .5 : .6, (b.size * (b.press ? Math.max(.15, p) : 1) * T.gap) / 100); let t = gap - this.left;
      if (d < 1e-6) return;
      while (t <= d) { const k = t / d; r = union(r, put(L.x + (x - L.x) * k, L.y + (y - L.y) * k, L.p + (p - L.p) * k)); t += gap; }
      this.left = d - (t - gap);
    }
    this.last = { x, y, p }; if (r) this.lay(r, (g, q) => g.drawImage(this.buf, -q.x, -q.y));
  }
}

/** Smudging and pushing change the pixels under the brush as it goes. */
export class Smear extends Overlay {
  constructor(E, b, how) { super(E, {}); this.b = b; this.how = how; this.last = null; this.held = null; }
  to(x, y) {
    const L = this.last; this.last = { x, y }; const n = Math.max(3, Math.round(this.b.size)), half = n / 2, K = this.b.k / 100;
    const box = (X, Y) => ({ x: Math.round(X - this.x - half), y: Math.round(Y - this.y - half) });
    if (!L) { if (this.how === "smudge") { const o = box(x, y); this.held = Float32Array.from(this.g.getImageData(o.x, o.y, n, n).data); } return; }
    const d = Math.hypot(x - L.x, y - L.y), step = Math.max(1, n * (this.how === "smudge" ? .08 : .12)), N = Math.max(1, Math.ceil(d / step)), sel = this.E.doc.sel;
    for (let i = 1; i <= N; i++) {
      const X = L.x + ((x - L.x) * i) / N, Y = L.y + ((y - L.y) * i) / N, o = box(X, Y), r = cutBox({ x: o.x, y: o.y, w: n, h: n }, { x: 0, y: 0, w: this.c.width, h: this.c.height }); if (!r) continue;
      const m = sel && sel.c.getContext("2d").getImageData(o.x + this.x, o.y + this.y, n, n).data, im = this.g.getImageData(o.x, o.y, n, n), e = im.data, keep = this.l.alock;
      if (this.how === "smudge") { const H = this.held; for (let v = 0, k = 0; v < n; v++) for (let u = 0; u < n; u++, k += 4) { const q = Math.hypot(u + .5 - half, v + .5 - half) / half; if (q >= 1) continue; const f = (1 - q * q) * (m ? m[k + 3] / 255 : 1); const a = K * f, A = H[k + 3] * a + e[k + 3] * (1 - a); if (A > 0) for (let c = 0; c < 3; c++) e[k + c] = (H[k + c] * H[k + 3] * a + e[k + c] * e[k + 3] * (1 - a)) / A; if (!keep) e[k + 3] = A; for (let c = 0; c < 4; c++) H[k + c] = H[k + c] * .8 + e[k + c] * .2; } }
      else {
        const s = new Uint8ClampedArray(e), dx = ((x - L.x) / N) * K, dy = ((y - L.y) / N) * K;
        for (let v = 0, k = 0; v < n; v++) for (let u = 0; u < n; u++, k += 4) {
          const q = Math.hypot(u + .5 - half, v + .5 - half) / half; if (q >= 1) continue; const f = (1 - q * q) ** 2 * (m ? m[k + 3] / 255 : 1), X0 = Math.min(n - 1.001, Math.max(0, u - dx * f)), Y0 = Math.min(n - 1.001, Math.max(0, v - dy * f)), a = X0 | 0, b = Y0 | 0, fx = X0 - a, fy = Y0 - b, p = (b * n + a) * 4;
          const w0 = (1 - fx) * (1 - fy) * s[p + 3], w1 = fx * (1 - fy) * s[p + 7], w2 = (1 - fx) * fy * s[p + n * 4 + 3], w3 = fx * fy * s[p + n * 4 + 7], W = w0 + w1 + w2 + w3;
          if (W > 0) for (let c = 0; c < 3; c++) e[k + c] = (s[p + c] * w0 + s[p + 4 + c] * w1 + s[p + n * 4 + c] * w2 + s[p + n * 4 + 4 + c] * w3) / W; if (!keep) e[k + 3] = W;
        }
      }
      this.g.putImageData(im, o.x, o.y); this.all = union(this.all, r); touched(this.c); this.E.dirty({ x: r.x + this.x, y: r.y + this.y, w: r.w, h: r.h });
    }
  }
}

/** What the retouching brushes let through: the layer as it was, but lighter, darker, softer and so on. */
export const TONE = {
  dodge: { name: "Lighten", css: "brightness(1.5)" }, burn: { name: "Darken", css: "brightness(.55)" }, vivid: { name: "More colour", css: "saturate(2.4)" }, grey: { name: "Less colour", css: "saturate(0)" },
  blur: { name: "Blur", pad: 24, run: (im) => blur(im, 5) }, sharpen: { name: "Sharpen", pad: 6, run: (im) => FILTERS.sharpen.run(im, { k: 160, r: 1.2, t: 0 }) },
};
export const toned = (kind) => (g, r, o) => {
  const T = TONE[kind]; if (T.css) { g.filter = T.css; g.drawImage(o.old, -r.x, -r.y); g.filter = "none"; return; }
  const p = T.pad, X = Math.max(0, r.x - p), Y = Math.max(0, r.y - p), w = Math.min(o.c.width, r.x + r.w + p) - X, h = Math.min(o.c.height, r.y + r.h + p) - Y, im = o.old.getContext("2d").getImageData(X, Y, w, h), c = canvas(w, h);
  T.run(im); c.getContext("2d").putImageData(im, 0, 0); g.drawImage(c, X - r.x, Y - r.y);
};

// ---------------------------------------------------------------- the worker
let W = null, n = 0; const waits = new Map();
/** Slow pixel work, away from the window so that it stays smooth. */
export function work(op, im, x = {}) {
  if (!W) { W = new Worker("/ui/pxpixels.js", { type: "module" }); W.onmessage = ({ data: m }) => { const w = waits.get(m.n); waits.delete(m.n); m.error ? w.no(new Error("This picture is too large for that")) : w.ok(m); }; W.onerror = () => { for (const w of waits.values()) w.no(new Error("That couldn't be finished")); waits.clear(); W = null; }; }
  return new Promise((ok, no) => { waits.set(++n, { ok, no }); W.postMessage({ op, n, w: im.width, h: im.height, buf: im.data.buffer, ...x }, [im.data.buffer]); });
}
/** Rebuilds what `mask` covers (a canvas over the layer) from the picture around it. */
export async function heal(E, over, mask, box, from) {
  const m0 = Math.max(48, Math.min(420, Math.max(box.w, box.h) * 1.1)), r = cutBox(outward(box, m0), { x: 0, y: 0, w: over.c.width, h: over.c.height }), k = Math.min(1, Math.sqrt(9e5 / (r.w * r.h))), w = Math.max(1, Math.round(r.w * k)), h = Math.max(1, Math.round(r.h * k));
  const c = canvas(w, h), g = c.getContext("2d"), q = canvas(w, h), z = q.getContext("2d"); g.imageSmoothingQuality = "high";
  g.drawImage(from || over.old, r.x + (from ? over.x : 0), r.y + (from ? over.y : 0), r.w, r.h, 0, 0, w, h); z.drawImage(mask, r.x, r.y, r.w, r.h, 0, 0, w, h);
  const md = z.getImageData(0, 0, w, h).data, m = new Uint8Array(w * h); for (let i = 0; i < m.length; i++) m[i] = md[i * 4 + 3];
  const im = g.getImageData(0, 0, w, h), got = await work("fill", im, { mask: m.buffer });
  if (!got.ok) throw new Error("There isn't enough picture around it to copy from");
  g.putImageData(new ImageData(new Uint8ClampedArray(got.buf), w, h), 0, 0);
  over.lay(outward(box, 2), (t, a) => { t.drawImage(mask, -a.x, -a.y); t.globalCompositeOperation = "source-in"; t.imageSmoothingQuality = "high"; t.drawImage(c, r.x - a.x, r.y - a.y, r.w, r.h); });
}
