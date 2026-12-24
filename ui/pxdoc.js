// The picture being edited: its layers, how they are drawn together, and undo.
// A layer keeps its own pixels and a placement (m), so moving, scaling and turning never wear a picture out.
import { ADJUST, hexRGB } from "./pxpixels.js";

// ---------------------------------------------------------------- small tools
export const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
export const copyCanvas = (c) => { const k = canvas(c.width, c.height); k.getContext("2d").drawImage(c, 0, 0); return k; };
export const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
export const inv = (m) => { const d = m[0] * m[3] - m[1] * m[2] || 1e-9; return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]; };
export const at = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const shift = (x, y) => [1, 0, 0, 1, x, y];
/** A box after a placement, as the box around its four corners. */
export function boxOf(m, b) { const p = [at(m, b.x, b.y), at(m, b.x + b.w, b.y), at(m, b.x, b.y + b.h), at(m, b.x + b.w, b.y + b.h)], x = Math.min(...p.map((q) => q[0])), y = Math.min(...p.map((q) => q[1])); return { x, y, w: Math.max(...p.map((q) => q[0])) - x, h: Math.max(...p.map((q) => q[1])) - y }; }
export const union = (a, b) => { if (!a) return b; if (!b) return a; const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };
export const cutBox = (a, b) => { const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y; return w > 0 && h > 0 ? { x, y, w, h } : null; };
export const outward = (b, p = 0) => { const x = Math.floor(b.x - p), y = Math.floor(b.y - p); return { x, y, w: Math.ceil(b.x + b.w + p) - x, h: Math.ceil(b.y + b.h + p) - y }; };
export const touched = (c) => { c._v = (c._v || 0) + 1; };
const plain = (m) => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && Number.isInteger(m[4]) && Number.isInteger(m[5]);

/** The part of a canvas that isn't empty. */
export function inked(c) {
  if (c._bv === (c._v || 0) && c._box !== undefined) return c._box;
  const w = c.width, h = c.height, d = new Uint32Array(c.getContext("2d").getImageData(0, 0, w, h).data.buffer);
  let x0 = w, x1 = -1, y0 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    const r = y * w; let a = 0; while (a < w && !(d[r + a] >>> 24)) a++;
    if (a === w) continue;
    let b = w - 1; while (!(d[r + b] >>> 24)) b--;
    if (y0 < 0) y0 = y; y1 = y; if (a < x0) x0 = a; if (b > x1) x1 = b;
  }
  c._bv = c._v || 0; c._box = y0 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  return c._box;
}

// ---------------------------------------------------------------- layers
export const BLEND = [["source-over", "Normal"], ["darken", "Darken"], ["multiply", "Multiply"], ["color-burn", "Colour burn"], ["lighten", "Lighten"], ["screen", "Screen"], ["color-dodge", "Colour dodge"], ["lighter", "Add"], ["overlay", "Overlay"], ["soft-light", "Soft light"], ["hard-light", "Hard light"], ["difference", "Difference"], ["exclusion", "Exclusion"], ["hue", "Hue"], ["saturation", "Saturation"], ["color", "Colour"], ["luminosity", "Luminosity"]];
export const FX = {
  shadow: { name: "Drop shadow", v: { color: "#000000", k: 60, x: 6, y: 8, r: 10 }, s: [["k", "Strength", 0, 100, 1, "%"], ["x", "Across", -200, 200, 1, "px"], ["y", "Down", -200, 200, 1, "px"], ["r", "Softness", 0, 150, .5, "px"]] },
  glow: { name: "Outer glow", v: { color: "#ffe28a", k: 80, r: 16 }, s: [["k", "Strength", 0, 100, 1, "%"], ["r", "Spread", 0, 150, .5, "px"]] },
  stroke: { name: "Outline", v: { color: "#ffffff", k: 100, n: 6, in: false }, s: [["n", "Thickness", 1, 80, 1, "px"], ["k", "Strength", 0, 100, 1, "%"]], checks: [["in", "Inside the edge"]] },
  inner: { name: "Inner shadow", v: { color: "#000000", k: 60, x: 4, y: 5, r: 8 }, s: [["k", "Strength", 0, 100, 1, "%"], ["x", "Across", -200, 200, 1, "px"], ["y", "Down", -200, 200, 1, "px"], ["r", "Softness", 0, 150, .5, "px"]] },
  iglow: { name: "Inner glow", v: { color: "#ffffff", k: 70, r: 12 }, s: [["k", "Strength", 0, 100, 1, "%"], ["r", "Spread", 0, 150, .5, "px"]] },
  bevel: { name: "Bevel", v: { color: "#ffffff", dark: "#000000", k: 60, n: 5, r: 4 }, s: [["k", "Strength", 0, 100, 1, "%"], ["n", "Depth", 1, 60, 1, "px"], ["r", "Softness", 0, 60, .5, "px"]] },
  tint: { name: "Colour overlay", v: { color: "#7a5cff", k: 100 }, s: [["k", "Strength", 0, 100, 1, "%"]] },
  grad: { name: "Gradient overlay", v: { color: "#ff7ab6", dark: "#6a5cff", a: 90, k: 100 }, s: [["a", "Angle", -180, 180, 1, "°"], ["k", "Strength", 0, 100, 1, "%"]] },
};
let serial = 0;
export const newId = () => `${Date.now().toString(36)}${(++serial).toString(36)}`;
export const layer = (type, name, x = {}) => ({ id: newId(), type, name, on: true, opacity: 1, blend: "source-over", clip: false, lock: false, alock: false, mask: null, fx: {}, m: shift(0, 0), ...x });
export const pixelLayer = (name, c, m = shift(0, 0), x = {}) => layer("pixel", name, { c, m, ...x });
/** A copy of the description. Pixels are shared, which is safe because undo records every change made to them. */
export const clone = (l) => ({ ...l, m: [...l.m], fx: structuredClone(l.fx), mask: l.mask && { ...l.mask, m: [...l.mask.m] }, ...(l.adj && { adj: structuredClone(l.adj) }), ...(l.text && { text: { ...l.text } }), ...(l.shape && { shape: structuredClone(l.shape) }), ...(l.kids && { kids: l.kids.map(clone) }) });
/** A true copy, with pixels of its own and new ids. */
export const twin = (l) => { const k = clone(l); const own = (x) => { x.id = newId(); if (x.c) x.c = copyCanvas(x.c); if (x.mask) x.mask.c = copyCanvas(x.mask.c); x.kids?.forEach(own); }; own(k); return k; };
export function* walk(list, up = null) { for (const l of list) { yield [l, list, up]; if (l.kids) yield* walk(l.kids, l); } }
export function place(l, m) { l.m = mul(m, l.m); if (l.mask) l.mask.m = mul(m, l.mask.m); l.kids?.forEach((k) => place(k, m)); }

// ---- words
const T0 = canvas(8, 8).getContext("2d");
export const newText = (x) => ({ text: "", font: "Arial", size: 64, weight: 700, italic: false, align: "left", color: "#ffffff", lead: 1.15, track: 0, bend: 0, box: 0, ...x });
const setFont = (g, t) => { g.font = `${t.italic ? "italic " : ""}${t.weight} ${t.size}px "${t.font === "Schibsted Grotesk" ? "SG" : t.font.replace(/"/g, "")}", "Segoe UI", sans-serif`; g.letterSpacing = `${(t.track * t.size) / 100}px`; g.textBaseline = "alphabetic"; g.textAlign = "left"; };
export function layout(t) {
  setFont(T0, t); const lines = [];
  for (const p of (t.text || " ").split("\n")) {
    if (!t.box) { lines.push(p); continue; }
    let cur = ""; for (const w of p.split(" ")) { const n = cur ? `${cur} ${w}` : w; if (cur && T0.measureText(n).width > t.box) { lines.push(cur); cur = w; } else cur = n; } lines.push(cur);
  }
  const wid = lines.map((l) => T0.measureText(l).width), w = Math.max(1, ...wid), lh = t.size * t.lead, h = t.size * 1.2 + lh * (lines.length - 1), x0 = t.align === "center" ? -w / 2 : t.align === "right" ? -w : 0;
  let box = { x: x0 - t.size * .12, y: 0, w: w + t.size * .24, h };
  if (t.bend) { const A = Math.abs((t.bend / 100) * Math.PI), R = w / A, d = R * (1 - Math.cos(Math.min(Math.PI, A / 2))), X = A > Math.PI ? R + h : w / 2; const cx = x0 + w / 2; box = { x: cx - Math.max(X, w / 2) - h, y: t.bend > 0 ? -h * .1 : -d - h, w: 2 * Math.max(X, w / 2) + 2 * h, h: d + h * 2.2 }; }
  return { lines, wid, w, h, lh, x0, box };
}
function drawText(g, t) {
  const L = layout(t); setFont(g, t); g.fillStyle = t.color;
  L.lines.forEach((s, i) => {
    const x = t.align === "center" ? -L.wid[i] / 2 : t.align === "right" ? -L.wid[i] : 0, y = t.size * .94 + i * L.lh;
    if (!t.bend) { g.fillText(s, x, y); return; }
    const A = (t.bend / 100) * Math.PI, R = L.w / A, cx = L.x0 + L.w / 2; let u = x;
    for (const ch of s) { const w = g.measureText(ch).width, a = (u + w / 2 - cx) / R; g.save(); g.translate(cx + Math.sin(a) * R, y + R - Math.cos(a) * R); g.rotate(a); g.fillText(ch, -w / 2, 0); g.restore(); u += w; }
  });
}
// ---- shapes
export const SHAPES = [["rect", "Rectangle", "square"], ["ellipse", "Ellipse", "circle"], ["poly", "Polygon", "hexagon"], ["star", "Star", "star"], ["line", "Line", "slash"], ["arrow", "Arrow", "arrow-up-right"], ["heart", "Heart", "heart"], ["bubble", "Speech bubble", "message-square"]];
export function shapePath(s) {
  const p = new Path2D(), { w, h } = s;
  if (s.kind === "rect") p.roundRect(0, 0, w, h, Math.min(s.r || 0, w / 2, h / 2));
  else if (s.kind === "ellipse") p.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, 7);
  else if (s.kind === "poly" || s.kind === "star") {
    const n = s.kind === "star" ? s.n * 2 : s.n, pts = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * 2 * Math.PI - Math.PI / 2, r = s.kind === "star" && i % 2 ? s.in : 1; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
    const X = Math.min(...pts.map((q) => q[0])), Y = Math.min(...pts.map((q) => q[1])), W = Math.max(...pts.map((q) => q[0])) - X, H = Math.max(...pts.map((q) => q[1])) - Y;
    pts.forEach(([x, y], i) => p[i ? "lineTo" : "moveTo"](((x - X) / W) * w, ((y - Y) / H) * h)); p.closePath();
  } else if (s.kind === "line") { p.moveTo(...s.a); p.lineTo(...s.b); }
  else if (s.kind === "arrow") {
    const [x, y] = s.a, [X, Y] = s.b, L = Math.hypot(X - x, Y - y) || 1, u = (X - x) / L, v = (Y - y) / L, n = s.sw, H = Math.min(L * .9, n * 3.6), q = (a, b) => [x + u * a - v * b, y + v * a + u * b];
    [q(0, -n / 2), q(L - H * .86, -n / 2), q(L - H, -H * .58), q(L, 0), q(L - H, H * .58), q(L - H * .86, n / 2), q(0, n / 2)].forEach((c, i) => p[i ? "lineTo" : "moveTo"](...c)); p.closePath();
  } else if (s.kind === "heart") { p.moveTo(w / 2, h); p.bezierCurveTo(-w * .32, h * .5, w * .04, -h * .22, w / 2, h * .22); p.bezierCurveTo(w * .96, -h * .22, w * 1.32, h * .5, w / 2, h); p.closePath(); }
  else if (s.kind === "bubble") { const r = Math.min(w, h) * .2, H = h * .8; p.moveTo(r, 0); p.arcTo(w, 0, w, H, r); p.arcTo(w, H, 0, H, r); p.lineTo(w * .42, H); p.lineTo(w * .2, h); p.lineTo(w * .22, H); p.arcTo(0, H, 0, 0, r); p.arcTo(0, 0, w, 0, r); p.closePath(); }
  else if (s.kind === "path") {
    s.pts.forEach((q, i) => { const a = s.pts[i - 1]; if (!i) p.moveTo(q.x, q.y); else p.bezierCurveTo(a.ox, a.oy, q.ix, q.iy, q.x, q.y); });
    if (s.shut && s.pts.length > 1) { const a = s.pts.at(-1), q = s.pts[0]; p.bezierCurveTo(a.ox, a.oy, q.ix, q.iy, q.x, q.y); p.closePath(); }
  }
  return p;
}
const shapeBox = (s) => {
  const p = (s.sw || 0) / 2;
  if (s.kind === "line" || s.kind === "arrow") { const k = s.kind === "arrow" ? s.sw * 2.1 : p; return { x: Math.min(s.a[0], s.b[0]) - k, y: Math.min(s.a[1], s.b[1]) - k, w: Math.abs(s.a[0] - s.b[0]) + 2 * k, h: Math.abs(s.a[1] - s.b[1]) + 2 * k }; }
  if (s.kind === "path") { const X = s.pts.flatMap((q) => [q.x, q.ix, q.ox]), Y = s.pts.flatMap((q) => [q.y, q.iy, q.oy]), x = Math.min(...X) - p, y = Math.min(...Y) - p; return { x, y, w: Math.max(...X) + p - x, h: Math.max(...Y) + p - y }; }
  return { x: s.stroke ? -p : 0, y: s.stroke ? -p : 0, w: s.w + (s.stroke ? 2 * p : 0), h: s.h + (s.stroke ? 2 * p : 0) };
};
function drawShape(g, s) {
  const p = shapePath(s); g.lineJoin = "round"; g.lineCap = "round";
  if (s.kind === "arrow") { g.fillStyle = s.stroke || s.fill || "#fff"; g.fill(p); return; }
  if (s.fill && s.kind !== "line") { g.fillStyle = s.fill; g.fill(p); }
  if (s.stroke && s.sw) { g.strokeStyle = s.stroke; g.lineWidth = s.sw; g.stroke(p); }
}
/** Where a layer's own content lies, before its placement. */
export function localBox(l) { if (l.type === "pixel") return inked(l.c); if (l.type === "text") return layout(l.text).box; if (l.type === "shape") return shapeBox(l.shape); return null; }
export function bounds(l) { if (l.kids) return l.kids.reduce((b, k) => union(b, bounds(k)), null); const b = localBox(l); return b && boxOf(l.m, b); }

// ---------------------------------------------------------------- drawing it all together
const pool = [];
const borrow = (W, H) => { const i = pool.findIndex((c) => c.width === W && c.height === H), c = i >= 0 ? pool.splice(i, 1)[0] : canvas(W, H), g = c.getContext("2d"); g.reset(); return c; };
const give = (...cs) => { for (const c of cs) if (c) { pool.push(c); if (pool.length > 10) pool.shift(); } };
export const dropPool = () => { pool.length = 0; };
const reach = (fx) => { let p = 0; for (const [k, f] of Object.entries(fx)) if (f.on) p = Math.max(p, k === "stroke" ? f.n + 2 : (f.r || 0) * 3 + (k === "bevel" ? f.n : Math.max(Math.abs(f.x || 0), Math.abs(f.y || 0)))); return p; };
export const reachOf = (list) => { let p = 0; for (const [l] of walk(list)) if (l.on) p = Math.max(p, reach(l.fx)); return p; };

function content(g, l, T) {
  const m = mul(T, l.m); g.save(); g.setTransform(...m);
  if (l.type === "pixel") { const v = l._pv; if (v) { g.setTransform(...mul(T, v.m)); g.imageSmoothingQuality = "high"; g.drawImage(v.c, 0, 0); } else { g.imageSmoothingEnabled = !(m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1); g.imageSmoothingQuality = "high"; g.drawImage(l.c, 0, 0); } }
  else if (l.type === "text") drawText(g, l.text); else if (l.type === "shape") drawShape(g, l.shape);
  g.restore();
}
const masked = (g, l, T) => { if (!l.mask?.on) return; g.save(); g.setTransform(...mul(T, l.mask.m)); g.globalCompositeOperation = "destination-out"; g.imageSmoothingQuality = "high"; g.drawImage(l.mask.c, 0, 0); g.restore(); };
const isFx = (l) => Object.values(l.fx).some((f) => f.on);

function tinted(R, src, color, back) {                              // the shape of a layer in one colour, or everything around it
  const c = borrow(R.W, R.H), g = c.getContext("2d"); g.fillStyle = color; g.fillRect(0, 0, R.W, R.H); g.globalCompositeOperation = back ? "destination-out" : "destination-in"; g.drawImage(src, 0, 0); return c;
}
function effects(R, ras, fx) {
  const c = borrow(R.W, R.H), g = c.getContext("2d"), s = R.s, on = (k) => fx[k]?.on && fx[k];
  const soft = (src, f, x = 0, y = 0, blend) => { g.save(); g.globalAlpha = f.k / 100; if (blend) g.globalCompositeOperation = blend; if (f.r * s > .2) g.filter = `blur(${f.r * s}px)`; g.drawImage(src, x * s, y * s); g.restore(); };
  let f;
  if ((f = on("shadow"))) { const t = tinted(R, ras, f.color); soft(t, f, f.x, f.y); give(t); }
  if ((f = on("glow"))) { const t = tinted(R, ras, f.color); soft(t, f); soft(t, f); give(t); }
  const spread = (src, n, to) => { const N = Math.max(12, Math.min(64, Math.ceil(n * s * 2.2))); for (let i = 0; i < N; i++) { const a = (i / N) * 2 * Math.PI; to.drawImage(src, Math.cos(a) * n * s, Math.sin(a) * n * s); } };
  if ((f = on("stroke")) && !f.in) { const t = tinted(R, ras, f.color), o = borrow(R.W, R.H), q = o.getContext("2d"); if (f.n * s > 14) spread(t, f.n / 2, q); q.drawImage(t, 0, 0); spread(t, f.n, q); g.globalAlpha = f.k / 100; g.drawImage(o, 0, 0); g.globalAlpha = 1; give(t, o); }
  const top = borrow(R.W, R.H), h = top.getContext("2d"); h.drawImage(ras, 0, 0);
  const inside = (src, k, x, y, r) => { h.save(); h.globalCompositeOperation = "source-atop"; h.globalAlpha = k / 100; if (r * s > .2) h.filter = `blur(${r * s}px)`; h.drawImage(src, x * s, y * s); h.restore(); };
  if ((f = on("tint"))) { h.save(); h.globalCompositeOperation = "source-atop"; h.globalAlpha = f.k / 100; h.fillStyle = f.color; h.fillRect(0, 0, R.W, R.H); h.restore(); }
  if ((f = on("grad"))) { const b = R.box || { x: 0, y: 0, w: R.W, h: R.H }, a = (f.a * Math.PI) / 180, X = b.x + b.w / 2, Y = b.y + b.h / 2, n = (Math.abs(Math.cos(a)) * b.w + Math.abs(Math.sin(a)) * b.h) / 2, q = h.createLinearGradient(X - Math.cos(a) * n, Y - Math.sin(a) * n, X + Math.cos(a) * n, Y + Math.sin(a) * n); q.addColorStop(0, f.color); q.addColorStop(1, f.dark); h.save(); h.globalCompositeOperation = "source-atop"; h.globalAlpha = f.k / 100; h.fillStyle = q; h.fillRect(0, 0, R.W, R.H); h.restore(); }
  if ((f = on("bevel"))) { const a = tinted(R, ras, f.color, true), b = tinted(R, ras, f.dark, true); inside(b, f.k, -f.n * .7, -f.n * .7, f.r); inside(a, f.k, f.n * .7, f.n * .7, f.r); give(a, b); }
  if ((f = on("inner"))) { const t = tinted(R, ras, f.color, true); inside(t, f.k, f.x, f.y, f.r); give(t); }
  if ((f = on("iglow"))) { const t = tinted(R, ras, f.color, true); inside(t, f.k, 0, 0, f.r); inside(t, f.k, 0, 0, f.r); give(t); }
  if ((f = on("stroke")) && f.in) { const t = tinted(R, ras, f.color, true), o = borrow(R.W, R.H); spread(t, f.n, o.getContext("2d")); inside(o, f.k, 0, 0, 0); give(t, o); }
  g.drawImage(top, 0, 0); give(top);
  return c;
}
/** The adjusted picture is laid over the original, so strength, blending and masks all work on it. */
function adjust(R, c, l) {
  const a = ADJUST[l.adj.kind]; if (!a) return;
  const g = c.getContext("2d"), im = g.getImageData(0, 0, R.W, R.H); a.run(im.data, l.adj.v);
  if (l.opacity >= 1 && l.blend === "source-over" && !l.mask?.on) { g.putImageData(im, 0, 0); return; }
  const t = borrow(R.W, R.H), h = t.getContext("2d"), keep = l.blend === "source-over" ? null : borrow(R.W, R.H);
  h.putImageData(im, 0, 0); masked(h, l, R.T); keep?.getContext("2d").drawImage(c, 0, 0);
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = l.opacity; g.globalCompositeOperation = keep ? l.blend : "source-atop"; g.drawImage(t, 0, 0);
  if (keep) { g.globalAlpha = 1; g.globalCompositeOperation = "destination-in"; g.drawImage(keep, 0, 0); }
  g.restore(); give(t, keep);
}
function lay(R, c, list) {
  const g = c.getContext("2d");
  for (let i = 0; i < list.length; i++) {
    const l = list[i], clips = []; while (list[i + 1]?.clip) clips.push(list[++i]);
    if (!l.on) continue;
    const top = clips.filter((k) => k.on);
    if (l.type === "adjust") { if (l.opacity) adjust(R, c, l); for (const k of top) if (k.type === "adjust") adjust(R, c, k); else lay(R, c, [{ ...k, clip: false }]); continue; }
    const fx = isFx(l), bare = !fx && !top.length && !l.mask?.on;
    if (l.kids && bare && l.opacity >= 1 && l.blend === "source-over") { lay(R, c, l.kids); continue; }
    g.globalAlpha = l.opacity; g.globalCompositeOperation = l.blend;
    if (bare && !l.kids) { content(g, l, R.T); g.globalAlpha = 1; g.globalCompositeOperation = "source-over"; continue; }
    let r = borrow(R.W, R.H); const h = r.getContext("2d");
    if (l.kids) lay(R, r, l.kids); else content(h, l, R.T);
    masked(h, l, R.T);
    if (top.length) {
      const shape = borrow(R.W, R.H); shape.getContext("2d").drawImage(r, 0, 0);
      for (const k of top) {
        if (k.type === "adjust") { adjust(R, r, k); continue; }
        const t = borrow(R.W, R.H); lay(R, t, [{ ...k, clip: false, blend: "source-over", opacity: 1 }]);
        const q = t.getContext("2d"); q.globalCompositeOperation = "destination-in"; q.drawImage(shape, 0, 0);
        h.globalAlpha = k.opacity; h.globalCompositeOperation = k.blend; h.drawImage(t, 0, 0); h.globalAlpha = 1; give(t);
      }
      h.globalCompositeOperation = "destination-in"; h.drawImage(shape, 0, 0); h.globalCompositeOperation = "source-over"; give(shape);
    }
    if (fx) { let b = null; if (l.fx.grad?.on) { b = bounds(l); if (b) b = boxOf(R.T, b); } const e = effects({ ...R, box: b }, r, l.fx); give(r); r = e; }
    g.drawImage(r, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = "source-over"; give(r);
  }
}
/** Draws layers at scale s, for the W by H area whose corner is at x, y (all in finished pixels). Hand the canvas back with `done`. */
export function draw(list, s, x, y, W, H) {
  const P = Math.min(600, Math.ceil(reachOf(list) * s)), R = { s, W: W + 2 * P, H: H + 2 * P, T: [s, 0, 0, s, P - x, P - y] }, c = borrow(R.W, R.H);
  lay(R, c, list); return { c, P };
}
export const done = (r) => give(r.c);
/** The finished picture, or just some layers of it, at full size. */
export function flatten(doc, list = doc.layers, back) {
  const r = draw(list, 1, 0, 0, doc.w, doc.h), o = canvas(doc.w, doc.h), g = o.getContext("2d");
  if (back) { g.fillStyle = back; g.fillRect(0, 0, doc.w, doc.h); }
  g.drawImage(r.c, -r.P, -r.P); done(r); return o;
}

// ---------------------------------------------------------------- the document
const weigh = (e, seen) => { let n = 0; const add = (c) => { if (c && !seen.has(c)) { seen.add(c); n += c.width * c.height * 4; } }; for (const st of [e.before, e.after]) if (st) { for (const [l] of walk(st.layers)) { add(l.c); add(l.mask?.c); } add(st.sel?.c); } for (const p of e.patches) add(p.c); return n; };
export class Doc {
  constructor(w, h, layers = []) { Object.assign(this, { w, h, layers, active: layers.at(-1)?.id || null, picked: new Set(), sel: null, onMask: false, hist: [], hi: -1, name: "", back: null }); this.was = this.state(); }
  get cur() { return this.find(this.active); }
  find(id) { for (const [l] of walk(this.layers)) if (l.id === id) return l; return null; }
  where(id) { for (const [l, list, up] of walk(this.layers)) if (l.id === id) return { l, list, i: list.indexOf(l), up }; return null; }
  /** The chosen layers, top level ones only when a group and its content are both chosen. */
  get chosen() { const ids = new Set([...this.picked, this.active]), out = []; const go = (list) => { for (const l of list) if (ids.has(l.id)) out.push(l); else if (l.kids) go(l.kids); }; go(this.layers); return out; }
  state() { return { w: this.w, h: this.h, layers: this.layers.map(clone), active: this.active, sel: this.sel, onMask: this.onMask }; }
  restore(s) { Object.assign(this, { w: s.w, h: s.h, layers: s.layers.map(clone), active: s.active, sel: s.sel, onMask: s.onMask }); this.picked = new Set(); this.was = this.state(); }
  /** Record what just happened. Patches hold the pixels from before, for work done straight on a layer. */
  commit(label, patches = []) {
    const now = this.state(), last = this.hist[this.hi];
    this.hist.length = this.hi + 1;
    // turning one slider makes one step, not a hundred
    if (last && label === last.label && !patches.length && !last.patches.length && performance.now() - last.t < 900 && last.soft === this.active && this.soft) { last.after = now; last.t = performance.now(); }
    else { this.hist.push({ label, before: this.was, after: now, patches, t: performance.now(), soft: this.soft ? this.active : null }); this.hi++; }
    this.soft = false; this.was = now;
    const seen = new Set(); let n = 0, k = this.hist.length;
    while (k > 0 && (this.hist.length - k < 2 || (n < 1.4e9 && this.hist.length - k < 80))) n += weigh(this.hist[--k], seen);
    if (k > 0) { this.hist.splice(0, k); this.hi -= k; }
    this.changed = true; this.oncommit?.(label);
  }
  /** Puts things back as they were at the last step, for a cancelled drag. */
  revert() { const p = this.picked; this.restore(this.was); this.picked = p; }
  swap(p) { const g = p.to.getContext("2d"), t = canvas(p.c.width, p.c.height); t.getContext("2d").drawImage(p.to, -p.x, -p.y); g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = "copy"; g.beginPath(); g.rect(p.x, p.y, p.c.width, p.c.height); g.clip(); g.drawImage(p.c, p.x, p.y); g.restore(); p.c = t; touched(p.to); }
  go(i) {
    i = Math.max(-1, Math.min(this.hist.length - 1, i));
    while (this.hi > i) { const e = this.hist[this.hi--]; e.patches.forEach((p) => this.swap(p)); this.restore(e.before); }
    while (this.hi < i) { const e = this.hist[++this.hi]; this.restore(e.after); e.patches.forEach((p) => this.swap(p)); }
    this.changed = true; this.oncommit?.(null);
  }
  /** Adds above the active layer, or inside it when that is an open group. */
  add(l) { const w = this.where(this.active); if (!w) this.layers.push(l); else if (w.l.kids && w.l.open) w.l.kids.push(l); else { let i = w.i + 1; while (w.list[i]?.clip && !l.clip) i++; w.list.splice(i, 0, l); } this.active = l.id; this.picked.clear(); this.onMask = false; return l; }
  remove(ids) { const s = new Set(ids); const cut = (list) => { for (let i = list.length - 1; i >= 0; i--) { if (s.has(list[i].id)) { list.splice(i, 1); this._at = [list, i]; } else if (list[i].kids) cut(list[i].kids); } }; cut(this.layers); if (!this.find(this.active)) { const [list, i] = this._at || [this.layers, 0]; this.active = (list[Math.max(0, i - 1)] || this.layers.at(-1))?.id || null; } this.picked.clear(); this.onMask = false; }
  /** Makes a layer, or its mask, ready to be drawn on: upright, at whole pixels, and at least as big as the picture. */
  paintable(l, mask) {
    const p = mask ? l.mask : l, all = { x: 0, y: 0, w: this.w, h: this.h };
    if (plain(p.m)) { const b = { x: p.m[4], y: p.m[5], w: p.c.width, h: p.c.height }, u = union(b, all); if (u.x === b.x && u.y === b.y && u.w === b.w && u.h === b.h) return p; }
    const b = boxOf(p.m, { x: 0, y: 0, w: p.c.width, h: p.c.height }), lim = cutBox(b, { x: -this.w, y: -this.h, w: this.w * 3, h: this.h * 3 }), u = outward(union(lim, all)), c = canvas(u.w, u.h), g = c.getContext("2d");
    g.imageSmoothingQuality = "high"; g.setTransform(...mul(shift(-u.x, -u.y), p.m)); g.imageSmoothingEnabled = !plain(p.m); g.drawImage(p.c, 0, 0);
    p.c = c; p.m = shift(u.x, u.y); return p;
  }
  /** Turns text, shapes, groups and effects into ordinary pixels. */
  raster(l, whole) {
    if (l.type === "pixel" && !whole) return l;
    const list = [{ ...l, on: true, clip: false, opacity: 1, blend: "source-over", ...(whole ? {} : { mask: null, fx: {} }) }], pad = whole ? reach(l.fx) : 0, all = { x: 0, y: 0, w: this.w, h: this.h }, b = outward(union(bounds(l) || all, null), pad + 1);
    const lim = cutBox(b, { x: -this.w, y: -this.h, w: this.w * 3, h: this.h * 3 }) || all, r = draw(list, 1, lim.x, lim.y, lim.w, lim.h), c = canvas(lim.w, lim.h); c.getContext("2d").drawImage(r.c, -r.P, -r.P); done(r);
    for (const k of ["text", "shape", "kids", "open"]) delete l[k];
    l.type = "pixel"; l.c = c; l.m = shift(lim.x, lim.y); if (whole) { l.mask = null; l.fx = {}; }
    return l;
  }
}

// ---------------------------------------------------------------- selections: a canvas the size of the picture, solid where chosen
export const selection = (doc, paint) => { const c = canvas(doc.w, doc.h); paint(c.getContext("2d")); return finish(c); };
export const finish = (c, path = null) => { const box = inked(c); return box ? { c, box, path } : null; };
export function join(doc, old, add, how) {
  if (!old || how === "new" || !how) return how === "sub" || (how === "int" && !old) ? old : add;
  if (!add) return how === "int" ? null : old;
  const c = copyCanvas(old.c), g = c.getContext("2d"); g.globalCompositeOperation = { add: "source-over", sub: "destination-out", int: "destination-in" }[how]; g.drawImage(add.c, 0, 0); return finish(c);
}
export function fromBytes(doc, a, w = doc.w, h = doc.h, soft = 0) { const c = canvas(w, h), g = c.getContext("2d"), im = g.createImageData(w, h); for (let i = 0; i < a.length; i++) im.data[i * 4 + 3] = a[i]; g.putImageData(im, 0, 0); if (!soft && w === doc.w) return finish(c); const o = canvas(doc.w, doc.h), q = o.getContext("2d"); if (soft) q.filter = `blur(${soft}px)`; q.drawImage(c, 0, 0, doc.w, doc.h); return finish(o); }
/** The outline of a selection in picture pixels, for the moving dashes. */
export function outline(sel) {
  if (sel.path) return sel.path;
  const b = sel.box, k = Math.min(1, Math.sqrt(3e6 / (b.w * b.h))), w = Math.max(1, Math.round(b.w * k)), h = Math.max(1, Math.round(b.h * k)), c = canvas(w, h), g = c.getContext("2d");
  g.drawImage(sel.c, b.x, b.y, b.w, b.h, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && d[(y * w + x) * 4 + 3] >= 128, p = new Path2D(), X = (x) => b.x + (x * b.w) / w, Y = (y) => b.y + (y * b.h) / h; let n = 0;
  for (let y = 0; y <= h; y++) for (let x = 0; x < w;) { const e = on(x, y) !== on(x, y - 1); if (!e) { x++; continue; } const a = x; while (x < w && on(x, y) !== on(x, y - 1)) x++; p.moveTo(X(a), Y(y)); p.lineTo(X(x), Y(y)); n++; }
  for (let x = 0; x <= w; x++) for (let y = 0; y < h;) { const e = on(x, y) !== on(x - 1, y); if (!e) { y++; continue; } const a = y; while (y < h && on(x, y) !== on(x - 1, y)) y++; p.moveTo(X(x), Y(a)); p.lineTo(X(x), Y(y)); n++; }
  sel.path = p; p.busy = n > 30000; return p;
}
/** Grow, shrink, soften or invert. */
export function reshape(doc, sel, how, n = 0) {
  const c = canvas(doc.w, doc.h), g = c.getContext("2d");
  if (how === "invert") { g.fillRect(0, 0, doc.w, doc.h); if (sel) { g.globalCompositeOperation = "destination-out"; g.drawImage(sel.c, 0, 0); } return finish(c); }
  if (how === "feather") { g.filter = `blur(${n}px)`; g.drawImage(sel.c, 0, 0); return finish(c); }
  const ring = (src) => { const N = Math.max(12, Math.min(72, Math.ceil(n * 2))); g.drawImage(src, 0, 0); for (let r = n; r > 0; r -= 12) for (let i = 0; i < N; i++) { const a = (i / N) * 2 * Math.PI; g.drawImage(src, Math.cos(a) * r, Math.sin(a) * r); } };
  if (how === "grow") { ring(sel.c); return finish(c); }
  // shrinking is growing everything outside, with the outside continuing past the picture's edge
  const o = canvas(doc.w, doc.h), q = o.getContext("2d"); q.fillRect(0, 0, doc.w, doc.h); q.globalCompositeOperation = "destination-out"; q.drawImage(sel.c, 0, 0); ring(o);
  const f = canvas(doc.w, doc.h), z = f.getContext("2d"); z.drawImage(sel.c, 0, 0); z.globalCompositeOperation = "destination-out"; z.drawImage(c, 0, 0); return finish(f);
}
/** A mask that hides everything outside the selection, or inside it. */
export function maskFrom(doc, l, sel, hide) {
  const b = outward(union(bounds(l) || null, { x: 0, y: 0, w: doc.w, h: doc.h })), c = canvas(b.w, b.h), g = c.getContext("2d");
  if (sel) { if (!hide) { g.fillRect(0, 0, b.w, b.h); g.globalCompositeOperation = "destination-out"; } g.drawImage(sel.c, -b.x, -b.y); } else if (hide) g.fillRect(0, 0, b.w, b.h);
  return { c, m: shift(b.x, b.y), on: true };
}

// ---------------------------------------------------------------- project files: a description, then each canvas as a PNG
const png = (c) => (c._pv0 === (c._v || 0) && c._png ? Promise.resolve(c._png) : new Promise((ok, no) => { const v = c._v || 0; c.toBlob((b) => { if (!b) return no(new Error("The picture is too large to keep")); c._png = b; c._pv0 = v; ok(b); }, "image/png"); }));
export async function pack(doc) {
  const cs = [], num = (c) => { let i = cs.indexOf(c); if (i < 0) i = cs.push(c) - 1; return i; };
  const st = doc.state(), slim = (l) => { const o = { ...l }; delete o._pv; if (o.c) o.c = num(o.c); if (o.mask) o.mask = { ...o.mask, c: num(o.mask.c) }; if (o.kids) o.kids = o.kids.map(slim); return o; };
  const head = { v: 1, w: st.w, h: st.h, name: doc.name, back: doc.back, active: st.active, layers: st.layers.map(slim), sel: st.sel ? num(st.sel.c) : null }, blobs = []; for (const c of cs) blobs.push(await png(c));
  head.sizes = blobs.map((b) => b.size); const j = new TextEncoder().encode(JSON.stringify(head)), n = new Uint32Array([j.length]);
  return new Blob(["PBIMG001", n, j, ...blobs]);
}
export async function unpack(buf) {
  if (new TextDecoder().decode(new Uint8Array(buf, 0, 8)) !== "PBIMG001") throw new Error("This isn't a Patchbay picture project");
  const n = new DataView(buf).getUint32(8, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 12, n))); let p = 12 + n;
  const cs = await Promise.all(head.sizes.map((z) => { const b = new Blob([new Uint8Array(buf, p, z)], { type: "image/png" }); p += z; return createImageBitmap(b).then((im) => { const c = canvas(im.width, im.height); c.getContext("2d").drawImage(im, 0, 0); im.close(); c._png = b; c._pv0 = 0; return c; }); }));
  const full = (l) => { const o = { ...layer(l.type, l.name), ...l }; if (l.c != null) o.c = cs[l.c]; if (l.mask) o.mask = { ...l.mask, c: cs[l.mask.c] }; if (l.kids) o.kids = l.kids.map(full); return o; };
  const d = new Doc(head.w, head.h, head.layers.map(full)); d.name = head.name || ""; d.back = head.back || null; if (d.find(head.active)) d.active = head.active; if (head.sel != null) d.sel = finish(cs[head.sel]); d.was = d.state(); return d;
}
export { hexRGB };
