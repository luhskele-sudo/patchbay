// How lyrics look on the big view: typefaces, words that fill in as they're sung, and what falls from them.
import { h } from "./core.js";
import { still } from "./motion.js";

export const FONTS = [["ui", "Patchbay"], ["sg", "Grotesk"], ["anton", "Poster"], ["pirata", "Gothic"], ["marker", "Marker"], ["serif", "Serif"], ["vt", "Terminal"], ["mono", "Typewriter"]];
export const FILLS = [["line", "Whole line"], ["word", "Word by word"], ["sweep", "Sweep"]];
export const FALLS = [["off", "Nothing"], ["sparks", "Sparks"], ["embers", "Embers"], ["snow", "Snow"], ["petals", "Petals"], ["hearts", "Hearts"], ["stars", "Stars"]];
export const LYRICS = { font: "ui", fill: "line", col: "text", own: "#5dff7a", shimmer: false, glow: false, beat: false, falls: "off", align: "left", near: "all", caps: "as", back: false };
const S = (name, note, o) => [name, note, { ...LYRICS, ...o }];
/** Looks that go together. The size, and softening the other lines, stay as they are. */
export const STYLES = [
  S("Classic", "", {}), S("Sparkler", "Words fill in and throw sparks", { fill: "sweep", col: "theme", shimmer: true, falls: "sparks", back: true }),
  S("Karaoke", "", { font: "sg", fill: "sweep", col: "art", align: "center", near: "few" }), S("Gothic", "After Playboi Carti", { font: "pirata", fill: "word", col: "own", own: "#ff3344", glow: true, falls: "embers" }),
  S("Billboard", "After Kanye West", { font: "anton", fill: "word", caps: "up", near: "few", beat: true }), S("Scrapbook", "After Tyler, the Creator", { font: "marker", fill: "word", col: "own", own: "#ffd23f", falls: "petals" }),
  S("Neon", "After The Weeknd", { font: "sg", fill: "sweep", col: "own", own: "#ff4fd8", glow: true, shimmer: true, align: "center" }), S("Diary", "After Frank Ocean", { font: "serif", fill: "line", caps: "low", near: "few", align: "center" }),
  S("Terminal", "", { font: "vt", fill: "sweep", col: "own", own: "#4dff88", glow: true, caps: "low" }), S("Heartbreak", "After Juice WRLD", { font: "ui", fill: "sweep", col: "own", own: "#ff86b3", falls: "hearts", back: true }),
  S("Snowfall", "", { font: "serif", fill: "sweep", falls: "snow", align: "center", near: "few" }), S("Spotlight", "One line at a time", { font: "sg", fill: "word", align: "center", near: "one", beat: true }),
];

const WIDE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uff66-\uff9f]/;
/** Splits a line into words and says when each is sung. Without times of its own, the length of the words decides. */
export function split(l, end) {
  const raw = [];                                                                // [text, start or null]
  const cutUp = (t, at) => { for (const w of t.match(/\s+|\S+/g) || []) if (/^\s/.test(w)) raw.push([" "]); else if (WIDE.test(w)) for (const c of w) raw.push([c, at]); else raw.push([w, at]); };
  if (l.words) for (const [at, t] of l.words) cutUp(t, at); else cutUp(l.text, null);
  let deep = 0; const toks = [], items = raw.map(([t, at]) => {
    if (t === " ") return " ";
    if (/^["'“]?[([]/.test(t)) deep = 1; const k = { t, at, back: deep > 0 }; if (/[)\]]["'”,.!?]*$/.test(t)) deep = 0; toks.push(k); return k;
  });
  if (!toks.length) return { items: [], toks };
  if (deep) for (const k of toks) k.back = false;                                // a bracket that never closes isn't a second voice
  if (l.words) {
    toks.forEach((k, i) => { let j = i + 1; while (j < toks.length && toks[j].at === k.at) j++; let a = i; while (a > 0 && toks[a - 1].at === k.at) a--; const to = Math.min(toks[j]?.at ?? k.at + .7 * (j - a), k.at + 2.5 * (j - a)); k.a = k.at + ((to - k.at) * (i - a)) / (j - a); k.b = k.at + ((to - k.at) * (i - a + 1)) / (j - a); });
  } else {
    const size = (t) => (WIDE.test(t) ? 2.4 : t.length + 1.2), all = toks.reduce((n, k) => n + size(k.t), 0), took = Math.max(.25, Math.min((end - l.t) * .93, all / 7 + .5));   // a long gap after a line is a pause, not slow singing
    let n = 0; for (const k of toks) { k.a = l.t + (n / all) * took; n += size(k.t); k.b = l.t + (n / all) * took; }
  }
  return { items, toks };
}
/** The parts of one line, ready to go inside its paragraph. */
export function words(l, end, o) {
  if (o.fill === "line" && !l.words && !o.back) { l.toks = null; return l.text; }
  const { items, toks } = split(l, end), main = toks.some((k) => !k.back), out = []; let box = null;
  l.toks = o.fill === "line" && !l.words ? null : toks;
  for (const k of items) {
    if (k === " ") { (box || { append: (x) => out.push(x) }).append(" "); continue; }
    k.el = h("span", { class: !l.toks ? null : /[\u0590-\u08ff]/.test(k.t) ? "w rtl" : "w" }, k.t); k.v = -1;
    if (k.back && o.back) { if (!box) out.push((box = h("span", { class: main ? "bv apart" : "bv" }))); box.append(k.el); } else { box = null; out.push(k.el); }
  }
  return out;
}
/** Light the words of a line up to time t. Returns the word being sung. */
export function singTo(l, t, sweep) {
  let now = null;
  for (const k of l.toks || []) {
    const u = t >= k.b ? 1 : t <= k.a ? 0 : (t - k.a) / (k.b - k.a), v = sweep ? u : u > 0 ? 1 : 0;
    if (u > 0 && u < 1) now = k;
    if (k.v === v) continue;
    k.el.classList.toggle("sung", v === 1); k.el.classList.toggle("now", v > 0 && v < 1);
    if (v > 0 && v < 1) k.el.style.setProperty("--p", `${(v * 100).toFixed(1)}%`);
    k.v = v;
  }
  if (now) now.u = (t - now.a) / (now.b - now.a);
  return now;
}
export function hush(l) { for (const k of l.toks || []) { if (k.v > 0) k.el.classList.remove("sung", "now"); k.v = -1; } }
/** Put the chosen look on an element that holds lyrics. */
export function dressLyrics(el, o) {
  Object.assign(el.dataset, { font: o.font, fill: o.fill, col: o.col, align: o.align, near: o.near, caps: o.caps, glow: o.glow ? "on" : "off", shimmer: o.shimmer ? "on" : "off", beat: o.beat ? "on" : "off" });
  el.style.setProperty("--lown", o.own);
}

/** What falls from the words. It draws only while something is in the air. */
export class Falling {
  constructor(host) { this.host = host; this.c = h("canvas", { class: "falls", "aria-hidden": "true" }); this.l = []; this.last = 0; }
  size() { const k = Math.min(2, devicePixelRatio), w = Math.round(this.host.clientWidth * k), hh = Math.round(this.host.clientHeight * k); this.k = k; if (this.c.width !== w || this.c.height !== hh) { this.c.width = w; this.c.height = hh; } return w > 0 && hh > 0; }
  /** Called while a song plays. `word` is what is being sung, `line` the paragraph it's in. */
  feed(kind, word, line, ink) {
    const now = performance.now(), gap = now - (this.fed || 0); if (kind === "off" || still() || gap < 28) return;
    this.fed = now; this.kind = kind; this.ink = ink;
    const rate = { sparks: 46, embers: 22, snow: 15, petals: 5, hearts: 6, stars: 13 }[kind]; this.due = Math.min(4, (this.due || 0) + Math.min(gap, 100) * rate / 1000);
    if (this.due < 1 || this.l.length > 170) return;
    if (!this.c.isConnected) this.host.append(this.c);
    if (!this.l.length && !this.size()) return;
    const box = this.host.getBoundingClientRect(); let r = null;
    if (kind !== "snow") {
      if (word?.el) { const q = word.el.getBoundingClientRect(); r = { x: q.left + q.width * (word.el.classList.contains("rtl") ? 1 - word.u : word.u), w: 8, y: q.top + q.height * .3, h: q.height * .45 }; }
      else if (line) { const all = [...line.getClientRects()], q = all[0]; if (q) { const g = document.createRange(); g.selectNodeContents(line); const f = [...g.getClientRects()], z = f[Math.floor(Math.random() * f.length)] || q; r = { x: z.left, w: z.width, y: z.top + z.height * .3, h: z.height * .5 }; } }
      if (!r || r.y < box.top || r.y > box.bottom) { this.due = 0; return; }
    }
    for (; this.due >= 1; this.due--) this.l.push(this.born(kind, r, box));
    if (!this.raf) { this.last = now; this.raf = requestAnimationFrame((n) => this.draw(n)); }
  }
  born(kind, r, box) {
    const R = Math.random, x = r ? r.x - box.left + R() * r.w : R() * box.width, y = r ? r.y - box.top + R() * r.h : -8, o = { kind, x, y, age: 0, a: R() * 6.28, spin: (R() - .5) * 3, hue: R() };
    if (kind === "sparks") return Object.assign(o, { vx: (R() - .45) * 90, vy: -30 - R() * 80, g: 230, s: .8 + R() * 1.3, life: .9 + R() * 1.3 });
    if (kind === "embers") return Object.assign(o, { vx: (R() - .5) * 34, vy: -22 - R() * 46, g: -9, s: 1 + R() * 1.9, life: 1.5 + R() * 1.8, sway: 16 });
    if (kind === "snow") return Object.assign(o, { vx: (R() - .5) * 12, vy: 26 + R() * 42, g: 0, s: 1 + R() * 2.2, life: 26, sway: 14 });
    if (kind === "petals") return Object.assign(o, { vx: 10 + R() * 26, vy: 8 + R() * 20, g: 14, s: 4 + R() * 4, life: 4.5 + R() * 2, sway: 30 });
    if (kind === "hearts") return Object.assign(o, { vx: (R() - .5) * 26, vy: -26 - R() * 34, g: -5, s: 4 + R() * 5, life: 2 + R() * 1.4, sway: 16, a: (R() - .5) * .6, spin: (R() - .5) * .5 });
    return Object.assign(o, { vx: (R() - .5) * 70, vy: -20 - R() * 46, g: 62, s: 2.5 + R() * 3.6, life: 1.4 + R() * 1.2 });
  }
  draw(n) {
    const dt = Math.min(.05, (n - this.last) / 1000), g = this.c.getContext("2d"), H = this.c.height / this.k; this.last = n; this.raf = 0;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.c.width, this.c.height);
    this.l = this.l.filter((p) => (p.age += dt) < p.life && p.y < H + 14);
    for (const p of this.l) {
      p.vy += p.g * dt; p.x += (p.vx + (p.sway ? Math.sin(p.age * 2.1 + p.hue * 9) * p.sway : 0)) * dt; p.y += p.vy * dt; p.a += p.spin * dt;
      const left = 1 - p.age / p.life, s = p.s; g.setTransform(this.k, 0, 0, this.k, p.x * this.k, p.y * this.k);
      g.globalAlpha = Math.min(1, left * 1.8) * (p.kind === "snow" ? .75 : .95); g.fillStyle = p.kind === "snow" ? this.ink.plain : p.kind === "sparks" || p.kind === "stars" ? (p.hue < .5 ? this.ink.plain : this.ink.c) : this.ink.c;
      g.beginPath();
      if (p.kind === "petals") { g.rotate(p.a); g.scale(1, .35 + .65 * Math.abs(Math.sin(p.age * 1.7 + p.hue * 6))); g.moveTo(0, -s); g.bezierCurveTo(s * .9, -s * .5, s * .7, s * .8, 0, s); g.bezierCurveTo(-s * .7, s * .8, -s * .9, -s * .5, 0, -s); }
      else if (p.kind === "hearts") { g.rotate(p.a); g.moveTo(0, s); g.bezierCurveTo(-s * 1.7, -s * .2, -s * .8, -s * 1.3, 0, -s * .4); g.bezierCurveTo(s * .8, -s * 1.3, s * 1.7, -s * .2, 0, s); }
      else if (p.kind === "stars") { g.rotate(p.a); for (let i = 0; i < 8; i++) { const q = i % 2 ? s * .34 : s, a = (i / 8) * 6.2832; g.lineTo(Math.cos(a) * q, Math.sin(a) * q); } }
      else g.arc(0, 0, s, 0, 6.2832);
      g.fill();
    }
    if (this.l.length && this.c.isConnected) this.raf = requestAnimationFrame((x) => this.draw(x)); else { this.l = []; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.c.width, this.c.height); }
  }
  clear() { this.l = []; this.due = 0; }
}
