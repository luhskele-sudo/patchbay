// The Spectrum page: what a file's sound contains, alone or against another file.
import { S, api, attempt, btn, busy, bytes, check, clamp, clock, describe, emptyState, field, go, h, icon, iconBtn, modal, panel, pick, segmented, select, slider, toast, url } from "./core.js";
import { move, opened, setLight } from "./motion.js";
import { GUIDES, GUIDE_NAME, claimed, KHZ, edges, guideFor, held, OPUS_LINE, opusLine, reach, usual, verdict } from "./quality.js";

const PAL = {
  heat: [[0, 0, 0, 0], [.14, 0, 0, 54], [.3, 70, 0, 120], [.45, 160, 0, 120], [.6, 238, 10, 40], [.72, 255, 90, 0], [.85, 255, 214, 20], [1, 255, 255, 236]],
  ocean: [[0, 4, 8, 20], [.25, 24, 34, 92], [.5, 22, 110, 148], [.75, 82, 200, 142], [1, 252, 250, 190]],
  grey: [[0, 0, 0, 0], [1, 255, 255, 255]],
};
// Normal or Strict, shared by this page, Check many and Match original.
export function strictBox() {
  const s = S.settings, w = h("div", { style: { display: "grid", gap: "10px" } });
  let tm;
  const put = (x) => { Object.assign(S.settings, x); draw(); clearTimeout(tm); tm = setTimeout(attempt(async () => { await api("settings", x); S.pages.spectrum?.rejudge(); S.pages.convert?.replan(); for (const p of ["audio", "video"]) { const e = S.pages[p]; if (e) { e.pl = null; if (e.f) e.plan(); } } }), 180); };
  const draw = () => w.replaceChildren(segmented(String(S.settings.strict), [["false", "Normal"], ["true", "Strict"]], (v) => put({ strict: v === "true" }), "How to judge quality"),
    h("p", { class: "dim small" }, S.settings.strict ? "Judges by what is there for most of the song. Spikes and short bursts don't count. Dark music and variable-bitrate MP3s can score lower than they deserve." : "Judges by the highest edge that holds real sound, even if only parts of the song reach it."), S.settings.strict ? sl : "");
  const sl = slider({ label: "Must be there for at least", min: 20, max: 90, step: 5, def: 50, unit: "% of the song", get: () => S.settings.share, set: (v) => { if (v !== S.settings.share) { S.settings.share = v; clearTimeout(tm); tm = setTimeout(() => put({ share: v }), 200); } } });
  draw();
  return w;
}
const lut = {};
function colours(name) {
  if (lut[name]) return lut[name];
  const o = new Uint8Array(768), p = PAL[name];
  for (let i = 0; i < 256; i++) { const x = i / 255, j = Math.max(1, p.findIndex((q) => q[0] >= x)), [a, b] = [p[j - 1], p[j]], f = (x - a[0]) / (b[0] - a[0]); for (let c = 0; c < 3; c++) o[i * 3 + c] = a[c + 1] + (b[c + 1] - a[c + 1]) * f; }
  return (lut[name] = o);
}
const A_COL = [255, 176, 46], B_COL = [64, 196, 255];
const rgb = (c) => `rgb(${c})`;
const NONE = -400;
const PAD = { l: 52, r: 58, t: 26, b: 24 };

export class Spectrum {
  constructor() {
    const u = S.settings.ui?.spectrum || {};
    this.u = { n: 2048, win: "hann", pal: "heat", floor: -120, bar: true, line: true, opus: true, log: false, thr: 12, match: true, avg: true, ...u };
    this.s = [null, null]; this.view = null; this.mode = "stack"; this.hi = false; this.off = 0; this.ch = "m"; this.split = .5; this.guide = "auto"; this.hear = 0;
    this.el = h("section", { class: "page", "data-tab": "spectrum", "aria-label": "Spectrum" });
    this.empty();
    const loop = () => { if (S.tab === "spectrum" && this.playing()) this.over(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }
  remember() { clearTimeout(this.sv); this.sv = setTimeout(() => { S.settings.ui = { ...S.settings.ui, spectrum: this.u }; api("settings", { ui: S.settings.ui }).catch(() => {}); }, 400); }
  empty() {
    setLight("spectrum", null);
    opened(this.el, false);
    this.el.replaceChildren(h("div", { class: "body", style: { "grid-row": "1/3", "padding-top": "20px" } }, emptyState({ title: "See what a file really contains", text: "Draws every frequency in a song over time, shows where the encoder cut it off, and tells you what quality that points to. Drop two files together to compare them.", tone: "spectrum", left: ["320", "flac", "160"], right: ["20 kHz", "real?", "16 kHz"],
      buttons: [btn("Choose a file", "folder-open", attempt(() => this.choose(0)), "main"), btn("Compare two files", "columns-2", attempt(() => this.choose(0, true))), btn("Check many files", "list-checks", attempt(() => this.many()))] })));
  }
  fade() { move(this.c, [{ opacity: .35 }, { opacity: 1 }], { duration: 240 }); }
  enter() { this.draw(); }
  leave() { this.stop(); }
  async choose(slot, both) {
    const f = (await pick(["audio", "video"], both ? "Choose two files to compare" : "Choose a file")).filter((x) => x.acodec);
    if (!f.length) return;
    if (both && f.length < 2) { await this.load(f[0]); toast("Now choose the second file"); const g = (await pick(["audio", "video"], "Choose the second file")).filter((x) => x.acodec); if (g[0]) await this.put(1, g[0]); return; }
    if (slot === 0 && f.length > 1) return this.pair(f[0], f[1]);
    await this.put(slot, f[0]);
  }
  async accept(files) {
    const f = files.filter((x) => x.acodec);
    if (!f.length) return toast("That file has no sound to look at", true);
    if (f.length > 1) return this.pair(f[0], f[1]);
    await this.load(f[0]);
    toast("Drop two files together to compare them");
  }
  async load(f) { this.s[1] = null; this.off = 0; this.hear = 0; await this.put(0, f); }
  async pair(a, b) { this.off = 0; this.hear = 0; this.s = [{ f: a }, { f: b }]; this.view = null; this.hi = true; this.stop(true); this.build(); await this.analyse(); }
  async put(slot, f) {
    this.stop(true);
    this.s[slot] = { f }; this.view = null; this.off = 0;
    if (slot === 1) this.hi = true;
    this.build(); await this.analyse();
  }
  clear() {
    const keep = this.loaded && { s: this.s, off: this.off, gain: this.gain, fit: this.fit, hi: this.hi };
    this.token = {}; this.workers?.forEach((w) => w.terminate()); clearTimeout(this.rt);
    this.stop(true); this.ro?.disconnect(); this.s = [null, null]; this.view = null; this.z = [null, null]; this.at = null; this.box = null; this.o = null; this.sb = null; this.hear = 0;
    this.empty();
    toast(keep && keep.s[1] ? "Closed both files" : "Closed the file", false, keep ? { label: "Bring back", run: () => { if (this.files.length) return; Object.assign(this, keep); this.build(); this.rejudge(); } } : undefined);
  }
  get two() { return !!this.s[1]; }
  get loaded() { return this.files.length > 0 && this.files.every((x) => x.m); }
  get files() { return this.s.filter(Boolean); }

  // ---------------------------------------------------------------- analysis
  run(slot, t0, t1, cols, tell) {
    const s = this.s[slot], w = new Worker("/ui/spectrum-worker.js");
    (this.workers ||= new Set()).add(w);
    return new Promise((ok, no) => {
      w.onerror = () => no(new Error("The analysis stopped unexpectedly"));
      w.onmessage = ({ data: d }) => { if (d.p != null) tell?.(d.p); if (d.error) no(new Error(d.error)); if (d.done) ok(d.done); };
      const whole = t0 <= 0 && t1 >= s.f.duration;
      w.postMessage({ url: url(`/pcm/${s.f.id}`) + (whole ? "" : `&a=${t0.toFixed(4)}&b=${t1.toFixed(4)}`), rate: s.f.rate, n: this.u.n, t0, t1, cols, channel: this.ch, win: this.u.win });
    }).finally(() => { w.terminate(); this.workers.delete(w); });
  }
  async analyse() {
    const my = (this.token = {}), fs = this.files, bar = h("i"), wait = h("div", { class: "busy" }, h("p", {}, fs.length > 1 ? "Reading both files" : "Reading the file"), h("div", { class: "bar" }, bar)), p = [0, 0];
    this.workers?.forEach((w) => w.terminate()); this.workers?.clear();
    this.box.querySelector(".busy")?.remove(); this.box.append(wait);
    this.z = [null, null];
    try {
      const spc = Math.max(...fs.map((x) => x.f.duration)) / 1700;
      await Promise.all(fs.map(async (x, i) => {
        const m = await this.run(i, 0, x.f.duration, Math.max(20, Math.ceil(x.f.duration / spc)), (v) => { p[i] = v; bar.style.width = `${((p[0] + p[1]) / fs.length) * 100}%`; });
        if (this.token !== my) return;
        x.m = m; const e = edges(m.avg, m.rate); x.full = e.cut; x.trace = e.trace; x.top = reach(m.avg, m.rate); x.opus = opusLine(usual(m), m.rate); this.judge(x);
      }));
      if (this.token !== my) return;
      if (this.two) { this.align(); this.level(); }
      wait.remove(); this.info(); this.draw();
      fs.forEach((x) => x.lufs === undefined && api("loudness", { id: x.f.id }).then((r) => { x.lufs = r.lufs; if (this.token === my) this.info(); }).catch(() => { x.lufs = null; }));
    } catch (e) { if (this.token === my) { wait.replaceChildren(h("p", { class: "bad" }, e.message)); toast(e.message, true); } }
  }
  // apply the Normal or Strict choice to a finished analysis
  judge(x) {
    const st = S.settings, s = edges(held(x.m, st.share), x.m.rate).cut;
    x.solid = s ? Math.min(s, x.full || s) : x.full;
    x.cut = st.strict ? x.solid : x.full;
    x.line = this.trace(x.m);
  }
  rejudge() {
    if (this.sb && !this.sb.contains(document.activeElement)) { const n = strictBox(); this.sb.replaceWith(n); this.sb = n; }   // changed from Settings
    if (!this.loaded) return; this.files.forEach((x) => this.judge(x)); this.info(); this.draw(); }
  // cut-off through time, in steps of a few seconds
  trace(m) {
    const spc = (m.t1 - m.t0) / m.cols, w = Math.max(1, Math.round(4 / spc)), out = [];
    for (let c = 0; c + w / 2 <= m.cols; c += w) {
      const e = Math.min(m.cols, c + w), a = new Float64Array(m.bins);
      let db;
      if (S.settings.strict) {
        const t = new Float32Array(e - c), at = Math.min(t.length - 1, Math.floor(t.length * (1 - S.settings.share / 100)));
        for (let k = 0; k < m.bins; k++) { for (let x = c; x < e; x++) t[x - c] = m.grid[x * m.bins + k]; t.sort(); a[k] = t[at]; }
        db = a;
      } else {
        for (let x = c; x < e; x++) for (let k = 0; k < m.bins; k++) a[k] += 10 ** (m.grid[x * m.bins + k] / 10);
        db = a.map((v) => 10 * Math.log10(v / (e - c) + 1e-16));
      }
      out.push([m.t0 + c * spc, m.t0 + e * spc, edges(db, m.rate).cut]);
    }
    return out;
  }
  // slide B until its loudness pattern sits on A's
  align() {
    const lg = (e) => Float32Array.from(e, (v) => Math.max(-70, 10 * Math.log10(v + 1e-9)));
    const thin = (e, k) => { const o = new Float32Array(Math.floor(e.length / k)); for (let i = 0; i < o.length; i++) { let s = 0; for (let j = 0; j < k; j++) s += e[i * k + j]; o[i] = s / k; } return o; };
    const [a, b] = [this.s[0].m.env, this.s[1].m.env];
    const corr = (x, y, lag) => { // y[i] sits at x[i+lag]
      const i0 = Math.max(0, -lag), i1 = Math.min(y.length, x.length - lag), n = i1 - i0;
      if (n < Math.min(x.length, y.length) * .4 || n < 8) return -1;
      let sx = 0, sy = 0, xx = 0, yy = 0, xy = 0;
      for (let i = i0; i < i1; i++) { const p = x[i + lag], q = y[i]; sx += p; sy += q; xx += p * p; yy += q * q; xy += p * q; }
      return (xy - (sx * sy) / n) / Math.sqrt(Math.max(1e-9, (xx - (sx * sx) / n) * (yy - (sy * sy) / n)));
    };
    const A = lg(thin(a, 10)), B = lg(thin(b, 10)), lim = Math.min(900, Math.floor(Math.max(A.length, B.length) * .6));
    let best = [-2, 0];
    for (let l = -lim; l <= lim; l++) { const c = corr(A, B, l); if (c > best[0] + 1e-6) best = [c, l]; }
    const fa = lg(a), fb = lg(b);
    let fine = [-2, 0];
    if (best[0] > .45) for (let l = best[1] * 10 - 14; l <= best[1] * 10 + 14; l++) { const c = corr(fa, fb, l); if (c > fine[0] + 1e-6) fine = [c, l]; }
    this.fit = Math.max(best[0], fine[0]);
    this.off = this.fit > .45 ? fine[1] / 100 : 0;
    if (Math.abs(this.off) < .015) this.off = 0;
  }
  // the usual level difference, so a louder copy isn't marked as different everywhere
  level() {
    const [x, y] = this.s, a = x.m, b = y.m, d = [], sa = (a.t1 - a.t0) / a.cols, sb = (b.t1 - b.t0) / b.cols;
    for (let c = 0; c < a.cols; c += 5) {
      const cb = Math.floor(((c + .5) * sa - this.off) / sb);
      if (cb < 0 || cb >= b.cols) continue;
      for (let f = 200; f < 10000; f *= 1.25) { const p = a.grid[c * a.bins + Math.round((f / a.rate) * a.n)], q = b.grid[cb * b.bins + Math.round((f / b.rate) * b.n)]; if (p > -85 && q > -85) d.push(p - q); }
    }
    d.sort((p, q) => p - q);
    this.gain = d.length > 50 ? d[d.length >> 1] : 0;
  }

  // ---------------------------------------------------------------- page
  build() {
    setLight("spectrum", this.s[0].f.cover ? url(`/thumb/${this.s[0].f.id}`) : null);
    const [a, b] = this.s, set = (k) => (v) => { this.u[k] = v; this.remember(); this.draw(); }, redo = (k) => (v) => { this.u[k] = isNaN(+v) ? v : +v; this.remember(); attempt(() => this.analyse())(); };
    const slot = (i) => { const x = this.s[i]; return h("div", { class: "slot", style: { "--c": rgb(i ? B_COL : A_COL) } }, this.two && h("b", {}, i ? "B" : "A"), h("div", { class: "t" }, h("h1", { title: x.f.name }, x.f.name), h("div", { class: "dim small" }, describe(x.f)))); };
    const mode = this.two && segmented(this.mode, [["stack", "Both"], ["split", "Slide across"], ["diff", "Only differences"]], (v) => { this.mode = v; this.fade(); this.draw(); }, "How to compare");
    this.hiB = this.two && btn("Highlight differences", "scan-eye", () => { this.hi = !this.hi; this.hiB.setAttribute("aria-pressed", this.hi); this.fade(); this.draw(); }, "", { "aria-pressed": String(this.hi), title: "Greys out what matches and colours what doesn't (D)" });
    this.playB = h("button", { class: "playb", type: "button", title: "Play or pause (Space)", onclick: attempt(() => this.toggle()) }, icon("play"));
    this.abB = this.two && btn("Hearing A", null, () => this.flip(), "ab", { title: "Switch between the files while playing (X)" });
    this.read = h("div", { class: "dim small rd" });
    this.box = h("div", { class: "stage spec" });
    this.c = h("canvas", { "aria-label": "Spectrogram" }); this.o = h("canvas", { style: { cursor: "crosshair" } });
    this.box.append(this.c, this.o);
    this.av = h("canvas", { "aria-label": "Average level at each frequency" });
    this.avb = h("div", { class: "avg", hidden: !this.u.avg }, this.av);
    this.panels = h("div", { class: "panels" });
    this.vd = h("div", { style: { display: "grid", gap: "14px" } }); this.facts = h("div");
    const cmp = this.two && panel("Comparison", true, (this.cmp = h("div", { style: { display: "grid", gap: "6px" } })), (this.thr = slider({ label: "Count as different above", min: 3, max: 40, step: 1, def: 12, unit: "dB", get: () => this.u.thr, set: set("thr") })),
      check("Match loudness first", this.u.match, set("match")), (this.offS = slider({ label: "Move B by", min: -120, max: 120, step: .01, def: 0, unit: "s", digits: 2, get: () => this.off, set: (v) => { this.off = v; this.level(); this.draw(); this.info(); } })),
      h("div", { class: "row wrap" }, btn("Line up automatically", null, () => { this.align(); this.level(); this.offS.sync(); this.draw(); this.info(); }), btn("Swap A and B", "arrow-left-right", () => { this.stop(true); this.s.reverse(); this.off = -this.off; this.gain = -this.gain; this.z = [null, null]; this.build(); this.info(); this.draw(); })));
    this.panels.append(panel("Quality", true, (this.sb = strictBox()), this.vd), ...(cmp ? [cmp] : []), panel("Figures", true, this.facts),
      panel("Display", false, h("div", { class: "two" }, field("Channel", select(this.ch, [["m", "Both"], ["l", "Left"], ["r", "Right"], ["s", "Difference (side)"]], (v) => { this.ch = v; attempt(() => this.analyse())(); })), field("Colours", select(this.u.pal, [["heat", "Heat"], ["ocean", "Ocean"], ["grey", "Greyscale"]], set("pal"))),
        field("Detail", select(this.u.n, [[1024, "Sharper in time"], [2048, "Balanced"], [4096, "Sharper in pitch"], [8192, "Finest pitch"]], redo("n"))), field("Window", select(this.u.win, [["hann", "Hann"], ["hamming", "Hamming"], ["blackman", "Blackman-Harris"]], redo("win"))),
        field("Frequency scale", select(this.u.log ? "1" : "0", [["0", "Even"], ["1", "Musical"]], (v) => set("log")(v === "1"))), field("Quality bar for", select(this.guide, [["auto", "This file's type"], ...Object.entries(GUIDE_NAME)], (v) => { this.guide = v; this.draw(); }))),
        slider({ label: "Quietest level shown", min: -160, max: -50, step: 5, def: -120, unit: "dB", get: () => this.u.floor, set: set("floor") }), check("Quality bar", this.u.bar, set("bar")), check("Cut-off line", this.u.line, set("line"), "Traces where the sound stops, a few seconds at a time. A jump often means parts from different sources"), check("Opus line", this.u.opus, set("opus"), "Marks the faint line at 15.6 kHz that Opus leaves behind, also in files made from it later. YouTube uses Opus"), check("Average level graph", this.u.avg, (v) => { set("avg")(v); this.avb.hidden = !v; this.draw(); })));
    opened(this.el);
    this.el.replaceChildren(h("div", { class: "head" }, h("div", { class: "slots" }, slot(0), this.two && slot(1)), btn("Open", "folder-open", attempt(() => this.choose(0))), this.two ? btn("Stop comparing", null, attempt(async () => { this.stop(true); this.s[1] = null; this.view = null; this.z = [null, null]; this.build(); this.info(); this.draw(); }), "ghost") : btn("Compare with", "columns-2", attempt(() => this.choose(1))), btn("Clear", "x", () => this.clear(), "ghost", { title: "Close everything and go back to the start" })),
      h("div", { class: "body" }, this.two && h("div", { class: "trans", style: { "padding-top": 0 } }, mode, this.hiB), this.box, h("div", { class: "trans" }, this.playB, this.abB, this.read, h("div", { class: "sp" }), iconBtn("Zoom out", "zoom-out", () => this.zoom(2)), iconBtn("Zoom in (or scroll on the picture)", "zoom-in", () => this.zoom(.5)), btn("Whole song", null, () => { this.view = null; this.z = [null, null]; this.draw(); }, "ghost")), this.avb),
      h("aside", { class: "side glass" }, this.panels, h("div", { class: "foot" }, h("div", { class: "two" }, btn("Save picture", "image", attempt(() => this.picture())), btn("Check many", "list-checks", attempt(() => this.many()))))));
    if (mode) mode.style.width = "360px";
    this.o.addEventListener("pointerdown", (e) => this.down(e)); this.o.addEventListener("pointermove", (e) => this.move(e));
    this.o.addEventListener("pointerleave", () => { this.at = null; this.read.textContent = ""; this.over(); });
    this.o.addEventListener("dblclick", () => { this.view = null; this.z = [null, null]; this.draw(); });
    this.o.addEventListener("wheel", (e) => { e.preventDefault(); if (!this.loaded) return; const p = this.plot(e.offsetX, e.offsetY); const k = Math.exp(clamp(e.deltaY, -120, 120) * .003); if (e.shiftKey) this.pan((e.deltaY || e.deltaX) / 900); else if (e.offsetX < PAD.l + this.barW) this.zoomF(k, p.f); else this.zoom(k, p.t); }, { passive: false });
    // the picture stretches while the window changes size, then is worked out again once it stops
    let tm; this.ro?.disconnect(); this.ro = new ResizeObserver(() => { clearTimeout(tm); tm = setTimeout(() => this.draw(), this.sized ? 110 : 0); this.sized = true; }); this.ro.observe(this.box);
  }
  info() {
    if (!this.loaded) return;
    const V = this.files.map((x) => verdict(x.f, x.cut, x.top, x.trace, { on: S.settings.strict, solid: x.solid, full: x.full }, x.opus)), db = (v) => (v > 0 ? `${(20 * Math.log10(v)).toFixed(1)} dB` : "Silent");
    this.vd.replaceChildren(...this.files.map((x, i) => {
      const cs = [...new Set(x.line.map((l) => l[2]).filter(Boolean).map((v) => Math.round(v / 500)))], jump = cs.length > 1 && Math.max(...cs) - Math.min(...cs) >= 3;
      return h("div", { class: "vd " + V[i].mood, style: { "--c": rgb(i ? B_COL : A_COL) } }, h("div", { class: "row" }, this.two && h("b", { class: "ab" }, i ? "B" : "A"), icon(V[i].mood === "bad" ? "triangle-alert" : "check"), h("b", {}, V[i].title)), h("p", { class: "small" }, V[i].text), V[i].note ? h("p", { class: "small dim" }, V[i].note) : jump && !S.settings.strict && h("p", { class: "small dim" }, "The cut-off changes during the song. Parts may come from different sources, or the encoder dropped the highest sounds where it ran short of bits."));
    }), h("p", { class: "dim small" }, "A cut-off is strong evidence, not proof. Quiet or old recordings can stop early by themselves."));
    const rows = [["Highest edge", (x) => (x.full ? `${(x.full / 1000).toFixed(2)} kHz` : "None found")], ["Solid up to", (x) => (x.solid ? `${(x.solid / 1000).toFixed(2)} kHz` : "The top")], ["Opus line", (x) => (x.opus ? `${(x.opus / 1000).toFixed(1)} kHz` : "None found")], ["Faint traces to", (x) => (x.trace ? `${(x.trace / 1000).toFixed(1)} kHz` : x.top > (x.full || x.m.rate) + 700 ? `${(x.top / 1000).toFixed(1)} kHz` : "None")], ["Codec", (x) => x.f.acodec.toUpperCase().replace("PCM_", "PCM ")], ["Bitrate", (x) => (claimed(x.f) ? `${claimed(x.f)} kbps` : "")], ["Sample rate", (x) => `${x.f.rate / 1000} kHz`],
      ["Length", (x) => clock(x.m.seconds, 2)], ["Loudness", (x) => (x.lufs === undefined ? "Measuring" : x.lufs == null ? "" : `${x.lufs.toFixed(1)} LUFS`)], ["Peak", (x) => db(Math.max(...x.m.stats.peak))], ["Average level", (x) => db(Math.max(...x.m.stats.rms))], ["Clipped spots", (x) => (x.m.stats.clip ? x.m.stats.clip.toLocaleString() : "None")], ["Stereo", (x) => (x.f.channels === 1 ? "Mono" : x.m.stats.mono ? "Both sides identical" : "Yes")], ["File size", (x) => bytes(x.f.size)]];
    this.facts.replaceChildren(h("div", { class: "facts" + (this.two ? " two2" : "") }, this.two && [h("span"), h("b", { style: { color: rgb(A_COL) } }, "A"), h("b", { style: { color: rgb(B_COL) } }, "B")], rows.map(([l, f]) => { const v = this.files.map(f); return [h("span", { class: "dim" }, l), ...v.map((t) => h("span", { class: this.two && v[0] !== v[1] ? "df" : "" }, t || "Unknown"))]; })));
    if (this.two && this.cmp) this.offS.sync();
    this.summary();
  }
  summary() {
    if (!this.two || !this.cmp || !this.dstat) return;
    const [a, b] = this.s, d = this.dstat, T = [];
    if (this.fit <= .45) T.push("These don't seem to be the same recording, so they weren't lined up. Use “Move B by” to try by hand.");
    else if (this.off) T.push(`B was moved ${Math.abs(this.off).toFixed(2)} seconds ${this.off > 0 ? "later" : "earlier"} to line up.`);
    else T.push("The files already line up.");
    if (Math.abs(this.gain) >= .5) T.push(`${this.gain > 0 ? "A" : "B"} is ${Math.abs(this.gain).toFixed(1)} dB louder${this.u.match ? ", which is allowed for in the picture" : ""}.`);
    const pct = (v) => (v > .995 && v < 1 ? "over 99%" : v > 0 && v < .005 ? "under 1%" : `${Math.round(v * 100)}%`);
    T.push(d.all < .001 ? "No visible differences at this setting." : `${pct(d.all)} of the picture differs. A has more in ${pct(d.a)}, B in ${pct(d.b)}.`);
    const hi = (x) => x.cut || x.top;
    if (Math.abs(hi(a) - hi(b)) > 700) T.push(`${hi(a) > hi(b) ? "A" : "B"} keeps more of the highs, reaching ${(Math.max(hi(a), hi(b)) / 1000).toFixed(1)} kHz against ${(Math.min(hi(a), hi(b)) / 1000).toFixed(1)}.`);
    if (d.spans.length) T.push(`Most different: ${d.spans.map(([p, q]) => `${clock(p, 0)} to ${clock(q, 0)}`).join(", ")}.`);
    this.cmp.replaceChildren(...T.map((t) => h("p", { class: "small" }, t)), h("div", { class: "row small dim" }, h("i", { class: "key", style: { background: rgb(A_COL) } }), "More in A", h("i", { class: "key", style: { background: rgb(B_COL) } }), "More in B"));
  }

  // ---------------------------------------------------------------- geometry
  full() {
    const [a, b] = this.s;
    return { t0: this.two ? Math.min(0, this.off) : 0, t1: this.two ? Math.max(a.f.duration, b.f.duration + this.off) : a.f.duration, f0: 0, f1: Math.max(...this.files.map((x) => x.f.rate / 2)) };
  }
  get v() { return this.view || this.full(); }
  get barW() { return this.u.bar ? 74 : 0; }
  plots(W, H) {
    const x = PAD.l + this.barW, w = Math.max(10, W - x - PAD.r), n = this.two && this.mode === "stack" ? 2 : 1, gap = 24, hh = Math.max(10, (H - PAD.t - PAD.b - gap * (n - 1)) / n);
    return Array.from({ length: n }, (_, i) => ({ i, x, y: PAD.t + i * (hh + gap), w, h: hh }));
  }
  fy(f, p, v = this.v) { if (!this.u.log) return p.y + p.h * (1 - (f - v.f0) / (v.f1 - v.f0)); const a = Math.max(20, v.f0), b = v.f1; return p.y + p.h * (1 - Math.log(Math.max(f, 1) / a) / Math.log(b / a)); }
  yf(y, p, v = this.v) { const k = 1 - (y - p.y) / p.h; if (!this.u.log) return v.f0 + k * (v.f1 - v.f0); const a = Math.max(20, v.f0); return a * (v.f1 / a) ** k; }
  plot(x, y) {
    const r = this.box.getBoundingClientRect(), ps = this.plots(r.width, r.height), p = ps.find((q) => y >= q.y - 14 && y <= q.y + q.h + 12) || ps[0], v = this.v;
    return { p, t: clamp(v.t0 + ((x - p.x) / p.w) * (v.t1 - v.t0), v.t0, v.t1), f: clamp(this.yf(y, p), v.f0, v.f1) };
  }
  zoom(k, t) {
    const F = this.full(), v = { ...this.v }, s = v.t1 - v.t0, n = clamp(s * k, .15, F.t1 - F.t0);
    t ??= this.playing() ? this.now() : (v.t0 + v.t1) / 2;
    const q = (t - v.t0) / s;
    v.t0 = clamp(t - q * n, F.t0, F.t1 - n); v.t1 = v.t0 + n;
    this.setView(v);
  }
  zoomF(k, f) { const F = this.full(), v = { ...this.v }, s = v.f1 - v.f0, n = clamp(s * k, 500, F.f1), q = (f - v.f0) / s; v.f0 = clamp(f - q * n, 0, F.f1 - n); v.f1 = v.f0 + n; this.setView(v); }
  pan(k) { const F = this.full(), v = { ...this.v }, s = v.t1 - v.t0; v.t0 = clamp(v.t0 + k * s, F.t0, F.t1 - s); v.t1 = v.t0 + s; this.setView(v); }
  setView(v) {
    const F = this.full();
    this.view = v.t0 <= F.t0 + .001 && v.t1 >= F.t1 - .001 && v.f0 <= 1 && v.f1 >= F.f1 - 1 ? null : v;
    this.draw();
    clearTimeout(this.rt);
    // redo the visible part in full detail once the view settles
    this.rt = setTimeout(async () => {
      const w = this.view, all = F.t1 - F.t0;
      if (!w || w.t1 - w.t0 > all * .7) return;
      const my = (this.zt = {}), tok = this.token;
      try {
        const z = await Promise.all(this.files.map((x, i) => {
          const o = i ? this.off : 0, m = (w.t1 - w.t0) * .1, a = Math.max(0, w.t0 - o - m), b = Math.min(x.f.duration, w.t1 - o + m);
          return b - a > .02 ? this.run(i, a, b, 1500) : null;
        }));
        if (this.zt === my && this.token === tok && this.view) { this.z = [z[0], z[1] || null]; this.draw(); }
      } catch { /* the coarser picture stays */ }
    }, 350);
  }

  // ---------------------------------------------------------------- drawing
  // levels for each pixel of a plot
  sample(i, W, H, v) {
    const x = this.s[i], o = i ? this.off : 0, z = this.z?.[i], eps = .02, m = z && z.t0 - eps <= Math.max(0, v.t0 - o) && z.t1 + eps >= Math.min(x.f.duration, v.t1 - o) ? z : x.m, out = new Float32Array(W * H).fill(NONE);
    const spc = (m.t1 - m.t0) / m.cols, P = { x: 0, y: 0, w: W, h: H }, bin = m.rate / m.n, lo = new Int32Array(H), hi = new Int32Array(H);
    for (let y = 0; y < H; y++) { const a = this.yf(y + 1, P, v) / bin, b = this.yf(y, P, v) / bin; lo[y] = Math.round(a); hi[y] = Math.max(lo[y], Math.round(b) - 1); }
    for (let px = 0; px < W; px++) {
      const ta = v.t0 + (px / W) * (v.t1 - v.t0) - o, tb = v.t0 + ((px + 1) / W) * (v.t1 - v.t0) - o;
      if (tb <= 0 || ta >= x.f.duration) continue;
      const c0 = clamp(Math.floor((ta - m.t0) / spc), 0, m.cols - 1), c1 = clamp(Math.max(c0, Math.ceil((tb - m.t0) / spc) - 1), 0, m.cols - 1);
      for (let y = 0; y < H; y++) {
        if (lo[y] >= m.bins) continue;
        let s = 0, n = 0;
        const top = Math.min(hi[y], m.bins - 1);
        for (let c = c0; c <= c1; c++) for (let k = Math.max(0, lo[y]); k <= top; k++) { s += m.grid[c * m.bins + k]; n++; }
        out[y * W + px] = s / n;
      }
    }
    return out;
  }
  diff(a, b, W, H, v) {
    const g = this.u.match ? this.gain : 0, fl = Math.max(this.u.floor, -108), d = new Float32Array(W * H), tmp = new Float32Array(W * H), t = this.u.thr;
    for (let i = 0; i < d.length; i++) d[i] = a[i] <= NONE + 1 && b[i] <= NONE + 1 ? 0 : Math.max(a[i], fl) - Math.max(b[i] <= NONE + 1 ? NONE : b[i] + g, fl);
    const r = 2;                                  // soften grain so only real areas stand out
    for (let y = 0; y < H; y++) { let s = 0; for (let x = -r; x < W; x++) { if (x + r < W) s += d[y * W + x + r]; if (x - r - 1 >= 0) s -= d[y * W + x - r - 1]; if (x >= 0) tmp[y * W + x] = s / (Math.min(W - 1, x + r) - Math.max(0, x - r) + 1); } }
    for (let x = 0; x < W; x++) { let s = 0; for (let y = -r; y < H; y++) { if (y + r < H) s += tmp[(y + r) * W + x]; if (y - r - 1 >= 0) s -= tmp[(y - r - 1) * W + x]; if (y >= 0) d[y * W + x] = s / (Math.min(H - 1, y + r) - Math.max(0, y - r) + 1); } }
    let na = 0, nb = 0;
    const col = new Float32Array(W);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = d[y * W + x]; if (q > t) { na++; col[x]++; } else if (-q > t) { nb++; col[x]++; } }
    const N = W * H, spans = [], mean = (na + nb) / W;
    let from = -1;
    const k = Math.max(3, Math.round(W / 60)), sm = col.map((_, x) => { let s = 0, n = 0; for (let j = Math.max(0, x - k); j <= Math.min(W - 1, x + k); j++) { s += col[j]; n++; } return s / n; });
    const T = (x) => v.t0 + (x / W) * (v.t1 - v.t0);
    for (let x = 0; x <= W; x++) { const on = x < W && sm[x] > mean * 1.6 && sm[x] > H * .08; if (on && from < 0) from = x; if (!on && from >= 0) { if (T(x) - T(from) > (v.t1 - v.t0) * .015) spans.push([T(from), T(x), x - from]); from = -1; } }
    spans.sort((p, q) => q[2] - p[2]);
    this.dstat = { all: (na + nb) / N, a: na / N, b: nb / N, spans: spans.slice(0, 3).sort((p, q) => p[0] - q[0]) };
    return d;
  }
  paint(db, d, which, W, H) {
    const im = new ImageData(W, H), px = im.data, c = colours(this.u.pal), fl = this.u.floor, t = this.u.thr, g = this.two && this.u.match && which === 1 ? this.gain : 0;
    for (let i = 0; i < W * H; i++) {
      const k = clamp((db[i] + g - fl) / -fl, 0, 1);
      let r, gg, b;
      if (which === 2) {                          // differences only
        const q = d[i], m = clamp((Math.abs(q) - t * .5) / 34, 0, 1), C = q > 0 ? A_COL : B_COL;
        r = C[0] * m; gg = C[1] * m; b = C[2] * m;
      } else if (d) {
        const q = which ? -d[i] : d[i], y = k * 150;
        r = gg = b = y;
        if (q > t) { const C = which ? B_COL : A_COL, m = clamp(.45 + (q - t) / 40, 0, 1) * (.4 + .6 * clamp(k * 1.6, 0, 1)); r = y * (1 - m) + C[0] * m; gg = y * (1 - m) + C[1] * m; b = y * (1 - m) + C[2] * m; }
      } else { const j = Math.round(k * 255) * 3; r = c[j]; gg = c[j + 1]; b = c[j + 2]; }
      px[i * 4] = r; px[i * 4 + 1] = gg; px[i * 4 + 2] = b; px[i * 4 + 3] = 255;
    }
    const cv = new OffscreenCanvas(W, H);
    cv.getContext("2d").putImageData(im, 0, 0);
    return cv;
  }
  draw() {
    if (S.tab !== "spectrum" || !this.box || !this.files.every((x) => x.m)) return;
    cancelAnimationFrame(this.df);
    this.df = requestAnimationFrame(() => {
      if (!this.loaded) return;                  // another file was opened meanwhile
      const r = this.box.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
      if (r.width < 80 || r.height < 60) return;
      for (const c of [this.c, this.o]) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
      const g = this.c.getContext("2d");
      g.scale(dpr, dpr);
      this.scene(g, r.width, r.height, dpr);
      this.over(); this.average(); this.summary();
    });
  }
  scene(g, W, H, dpr) {
    const v = this.v, ps = this.plots(W, H), pw = Math.round(ps[0].w * dpr), ph = Math.round(ps[0].h * dpr), a = this.sample(0, pw, ph, v), b = this.two ? this.sample(1, pw, ph, v) : null, need = this.two, d = need ? this.diff(a, b, pw, ph, v) : null, hi = this.hi ? d : null;
    ps.forEach((p, i) => {
      if (this.two && this.mode === "diff") g.drawImage(this.paint(a, d, 2, pw, ph), p.x, p.y, p.w, p.h);
      else if (this.two && this.mode === "split") {
        const s = Math.round(pw * this.split), ia = this.paint(a, hi, 0, pw, ph), ib = this.paint(b, hi, 1, pw, ph);
        if (s > 0) g.drawImage(ia, 0, 0, s, ph, p.x, p.y, s / dpr, p.h);
        if (s < pw) g.drawImage(ib, s, 0, pw - s, ph, p.x + s / dpr, p.y, (pw - s) / dpr, p.h);
        g.fillStyle = "#fff"; g.fillRect(p.x + s / dpr - 1, p.y, 2, p.h);
        g.beginPath(); g.arc(p.x + s / dpr, p.y + p.h / 2, 11, 0, 7); g.fill(); g.fillStyle = "#000"; g.font = "700 12px UI, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("↔", p.x + s / dpr, p.y + p.h / 2);
      } else g.drawImage(this.paint(i ? b : a, hi, i, pw, ph), p.x, p.y, p.w, p.h);
      this.axes(g, p, W, v, i === ps.length - 1);
      const who = this.two && this.mode === "stack" ? [i] : this.two ? [0, 1] : [0];
      if (this.u.bar) this.bar(g, p, v, who);
      if (this.u.line && this.mode !== "diff") who.forEach((k) => this.cutline(g, p, v, k));
      if (this.u.opus && this.mode !== "diff") this.opusmark(g, p, v, who.filter((k) => this.s[k].opus));
      g.font = "600 12px UI, sans-serif"; g.textBaseline = "alphabetic"; g.textAlign = "left";
      const nm = (k, x, m) => { g.fillStyle = this.two ? rgb(k ? B_COL : A_COL) : "#fff"; let t = this.s[k].f.name; while (t.length > 8 && g.measureText(t).width > m) t = t.slice(0, -2); g.fillText((this.two ? `${k ? "B" : "A"}  ` : "") + (t === this.s[k].f.name ? t : t + "…"), x, p.y - 8); };
      if (who.length === 1) nm(who[0], p.x, p.w - 40); else { nm(0, p.x, p.w * .46); nm(1, p.x + p.w * .5, p.w * .46); }
    });
    // level key
    const x = W - PAD.r + 14, c = this.mode === "diff" && this.two ? null : colours(this.hi && this.two ? "grey" : this.u.pal), p0 = ps[0], y1 = ps.at(-1).y + ps.at(-1).h;
    if (c) {
      const n = Math.round(y1 - p0.y);
      g.save(); g.beginPath(); g.roundRect(x, p0.y, 9, n, 4.5); g.clip();
      for (let y = 0; y < n; y++) { const j = Math.round((1 - y / n) * 255) * 3; g.fillStyle = `rgb(${c[j]},${c[j + 1]},${c[j + 2]})`; g.fillRect(x, p0.y + y, 9, 1.5); }
      g.restore();
      g.fillStyle = "#a9aeb8"; g.font = "11px UI, sans-serif"; g.textAlign = "left"; g.textBaseline = "middle";
      for (let q = 0; q >= this.u.floor; q -= 20) g.fillText(`${q}`, x + 13, p0.y + (q / this.u.floor) * n);
    }
  }
  axes(g, p, W, v, last) {
    g.strokeStyle = "rgba(255,255,255,.2)"; g.lineWidth = 1; g.strokeRect(p.x - .5, p.y - .5, p.w + 1, p.h + 1);
    g.fillStyle = "#c6cad1"; g.font = "11.5px UI, sans-serif"; g.textAlign = "right"; g.textBaseline = "middle";
    const s = (v.f1 - v.f0) / 1000, st = this.u.log ? null : [.1, .2, .5, 1, 2, 5, 10].find((q) => (q / s) * p.h > 24) || 20;
    const ticks = st ? Array.from({ length: Math.floor(v.f1 / 1000 / st) + 1 }, (_, k) => k * st).filter((k) => k * 1000 >= v.f0 - 1) : [.05, .1, .2, .5, 1, 2, 5, 10, 16, 20].filter((k) => k * 1000 >= Math.max(20, v.f0) && k * 1000 <= v.f1);
    for (const k of ticks) { const y = this.fy(k * 1000, p, v); g.fillText(k < 1 && k > 0 && this.u.log ? `${k * 1000} Hz` : `${+k.toFixed(1)} kHz`, PAD.l - 6, clamp(y, p.y + 5, p.y + p.h - 3)); g.fillRect(PAD.l - 3, y - .5, 3, 1); }
    if (!last) return;
    g.textAlign = "center"; g.textBaseline = "top";
    const span = v.t1 - v.t0, ts = [.02, .05, .1, .2, .5, 1, 2, 5, 10, 20, 30, 60, 120, 300, 600, 1200, 3600].find((q) => (q / span) * p.w > 62) || 7200;
    for (let t = Math.ceil(v.t0 / ts) * ts; t <= v.t1 + 1e-6; t += ts) { const x = p.x + ((t - v.t0) / span) * p.w; g.fillRect(x - .5, p.y + p.h, 1, 4); if (x < p.x + p.w - 8) g.fillText((t < 0 ? "-" : "") + clock(Math.abs(t), ts < .1 ? 2 : ts < 1 ? 1 : 0), x, p.y + p.h + 7); }
  }
  // the bar beside the kHz scale: which bitrate usually reaches this high
  bar(g, p, v, who) {
    const x = this.s[who[0]], G = this.guide === "auto" ? guideFor(x.f, x.opus) : this.guide, B = GUIDES[G], X = PAD.l + 4, w = this.barW - 14, n = B.length;
    let tag = null;
    // a block too thin for its label gets a floating one, and the label it would cover steps aside
    const thin = x.cut && B.map(([a, b]) => [clamp(this.fy(Math.min(b * 1000, v.f1), p, v), p.y, p.y + p.h), clamp(this.fy(a * 1000, p, v), p.y, p.y + p.h), a, b]).find(([y0, y1, a, b]) => x.cut / 1000 >= a && x.cut / 1000 < b && y1 - y0 <= 11), near = (y) => thin && Math.abs(y - (thin[0] + thin[1]) / 2) < 15;
    B.forEach(([a, b, l], i) => {
      const y0 = clamp(this.fy(Math.min(b * 1000, v.f1), p, v), p.y, p.y + p.h), y1 = clamp(this.fy(a * 1000, p, v), p.y, p.y + p.h);
      if (y1 - y0 < 1) return;
      const hue = 4 + (i / (n - 1)) * 150, on = x.cut && x.cut / 1000 >= a && x.cut / 1000 < b || (!x.cut && x.top > 20600 && i === n - 1);
      g.fillStyle = `hsl(${hue} 55% ${on ? 58 : 30}%)`; g.beginPath(); g.roundRect(X, y0 + .75, w, Math.max(.5, y1 - y0 - 1.5), Math.min(5, (y1 - y0) / 3)); g.fill();
      if (y1 - y0 > 11) { if (!on && near((y0 + y1) / 2)) return; g.fillStyle = on ? "#07130f" : "#f2f3f5"; g.font = `${on ? 700 : 550} 11px UI, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(l, X + w / 2, (y0 + y1) / 2); } else if (on) tag = [l, clamp((y0 + y1) / 2, p.y + 8, p.y + p.h - 8), hue];
    });
    if (tag) { g.fillStyle = `hsl(${tag[2]} 60% 62%)`; g.beginPath(); g.roundRect(X - 2, tag[1] - 8, w + 4, 16, 4); g.fill(); g.fillStyle = "#07130f"; g.font = "700 11px UI, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(tag[0], X + w / 2, tag[1] + .5); }
    g.save(); g.fillStyle = "#a9aeb8"; g.font = "11px UI, sans-serif"; g.textAlign = "center"; g.textBaseline = "alphabetic"; g.fillText(`${{ mp3: "MP3", aac: "AAC", vorbis: "OGG", opus: "Opus" }[G]} kbps`, X + w / 2, p.y - 8); g.restore();
    who.forEach((k) => { const c = this.s[k].cut; if (!c || c > v.f1 || c < v.f0) return; const o = S.settings.strict ? this.s[k].full : this.s[k].solid; if (o && Math.abs(o - c) > 700 && o <= v.f1 && o >= v.f0) { const q = this.fy(o, p, v); g.strokeStyle = "#d3d7de"; g.lineWidth = 1.3; g.beginPath(); g.moveTo(X + w + 2, q); g.lineTo(X + w + 9, q - 4.5); g.lineTo(X + w + 9, q + 4.5); g.closePath(); g.stroke(); } const y = this.fy(c, p, v); g.fillStyle = who.length > 1 || this.two ? rgb(k ? B_COL : A_COL) : "#fff"; g.beginPath(); g.moveTo(X + w + 1, y); g.lineTo(X + w + 9, y - 5); g.lineTo(X + w + 9, y + 5); g.fill(); });
  }
  cutline(g, p, v, k) {
    const x = this.s[k], o = k ? this.off : 0;
    g.save(); g.beginPath(); g.rect(p.x, p.y, p.w, p.h);
    if (this.two && this.mode === "split") { g.clip(); g.beginPath(); const s = p.x + p.w * this.split; k ? g.rect(s, p.y, p.x + p.w - s, p.h) : g.rect(p.x, p.y, s - p.x, p.h); }
    g.clip(); g.strokeStyle = "#fff"; g.lineWidth = 1.5; g.setLineDash([6, 4]); g.beginPath();
    let up = true;
    for (const [a, b, c] of x.line) { if (!c) { up = true; continue; } const y = this.fy(c, p, v), X = (t) => p.x + ((t + o - v.t0) / (v.t1 - v.t0)) * p.w; g[up ? "moveTo" : "lineTo"](X(a), y); g.lineTo(X(b), y); up = false; }
    g.stroke(); g.restore();
  }
  // points at Opus's faint line from both ends, so the line itself stays visible
  opusmark(g, p, v, who) {
    const y = Math.round(this.fy(OPUS_LINE, p, v)) + .5;
    if (!who.length || y < p.y + 4 || y > p.y + p.h - 4) return;
    const label = `${who.length < 2 && this.two && this.mode === "split" ? `${who[0] ? "B" : "A"}: ` : ""}Opus line, ${KHZ(OPUS_LINE)}`;
    g.save(); g.font = "600 11px UI, sans-serif"; g.textBaseline = "middle"; g.textAlign = "left";
    const w = g.measureText(label).width + 16, x = p.x + p.w - w - 8, up = y + 25 > p.y + p.h, ty = up ? y - 24 : y + 6;
    g.strokeStyle = "#fff"; g.lineWidth = 1.5; g.shadowColor = "#000"; g.shadowBlur = 3;
    g.beginPath(); g.moveTo(p.x, y); g.lineTo(p.x + 22, y); g.moveTo(p.x + p.w - 22, y); g.lineTo(p.x + p.w, y); g.stroke();
    g.lineWidth = 1; g.globalAlpha = .75; g.setLineDash([1, 7]); g.beginPath(); g.moveTo(p.x + 26, y); g.lineTo(p.x + p.w - 26, y); g.stroke();
    g.globalAlpha = 1; g.shadowBlur = 0; g.fillStyle = "rgba(10,11,14,.82)"; g.beginPath(); g.roundRect(x, ty, w, 18, 9); g.fill();
    g.fillStyle = "#fff"; g.fillText(label, x + 8, ty + 9.5); g.restore();
  }
  average() {
    if (!this.u.avg) return;
    const r = this.avb.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1), g = this.av.getContext("2d");
    if (r.width < 40) return;
    this.av.width = r.width * dpr; this.av.height = r.height * dpr; g.scale(dpr, dpr);
    const x0 = PAD.l, w = r.width - x0 - 14, y0 = 8, hh = r.height - 30, top = Math.max(...this.files.map((x) => x.f.rate / 2)), fl = Math.max(-140, this.u.floor), X = (f) => x0 + (this.u.log ? Math.log(Math.max(f, 20) / 20) / Math.log(top / 20) : f / top) * w, Y = (d) => y0 + (clamp(d, fl, 0) / fl) * hh;
    const st = getComputedStyle(document.documentElement), dim = st.getPropertyValue("--dim");
    g.font = "11px UI, sans-serif"; g.fillStyle = dim; g.strokeStyle = st.getPropertyValue("--line"); g.lineWidth = 1; g.textAlign = "right"; g.textBaseline = "middle";
    for (let d = 0; d >= fl; d -= 30) { g.fillText(`${d} dB`, x0 - 6, clamp(Y(d), y0 + 4, r.height)); g.beginPath(); g.moveTo(x0, Y(d)); g.lineTo(x0 + w, Y(d)); g.stroke(); }
    g.textAlign = "center"; g.textBaseline = "top";
    for (const k of this.u.log ? [.05, .1, .2, .5, 1, 2, 5, 10, 20] : Array.from({ length: Math.floor(top / 2000) + 1 }, (_, i) => i * 2)) if (k * 1000 <= top) g.fillText(k < 1 && k ? `${k * 1000}` : `${k}k`, X(k * 1000), y0 + hh + 5);
    this.files.forEach((s, i) => {
      const m = s.m, bin = m.rate / m.n, gain = i && this.u.match ? this.gain : 0, y = new Float32Array(Math.ceil(w)).fill(NaN);
      for (let q = 0; q < y.length; q++) { const f = (u) => (this.u.log ? 20 * (top / 20) ** (u / w) : (u / w) * top), a = Math.round(f(q) / bin), b = Math.max(a, Math.round(f(q + 1) / bin) - 1); let t = 0, n = 0; for (let k = a; k <= b && k < m.bins; k++) { t += m.avg[k]; n++; } if (n) y[q] = Y(t / n + gain); }
      g.strokeStyle = this.two ? rgb(i ? B_COL : A_COL) : st.getPropertyValue("--spectrum"); g.lineWidth = 1.7; g.beginPath();
      let on = false;
      y.forEach((v, q) => { if (isNaN(v)) return; g[on ? "lineTo" : "moveTo"](x0 + q, v); on = true; });
      g.stroke();
      if (!this.two) { g.lineTo(x0 + w, y0 + hh); g.lineTo(x0, y0 + hh); const gr = g.createLinearGradient(0, y0, 0, y0 + hh), c = st.getPropertyValue("--spectrum").trim(); gr.addColorStop(0, `color-mix(in srgb, ${c} 38%, transparent)`); gr.addColorStop(1, `color-mix(in srgb, ${c} 2%, transparent)`); g.fillStyle = gr; g.fill(); }
    });
  }
  over() {
    if (!this.o || !this.loaded) return;
    const g = this.o.getContext("2d"), dpr = Math.min(2, devicePixelRatio || 1), W = this.o.width / dpr, H = this.o.height / dpr, v = this.v;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const ps = this.plots(W, H), X = (t, p) => p.x + ((t - v.t0) / (v.t1 - v.t0)) * p.w;
    if (this.audio) {
      const t = this.now();
      if (t >= v.t0 && t <= v.t1) for (const p of ps) { g.fillStyle = "#fff"; g.fillRect(X(t, p) - 1, p.y, 2, p.h); }
      const on = this.playing();
      if (on !== this._on) { this._on = on; this.playB.replaceChildren(icon(on ? "pause" : "play")); }
      if (on && this.view && t > v.t1 && !this.dragging) this.pan(.95);
    }
    if (this.at) {
      for (const p of ps) { g.fillStyle = "rgba(255,255,255,.45)"; g.fillRect(X(this.at.t, p), p.y, 1, p.h); g.fillRect(p.x, this.fy(this.at.f, p), p.w, 1); }
      const p = this.at.p, y = this.fy(this.at.f, p), s = `${(this.at.f / 1000).toFixed(2)} kHz`; g.font = "600 11px UI, sans-serif"; const tw = g.measureText(s).width + 14; g.fillStyle = "#fff"; g.beginPath(); g.roundRect(p.x + 5, y - 9.5, tw, 19, 9.5); g.fill(); g.fillStyle = "#101114"; g.textBaseline = "middle"; g.textAlign = "left"; g.fillText(s, p.x + 12, y + .5);
    }
    if (this.dragging?.box) { const { x0, y0, x1, y1 } = this.dragging; g.strokeStyle = "#fff"; g.setLineDash([5, 4]); g.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); g.setLineDash([]); }
  }

  // ---------------------------------------------------------------- pointer, keys, sound
  down(e) {
    if (e.button || !this.loaded) return;
    const r = this.box.getBoundingClientRect(), p = this.plots(r.width, r.height)[0], sx = p.x + p.w * this.split;
    this.o.setPointerCapture(e.pointerId);
    this.dragging = { x0: e.offsetX, y0: e.offsetY, x1: e.offsetX, y1: e.offsetY, split: this.two && this.mode === "split" && Math.abs(e.offsetX - sx) < 14 };
    const up = () => {
      this.o.removeEventListener("pointerup", up); this.o.removeEventListener("pointercancel", up);
      const d = this.dragging; this.dragging = null;
      if (d.split) return;
      if (d.box) {
        const a = this.plot(Math.min(d.x0, d.x1), Math.max(d.y0, d.y1)), b = this.plot(Math.max(d.x0, d.x1), Math.min(d.y0, d.y1)), v = { ...this.v };
        if (b.t - a.t > .1) { v.t0 = a.t; v.t1 = b.t; }
        if (Math.abs(d.y1 - d.y0) > 40 && a.p === b.p && b.f - a.f > 300) { v.f0 = a.f; v.f1 = b.f; }
        this.setView(v);
      } else attempt(() => this.seek(this.plot(d.x0, d.y0).t))();
      this.over();
    };
    this.o.addEventListener("pointerup", up); this.o.addEventListener("pointercancel", up);
  }
  move(e) {
    if (!this.loaded) return;
    const d = this.dragging;
    if (d) {
      d.x1 = e.offsetX; d.y1 = e.offsetY;
      if (d.split) { const r = this.box.getBoundingClientRect(), p = this.plots(r.width, r.height)[0]; this.split = clamp((e.offsetX - p.x) / p.w, 0, 1); this.draw(); return; }
      if (Math.abs(d.x1 - d.x0) > 6 || Math.abs(d.y1 - d.y0) > 12) d.box = true;
    }
    this.at = this.plot(e.offsetX, e.offsetY);
    const lv = (i) => { const x = this.s[i], m = x.m, c = Math.floor(((this.at.t - (i ? this.off : 0) - m.t0) / (m.t1 - m.t0)) * m.cols), k = Math.round((this.at.f / m.rate) * m.n); return c < 0 || c >= m.cols || k >= m.bins ? null : m.grid[c * m.bins + k]; }, s = (q) => (q == null ? "nothing" : `${q.toFixed(0)} dB`);
    this.read.textContent = `${this.at.t < 0 ? "-" : ""}${clock(Math.abs(this.at.t), 2)}, ${this.at.f.toFixed(0)} Hz, ${this.two ? `A ${s(lv(0))}, B ${s(lv(1))}` : s(lv(0))}`;
    this.over();
  }
  playing() { return !!this.audio && !this.audio[this.hear].paused; }
  now() { return this.audio[this.hear].currentTime + (this.hear ? this.off : 0); }
  async ready() {
    if (this.audio) return;
    const my = this.token, a = this.files.map(() => new Audio());
    await Promise.all(this.files.map(async (x, i) => { await api("prepare", { id: x.f.id }); a[i].src = url(`/media/${x.f.id}`); await new Promise((ok, no) => { a[i].onloadeddata = ok; a[i].onerror = () => no(new Error("This file couldn't be played")); }); a[i].onended = () => this.over(); }));
    if (this.token !== my) return;
    if (a[1] && this.u.match && Math.abs(this.gain) > .3) a[this.gain > 0 ? 0 : 1].volume = 10 ** (-Math.abs(this.gain) / 20);
    this.audio = a;
  }
  async toggle() { await this.ready(); const a = this.audio?.[this.hear]; if (!a) return; if (a.paused) { S.hush.forEach((f) => f()); if (a.ended) a.currentTime = 0; await a.play(); } else a.pause(); this.over(); }
  async seek(t) { await this.ready(); if (!this.audio) return; const a = this.audio[this.hear], o = this.hear ? this.off : 0; a.currentTime = clamp(t - o, 0, Math.max(0, this.s[this.hear].f.duration - .05)); this.over(); }
  flip() {
    if (!this.two) return;
    const on = this.playing(), t = this.audio ? this.now() : 0;
    if (this.audio) { this.audio[this.hear].pause(); }
    this.hear = 1 - this.hear;
    this.abB.textContent = `Hearing ${this.hear ? "B" : "A"}`; this.abB.style.setProperty("--c", rgb(this.hear ? B_COL : A_COL));
    if (this.audio) { const a = this.audio[this.hear]; a.currentTime = clamp(t - (this.hear ? this.off : 0), 0, Math.max(0, this.s[this.hear].f.duration - .05)); if (on) a.play().catch(() => {}); }
    this.over();
  }
  stop(drop) { this.audio?.forEach((a) => a.pause()); if (drop) { this.audio?.forEach((a) => { a.onerror = null; a.removeAttribute("src"); a.load(); }); this.audio = null; this.hear = 0; } this._on = null; if (this.playB && !drop) this.playB.replaceChildren(icon("play")); }
  key(e) {
    if (!this.loaded || e.ctrlKey || e.metaKey) return false;
    const v = this.v, s = v.t1 - v.t0;
    switch (e.key) {
      case " ": attempt(() => this.toggle())(); return true;
      case "x": case "X": this.flip(); return true;
      case "d": case "D": this.hiB?.click(); return true;
      case "ArrowLeft": attempt(() => this.seek(this.audio ? this.now() - s / 40 : 0))(); return true;
      case "ArrowRight": attempt(() => this.seek(this.audio ? this.now() + s / 40 : 0))(); return true;
      case "+": case "=": this.zoom(.6); return true;
      case "-": this.zoom(1.6); return true;
    }
    return false;
  }
  async picture() {
    if (!this.files.every((x) => x.m)) throw new Error("Wait for the analysis to finish");
    const W = 1600, top = 34, H = (this.two && this.mode === "stack" ? 1120 : 820), c = new OffscreenCanvas(W, H + top), g = c.getContext("2d");
    g.fillStyle = "#000"; g.fillRect(0, 0, W, H + top);
    g.save(); g.translate(0, top); this.scene(g, W, H, 1); g.restore();
    g.fillStyle = "#dfe2e7"; g.font = "13px UI, sans-serif"; g.textBaseline = "middle"; g.textAlign = "left";
    g.fillText(this.files.map((x, i) => (this.two ? `${i ? "B" : "A"}: ` : "") + `${describe(x.f)}${x.cut ? `, cut-off ${(x.cut / 1000).toFixed(1)} kHz` : ""}`).join("     "), PAD.l, 18);
    const b = await c.convertToBlob({ type: "image/png" }), data = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); });
    const r = await api("savepicture", { name: this.files.map((x) => x.f.name.replace(/\.[^.]+$/, "")).join(" vs ") + " spectrum", data });
    toast(`Saved ${r.name}`, false, { label: "Open folder", run: attempt(() => api("reveal")) });
  }

  // ---------------------------------------------------------------- checking a pile of files
  async many() {
    const rows = [], box = h("div", { class: "pv", style: { "max-height": "56vh", "user-select": "none" } }, h("p", { class: "dim", style: { padding: "10px 0" } }, "Add songs or a folder to see which ones aren't the quality they claim.")), note = h("span", { class: "dim small" });
    let bad = false, live = true;
    const show = () => { box.replaceChildren(...rows.filter((r) => !bad || r.v?.mood === "bad").map((r) => h("button", { class: "hit", type: "button", style: { "grid-template-columns": "22px minmax(0,1fr) auto" }, onclick: attempt(async () => { d.close(); go("spectrum"); await this.load(r.f); }) }, h("span", { class: "vi " + (r.v?.mood || "") }, r.v && icon(r.v.mood === "bad" ? "triangle-alert" : "check")), h("div", { style: { "min-width": 0 } }, h("div", { class: "n" }, r.f.name), h("div", { class: "dim small" }, r.v ? r.v.title : r.err || "Waiting")), h("span", { class: "small dim" }, `${claimed(r.f) || "?"} kbps ${r.f.ext.toUpperCase()}${r.v ? `, ${r.cut ? (r.cut / 1000).toFixed(1) + " kHz" : "no edge"}` : ""}`)))); const n = rows.filter((r) => r.v).length, q = rows.filter((r) => r.v?.mood === "bad").length; note.textContent = rows.length ? `${n} of ${rows.length} checked, ${q} suspicious` : ""; };
    const add = async (fs) => {
      const nw = fs.filter((f) => f.acodec).map((f) => ({ f })); rows.push(...nw); show();
      let i = 0;
      await Promise.all([0, 1, 2].map(async () => { while (live && i < nw.length) { const r = nw[i++]; try { const q = await api("qualitycheck", { id: r.f.id }); r.cut = S.settings.strict ? q.solid : q.full; r.v = verdict(r.f, r.cut, q.top, q.trace, { on: S.settings.strict, solid: q.solid, full: q.full }, q.opus); } catch (e) { r.err = e.message; } if (live) show(); } }));
    };
    const { pickFolder } = await import("./core.js");
    const d = modal("Check many files", h("div", { class: "row wrap" }, btn("Add songs", "plus", attempt(async () => add(await pick(["audio"], "Choose songs to check"))), "main"), btn("Add a folder", "folder", attempt(async () => add(await pickFolder()))), check("Only suspicious", false, (v) => { bad = v; show(); }), note), box,
      btn("Save as a spreadsheet", "table-properties", attempt(async () => { if (!rows.some((r) => r.v)) throw new Error("There are no results to save yet"); const q = (s) => { s = String(s ?? ""); if (/^[=+@-]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; }; const r = await api("savetext", { name: "Quality check", type: "csv", data: [["File", "Type", "Bitrate", "Cut-off, kHz", "Result", "Why"], ...rows.filter((r) => r.v).map((r) => [r.f.name, r.f.ext, claimed(r.f), r.cut ? (r.cut / 1000).toFixed(1) : "", r.v.title, r.v.text])].map((l) => l.map(q).join(",")).join("\r\n") }); toast(`Saved ${r.name}`); })));
    d.classList.add("big"); d.addEventListener("close", () => { live = false; });
  }
}
