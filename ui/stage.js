// The picture area. Draws video or a still with turning, cropping, colour and
// captions exactly as the export will, and lets you drag the crop and captions.
import { clamp } from "./core.js";

export const FONTS = ["Impact", "Arial Black", "Arial", "Segoe UI", "Comic Sans MS", "Georgia", "Times New Roman", "Courier New", "Verdana", "Trebuchet MS", "Schibsted Grotesk"];
const RATIO = { "1:1": 1, "16:9": 16 / 9, "9:16": 9 / 16, "4:5": 4 / 5, "4:3": 4 / 3, "3:2": 1.5, "21:9": 21 / 9 };

export function newCaption(n) {
  return { id: Date.now() + Math.random(), text: n ? "More text" : "Your text", x: .5, y: n ? .14 : .86, size: 11, font: "Impact", color: "#ffffff", outline: "#000000", thick: 12, box: false, from: 0, to: 0 };
}
export function drawCaption(g, c, W, H) {
  const px = Math.max(4, (c.size / 100) * Math.min(H, W * 1.2));
  g.save();
  g.font = `${["Impact", "Arial Black"].includes(c.font) ? 400 : 700} ${px}px "${c.font === "Schibsted Grotesk" ? "SG" : c.font}", Impact, "Arial Black", sans-serif`;
  g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
  const max = W * .94, lines = [];
  for (const para of (c.text || "").split("\n")) {
    let cur = "";
    for (const w of para.split(" ")) {
      const next = cur ? `${cur} ${w}` : w;
      if (cur && g.measureText(next).width > max) { lines.push(cur); cur = w; } else cur = next;
    }
    lines.push(cur);
  }
  const lh = px * 1.16, w = Math.max(...lines.map((l) => g.measureText(l).width), px), h = lh * lines.length;
  const cx = c.x * W, cy = c.y * H, box = { x: cx - w / 2 - px * .25, y: cy - h / 2 - px * .1, w: w + px * .5, h: h + px * .2 };
  if (c.box) { g.fillStyle = c.outline; g.beginPath(); g.roundRect(box.x, box.y, box.w, box.h, px * .16); g.fill(); }
  lines.forEach((l, i) => {
    const y = cy - h / 2 + lh * (i + .5) + px * .04;
    if (!c.box && c.thick > 0) { g.strokeStyle = c.outline; g.lineWidth = (px * c.thick) / 50; g.strokeText(l, cx, y); }
    g.fillStyle = c.color; g.fillText(l, cx, y);
  });
  g.restore();
  return box;
}
export function captionPNG(c, W, H) {
  const k = document.createElement("canvas");
  k.width = W; k.height = H;
  drawCaption(k.getContext("2d"), c, W, H);
  return k.toDataURL("image/png");
}

export class Stage {
  constructor(box, { src, w, h, getP, setP, commit, player, onpick }) {
    Object.assign(this, { box, src, w, h, p: getP, set: setP, commit, player, onpick });
    this.c = document.createElement("canvas");
    this.c.setAttribute("aria-label", "Preview");
    box.replaceChildren(this.c);
    this.g = this.c.getContext("2d");
    this.cropping = false; this.ratio = "free"; this.dirty = true; this.sel = null;
    this.ro = new ResizeObserver(() => { this.dirty = true; }); this.ro.observe(box);
    this.c.addEventListener("pointerdown", (e) => this.down(e));
    this.c.addEventListener("pointermove", (e) => this.move(e));
    this.c.addEventListener("dblclick", () => { if (this.cropping) { this.setRatio(this.ratio, true); this.commit(); } });
  }
  destroy() { this.ro.disconnect(); }
  get turned() { return this.p().rotate % 180 !== 0; }
  get rot() { return this.turned ? [this.h, this.w] : [this.w, this.h]; }
  view() {
    const [W, H] = this.rot, c = this.p().crop;
    return c && !this.cropping ? { x: c.x * W, y: c.y * H, w: c.w * W, h: c.h * H } : { x: 0, y: 0, w: W, h: H };
  }
  // size of the finished picture in pixels, matching the engine's rounding
  outSize(evenOnly = true) {
    const p = this.p(), [W, H] = this.rot, c = p.crop;
    let w = c ? Math.max(2, Math.round(c.w * W)) : W, h = c ? Math.max(2, Math.round(c.h * H)) : H;
    if (p.width) { h = (h * p.width) / w; w = p.width; }
    else if (p.height && p.height < Math.min(w, h)) { const k = p.height / Math.min(w, h); w *= k; h *= k; }
    const f = evenOnly ? (n) => Math.max(2, Math.round(n / 2) * 2) : (n) => Math.max(1, Math.round(n));
    return [f(w), f(h)];
  }
  paint(g, v, W, H) {
    const p = this.p(), [RW, RH] = this.rot;
    g.save();
    g.beginPath(); g.rect(0, 0, W, H); g.clip();
    g.scale(W / v.w, H / v.h); g.translate(-v.x, -v.y);
    if (p.flipH) { g.translate(RW, 0); g.scale(-1, 1); }
    if (p.flipV) { g.translate(0, RH); g.scale(1, -1); }
    if (p.rotate === 90) { g.translate(RW, 0); g.rotate(Math.PI / 2); }
    if (p.rotate === 180) { g.translate(RW, RH); g.rotate(Math.PI); }
    if (p.rotate === 270) { g.translate(0, RH); g.rotate(-Math.PI / 2); }
    if (p.bright !== 1 || p.contrast !== 1 || p.sat !== 1) g.filter = `brightness(${p.bright}) contrast(${p.contrast}) saturate(${p.sat})`;
    g.imageSmoothingQuality = "high";
    try { g.drawImage(this.src, 0, 0, this.w, this.h); } catch { /* first frame not ready yet */ }
    g.restore();
  }
  draw() {
    const vid = this.player;
    if (!this.dirty && !(vid && (vid.playing || vid.t !== this.last || this.src.seeking))) return;
    this.dirty = false; this.last = vid?.t;
    const r = this.box.getBoundingClientRect(), dpr = devicePixelRatio || 1, g = this.g;
    if (!r.width || !r.height) return;
    const cw = Math.round(r.width * dpr), ch = Math.round(r.height * dpr);
    if (this.c.width !== cw || this.c.height !== ch) { this.c.width = cw; this.c.height = ch; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    const v = this.view(), pad = 14, k = Math.min((r.width - pad * 2) / v.w, (r.height - pad * 2) / v.h, 3);
    const W = v.w * k, H = v.h * k, ox = (r.width - W) / 2, oy = (r.height - H) / 2;
    this.fit = { ox, oy, W, H };
    g.save(); g.translate(ox, oy);
    this.paint(g, v, W, H);
    const p = this.p();
    if (this.cropping) this.drawCrop(g, W, H);
    else {
      if (vid) { const a = 1 - this.fadeAlpha(); if (a > .003) { g.globalAlpha = a; g.fillStyle = "#000"; g.fillRect(0, 0, W, H); g.globalAlpha = 1; } }
      const now = vid ? vid.toOut(vid.t) : 0;
      for (const c of p.captions) {
        if (vid && c.to && (now < c.from - .001 || now > c.to) && c !== this.sel) { c._b = null; continue; }
        g.globalAlpha = vid && c.to && (now < c.from - .001 || now > c.to) ? .3 : 1;
        c._b = drawCaption(g, c, W, H);
        g.globalAlpha = 1;
        if (c === this.sel && !(vid && vid.playing)) { g.strokeStyle = "#fff"; g.lineWidth = 1; g.setLineDash([5, 4]); g.strokeRect(c._b.x, c._b.y, c._b.w, c._b.h); g.setLineDash([]); }
      }
    }
    g.restore();
  }
  fadeAlpha() {
    const p = this.p(), o = this.player.toOut(this.player.t), d = this.player.outDur;
    let a = 1;
    if (p.fadeIn) a = Math.min(a, clamp(o / p.fadeIn, 0, 1));
    if (p.fadeOut) a = Math.min(a, clamp((d - o) / p.fadeOut, 0, 1));
    return a;
  }
  // ---- crop
  drawCrop(g, W, H) {
    const c = this.p().crop || { x: 0, y: 0, w: 1, h: 1 }, x = c.x * W, y = c.y * H, w = c.w * W, h = c.h * H;
    g.fillStyle = "rgba(9,20,25,.68)";
    g.beginPath(); g.rect(0, 0, W, H); g.rect(x, y, w, h); g.fill("evenodd");
    g.strokeStyle = "rgba(255,255,255,.4)"; g.lineWidth = 1; g.beginPath();
    for (const k of [1 / 3, 2 / 3]) { g.moveTo(x + w * k, y); g.lineTo(x + w * k, y + h); g.moveTo(x, y + h * k); g.lineTo(x + w, y + h * k); }
    g.stroke();
    g.strokeStyle = "#fff"; g.lineWidth = 1.5; g.strokeRect(x, y, w, h);
    g.lineWidth = 4; g.beginPath();
    const L = Math.min(18, w / 3, h / 3);
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const X = x + w * a, Y = y + h * b, sx = a ? -1 : 1, sy = b ? -1 : 1; g.moveTo(X + sx * L, Y); g.lineTo(X, Y); g.lineTo(X, Y + sy * L); }
    g.stroke();
  }
  ratioValue() { const [W, H] = this.rot; return this.ratio === "free" ? 0 : this.ratio === "same" ? 1 : (RATIO[this.ratio] * H) / W; }
  setRatio(r, reset) {
    this.ratio = r;
    const k = this.ratioValue();
    if (!k) { if (reset) this.set({ crop: null }); this.dirty = true; return; }
    const w = Math.min(1, k), h = w / k, o = this.p().crop;
    const cx = o && !reset ? o.x + o.w / 2 : .5, cy = o && !reset ? o.y + o.h / 2 : .5;
    this.set({ crop: { w, h, x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h) } });
  }
  pos(e) { const f = this.fit || { ox: 0, oy: 0, W: 1, H: 1 }; return [(e.offsetX - f.ox) / f.W, (e.offsetY - f.oy) / f.H, 12 / f.W, 12 / f.H]; }
  grab(e) {
    const [x, y, tx, ty] = this.pos(e);
    if (this.cropping) {
      const c = this.p().crop || { x: 0, y: 0, w: 1, h: 1 };
      const l = Math.abs(x - c.x) < tx, r = Math.abs(x - c.x - c.w) < tx, t = Math.abs(y - c.y) < ty, b = Math.abs(y - c.y - c.h) < ty;
      const inX = x > c.x - tx && x < c.x + c.w + tx, inY = y > c.y - ty && y < c.y + c.h + ty;
      if (inX && inY && (l || r || t || b)) return (t ? "n" : b ? "s" : "") + (l ? "w" : r ? "e" : "");
      return inX && inY ? "move" : "new";
    }
    const px = x * (this.fit?.W || 1), py = y * (this.fit?.H || 1);
    return [...this.p().captions].reverse().find((c) => c._b && px >= c._b.x && px <= c._b.x + c._b.w && py >= c._b.y && py <= c._b.y + c._b.h) || null;
  }
  down(e) {
    const k = this.grab(e), [x, y] = this.pos(e);
    if (!this.cropping && !k) { this.sel = null; this.onpick?.(null); this.dirty = true; this.player?.toggle(); return; }
    this.c.setPointerCapture(e.pointerId);
    this.drag = { k, x, y, c: { ...(this.cropping ? this.p().crop || { x: 0, y: 0, w: 1, h: 1 } : k) } };
    if (!this.cropping) { this.sel = k; this.onpick?.(k); this.dirty = true; }
    const up = () => { this.c.removeEventListener("pointerup", up); this.c.removeEventListener("pointercancel", up); this.drag = null; this.commit(); };
    this.c.addEventListener("pointerup", up); this.c.addEventListener("pointercancel", up);
  }
  move(e) {
    const d = this.drag;
    if (!d) {
      const k = this.grab(e);
      this.c.style.cursor = this.cropping ? { move: "move", new: "crosshair", n: "ns-resize", s: "ns-resize", w: "ew-resize", e: "ew-resize", nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize" }[k] : k ? "move" : this.player ? "pointer" : "default";
      return;
    }
    const [x, y] = this.pos(e), dx = x - d.x, dy = y - d.y;
    if (!this.cropping) {
      let nx = clamp(d.c.x + dx, 0, 1), ny = clamp(d.c.y + dy, 0, 1);
      if (Math.abs(nx - .5) < .015) nx = .5;
      if (Math.abs(ny - .5) < .015) ny = .5;
      d.k.x = nx; d.k.y = ny; this.dirty = true; return;
    }
    const c = d.c, R = this.ratioValue(), m = .02;
    if (d.k === "move") return this.set({ crop: { ...c, x: clamp(c.x + dx, 0, 1 - c.w), y: clamp(c.y + dy, 0, 1 - c.h) } });
    let x0 = c.x, y0 = c.y, x1 = c.x + c.w, y1 = c.y + c.h, k = d.k;
    const X = clamp(x, 0, 1), Y = clamp(y, 0, 1);
    if (k === "new") { x0 = clamp(d.x, 0, 1); y0 = clamp(d.y, 0, 1); x1 = X; y1 = Y; k = (Y < y0 ? "n" : "s") + (X < x0 ? "w" : "e"); if (x1 < x0) [x0, x1] = [x1, x0]; if (y1 < y0) [y0, y1] = [y1, y0]; }
    else {
      if (k.includes("w")) x0 = Math.min(X, x1 - m);
      if (k.includes("e")) x1 = Math.max(X, x0 + m);
      if (k.includes("n")) y0 = Math.min(Y, y1 - m);
      if (k.includes("s")) y1 = Math.max(Y, y0 + m);
    }
    let w = Math.max(m, x1 - x0), hh = Math.max(m, y1 - y0);
    if (R) {
      if (k === "n" || k === "s") w = hh * R; else hh = w / R;
      const maxW = k.includes("w") ? x1 : 1 - x0, maxH = k.includes("n") ? y1 : 1 - y0, s = Math.min(1, maxW / w, maxH / hh);
      w *= s; hh *= s;
      if (k.includes("w")) x0 = x1 - w;
      if (k.includes("n")) y0 = y1 - hh;
    }
    x0 = clamp(x0, 0, 1 - m); y0 = clamp(y0, 0, 1 - m);
    this.set({ crop: { x: x0, y: y0, w: Math.min(w, 1 - x0), h: Math.min(hh, 1 - y0) } });
  }
}
