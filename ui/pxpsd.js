// Photoshop files: layers, groups, masks and blending, both ways. Text and effects travel as pixels.
import { Doc, canvas, draw, done, bounds, cutBox, flatten, layer, mul, outward, pixelLayer, reachOf, shift, union } from "./pxdoc.js";

const MODE = { norm: "source-over", dark: "darken", "mul ": "multiply", idiv: "color-burn", lite: "lighten", scrn: "screen", "div ": "color-dodge", lddg: "lighter", over: "overlay", sLit: "soft-light", hLit: "hard-light", diff: "difference", smud: "exclusion", "hue ": "hue", "sat ": "saturation", colr: "color", "lum ": "luminosity" }, KEYOF = Object.fromEntries(Object.entries(MODE).map(([a, b]) => [b, a]));
const ADJ = ["levl", "curv", "brit", "hue2", "hue ", "blnc", "blwh", "expA", "vibA", "phfl", "mixr", "clrL", "post", "thrs", "grdm", "selc", "CgEd"];
class In {
  constructor(b) { this.v = new DataView(b); this.b = new Uint8Array(b); this.p = 0; }
  u8() { return this.v.getUint8(this.p++); } u16() { this.p += 2; return this.v.getUint16(this.p - 2); } i16() { this.p += 2; return this.v.getInt16(this.p - 2); } u32() { this.p += 4; return this.v.getUint32(this.p - 4); } i32() { this.p += 4; return this.v.getInt32(this.p - 4); }
  len(big) { if (!big) return this.u32(); const h = this.u32(); return h * 4294967296 + this.u32(); }
  /** Past a block that starts with its own length. */
  skip() { const n = this.u32(); this.p += n; }
  s(n) { let t = ""; for (let i = 0; i < n; i++) t += String.fromCharCode(this.b[this.p + i]); this.p += n; return t; }
}
const inflate = async (b) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
/** One plane of a channel as bytes, whatever way it was packed. */
async function plane(r, end, w, h, deep, big, how = r.u16(), rows = null) {
  const n = w * h, wide = deep === 16 ? 2 : 1, out = new Uint8Array(n); let raw;
  if (how === 1) {
    const L = rows || Array.from({ length: h }, () => (big ? r.u32() : r.u16())); raw = new Uint8Array(n * wide); let o = 0;
    for (const len of L) { const e = r.p + len, stop = o + w * wide; while (r.p < e) { const c = r.b[r.p++]; if (c < 128) { const k = c + 1; raw.set(r.b.subarray(r.p, r.p + Math.min(k, stop - o)), o); r.p += k; o += k; } else if (c > 128) { const k = 257 - c; raw.fill(r.b[r.p++], o, Math.min(stop, o + k)); o += k; } } o = stop; r.p = e; }
  } else if (how === 0) { raw = r.b.subarray(r.p, r.p + n * wide); r.p += n * wide; }
  else {
    raw = await inflate(r.b.subarray(r.p, end));
    if (how === 3) { if (wide === 1) for (let y = 0; y < h; y++) for (let x = 1, i = y * w + 1; x < w; x++, i++) raw[i] += raw[i - 1]; else for (let y = 0; y < h; y++) for (let x = 1, i = (y * w + 1) * 2; x < w; x++, i += 2) { const s = ((raw[i] << 8) | raw[i + 1]) + ((raw[i - 2] << 8) | raw[i - 1]); raw[i] = s >> 8; raw[i + 1] = s; } }
  }
  if (wide === 1) out.set(raw.subarray(0, n)); else for (let i = 0; i < n; i++) out[i] = raw[i * 2]; return out;
}
function paint(w, h, ch, mode) {
  const c = canvas(w, h), g = c.getContext("2d"), im = g.createImageData(w, h), d = im.data, A = ch[-1], R = ch[0], G = ch[1], B = ch[2], K = ch[3];
  for (let i = 0, k = 0; i < w * h; i++, k += 4) {
    if (mode === 1) d[k] = d[k + 1] = d[k + 2] = R ? R[i] : 0; else if (mode === 4) { const q = K ? K[i] / 255 : 1; d[k] = R[i] * q; d[k + 1] = G[i] * q; d[k + 2] = B[i] * q; } else { d[k] = R ? R[i] : 0; d[k + 1] = G ? G[i] : 0; d[k + 2] = B ? B[i] : 0; }
    d[k + 3] = A ? A[i] : 255;
  }
  g.putImageData(im, 0, 0); return c;
}
export async function readPSD(buf) {
  const r = new In(buf); if (r.s(4) !== "8BPS") throw new Error("This isn't a Photoshop file"); const big = r.u16() === 2; r.p += 6;
  const chans = r.u16(), H = r.u32(), W = r.u32(), deep = r.u16(), mode = r.u16(); if (![8, 16].includes(deep) || ![1, 3, 4].includes(mode)) throw new Error("This Photoshop file uses a colour type that can't be opened yet. Save it as 8-bit RGB first"); if (W * H > 1.2e8) throw new Error("This Photoshop file is too large to open here");
  r.skip(); r.skip(); const total = r.len(big), end = r.p + total, notes = [], recs = []; let left = 0, words = 0;
  if (total) {
    let n = r.len(big), stop = r.p + n;
    if (!n) { r.skip(); while (r.p + 12 < end) { r.s(4); const k = r.s(4), wide = big && ["LMsk", "Lr16", "Lr32", "Layr", "Mt16", "Mt32", "Mtrn", "Alph", "FMsk", "lnk2", "FEid", "FXid", "PxSD"].includes(k), l = r.len(wide); if (k === "Lr16" || k === "Layr") { n = l; stop = r.p + l; break; } r.p += (l + 3) & ~3; } }
    if (n) {
      const count = Math.abs(r.i16());
      for (let i = 0; i < count; i++) {
        const t = r.i32(), l = r.i32(), b = r.i32(), q = r.i32(), L = { x: l, y: t, w: Math.max(0, q - l), h: Math.max(0, b - t), ch: [], sect: 0 }, cn = r.u16(); for (let k = 0; k < cn; k++) L.ch.push([r.i16(), r.len(big)]);
        r.p += 4; L.blend = MODE[r.s(4)] || "source-over"; L.op = r.u8() / 255; L.clip = !!r.u8(); L.on = !(r.u8() & 2); r.p++; const ex = r.u32(), e = r.p + ex, m = r.u32(), mp = r.p;
        if (m) { const a = r.i32(), c = r.i32(), f = r.i32(), g = r.i32(); L.mask = { x: c, y: a, w: g - c, h: f - a, out: r.u8(), off: !!(r.u8() & 2) }; } r.p = mp + m; r.skip(); const pl = r.u8(); L.name = r.s(pl); r.p += (4 - ((pl + 1) % 4)) % 4;
        while (r.p + 12 <= e) { r.s(4); const k = r.s(4), wide = big && ["LMsk", "Lr16", "Lr32", "Layr", "Mt16", "Mt32", "Mtrn", "Alph", "FMsk", "lnk2", "FEid", "FXid", "PxSD"].includes(k), z = r.len(wide), s = r.p; if (k === "luni") { const u = r.u32(); let o = ""; for (let j = 0; j < u; j++) o += String.fromCharCode(r.u16()); L.name = o.replace(/\0+$/, ""); } else if (k === "lsct") { L.sect = r.u32(); if (z >= 12) { r.p += 4; const bm = r.s(4); if (bm !== "pass") L.blend = MODE[bm] || L.blend; } } else if (k === "nvrt") L.adj = "invert"; else if (ADJ.includes(k)) L.skip = true; else if (k === "TySh") words++; r.p = s + z + (z % 2); }
        r.p = e; recs.push(L);
      }
      for (const L of recs) { const ch = {}; for (const [id, len] of L.ch) { const s = r.p, e = s + len, M = id === -2 ? L.mask : L; if (len > 2 && M && M.w > 0 && M.h > 0 && id >= -2) ch[id] = await plane(r, e, M.w, M.h, deep, big); r.p = e; } L.got = ch; }
    }
  }
  const root = [], stack = [root], tops = [];
  for (const L of recs) {
    if (L.sect === 3) { const k = []; stack.push(k); tops.push(k); continue; }
    let l; if (L.sect === 1 || L.sect === 2) { const kids = stack.length > 1 ? stack.pop() : []; l = layer("group", L.name || "Group", { kids, open: L.sect === 1 }); } else if (L.adj) l = layer("adjust", L.name, { adj: { kind: L.adj, v: {} } }); else if (L.skip) { left++; continue; } else l = pixelLayer(L.name || "Layer", L.w && L.h ? paint(L.w, L.h, L.got, mode) : canvas(1, 1), shift(L.x, L.y));
    Object.assign(l, { on: L.on, opacity: L.op, blend: L.blend, clip: L.clip });
    if (L.mask && (L.got[-2] || L.mask.out === 0)) { const b = union({ x: 0, y: 0, w: W, h: H }, L.w ? { x: L.x, y: L.y, w: L.w, h: L.h } : null), c = canvas(b.w, b.h), g = c.getContext("2d"), M = L.mask, a = L.got[-2]; if (!M.out) g.fillRect(0, 0, b.w, b.h); if (a) { const im = g.createImageData(M.w, M.h); for (let i = 0; i < a.length; i++) im.data[i * 4 + 3] = 255 - a[i]; g.putImageData(im, M.x - b.x, M.y - b.y); } l.mask = { c, m: shift(b.x, b.y), on: !M.off }; }
    stack.at(-1).push(l);
  }
  while (stack.length > 1) { const k = stack.pop(); stack.at(-1).push(...k); }
  if (!root.length) { r.p = end; const how = r.u16(), n = Math.min(chans, mode === 1 ? 2 : mode === 4 ? 5 : 4), rows = how === 1 ? Array.from({ length: chans }, () => Array.from({ length: H }, () => (big ? r.u32() : r.u16()))) : [], ch = {}; for (let c = 0; c < n; c++) { const p = await plane(r, 0, W, H, deep, big, how, rows[c]); ch[c === (mode === 1 ? 1 : mode === 4 ? 4 : 3) ? -1 : c] = p; } root.push(pixelLayer("Background", paint(W, H, ch, mode))); }
  if (words) notes.push(`${words === 1 ? "One text layer" : `${words} text layers`} came in as ${words === 1 ? "a picture" : "pictures"}`); if (left) notes.push(`${left === 1 ? "One adjustment layer" : `${left} adjustment layers`} couldn't be brought in`);
  const d = new Doc(W, H, root); d.notes = notes; return d;
}

// ---------------------------------------------------------------- writing
class Out { constructor() { this.parts = []; this.n = 0; } raw(b) { this.parts.push(b); this.n += b.byteLength ?? b.length; } num(v, k) { const d = new DataView(new ArrayBuffer(k)); if (k === 1) d.setUint8(0, v & 255); else if (k === 2) d.setInt16(0, v); else d.setUint32(0, v >>> 0); this.raw(new Uint8Array(d.buffer)); } s(t) { this.raw(Uint8Array.from(t, (c) => c.charCodeAt(0) & 255)); } add(o) { this.parts.push(...o.parts); this.n += o.n; } }
function squeeze(d, c, w, h) {                                      // PackBits, row by row
  const out = new Uint8Array(2 + h * 2 + h * (w + Math.ceil(w / 128) + 2)), row = new Uint8Array(w); out[1] = 1; let o = 2 + h * 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0, k = y * w * 4 + c; x < w; x++, k += 4) row[x] = d[k]; const s = o; let i = 0;
    while (i < w) { let n = 1; while (i + n < w && n < 128 && row[i + n] === row[i]) n++; if (n > 2) { out[o++] = 257 - n; out[o++] = row[i]; i += n; continue; } let j = i; while (j < w && j - i < 128 && !(j + 2 < w && row[j] === row[j + 1] && row[j] === row[j + 2])) j++; out[o++] = j - i - 1; out.set(row.subarray(i, j), o); o += j - i; i = j; }
    out[2 + y * 2] = (o - s) >> 8; out[3 + y * 2] = o - s;
  }
  return out.slice(0, o);
}
export async function writePSD(doc) {
  if (doc.w > 30000 || doc.h > 30000) throw new Error("PSD pictures can be at most 30,000 pixels wide or tall");
  const recs = []; let odd = false; const all = { x: 0, y: 0, w: doc.w, h: doc.h };
  const one = (l) => {
    const base = { name: l.name, on: l.on, op: Math.round(l.opacity * 255), blend: l.blend, clip: l.clip };
    if (l.type === "adjust") { if (l.on) odd = true; return; }
    if (l.kids) { if (Object.values(l.fx).some((f) => f.on)) odd = true; recs.push({ ...base, name: "</Layer group>", sect: 3, on: true, op: 255, blend: "source-over", clip: false }); l.kids.forEach(one); recs.push({ ...base, sect: l.open ? 1 : 2, mask: l.mask, pass: l.blend === "source-over" }); return; }
    const fx = Object.values(l.fx).some((f) => f.on), src = { ...l, on: true, clip: false, opacity: 1, blend: "source-over", ...(fx ? {} : { mask: null }) }, b0 = bounds(l), b = b0 && cutBox(outward(b0, reachOf([src])), { x: -doc.w, y: -doc.h, w: 3 * doc.w, h: 3 * doc.h }); if (!b) { recs.push(base); return; }
    const r = draw([src], 1, b.x, b.y, b.w, b.h), im = r.c.getContext("2d").getImageData(r.P, r.P, b.w, b.h); done(r); recs.push({ ...base, b, d: im.data, mask: fx ? null : l.mask });
  };
  doc.layers.forEach(one); const top = flatten(doc), whole = top.getContext("2d").getImageData(0, 0, doc.w, doc.h).data; if (odd) recs.push({ name: "Finished look", on: true, op: 255, blend: "source-over", clip: false, b: all, d: whole });
  const head = new Out(), data = new Out(); head.num(recs.length, 2);
  for (const R of recs) {
    const b = R.b || { x: 0, y: 0, w: 0, h: 0 }, ch = [[-1, 3], [0, 0], [1, 1], [2, 2]].map(([id, c]) => [id, R.d ? squeeze(R.d, c, b.w, b.h) : new Uint8Array(2)]); let mb = null;
    if (R.mask) { mb = R.b ? cutBox(union(all, R.b), { x: -doc.w, y: -doc.h, w: 3 * doc.w, h: 3 * doc.h }) : all; const c = canvas(mb.w, mb.h), g = c.getContext("2d"); g.setTransform(...mul(shift(-mb.x, -mb.y), R.mask.m)); g.drawImage(R.mask.c, 0, 0); const q = g.getImageData(0, 0, mb.w, mb.h).data; for (let i = 3; i < q.length; i += 4) q[i] = 255 - q[i]; ch.push([-2, squeeze(q, 3, mb.w, mb.h)]); }
    for (const v of [b.y, b.x, b.y + b.h, b.x + b.w]) head.num(v, 4); head.num(ch.length, 2); for (const [id, p] of ch) { head.num(id, 2); head.num(p.length, 4); data.raw(p); }
    head.s("8BIM"); head.s(R.pass ? "pass" : KEYOF[R.blend] || "norm"); head.num(R.op, 1); head.num(R.clip ? 1 : 0, 1); head.num((R.on ? 0 : 2) | (R.sect ? 24 : 8), 1); head.num(0, 1);
    const x = new Out(); if (mb) { x.num(20, 4); for (const v of [mb.y, mb.x, mb.y + mb.h, mb.x + mb.w]) x.num(v, 4); x.num(255, 1); x.num(R.mask.on ? 0 : 2, 1); x.num(0, 2); } else x.num(0, 4); x.num(0, 4);
    const nm = R.name.replace(/[^\x20-\x7e]/g, "_").slice(0, 60); x.num(nm.length, 1); x.s(nm); for (let i = (nm.length + 1) % 4; i && i < 4; i++) x.num(0, 1);
    x.s("8BIM"); x.s("luni"); const u = R.name.slice(0, 250), pad = u.length % 2; x.num(4 + (u.length + pad) * 2, 4); x.num(u.length, 4); for (const c of u.split("")) x.num(c.charCodeAt(0), 2); if (pad) x.num(0, 2);
    if (R.sect) { x.s("8BIM"); x.s("lsct"); x.num(12, 4); x.num(R.sect, 4); x.s("8BIM"); x.s(R.pass ? "pass" : KEYOF[R.blend] || "norm"); } head.num(x.n, 4); head.add(x);
  }
  const f = new Out(), n = head.n + data.n, odd1 = n % 2; f.s("8BPS"); f.num(1, 2); f.raw(new Uint8Array(6)); f.num(4, 2); f.num(doc.h, 4); f.num(doc.w, 4); f.num(8, 2); f.num(3, 2); f.num(0, 4); f.num(0, 4); f.num(n + odd1 + 8, 4); f.num(n + odd1, 4); f.add(head); f.add(data); if (odd1) f.num(0, 1); f.num(0, 4);
  const planes = [0, 1, 2, 3].map((c) => squeeze(whole, c, doc.w, doc.h)); f.num(1, 2); for (const p of planes) f.raw(p.subarray(2, 2 + doc.h * 2)); for (const p of planes) f.raw(p.subarray(2 + doc.h * 2));
  return new Blob(f.parts);
}
