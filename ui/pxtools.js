// The tools down the left side. Each one gets the pointer in picture pixels and draws its own guides on top.
import { btn, check, clamp, h, icon, iconBtn, segmented, select, toast } from "./core.js";
import { SHAPES, at, bounds, boxOf, canvas, cutBox, draw, done, finish, flatten, fromBytes, inv, join, layer, localBox, mul, newText, place, selection, shapePath, shift, touched, union, walk } from "./pxdoc.js";
import { Overlay, Smear, Stroke, TIPS, TONE, flood, heal, toned, work } from "./pxpaint.js";
import { rgbHex } from "./pxpixels.js";

const rot = (a, x, y) => { const c = Math.cos(a), s = Math.sin(a); return [c, s, -s, c, x - c * x + s * y, y - s * x - c * y]; };
const span = (p, q, e, even) => { let w = q.x - p.x, k = q.y - p.y; if (e.shiftKey || even) { const n = Math.max(Math.abs(w), Math.abs(k)); w = (Math.sign(w) || 1) * n; k = (Math.sign(k) || 1) * n; } const c = e.altKey; return { x: c ? p.x - Math.abs(w) : Math.min(p.x, p.x + w), y: c ? p.y - Math.abs(k) : Math.min(p.y, p.y + k), w: Math.abs(w) * (c ? 2 : 1), h: Math.abs(k) * (c ? 2 : 1) }; };
/** A short slider for the bar above the picture. */
export function mini(label, get, set, lo, hi, step = 1, unit = "", log = false) {
  const to = (v) => (log ? Math.log(v) : v), from = (v) => (log ? Math.exp(v) : v), show = (v) => `${+(+v).toFixed(step < 1 ? 1 : 0)}`;
  const r = h("input", { type: "range", min: to(lo), max: to(hi), step: log ? .001 : step, "aria-label": label }), n = h("input", { type: "text", inputMode: "decimal", "aria-label": `${label}, value` }), w = h("label", { class: "pxm" }, h("span", {}, label), r, h("span", { class: "nv" }, n, unit));
  w.sync = () => { r.value = to(get()); r.style.setProperty("--f", `${((to(get()) - to(lo)) / (to(hi) - to(lo))) * 100}%`); if (document.activeElement !== n) n.value = show(get()); };
  r.oninput = () => { set(clamp(Math.round(from(+r.value) / step) * step, lo, hi)); w.sync(); }; n.onchange = () => { const v = parseFloat(n.value.replace(",", ".")); if (isFinite(v)) set(clamp(v, lo, hi)); n.value = show(get()); w.sync(); }; n.onkeydown = (e) => { if (e.key === "Enter") n.blur(); };
  w.sync(); return w;
}
const HOW = [["new", "New", "square-dashed"], ["add", "Add", "plus"], ["sub", "Take away", "minus"], ["int", "Keep the overlap", "blend"]];
const howBar = (E, o) => { const w = h("div", { class: "pxh", role: "group", "aria-label": "How to combine with the selection" }), put = () => w.replaceChildren(...HOW.map(([v, l, i]) => iconBtn(l, i, () => { o.how = v; put(); }, "ghost", { "aria-pressed": o.how === v }))); put(); return w; };
const howOf = (o, e) => (e.shiftKey && e.altKey ? "int" : e.shiftKey ? "add" : e.altKey ? "sub" : o.how);
const soften = (E, sel, n) => { if (!sel || !n) return sel; const c = canvas(E.doc.w, E.doc.h), g = c.getContext("2d"); g.filter = `blur(${n}px)`; g.drawImage(sel.c, 0, 0); return finish(c); };
const choose = (E, sel, how, label) => { const d = E.doc, was = d.sel; d.sel = join(d, d.sel, sel, how); if (was || d.sel) E.commit(label); E.over(); E.info(); };
/** Can this layer be drawn on? Says why when it can't. */
export function ready(E, whole) {
  const d = E.doc, l = d.cur; if (!l) { toast("Choose a layer first", true); return false; }
  if (d.onMask && l.mask) return true;
  if (!l.on) { toast("This layer is hidden. Show it first", true); return false; }
  if (l.type === "pixel") return true;
  if (l.type === "adjust" || l.kids) { toast(l.kids ? "Choose a layer inside the group first" : "An adjustment has no picture of its own. Paint on its mask, or choose another layer", true); return false; }
  toast(`${l.type === "text" ? "Text" : "A shape"} stays editable until it becomes a picture`, false, { label: "Make it a picture", run: () => { d.raster(l); E.commit("Made into a picture"); E.dirty(null); } }); return false;
}
const bg = (E, l) => (l && E.doc.onMask && l.mask ? "mask" : "layer");
const allOf = (E) => flatten(E.doc);

// ---------------------------------------------------------------- moving, scaling and turning
const KNOBS = [[0, 0], [.5, 0], [1, 0], [1, .5], [1, 1], [.5, 1], [0, 1], [0, .5]];
const move = {
  name: "Move", icon: "move", key: "v", o: { auto: true, box: true, snap: true },
  frame(E) { const c = E.doc.chosen.filter((l) => l.type !== "adjust"); if (!c.length) return null; if (c.length === 1 && !c[0].kids) { const b = localBox(c[0]); return b && { f: c[0].m, b, list: c }; } const b = c.reduce((a, l) => union(a, bounds(l)), null); return b && { f: shift(0, 0), b, list: c }; },
  knobs(E, F) { return KNOBS.map(([u, v]) => { const p = at(F.f, F.b.x + F.b.w * u, F.b.y + F.b.h * v); return { u, v, x: p[0], y: p[1] }; }); },
  hit(E, p, F) {
    const r = 9 / E.z; for (const k of this.knobs(E, F)) if (Math.hypot(k.x - p.x, k.y - p.y) < r) return k;
    const q = at(inv(F.f), p.x, p.y), inn = q[0] >= F.b.x && q[1] >= F.b.y && q[0] <= F.b.x + F.b.w && q[1] <= F.b.y + F.b.h; if (inn) return "in";
    for (const k of this.knobs(E, F)) if (k.u !== .5 && k.v !== .5 && Math.hypot(k.x - p.x, k.y - p.y) < 30 / E.z) return "turn"; return null;
  },
  /** The front-most layer with something at this point. */
  under(E, p) { const list = [...walk(E.doc.layers)].filter(([l]) => !l.kids && l.type !== "adjust" && l.on).map(([l]) => l).reverse(); for (const l of list) { const b = bounds(l); if (!b || !cutBox(b, { x: p.x - 1, y: p.y - 1, w: 2, h: 2 })) continue; const r = draw([{ ...l, clip: false, opacity: 1, blend: "source-over", fx: {} }], 1, Math.floor(p.x), Math.floor(p.y), 1, 1), a = r.c.getContext("2d").getImageData(r.P, r.P, 1, 1).data[3]; done(r); if (a > 12) return l; } return null; },
  down(E, p, e) {
    const d = E.doc; let F = this.frame(E); const w = F && this.o.box && !d.sel ? this.hit(E, p, F) : null;
    this.g = null;
    if (d.sel && d.cur?.type === "pixel" && !d.onMask && !d.cur.lock) { const s = d.sel.c.getContext("2d").getImageData(p.x | 0, p.y | 0, 1, 1).data[3]; if (s > 100 || e.ctrlKey) return this.lift(E, p, e); }
    if (w && w !== "in") { if (F.list.some((l) => l.lock)) return this.locked(); }
    else {
      const t = this.o.auto !== !!e.ctrlKey ? this.under(E, p) : null;
      if (t && !d.chosen.some((c) => c === t || [...walk(c.kids || [])].some(([k]) => k === t))) { if (e.shiftKey && !t.lock) d.picked.add(t.id), d.picked.add(d.active); else { d.picked.clear(); } d.active = t.id; d.onMask = false; E.panels(); F = this.frame(E); }
      if (!F) return;
      if (F.list.some((l) => l.lock)) { this.g = { how: "no", p }; return; }
      if (e.altKey) { const n = d.chosen; d.picked.clear(); for (const l of n) { const k = E.twin(l); d.where(l.id).list.splice(d.where(l.id).i + 1, 0, k); d.active = k.id; } F = this.frame(E); }
    }
    const all = []; for (const [l] of walk(F.list)) all.push([l, l.m, l.mask?.m]);
    this.g = { how: w && w !== "in" ? w : "move", p, F, all, f: F.f, box: F.list.reduce((a, l) => union(a, bounds(l)), null), near: this.edges(E, F.list) };
  },
  locked() { toast("This layer is locked. Click its lock in Layers to move it"); },
  edges(E, list) { const X = [0, E.doc.w / 2, E.doc.w], Y = [0, E.doc.h / 2, E.doc.h], mine = new Set([...walk(list)].map(([l]) => l)); for (const [l] of walk(E.doc.layers)) if (!mine.has(l) && !l.kids && l.on && l.type !== "adjust") { const b = bounds(l); if (b) { X.push(b.x, b.x + b.w / 2, b.x + b.w); Y.push(b.y, b.y + b.h / 2, b.y + b.h); } } return { X, Y }; },
  move(E, p, e) {
    const G = this.g; if (!G) return; if (G.how === "no") { if (Math.hypot(p.x - G.p.x, p.y - G.p.y) * E.z > 5) { this.g = null; this.locked(); } return; }
    if (G.how === "lift") return this.carry(E, p, e);
    let D; const { F } = G; this.lines = [];
    if (G.how === "move") {
      let x = p.x - G.p.x, y = p.y - G.p.y; if (e.shiftKey) Math.abs(x) > Math.abs(y) ? (y = 0) : (x = 0);
      if (this.o.snap && !e.ctrlKey) { const t = 7 / E.z, b = G.box, s = (v, n, L) => { let g = t, a = v, line = null; for (const k of [0, .5, 1]) for (const q of L) { const e0 = q - (n[0] + n[1] * k + v); if (Math.abs(e0) < g) { g = Math.abs(e0); a = v + e0; line = q; } } return [a, line]; }; let l; if (x || !e.shiftKey) { [x, l] = s(x, [b.x, b.w], G.near.X); if (l != null) this.lines.push(["x", l]); } if (y || !e.shiftKey) { [y, l] = s(y, [b.y, b.h], G.near.Y); if (l != null) this.lines.push(["y", l]); } }
      if (F.list.every((l) => l.type === "pixel" && l.m[0] === 1 && l.m[1] === 0)) { x = Math.round(x); y = Math.round(y); }
      D = shift(x, y); E.say(`${Math.round(x)}, ${Math.round(y)}`);
    } else if (G.how === "turn") {
      const c = at(G.f, F.b.x + F.b.w / 2, F.b.y + F.b.h / 2); let a = Math.atan2(p.y - c[1], p.x - c[0]) - Math.atan2(G.p.y - c[1], G.p.x - c[0]); const now = Math.atan2(G.f[1], G.f[0]); if (e.shiftKey) a = Math.round((a + now) / (Math.PI / 12)) * (Math.PI / 12) - now; else if (Math.abs(Math.sin(2 * (a + now))) < .03) a = Math.round((a + now) / (Math.PI / 2)) * (Math.PI / 2) - now;
      D = rot(a, ...c); E.say(`${(((a + now) * 180) / Math.PI).toFixed(1)}°`);
    } else {
      const k = G.how, a = e.altKey ? [.5, .5] : [1 - k.u, 1 - k.v], b = F.b, A = [b.x + b.w * a[0], b.y + b.h * a[1]], H = [b.x + b.w * k.u, b.y + b.h * k.v], q = at(inv(G.f), p.x, p.y), corner = k.u !== .5 && k.v !== .5; let sx = k.u === .5 ? 1 : (q[0] - A[0]) / (H[0] - A[0]), sy = k.v === .5 ? 1 : (q[1] - A[1]) / (H[1] - A[1]);
      if (corner !== !!e.shiftKey && corner) { const s = Math.abs(sx) * b.w > Math.abs(sy) * b.h ? Math.abs(sx) : Math.abs(sy); sx = s * (Math.sign(sx) || 1); sy = s * (Math.sign(sy) || 1); }
      const lim = (s, n) => (Math.abs(s * n) < 1 ? 1 / n : s); sx = lim(sx, b.w); sy = lim(sy, b.h);
      D = mul(mul(G.f, [sx, 0, 0, sy, A[0] - sx * A[0], A[1] - sy * A[1]]), inv(G.f)); E.say(`${Math.round(Math.abs(sx) * b.w * Math.hypot(G.f[0], G.f[1]))} × ${Math.round(Math.abs(sy) * b.h * Math.hypot(G.f[2], G.f[3]))}`);
    }
    for (const [l, m, k] of G.all) { l.m = mul(D, m); if (l.mask) l.mask.m = mul(D, k); }
    G.did = true; E.dirty(null);
  },
  up(E) { const G = this.g; this.g = null; this.lines = []; E.say(""); if (G?.did) { E.commit(G.how === "lift" ? "Moved a piece" : G.how === "move" ? "Moved" : G.how === "turn" ? "Turned" : "Resized", G.patches || []); E.panels(); } E.over(); },
  cancel(E) { if (!this.g) return false; const G = this.g; this.g = null; if (G.how === "lift") { const g = G.s.c.getContext("2d"); g.globalCompositeOperation = "copy"; g.drawImage(G.old, 0, 0); g.globalCompositeOperation = "source-over"; touched(G.s.c); } E.doc.revert(); E.dirty(null); E.panels(); return true; },
  // with a selection, the chosen pixels move and leave a hole
  lift(E, p, e) {
    const d = E.doc, l = d.cur, s = d.paintable(l), old = canvas(s.c.width, s.c.height); old.getContext("2d").drawImage(s.c, 0, 0);
    const piece = canvas(d.w, d.h), g = piece.getContext("2d"); g.drawImage(s.c, s.m[4], s.m[5]); g.globalCompositeOperation = "destination-in"; g.drawImage(d.sel.c, 0, 0);
    const hole = canvas(s.c.width, s.c.height), q = hole.getContext("2d"); q.drawImage(old, 0, 0); if (!e.altKey) { q.globalCompositeOperation = "destination-out"; q.drawImage(d.sel.c, -s.m[4], -s.m[5]); }
    const c = canvas(old.width, old.height); c.getContext("2d").drawImage(old, 0, 0);
    this.g = { how: "lift", p, s, old, piece, hole, sel: d.sel, patches: [{ to: s.c, x: 0, y: 0, c }] };
  },
  carry(E, p, e) { const G = this.g; let x = Math.round(p.x - G.p.x), y = Math.round(p.y - G.p.y); if (e.shiftKey) Math.abs(x) > Math.abs(y) ? (y = 0) : (x = 0); this.drop(E, G, x, y); E.say(`${x}, ${y}`); },
  drop(E, G, x, y) { const g = G.s.c.getContext("2d"); g.save(); g.globalCompositeOperation = "copy"; g.drawImage(G.hole, 0, 0); g.globalCompositeOperation = "source-over"; g.drawImage(G.piece, x - G.s.m[4], y - G.s.m[5]); g.restore(); touched(G.s.c); E.doc.sel = selection(E.doc, (k) => k.drawImage(G.sel.c, x, y)); G.did = true; E.dirty(null); },
  nudge(E, x, y) {
    const d = E.doc; if (d.sel && d.cur?.type === "pixel" && !d.onMask && !d.cur.lock) { this.lift(E, { x: 0, y: 0 }, {}); this.drop(E, this.g, x, y); return this.up(E); }
    const c = d.chosen; if (!c.length) return; if (c.some((l) => l.lock)) return this.locked(); for (const l of c) place(l, shift(x, y)); d.soft = true; E.commit("Moved"); E.dirty(null); E.panels();
  },
  hover(E, p) { const F = this.o.box && !E.doc.sel && this.frame(E), w = F && !F.list.some((l) => l.lock) && this.hit(E, p, F); if (!w || w === "in") return "default"; if (w === "turn") return "grab"; const c = at(F.f, F.b.x + F.b.w / 2, F.b.y + F.b.h / 2), a = ((Math.atan2(w.y - c[1], w.x - c[0]) * 180) / Math.PI + 382.5) % 180; return ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"][Math.floor(a / 45) % 4]; },
  draw(E, g) {
    for (const [k, v] of this.lines || []) { g.strokeStyle = "#ff4fa3"; g.lineWidth = E.dpr; g.beginPath(); if (k === "x") { const [x] = E.toView(v, 0); g.moveTo(x, 0); g.lineTo(x, g.canvas.height); } else { const [, y] = E.toView(0, v); g.moveTo(0, y); g.lineTo(g.canvas.width, y); } g.stroke(); }
    if (!this.o.box || E.doc.sel) return; const F = this.frame(E); if (!F) return; const K = this.knobs(E, F).map((k) => E.toView(k.x, k.y)), lock = F.list.some((l) => l.lock);
    g.beginPath(); [0, 2, 4, 6].forEach((i, n) => g[n ? "lineTo" : "moveTo"](...K[i])); g.closePath(); line(E, g); if (!lock) for (const k of K) knob(E, g, ...k);
  },
  bar(E) { const o = this.o, d = () => E.doc, al = (f) => () => { const c = d().chosen.filter((l) => !l.lock); if (!c.length) return; const B = c.length > 1 ? c.reduce((a, l) => union(a, bounds(l)), null) : d().sel?.box || { x: 0, y: 0, w: d().w, h: d().h }; for (const l of c) { const b = bounds(l); if (b) { const [x, y] = f(B, b); place(l, shift(Math.round(x), Math.round(y))); } } E.commit("Lined up"); E.dirty(null); E.panels(); };
    return [check("Pick the layer I click", o.auto, (v) => { o.auto = v; }), check("Handles", o.box, (v) => { o.box = v; E.over(); }), check("Snap", o.snap, (v) => { o.snap = v; }), h("i", { class: "pxs" }),
      iconBtn("Line up left", "align-start-vertical", al((B, b) => [B.x - b.x, 0])), iconBtn("Centre across", "align-center-vertical", al((B, b) => [B.x + B.w / 2 - b.x - b.w / 2, 0])), iconBtn("Line up right", "align-end-vertical", al((B, b) => [B.x + B.w - b.x - b.w, 0])), iconBtn("Line up top", "align-start-horizontal", al((B, b) => [0, B.y - b.y])), iconBtn("Centre down", "align-center-horizontal", al((B, b) => [0, B.y + B.h / 2 - b.y - b.h / 2])), iconBtn("Line up bottom", "align-end-horizontal", al((B, b) => [0, B.y + B.h - b.y - b.h]))]; },
};
const line = (E, g, dash) => { g.setLineDash(dash || []); g.lineWidth = 2.6 * E.dpr; g.strokeStyle = "rgb(0 0 0/.45)"; g.stroke(); g.lineWidth = 1.2 * E.dpr; g.strokeStyle = "#fff"; g.stroke(); g.setLineDash([]); };
const knob = (E, g, x, y, on) => { const r = 4.2 * E.dpr; g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = on ? E.tone : "#fff"; g.fill(); g.lineWidth = E.dpr; g.strokeStyle = "rgb(0 0 0/.55)"; g.stroke(); };

// ---------------------------------------------------------------- selecting
const marquee = {
  name: "Select a box", icon: "square-dashed", key: "m", o: { how: "new", kind: "rect", soft: 0 },
  down(E, p) { this.p = p; this.r = null; }, move(E, p, e) { if (!this.p) return; this.r = span(this.p, p, { shiftKey: e.shiftKey && this.o.how === "new" && !E.doc.sel, altKey: false }); this.r.x = Math.round(this.r.x); this.r.y = Math.round(this.r.y); this.r.w = Math.round(this.r.w); this.r.h = Math.round(this.r.h); E.say(`${this.r.w} × ${this.r.h}`); E.over(); },
  up(E, p, e) { const r = this.r && cutBox(this.r, { x: 0, y: 0, w: E.doc.w, h: E.doc.h }), how = howOf(this.o, e), full = this.r; this.p = this.r = null; E.say(""); if (!r) { if (E.doc.sel && how === "new") { E.doc.sel = null; E.commit("Deselected"); E.info(); } E.over(); return; }
    const oval = this.o.kind === "oval", s = selection(E.doc, (g) => { if (oval) { g.beginPath(); g.ellipse(full.x + full.w / 2, full.y + full.h / 2, full.w / 2, full.h / 2, 0, 0, 7); g.fill(); } else g.fillRect(r.x, r.y, r.w, r.h); });
    if (s && !oval) { s.path = new Path2D(); s.path.rect(r.x, r.y, r.w, r.h); } choose(E, soften(E, s, this.o.soft), how, "Selected"); },
  cancel(E) { if (!this.p) return false; this.p = this.r = null; E.over(); return true; },
  draw(E, g) { if (!this.r) return; const [x, y] = E.toView(this.r.x, this.r.y), w = this.r.w * E.z, k = this.r.h * E.z; g.beginPath(); this.o.kind === "oval" ? g.ellipse(x + w / 2, y + k / 2, w / 2, k / 2, 0, 0, 7) : g.rect(x, y, w, k); line(E, g); },
  bar(E) { return [howBar(E, this.o), segmented(this.o.kind, [["rect", "Box"], ["oval", "Oval"]], (v) => { this.o.kind = v; }, "Shape"), mini("Soft edge", () => this.o.soft, (v) => { this.o.soft = v; }, 0, 100, 1, "px"), ...selBar(E)]; }, cursor: "crosshair",
};
const selBar = (E) => [h("i", { class: "pxs" }), btn("Select all", null, () => E.act("all"), "ghost"), btn("Deselect", null, () => E.act("none"), "ghost"), btn("Invert", null, () => E.act("invertsel"), "ghost")];
const lasso = {
  name: "Lasso", icon: "lasso", key: "l", o: { how: "new", kind: "free", soft: 0 }, cursor: "crosshair", pts: null,
  down(E, p, e) { if (this.o.kind === "free") { this.pts = [[p.x, p.y]]; this.how = howOf(this.o, e); this.held = true; return; } if (!this.pts) { this.pts = [[p.x, p.y]]; this.how = howOf(this.o, e); } else { const a = this.pts[0]; if (Math.hypot(a[0] - p.x, a[1] - p.y) * E.z < 11 && this.pts.length > 2) return this.end(E); this.pts.push([p.x, p.y]); } E.over(); },
  move(E, p, e) { if (this.o.kind === "free" && this.held && this.pts) { for (const q of e.getCoalescedEvents?.().map((x) => E.pt(x)) || [p]) this.pts.push([q.x, q.y]); E.over(); } },
  hover(E, p) { this.at = p; if (this.pts) E.over(); return "crosshair"; },
  up(E) { if (this.o.kind === "free" && this.pts) { this.held = false; this.end(E); } },
  end(E) { const P = this.pts; this.pts = null; this.held = false; if (!P || P.length < 3) { if (E.doc.sel && this.how === "new") { E.doc.sel = null; E.commit("Deselected"); E.info(); } E.over(); return; } choose(E, soften(E, selection(E.doc, (g) => { g.beginPath(); P.forEach((q, i) => g[i ? "lineTo" : "moveTo"](...q)); g.fill(); }), this.o.soft), this.how, "Selected"); },
  dbl(E) { if (this.pts?.length > 2) this.end(E); }, cancel(E) { if (!this.pts) return false; this.pts = null; E.over(); return true; }, enter(E) { if (this.pts) { this.end(E); return true; } },
  draw(E, g) { if (!this.pts) return; g.beginPath(); this.pts.forEach((q, i) => g[i ? "lineTo" : "moveTo"](...E.toView(...q))); if (this.o.kind !== "free" && this.at) g.lineTo(...E.toView(this.at.x, this.at.y)); line(E, g); if (this.o.kind !== "free") knob(E, g, ...E.toView(...this.pts[0])); },
  bar(E) { return [howBar(E, this.o), segmented(this.o.kind, [["free", "Freehand"], ["poly", "Straight lines"]], (v) => { this.o.kind = v; this.pts = null; E.over(); }, "How to draw"), mini("Soft edge", () => this.o.soft, (v) => { this.o.soft = v; }, 0, 100, 1, "px"), ...selBar(E)]; },
};
const wand = {
  name: "Magic wand", icon: "wand", key: "w", o: { how: "new", tol: 32, near: true, all: false }, cursor: "crosshair",
  async down(E, p, e) {
    const d = E.doc, how = howOf(this.o, e), x = Math.floor(p.x), y = Math.floor(p.y); if (x < 0 || y < 0 || x >= d.w || y >= d.h || this.busy) return; this.busy = true;
    try { const c = sample(E, this.o.all), r = await E.wait(work("flood", c.getContext("2d").getImageData(0, 0, d.w, d.h), { x, y, tol: this.o.tol, near: this.o.near }), "Looking for matching colours"); if (E.doc === d) choose(E, fromBytes(d, new Uint8Array(r.buf)), how, "Magic wand"); } finally { this.busy = false; }
  }, move() {}, up() {},
  bar(E) { const o = this.o; return [howBar(E, o), mini("Tolerance", () => o.tol, (v) => { o.tol = v; }, 0, 200), check("Only touching", o.near, (v) => { o.near = v; }), check("Look at all layers", o.all, (v) => { o.all = v; }), btn("Remove plain background", "eraser", () => E.act("cutout"), "ghost"), ...selBar(E)]; },
};
export function sample(E, all) { const d = E.doc; return all || d.cur?.type === "adjust" || !d.cur ? allOf(E) : flatten(d, [{ ...d.cur, on: true, clip: false, opacity: 1, blend: "source-over", mask: null, fx: {} }]); }

// ---------------------------------------------------------------- brushes
const brushBar = (E, t, more = []) => { const o = t.o; return [mini("Size", () => o.size, (v) => { o.size = v; E.over(); }, 1, 1500, 1, "px", true), !TIPS[o.tip]?.pixel && mini("Hardness", () => o.hard, (v) => { o.hard = v; }, 0, 100, 1, "%"), ...more].filter(Boolean); };
const circle = (E, g, t) => { const p = E.mouse; if (!p || E.panning) return; const [x, y] = E.toView(p.x, p.y), r = (t.o.size * E.z) / 2, T = TIPS[t.o.tip]; g.beginPath(); if (T?.pixel) { const n = Math.max(1, Math.round(t.o.size)), a = E.toView(Math.floor(p.x - (n - 1) / 2), Math.floor(p.y - (n - 1) / 2)); g.rect(a[0], a[1], n * E.z, n * E.z); } else g.ellipse(x, y, Math.max(1.5, r), Math.max(1.5, r * (T?.flat || 1)), ((T?.angle || 0) * Math.PI) / 180, 0, 7); line(E, g); };
const pressure = (E, e) => (e.pointerType === "pen" && E.press ? Math.max(.05, e.pressure) : 1);
/** The shared life of a stroke: start, follow with a little smoothing, finish as one step in the history. */
const stroker = (x) => ({
  cursor: "none",
  down(E, p, e) {
    if (e.altKey && this.alt) return this.alt(E, p); if (!ready(E)) return; const s = this.make(E, p, e); if (!s) return; this.s = s; const L = E.lastDab;
    if (e.shiftKey && L && L.doc === E.doc) s.to(L.x, L.y, 1); this.f = { x: p.x, y: p.y }; s.to(p.x, p.y, pressure(E, e));
  },
  move(E, p, e) { if (!this.s) { E.over(); return; } const k = 1 - (this.o.smooth || 0) / 115; for (const c of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) { const q = E.pt(c); this.f.x += (q.x - this.f.x) * k; this.f.y += (q.y - this.f.y) * k; this.s.to(this.f.x, this.f.y, pressure(E, c)); } E.over(); },
  async up(E, p) { const s = this.s; if (!s) return; this.s = null; if (this.o.smooth) s.to(p.x, p.y, 1); E.lastDab = { ...p, doc: E.doc }; if (this.after) await this.after(E, s); else E.commit(this.said || this.name, s.patch()); E.thumbs(); },
  cancel(E) { if (!this.s) return false; this.s.undo(); this.s = null; return true; },
  hover() { return "none"; }, draw(E, g) { circle(E, g, this); }, ...x,
});
const pickAt = (E, p) => { const c = E.colorAt(p); if (c) E.setColor(c); };
const brush = stroker({
  name: "Brush", icon: "brush", key: "b", o: { size: 40, hard: 60, op: 100, flow: 100, tip: "round", smooth: 30, mirror: "", blend: "source-over" }, alt: pickAt, said: "Brush",
  make(E) { const o = this.o; return new Stroke(E, { ...o, press: E.press }, { mode: "paint", color: E.fg, opacity: o.op / 100, blend: o.blend }); },
  bar(E) { const o = this.o, tips = h("div", { class: "pxtips" }), put = () => tips.replaceChildren(...Object.entries(TIPS).map(([k, t]) => h("button", { type: "button", class: "btn ghost", title: t.name, "aria-label": `${t.name} brush`, "aria-pressed": o.tip === k, onclick: () => { o.tip = k; o.hard = t.hard; put(); E.bar(); } }, E.dabPic(k, t)))); put();
    return [tips, ...brushBar(E, this, [mini("Opacity", () => o.op, (v) => { o.op = v; }, 1, 100, 1, "%"), mini("Flow", () => o.flow, (v) => { o.flow = v; }, 1, 100, 1, "%"), mini("Smoothing", () => o.smooth, (v) => { o.smooth = v; }, 0, 100, 1, "%"), select(o.mirror, [["", "No mirror"], ["x", "Mirror left and right"], ["y", "Mirror up and down"], ["xy", "Mirror both"]], (v) => { o.mirror = v; }, { "aria-label": "Mirror" })])]; },
});
const eraser = stroker({
  name: "Eraser", icon: "eraser", key: "e", o: { size: 60, hard: 80, op: 100, flow: 100, tip: "round", smooth: 20 }, said: "Erased",
  make(E) { const o = this.o; return new Stroke(E, { ...o, press: E.press }, { mode: "erase", opacity: o.op / 100 }); },
  bar(E) { const o = this.o; return brushBar(E, this, [mini("Opacity", () => o.op, (v) => { o.op = v; }, 1, 100, 1, "%"), check("Pixel edges", o.tip === "pixel", (v) => { o.tip = v ? "pixel" : "round"; E.bar(); }), btn("Remove plain background", "wand-sparkles", () => E.act("cutout"), "ghost")]); },
});
const clone = stroker({
  name: "Clone", icon: "stamp", key: "s", o: { size: 80, hard: 40, op: 100, flow: 100, tip: "soft", smooth: 0, all: false, tied: true }, said: "Cloned",
  alt(E, p) { this.from = { x: p.x, y: p.y, doc: E.doc }; this.d = null; E.over(); },
  make(E, p) { const F = this.from; if (!F || F.doc !== E.doc) { toast("Hold Alt and click the spot to copy from first"); return null; } if (!this.d || !this.o.tied) this.d = [p.x - F.x, p.y - F.y]; const [dx, dy] = this.d.map(Math.round), all = this.o.all ? allOf(E) : null; return new Stroke(E, this.o, { opacity: this.o.op / 100, through: (g, r, v) => (all ? g.drawImage(all, dx - r.x - v.x, dy - r.y - v.y) : g.drawImage(v.old, dx - r.x, dy - r.y)) }); },
  draw(E, g) { circle(E, g, this); const F = this.from; if (F?.doc !== E.doc) return; const p = this.s && this.d && E.mouse ? [E.mouse.x - this.d[0], E.mouse.y - this.d[1]] : [F.x, F.y], [x, y] = E.toView(...p), r = 8 * E.dpr; g.beginPath(); g.moveTo(x - r, y); g.lineTo(x + r, y); g.moveTo(x, y - r); g.lineTo(x, y + r); line(E, g); },
  bar(E) { const o = this.o; return brushBar(E, this, [mini("Opacity", () => o.op, (v) => { o.op = v; }, 1, 100, 1, "%"), check("Copy from all layers", o.all, (v) => { o.all = v; }), check("Keep the distance", o.tied, (v) => { o.tied = v; }), h("span", { class: "dim small" }, "Alt + click sets where to copy from")]); },
});
const spot = stroker({
  name: "Remove spots and objects", icon: "bandage", key: "j", o: { size: 50, hard: 85, flow: 100, tip: "round", smooth: 0, all: false },
  make(E) { if (this.busy) return null; if (E.doc.onMask) { toast("Choose the layer's picture, not its mask", true); return null; } const s = new Stroke(E, this.o, { color: "#ff4fa3", opacity: .5 }); s.l = { ...s.l, alock: false }; return s; },
  async after(E, s) { this.busy = true; const d = E.doc, from = this.o.all ? (s.undo(), allOf(E)) : null, box = s.all; s.undo(); s.all = null; s.opacity = 1; try { await E.wait(heal(E, s, s.buf, box, from), "Filling it in"); if (E.doc === d) E.commit("Removed", s.patch()); } catch (e) { s.undo(); toast(e.message, true); } finally { this.busy = false; } },
  bar(E) { const o = this.o; return brushBar(E, this, [check("Look at all layers", o.all, (v) => { o.all = v; }), h("span", { class: "dim small" }, "Paint over it and it's filled in from what's around")]); },
});
const touch = stroker({
  name: "Retouch", icon: "droplet", key: "o", o: { size: 90, hard: 0, k: 50, flow: 100, tip: "soft", smooth: 0, kind: "blur" }, said: "Retouched",
  make(E) { const o = this.o; if (o.kind === "smudge" || o.kind === "push") return new Smear(E, o, o.kind); return new Stroke(E, o, { mode: "tone", opacity: o.k / 100, through: toned(o.kind) }); },
  bar(E) { const o = this.o; return [select(o.kind, [...Object.entries(TONE).map(([k, t]) => [k, t.name]), ["smudge", "Smudge"], ["push", "Push and reshape"]], (v) => { o.kind = v; o.k = v === "push" ? 90 : v === "smudge" ? 75 : 50; E.bar(); }, { "aria-label": "What the brush does" }), ...brushBar(E, this, [mini("Strength", () => o.k, (v) => { o.k = v; }, 1, 100, 1, "%")])]; },
});

// ---------------------------------------------------------------- filling
const GRAD = [["line", "Straight"], ["ball", "Round"], ["cone", "Around"], ["twice", "Both ways"]];
const gradient = {
  name: "Gradient", icon: "blend", key: "g", o: { kind: "line", to: "bg", op: 100, flip: false }, cursor: "crosshair",
  paint(g, E, a, b) { const { kind, to, flip } = this.o, L = Math.hypot(b.x - a.x, b.y - a.y) || 1, f = kind === "line" ? g.createLinearGradient(a.x, a.y, b.x, b.y) : kind === "twice" ? g.createLinearGradient(2 * a.x - b.x, 2 * a.y - b.y, b.x, b.y) : kind === "ball" ? g.createRadialGradient(a.x, a.y, 0, a.x, a.y, L) : g.createConicGradient(Math.atan2(b.y - a.y, b.x - a.x), a.x, a.y); let S = to === "bow" ? ["#ff3b30", "#ff9500", "#ffdd00", "#34c759", "#0a84ff", "#5e5ce6", "#bf5af2"] : [E.fg, to === "bg" ? E.bg : `${E.fg}00`]; if (flip) S = [...S].reverse(); if (kind === "twice") S = [...[...S].reverse(), ...S.slice(1)]; S.forEach((c, i) => f.addColorStop(i / (S.length - 1), c)); g.fillStyle = f; g.fillRect(-1e5, -1e5, 2e5, 2e5); },
  down(E, p) { if (!ready(E)) return; this.a = p; this.b = null; this.v = null; },
  move(E, p, e) { if (!this.a) return; let b = p; if (e.shiftKey) { const L = Math.hypot(p.x - this.a.x, p.y - this.a.y), t = Math.round(Math.atan2(p.y - this.a.y, p.x - this.a.x) / (Math.PI / 4)) * (Math.PI / 4); b = { x: this.a.x + Math.cos(t) * L, y: this.a.y + Math.sin(t) * L }; } this.b = b; this.v ||= new Overlay(E, { color: E.fg, opacity: this.o.op / 100 }); flood(E, (g) => this.paint(g, E, this.a, b), { over: this.v }); E.over(); },
  up(E) { const v = this.v; this.a = this.b = this.v = null; if (v) { E.commit("Gradient", v.patch()); E.thumbs(); } E.over(); }, cancel(E) { if (!this.a) return false; this.v?.undo(); this.a = this.b = this.v = null; E.over(); return true; },
  draw(E, g) { if (!this.b) return; const a = E.toView(this.a.x, this.a.y), b = E.toView(this.b.x, this.b.y); g.beginPath(); g.moveTo(...a); g.lineTo(...b); line(E, g); knob(E, g, ...a); knob(E, g, ...b); },
  bar(E) { const o = this.o; return [segmented(o.kind, GRAD, (v) => { o.kind = v; }, "Gradient shape"), select(o.to, [["bg", "To the second colour"], ["none", "To see-through"], ["bow", "Rainbow"]], (v) => { o.to = v; }, { "aria-label": "Colours" }), check("Reverse", o.flip, (v) => { o.flip = v; }), mini("Opacity", () => o.op, (v) => { o.op = v; }, 1, 100, 1, "%")]; },
};
const bucket = {
  name: "Fill", icon: "paint-bucket", key: "k", o: { tol: 32, near: true, all: false, op: 100 }, cursor: "crosshair", move() {}, up() {},
  async down(E, p) { const d = E.doc, x = Math.floor(p.x), y = Math.floor(p.y); if (!ready(E) || x < 0 || y < 0 || x >= d.w || y >= d.h || this.busy) return; this.busy = true;
    try { const im = sample(E, this.o.all).getContext("2d").getImageData(0, 0, d.w, d.h), r = await E.wait(work("flood", im, { x, y, tol: this.o.tol, near: this.o.near }), "Filling"), s = fromBytes(d, new Uint8Array(r.buf)); if (E.doc !== d || !s) return; const v = flood(E, (g) => { g.drawImage(s.c, 0, 0); g.globalCompositeOperation = "source-in"; g.fillStyle = E.fg; g.fillRect(0, 0, d.w, d.h); }, { color: E.fg, opacity: this.o.op / 100 }); E.commit("Fill", v.patch()); E.thumbs(); } finally { this.busy = false; } },
  alt: pickAt, bar(E) { const o = this.o; return [mini("Tolerance", () => o.tol, (v) => { o.tol = v; }, 0, 200), mini("Opacity", () => o.op, (v) => { o.op = v; }, 1, 100, 1, "%"), check("Only touching", o.near, (v) => { o.near = v; }), check("Look at all layers", o.all, (v) => { o.all = v; })]; },
};
const eyedrop = { name: "Pick a colour", icon: "pipette", key: "i", o: {}, cursor: "crosshair", down(E, p) { this.on = true; pickAt(E, p); }, move(E, p) { if (this.on) pickAt(E, p); }, up() { this.on = false; }, bar: () => [h("span", { class: "dim small" }, "Click anywhere on the picture. Alt + click does the same from the brush")] };

// ---------------------------------------------------------------- text, shapes and paths
const text = {
  name: "Text", icon: "type", key: "t", o: { t: newText({ font: "Impact", weight: 400 }) }, cursor: "text",
  down(E, p) { const l = [...walk(E.doc.layers)].map(([x]) => x).reverse().find((x) => { if (x.type !== "text" || !x.on) return false; const q = at(inv(x.m), p.x, p.y), b = localBox(x); return q[0] >= b.x && q[1] >= b.y && q[0] <= b.x + b.w && q[1] <= b.y + b.h; }); if (l) { E.doc.active = l.id; E.doc.picked.clear(); E.panels(); E.typing(); this.g = { p, l, m: l.m, k: l.mask?.m }; } else this.a = p; },
  move(E, p) { const G = this.g; if (!G || G.l.lock) return; const x = p.x - G.p.x, y = p.y - G.p.y; if (!G.did && Math.hypot(x, y) * E.z < 5) return; G.did = true; G.l.m = mul(shift(x, y), G.m); if (G.l.mask) G.l.mask.m = mul(shift(x, y), G.k); E.dirty(null); },
  up(E, p) { const G = this.g; this.g = null; if (G) { if (G.did) E.commit("Moved"); else E.typing(); return; } if (!this.a) return; const a = this.a; this.a = null; const n = Math.max(12, Math.round(Math.min(E.doc.w, E.doc.h) / 9)), t = newText({ ...this.o.t, text: "Your text", size: n, color: E.fg, box: 0, bend: 0 }); if (p.x - a.x > 60 / E.z) t.box = Math.round(p.x - a.x); E.doc.add(layer("text", "Text", { text: t, m: shift(a.x, a.y - (t.box ? 0 : n * .6)) })); E.commit("Text"); E.dirty(null); E.panels(); E.typing(true); },
  draw(E, g) { const l = E.doc.cur; if (l?.type !== "text") return; const b = localBox(l), k = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]].map((q) => E.toView(...at(l.m, ...q))); g.beginPath(); k.forEach((q, i) => g[i ? "lineTo" : "moveTo"](...q)); g.closePath(); line(E, g, [4 * E.dpr, 4 * E.dpr]); },
  bar: () => [h("span", { class: "dim small" }, "Click to add text, or click existing text to change it. Drag to move it. Font, size and curve are under Properties")],
};
const shape = {
  name: "Shapes", icon: "shapes", key: "u", o: { kind: "rect", fill: true, stroke: false, sw: 6, r: 0, n: 5, in: .45 }, cursor: "crosshair",
  down(E, p) { this.p = p; }, spec(E, q, e) { const o = this.o, k = o.kind; if (k === "line" || k === "arrow") { let b = q; if (e.shiftKey) { const L = Math.hypot(q.x - this.p.x, q.y - this.p.y), t = Math.round(Math.atan2(q.y - this.p.y, q.x - this.p.x) / (Math.PI / 4)) * (Math.PI / 4); b = { x: this.p.x + Math.cos(t) * L, y: this.p.y + Math.sin(t) * L }; } return { s: { kind: k, w: 1, h: 1, a: [0, 0], b: [b.x - this.p.x, b.y - this.p.y], fill: null, stroke: E.fg, sw: Math.max(1, o.sw) }, m: shift(this.p.x, this.p.y) }; } const r = span(this.p, q, e); return { s: { kind: k, w: Math.max(1, r.w), h: Math.max(1, r.h), fill: o.fill ? E.fg : null, stroke: o.stroke ? (o.fill ? E.bg : E.fg) : null, sw: o.sw, r: o.r, n: k === "poly" && o.n === 5 ? 6 : o.n, in: o.in }, m: shift(r.x, r.y) }; },
  move(E, p, e) { if (!this.p) return; const S = this.spec(E, p, e); if (!this.l) { if (Math.hypot(p.x - this.p.x, p.y - this.p.y) * E.z < 4) return; this.l = E.doc.add(layer("shape", SHAPES.find((x) => x[0] === this.o.kind)[1], { shape: S.s, m: S.m })); } this.l.shape = S.s; this.l.m = S.m; E.say(S.s.a ? `${Math.round(Math.hypot(...S.s.b))} px` : `${Math.round(S.s.w)} × ${Math.round(S.s.h)}`); E.dirty(null); },
  up(E) { const l = this.l; this.p = this.l = null; E.say(""); if (l) { E.commit(l.name); E.panels(); } }, cancel(E) { if (!this.p) return false; this.p = this.l = null; E.doc.revert(); E.dirty(null); E.panels(); return true; },
  bar(E) { const o = this.o, k = h("div", { class: "pxtips" }), put = () => k.replaceChildren(...SHAPES.map(([v, l, i]) => iconBtn(l, i, () => { o.kind = v; E.bar(); }, "ghost", { "aria-pressed": o.kind === v }))); put(); const ln = ["line", "arrow"].includes(o.kind);
    return [k, !ln && check("Fill", o.fill, (v) => { o.fill = v; if (!v) o.stroke = true; E.bar(); }), !ln && check("Outline", o.stroke, (v) => { o.stroke = v; if (!v) o.fill = true; E.bar(); }), (ln || o.stroke) && mini("Thickness", () => o.sw, (v) => { o.sw = v; }, 1, 200, 1, "px", true), o.kind === "rect" && mini("Round corners", () => o.r, (v) => { o.r = v; }, 0, 400, 1, "px"), ["poly", "star"].includes(o.kind) && mini("Points", () => o.n, (v) => { o.n = v; }, 3, 24), o.kind === "star" && mini("Depth", () => Math.round(100 - o.in * 100), (v) => { o.in = 1 - v / 100; }, 5, 90, 1, "%")].filter(Boolean); },
};
const pen = {
  name: "Pen", icon: "pen-tool", key: "p", o: { as: "shape", fill: true, stroke: false, sw: 4 }, cursor: "crosshair", pts: null,
  path(E) { const l = E.doc.cur; return !this.pts && l?.type === "shape" && l.shape.kind === "path" ? l : null; },
  down(E, p, e) {
    const near = (x, y) => Math.hypot(x - p.x, y - p.y) * E.z < 9 * E.dpr, l = this.path(E);
    if (l) { for (const q of l.shape.pts) for (const k of ["", "i", "o"]) { const [x, y] = at(l.m, q[`${k}x`], q[`${k}y`]); if (near(x, y) && (!k || q[`${k}x`] !== q.x || q[`${k}y`] !== q.y)) { this.g = { l, q, k, o: { ...q } }; return; } } }
    if (!this.pts) this.pts = []; else { const a = this.pts[0]; if (this.pts.length > 1 && near(a.x, a.y)) return this.end(E, true); }
    const q = { x: p.x, y: p.y, ix: p.x, iy: p.y, ox: p.x, oy: p.y }; this.pts.push(q); this.held = q; E.over();
  },
  move(E, p, e) {
    if (this.g) { const { l, q, k, o } = this.g, [x, y] = at(inv(l.m), p.x, p.y); if (!k) { const dx = x - o.x, dy = y - o.y; Object.assign(q, { x, y, ix: o.ix + dx, iy: o.iy + dy, ox: o.ox + dx, oy: o.oy + dy }); } else { q[`${k}x`] = x; q[`${k}y`] = y; if (!e.altKey) { const z = k === "i" ? "o" : "i"; q[`${z}x`] = 2 * q.x - x; q[`${z}y`] = 2 * q.y - y; } } this.g.did = true; E.dirty(null); return; }
    const q = this.held; if (!q) return; q.ox = p.x; q.oy = p.y; q.ix = 2 * q.x - p.x; q.iy = 2 * q.y - p.y; E.over();
  },
  hover(E, p) { this.at = p; if (this.pts) E.over(); return "crosshair"; }, up(E) { this.held = null; if (this.g) { const d = this.g.did; this.g = null; if (d) E.commit("Changed the path"); } },
  end(E, shut) { const P = this.pts, o = this.o; this.pts = this.held = null; if (!P || P.length < 2) { E.over(); return; } const s = { kind: "path", w: 1, h: 1, pts: P, shut: !!shut, fill: o.fill ? E.fg : null, stroke: o.stroke || !o.fill ? (o.fill ? E.bg : E.fg) : null, sw: o.sw }; if (o.as === "sel") return choose(E, selection(E.doc, (g) => g.fill(shapePath(s))), o.how || "new", "Selected"); E.doc.add(layer("shape", "Path", { shape: s })); E.commit("Path"); E.dirty(null); E.panels(); },
  enter(E) { if (this.pts) { this.end(E, false); return true; } }, cancel(E) { if (!this.pts) return false; this.pts = this.held = null; E.over(); return true; }, back(E) { if (!this.pts) return false; this.pts.pop(); if (!this.pts.length) this.pts = null; E.over(); return true; },
  draw(E, g) { const l = this.path(E), P = this.pts || l?.shape.pts; if (!P) return; const v = (x, y) => E.toView(...(l ? at(l.m, x, y) : [x, y])); g.beginPath(); P.forEach((q, i) => { const a = P[i - 1]; i ? g.bezierCurveTo(...v(a.ox, a.oy), ...v(q.ix, q.iy), ...v(q.x, q.y)) : g.moveTo(...v(q.x, q.y)); }); if (l?.shape.shut) { const a = P.at(-1), q = P[0]; g.bezierCurveTo(...v(a.ox, a.oy), ...v(q.ix, q.iy), ...v(q.x, q.y)); } else if (this.pts && !this.held && this.at) { const a = P.at(-1); g.bezierCurveTo(...v(a.ox, a.oy), ...v(this.at.x, this.at.y), ...v(this.at.x, this.at.y)); } line(E, g);
    for (const q of P) { if (l || q === P.at(-1)) { g.beginPath(); g.moveTo(...v(q.ix, q.iy)); g.lineTo(...v(q.x, q.y)); g.lineTo(...v(q.ox, q.oy)); line(E, g); if (q.ox !== q.x || q.oy !== q.y) { knob(E, g, ...v(q.ix, q.iy), true); knob(E, g, ...v(q.ox, q.oy), true); } } knob(E, g, ...v(q.x, q.y)); } },
  bar(E) { const o = this.o; return [segmented(o.as, [["shape", "Make a shape"], ["sel", "Make a selection"]], (v) => { o.as = v; E.bar(); }, "What it makes"), o.as === "shape" && check("Fill", o.fill, (v) => { o.fill = v; E.bar(); }), o.as === "shape" && check("Outline", o.stroke || !o.fill, (v) => { o.stroke = v; E.bar(); }), o.as === "shape" && (o.stroke || !o.fill) && mini("Thickness", () => o.sw, (v) => { o.sw = v; }, 1, 200, 1, "px", true), h("span", { class: "dim small" }, "Click for corners, drag for curves. Click the first point to close, or press Enter")].filter(Boolean); },
};

// ---------------------------------------------------------------- cropping and looking around
const RATIO = [["free", "Any shape"], ["same", "Same as now"], ["1", "1:1 square"], [9 / 16, "9:16 tall"], [4 / 5, "4:5 portrait"], [4 / 3, "4:3"], [3 / 2, "3:2"], [16 / 9, "16:9 wide"], [21 / 9, "21:9 cinema"]];
const crop = {
  name: "Crop", icon: "crop", key: "c", o: { ratio: "free", turn: 0 }, cursor: "default",
  begin(E) { this.b = { x: 0, y: 0, w: E.doc.w, h: E.doc.h }; this.o.turn = 0; this.o.ratio = "free"; this.keep = [...walk(E.doc.layers)].map(([l]) => [l, l.m, l.mask?.m]); this.doc = E.doc; },
  leave(E) { if (this.o.turn && this.doc === E.doc) { E.doc.revert(); E.dirty(null); } this.b = null; this.g = null; this.o.turn = 0; },
  k(E) { const r = this.o.ratio; return r === "free" ? 0 : r === "same" ? E.doc.w / E.doc.h : +r; },
  fit(E) { const k = this.k(E); if (!k) return; const d = E.doc, w = Math.min(d.w, d.h * k); this.b = { x: (d.w - w) / 2, y: (d.h - w / k) / 2, w, h: w / k }; },
  hit(E, p) { const b = this.b, r = 12 * E.dpr / E.z; for (const [u, v] of KNOBS) if (Math.hypot(b.x + b.w * u - p.x, b.y + b.h * v - p.y) < r) return [u, v]; return p.x > b.x && p.y > b.y && p.x < b.x + b.w && p.y < b.y + b.h ? "in" : null; },
  down(E, p) { const w = this.hit(E, p); this.g = { w: w || "new", p, b: { ...this.b } }; },
  move(E, p, e) {
    const G = this.g; if (!G) return; const k = this.k(E) || (e.shiftKey ? G.b.w / G.b.h : 0); let b;
    if (G.w === "in") b = { ...G.b, x: G.b.x + p.x - G.p.x, y: G.b.y + p.y - G.p.y };
    else if (G.w === "new") { if (Math.hypot(p.x - G.p.x, p.y - G.p.y) * E.z < 6) return; let w = Math.abs(p.x - G.p.x), q = Math.abs(p.y - G.p.y); if (k) { if (w / q > k) q = w / k; else w = q * k; } b = { x: p.x < G.p.x ? G.p.x - w : G.p.x, y: p.y < G.p.y ? G.p.y - q : G.p.y, w, h: q }; }
    else { const [u, v] = G.w; let x0 = G.b.x, y0 = G.b.y, x1 = x0 + G.b.w, y1 = y0 + G.b.h; if (u === 0) x0 = Math.min(p.x, x1 - 1); if (u === 1) x1 = Math.max(p.x, x0 + 1); if (v === 0) y0 = Math.min(p.y, y1 - 1); if (v === 1) y1 = Math.max(p.y, y0 + 1); let w = x1 - x0, q = y1 - y0; if (k) { if (v === .5 || (u !== .5 && w / q > k)) q = w / k; else w = q * k; if (u === 0) x0 = x1 - w; else if (u === .5) x0 = G.b.x + G.b.w / 2 - w / 2; if (v === 0) y0 = y1 - q; else if (v === .5) y0 = G.b.y + G.b.h / 2 - q / 2; } b = { x: x0, y: y0, w, h: q }; }
    const t = 8 / E.z, sn = (v, L) => { for (const q of L) if (Math.abs(v - q) < t) return q; return v; }; if (!k && !e.ctrlKey) { const x0 = sn(b.x, [0]), y0 = sn(b.y, [0]); if (G.w === "in") { b.x = x0; b.y = y0; } else { const x1 = sn(b.x + b.w, [E.doc.w]), y1 = sn(b.y + b.h, [E.doc.h]); b = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; } }
    this.b = b; E.say(`${Math.round(b.w)} × ${Math.round(b.h)}`); E.over();
  },
  up(E) { this.g = null; E.say(""); },
  hover(E, p) { const w = this.hit(E, p); if (!w) return "crosshair"; if (w === "in") return "move"; const [u, v] = w; return u === .5 ? "ns-resize" : v === .5 ? "ew-resize" : u === v ? "nwse-resize" : "nesw-resize"; },
  tilt(E, a) { this.o.turn = a; const M = rot((a * Math.PI) / 180, E.doc.w / 2, E.doc.h / 2); for (const [l, m, k] of this.keep) { l.m = mul(M, m); if (l.mask) l.mask.m = mul(M, k); } E.dirty(null); },
  enter(E) { const b = this.b; if (!b) return false; const x = Math.round(b.x), y = Math.round(b.y), w = clamp(Math.round(b.w), 1, 16000), k = clamp(Math.round(b.h), 1, 16000), d = E.doc; if (!x && !y && w === d.w && k === d.h && !this.o.turn) return true; if (w * k > 1.2e8) { toast("That's too large. Keep it under 120 megapixels", true); return true; } for (const l of d.layers) place(l, shift(-x, -y)); d.w = w; d.h = k; d.sel = null; this.o.turn = 0; E.commit("Cropped"); this.begin(E); E.fit(); E.bar(); E.panels(); return true; },
  cancel(E) { if (this.o.turn) E.doc.revert(); this.begin(E); E.dirty(null); E.bar(); return true; },
  draw(E, g) { const b = this.b; if (!b) return; const [x, y] = E.toView(b.x, b.y), w = b.w * E.z, k = b.h * E.z; g.fillStyle = "rgb(12 13 16/.62)"; g.beginPath(); g.rect(0, 0, g.canvas.width, g.canvas.height); g.rect(x, y, w, k); g.fill("evenodd"); g.strokeStyle = "rgb(255 255 255/.32)"; g.lineWidth = E.dpr; g.beginPath(); for (const t of [1 / 3, 2 / 3]) { g.moveTo(x + w * t, y); g.lineTo(x + w * t, y + k); g.moveTo(x, y + k * t); g.lineTo(x + w, y + k * t); } g.stroke(); g.beginPath(); g.rect(x, y, w, k); line(E, g); for (const [u, v] of KNOBS) knob(E, g, x + w * u, y + k * v); },
  bar(E) { return [select(this.o.ratio, RATIO.map(([v, l]) => [String(v), l]), (v) => { this.o.ratio = v; this.fit(E); E.over(); }, { "aria-label": "Shape" }), mini("Straighten", () => this.o.turn, (v) => this.tilt(E, v), -45, 45, .1, "°"), btn("Crop", "check", () => this.enter(E), "main sm"), btn("Reset", null, () => this.cancel(E), "ghost"), h("span", { class: "dim small" }, "Nothing is lost: layers keep what's outside the crop")]; },
};
const hand = { name: "Move around", icon: "hand", key: "h", o: {}, cursor: "grab", down() {}, move() {}, up() {}, bar: (E) => viewBar(E) };
const zoom = { name: "Zoom", icon: "search", key: "z", o: {}, cursor: "zoom-in", down(E, p, e) { E.zoomBy(e.altKey ? 1 / 1.6 : 1.6, p); }, move() {}, up() {}, bar: (E) => viewBar(E) };
const viewBar = (E) => [btn("Fit", null, () => E.fit(), "ghost"), btn("100%", null, () => E.zoomTo(1), "ghost"), btn("200%", null, () => E.zoomTo(2), "ghost"), h("span", { class: "dim small" }, "Scroll to zoom. Hold Space and drag to move around")];

export const TOOLS = { move, marquee, lasso, wand, crop, eyedrop, brush, eraser, spot, clone, touch, bucket, gradient, text, shape, pen, hand, zoom };
export const GROUPS = [["move", "marquee", "lasso", "wand", "crop", "eyedrop"], ["brush", "eraser", "spot", "clone", "touch", "bucket", "gradient"], ["text", "shape", "pen"], ["hand", "zoom"]];
export { bg, boxOf, icon, rgbHex };
