// The Studio on the Audio page: several tracks, as many cuts as you like, effects for each track and a beat maker.
import { S, api, attempt, btn, bytes, check, clamp, clock, emptyState, field, go, h, icon, iconBtn, modal, openTray, panel, pick, segmented, select, slider, toast, url } from "./core.js";
import { BEATS, KITS, ROWS, hit } from "./drums.js";
import { CURVES, EFFECTS, PLAIN, active } from "./fx.js";
import { Live, endOf, fadesOf, gainAt, heard, newClip, newProject, newTrack, render, ring, stemNow, stemOf, stepLen, tempo, uid } from "./mix.js";
import { level, menu, opened, setLight } from "./motion.js";

const TONES = ["audio", "image", "spectrum", "player", "tags", "gif", "video", "details"], SNAP = 8, LOW = 34, TALL = 320, NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FORMATS = [["mp3", "MP3"], ["m4a", "M4A"], ["flac", "FLAC"], ["wav", "WAV"], ["opus", "Opus"], ["ogg", "OGG"], ["aiff", "AIFF"], ["alac", "ALAC"], ["aac", "AAC"], ["wma", "WMA"]], LOSSY = ["mp3", "m4a", "opus", "ogg", "aac", "wma"];
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const stem = (n) => n.replace(/\.[^.]+$/, ""), copy = (x) => JSON.parse(JSON.stringify(x));
const EFFECT = Object.keys(PLAIN).filter((k) => !["on", "eq", "speed", "tape", "pitch", "night", "balance"].includes(k));
// speed belongs to a clip, not to a track, so the ready-made sounds that are only about speed stay out
const SOUNDS = EFFECTS.filter(([n]) => !["Slowed + reverb", "Sped up"].includes(n));

export class Studio {
  constructor(quick) {
    this.quick = quick; this.drop = "Drop to add to the mix";
    this.el = h("section", { class: "page stu", "data-tab": "-", "aria-label": "Studio" });
    this.o = { format: "mp3", abitrate: 320, depth: "24", normalize: false, part: false };
    this.files = {}; this.th = 84; this.tool = "move"; this.chase = true; this.reset(newProject());
    this.empty();
    const loop = () => { if (S.tab === "audio" && this.on && this.built) this.tick(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }
  reset(P) {
    this.live?.close(); this.live = null;
    this.P = P; this.sel = new Set(); this.tsel = null; this.v0 = 0; this.v1 = 30; this.hist = [JSON.stringify(P)]; this.hi = 0; this.top = 0; this.head = 0; this.aim = null; this.away = false; this.knife = null;
  }
  empty() {
    this.built = false; setLight("audio", null); level(); opened(this.el, false);
    this.el.replaceChildren(h("div", { class: "body", style: { "grid-row": "1/3", "padding-top": "20px" } },
      emptyState({ title: "Build a mix", text: "Put songs on tracks, cut them up, layer them, add effects and beats, and save it all as one file. Several files at once line up one after another.", tone: "audio", left: ["songs", "beats", "clips"], right: ["one mix"],
        buttons: [btn("Add sounds", "plus", attempt(() => this.choose()), "main"), btn("Add a beat", "drum", () => this.addBeat()), btn("Open a project", "folder-open", attempt(() => this.projects())), btn("Quick edit", "audio-lines", () => this.quick(), "ghost")] })));
  }
  async enter() {
    this.on = true; this.dirty = true;
    if (this.asked) return;
    this.asked = true;                                       // pick up where the last session stopped
    const r = await api("mixopen", { last: true }).catch(() => null);
    if (r?.project?.tracks?.some((t) => t.clips.length) && !this.P.tracks.length) this.take(r);
  }
  leave() { this.live?.pause(); this.on = false; }

  // ---------------------------------------------------------------- files in
  async choose() { await this.accept(await pick(["audio", "video"], "Add sounds")); }
  async accept(files, at) {
    const ok = files.filter((f) => f.kind !== "image" && f.acodec !== undefined && f.acodec !== null);
    if (ok.length < files.length) toast(files.length === 1 ? `${files[0].name} has no sound` : "Files without sound were left out", true);
    if (!ok.length) return;
    const P = this.P, fresh = !P.tracks.length, where = at || this.under();
    if (fresh) P.rate = ok[0].rate === 44100 ? 44100 : 48000;
    const wait = this.wait(ok.length === 1 ? "Getting the sound ready" : `Getting ${ok.length} sounds ready`);
    const got = [];
    try {
      await Promise.all(ok.map(async (f, i) => {
        const c = newClip({ file: f.id, name: stem(f.name) });
        try { c.len = (await stemOf(P, c)).dur; this.files[f.id] = f; got[i] = c; } catch (e) { toast(`${f.name}: ${e.message}`, true); }
      }));
    } finally { wait(); }
    const list = got.filter(Boolean);
    if (!list.length || this.P !== P) return;
    let x = where?.t ?? (fresh ? 0 : this.t), t = where?.track;
    if (!t) { t = newTrack(ok.length === 1 ? list[0].name : "Joined"); P.tracks.push(t); }
    for (const c of list) { c.at = x; x += c.len; t.clips.push(c); }
    this.sel = new Set([list[0].id]); this.tsel = t.id;
    if (!this.built) this.build(); else this.redraw();
    this.fit(); this.commit(); this.live?.again();
    if (list.length > 1) toast(`${list.length} sounds lined up one after another`, false, { label: "Use separate tracks", run: () => {
      if (!P.tracks.includes(t)) return;
      const ids = list.slice(1).map((c) => c.id), move = t.clips.filter((c) => ids.includes(c.id)), start = list[0].at;
      t.clips = t.clips.filter((c) => !ids.includes(c.id));
      if (t.name === "Joined") t.name = list[0].name;
      for (const c of move) { c.at = start; const n = newTrack(c.name); n.clips.push(c); P.tracks.push(n); }
      this.redraw(); this.fit(); this.commit(); this.live?.again();
    } });
  }
  /** Where the mouse last was over the tracks while something was being dragged in. */
  under() {
    const d = this.dropAt; this.dropAt = null;
    if (!d || !this.built || performance.now() - d.when > 4000) return null;
    const r = this.cv.getBoundingClientRect(); if (d.x < r.left || d.x > r.right || d.y < r.top || d.y > r.bottom) return null;
    return { track: this.P.tracks[Math.floor((d.y - r.top + this.top) / this.th)], t: Math.max(0, this.time(d.x - r.left)) };
  }
  wait(text) {
    const w = h("div", { class: "busy" }, h("p", {}, text)), into = this.built ? this.arr : this.el.querySelector(".body");
    into.style.position = "relative"; into.append(w);
    return () => w.remove();
  }
  addBeat(b = BEATS[0]) {
    const P = this.P, fresh = !P.tracks.length;
    if (fresh) P.bpm = b.bpm;
    const bar = 16 * stepLen(P), at = fresh ? 0 : Math.max(0, P.beat + Math.floor((this.t - P.beat) / bar + 1e-6) * bar), t = newTrack("Beat");
    const c = { id: uid(), kind: "beat", name: b.name, at, in: 0, len: bar * 4, gain: 0, fi: 0, fo: 0, steps: 16, swing: 0, kit: b.kit, rows: copy(b.rows), notes: Array(32).fill(0), vols: {} };
    if (c.rows.bass) c.notes = b.name === "Trap" ? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, ...Array(16).fill(0)] : c.notes;
    t.clips.push(c); P.tracks.push(t); this.sel = new Set([c.id]); this.tsel = t.id;
    if (!this.built) this.build(); else this.redraw();
    this.fit(); this.commit(); this.live?.again();
  }

  // ---------------------------------------------------------------- layout
  build() {
    this.built = true; this._s = this._on = this._t = this._fo = null; opened(this.el); setLight("audio", null); level();
    const undo = this.undoB = iconBtn("Undo (Ctrl+Z)", "undo-2", () => this.step(-1)), redo = this.redoB = iconBtn("Redo (Ctrl+Y)", "redo-2", () => this.step(1));
    this.nameI = h("input", { type: "text", class: "sxname", placeholder: "Untitled mix", "aria-label": "Project name", maxLength: 80, value: this.P.name, onchange: () => { this.P.name = this.nameI.value.trim(); this.commit(); }, onkeydown: (e) => { if (e.key === "Enter" || e.key === "Escape") this.nameI.blur(); } });
    this.sub = h("div", { class: "dim small" });
    const more = iconBtn("Project", "ellipsis", () => { const r = more.getBoundingClientRect(); menu(r.right - 200, r.bottom + 6, [
      { label: "Save project", icon: "save", key: "Ctrl+S", run: attempt(() => this.save()) }, { label: "Open a project", icon: "folder-open", run: attempt(() => this.projects()) }, null,
      { label: "Quick edit", icon: "audio-lines", run: () => this.quick() }, { label: "Start over", icon: "x", run: () => this.clear() }]); });
    const head = h("div", { class: "head" }, h("div", { class: "t" }, this.nameI, this.sub), undo, redo, btn("Add sounds", "plus", attempt(() => this.choose()), "nm", { title: "Add sounds" }), btn("Add a beat", "drum", (e) => { const r = e.currentTarget.getBoundingClientRect(); menu(r.left, r.bottom + 6, BEATS.map((b) => ({ label: b.name, icon: "drum", key: `${b.bpm}`, run: () => this.addBeat(b) }))); }, "nm", { title: "Add a beat" }), more);
    this.playB = h("button", { class: "playb", type: "button", title: "Play or pause (Space)", onclick: attempt(() => this.toggle()) }, icon("play"));
    this.clk = h("div", { class: "clock" });
    this.meter = h("div", { class: "sxm", title: "How loud the mix is. If it turns red, it's made just quiet enough when you save it" }, h("i"));
    this.loopB = iconBtn("Repeat a part. Shift + drag on the ruler to choose it (L)", "repeat", () => this.loop(), "ghost", { "aria-pressed": "false" });
    this.clickB = iconBtn("Metronome, only while you listen (K)", "metronome", () => this.metro(), "ghost", { "aria-pressed": "false" });
    this.snapB = iconBtn("Snap to the beat and to other clips. Hold Alt to move freely (N)", "magnet", () => { this.P.snap = !this.P.snap; this.commit(); this.show(); }, "ghost");
    this.bpmI = h("input", { type: "text", inputMode: "decimal", "aria-label": "Tempo", onchange: () => { const v = parseFloat(this.bpmI.value.replace(",", ".")); if (v >= 30 && v <= 300) this.setTempo(v); this.show(); }, onkeydown: (e) => { if (e.key === "Enter") this.bpmI.blur(); } });
    const bar = h("div", { class: "trans" }, iconBtn("Back to the start (Home)", "skip-back", attempt(() => this.seek(0))), this.playB, this.loopB, this.clickB, this.clk, this.meter, h("div", { class: "sp" }),
      this.sliceB = btn("Slice", "slice", () => this.setTool(this.tool === "slice" ? "move" : "slice"), "nm", { title: "Slice tool (C). Draw a line down over the clips to cut them there. V or Esc goes back to moving. S cuts at the playhead", "aria-pressed": "false" }), h("label", { class: "sxbpm", title: "Tempo of the grid and the beats" }, this.bpmI, "BPM"), this.snapB,
      this.followB = iconBtn("Follow the playhead. Turns itself off when you zoom or move the view while playing", "locate", () => this.follow(), "ghost zm"),
      iconBtn("Zoom out (-)", "zoom-out", () => this.zoom(1.6), "ghost zm"), iconBtn("Zoom in (+), or scroll where you want to zoom. Alt + scroll makes tracks taller", "zoom-in", () => this.zoom(.6), "ghost zm"), iconBtn("Show all of it (F)", "maximize-2", () => this.fit()));
    this.ruler = h("canvas", { class: "sxr", "aria-label": "Time. Click or drag to move the playhead, also while playing" });
    this.heads = h("div", { class: "sxhs" }); this.cv = h("canvas", { "aria-label": "Tracks" }); this.over = h("canvas", { class: "sxo" });
    this.view = h("div", { class: "sxv" }, this.cv, this.over);
    this.scroll = h("div", { class: "sxs", onscroll: () => { this.top = this.scroll.scrollTop; this.dirty = true; } }, this.heads, this.view);
    this.arr = h("div", { class: "sxa" }, h("div", { class: "sxc" }, h("button", { type: "button", class: "btn ghost", onclick: () => { const t = newTrack(`Track ${this.P.tracks.length + 1}`); this.P.tracks.push(t); this.tsel = t.id; this.redraw(); this.commit(); } }, icon("plus"), "Track")), this.ruler, this.scroll);
    this.drum = h("div", { class: "sxb", hidden: true });
    this.panels = h("div", { class: "panels" }); this.foot = h("div", { class: "foot" });
    this.el.replaceChildren(head, h("div", { class: "body" }, bar, this.arr, this.drum), h("aside", { class: "side glass" }, this.panels, this.foot));
    this.ro?.disconnect(); this.ro = new ResizeObserver(() => { this.dirty = true; }); this.ro.observe(this.arr);
    this.wire(); this.setTool(this.tool); this.setTall(this.th); this.redraw(); this.drawFoot();
  }
  /** Everything that depends on which tracks and clips there are. */
  redraw() { if (!this.built) return; this.drawHeads(); this.drawPanels(); this.drawDrum(); this.show(); }
  show() {
    const P = this.P, n = P.tracks.length, end = endOf(P);
    this.sub.textContent = `${n} ${n === 1 ? "track" : "tracks"}, ${clock(end, 0)}`;
    if (document.activeElement !== this.nameI) this.nameI.value = P.name;
    if (document.activeElement !== this.bpmI) this.bpmI.value = +P.bpm.toFixed(2);
    this.loopB.setAttribute("aria-pressed", !!P.loop?.on); this.snapB.setAttribute("aria-pressed", P.snap); this.clickB.setAttribute("aria-pressed", !!this.clicks);
    this.undoB.disabled = this.hi <= 0; this.redoB.disabled = this.hi >= this.hist.length - 1;
    this.dirty = true; this.sum();
  }
  drawHeads() {
    const P = this.P;
    this.heads.replaceChildren(...P.tracks.map((t, i) => {
      const nm = h("input", { type: "text", value: t.name, "aria-label": "Track name", maxLength: 60, onchange: () => { t.name = nm.value.trim() || `Track ${i + 1}`; this.commit(); this.drawPanels(); }, onkeydown: (e) => { if (e.key === "Enter") nm.blur(); } });
      const flag = (k, l, tip) => h("button", { type: "button", class: `sxf ${k}`, title: tip, "aria-pressed": t[k], onclick: (e) => { e.stopPropagation(); t[k] = !t[k]; e.currentTarget.setAttribute("aria-pressed", t[k]); this.commit(); this.live?.tune(); this.dirty = true; } }, l);
      const v = h("input", { type: "range", min: -36, max: 12, step: .5, value: t.vol, "aria-label": "Track volume", title: `${t.vol} dB. Double-click for normal` });
      const f = () => v.style.setProperty("--f", `${((+v.value + 36) / 48) * 100}%`); f();
      const put = () => { t.vol = +v.value <= -36 ? -90 : +v.value; v.title = `${t.vol <= -90 ? "Silent" : `${t.vol} dB`}. Double-click for normal`; f(); this.live?.tune(); this.commit(); };
      v.oninput = put; v.ondblclick = () => { v.value = 0; put(); };
      return h("div", { class: "sxh" + (t.id === this.tsel ? " on" : ""), "data-id": t.id, style: { "--k": `var(--${TONES[i % TONES.length]})` }, onpointerdown: () => { if (this.tsel !== t.id) { this.tsel = t.id; this.mark(); this.drawPanels(); } }, oncontextmenu: (e) => { e.preventDefault(); this.trackMenu(t, e.clientX, e.clientY); } },
        h("div", { class: "r" }, nm, flag("mute", "M", "Mute"), flag("solo", "S", "Hear only this")), h("div", { class: "r" }, v, h("button", { type: "button", class: "sxf fx", title: "Effects for this track", "aria-pressed": active(t.fx).length > 0, onclick: () => { this.tsel = t.id; this.mark(); this.drawPanels(true); } }, "FX")), h("div", { class: "sxm" }, h("i")));
    }));
    this.view.style.height = ""; this.scroll.style.setProperty("--n", P.tracks.length);
  }
  mark() { this.heads.querySelectorAll(".sxh").forEach((x) => x.classList.toggle("on", x.dataset.id === this.tsel)); this.dirty = true; }
  trackMenu(t, x, y) {
    const P = this.P, i = P.tracks.indexOf(t), mv = (d) => { P.tracks.splice(i, 1); P.tracks.splice(i + d, 0, t); this.redraw(); this.commit(); };
    menu(x, y, [{ label: "Line up its clips", icon: "rows-3", off: t.clips.length < 2, run: () => this.line(t) }, { label: "Make a copy", icon: "copy", run: () => { const n = copy(t); n.id = uid(); n.name += " copy"; n.clips.forEach((c) => { c.id = uid(); }); P.tracks.splice(i + 1, 0, n); this.redraw(); this.commit(); this.live?.again(); } }, null,
      { label: "Move up", icon: "chevron-up", off: !i, run: () => mv(-1) }, { label: "Move down", icon: "chevron-down", off: i === P.tracks.length - 1, run: () => mv(1) }, null,
      { label: "Remove track", icon: "trash-2", run: () => { P.tracks.splice(i, 1); this.sel.clear(); if (this.tsel === t.id) this.tsel = P.tracks[0]?.id; this.redraw(); this.commit(); this.live?.again(); } }]);
  }

  // ---------------------------------------------------------------- the panels on the right
  get track() { return this.P.tracks.find((t) => t.id === this.tsel) || null; }
  get picked() { return this.P.tracks.flatMap((t) => t.clips.filter((c) => this.sel.has(c.id)).map((c) => ({ t, c }))); }
  drawPanels(fx) {
    if (!this.built) return;
    const was = this.panels.scrollTop, open = [...this.panels.children].map((d) => [d.dataset.p, d.open]), keep = (p, d, dflt) => { p.dataset.p = d; const w = open.find((x) => x[0] === d); p.open = fx && d === "track" ? true : w ? w[1] : dflt; return p; };
    const l = [];
    l.push(keep(this.clipPanel(), "clip", true));
    if (this.track) l.push(keep(this.trackPanel(), "track", innerWidth > 820));
    l.push(keep(this.songPanel(), "song", false));
    this.panels.replaceChildren(...l); this.panels.scrollTop = was;
    if (fx) this.panels.querySelector("[data-p=track]")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  clipPanel() {
    const got = this.picked, c = got[0]?.c;
    if (!c) return panel("Clip", true, h("p", { class: "dim small" }, "Click a clip to change it. Drag it to move it, also to a track below, drag its ends to trim, and drag the dots in its top corners to fade. Click its waveform to play from there."));
    const each = (fn, how) => { for (const x of this.picked) fn(x.c, x.t); this.dirty = true; this.commit(); this.later(how); }, longest = Math.max(1, Math.min(30, Math.ceil(c.len)));
    const vol = slider({ label: "Volume", min: -36, max: 18, step: .5, def: 0, unit: "dB", get: () => c.gain, set: (v) => each((x) => { x.gain = v; }) });
    const fin = slider({ label: "Fade in", min: 0, max: longest, step: .1, def: 0, unit: "s", get: () => c.fi, set: (v) => each((x) => { x.fi = Math.min(v, x.len); }) });
    const fout = slider({ label: "Fade out", min: 0, max: longest, step: .1, def: 0, unit: "s", get: () => c.fo, set: (v) => each((x) => { x.fo = Math.min(v, x.len); }) });
    this.syncs = [vol, fin, fout];
    const title = got.length > 1 ? `${got.length} clips` : "Clip", kids = [got.length === 1 && h("p", { class: "sxn", title: c.name }, c.name), vol, fin, fout];
    if (c.kind === "audio") {
      const put = (x) => { for (const g of this.picked) if (g.c.kind === "audio") this.respeed(g.c, x); this.dirty = true; this.drawSoon(); };
      const sp = slider({ label: "Speed", min: .25, max: 4, step: .01, def: 1, unit: "×", digits: 2, log: true, get: () => c.speed, set: (v) => put({ speed: v }) }), pt = slider({ label: "Pitch", min: -12, max: 12, step: .1, def: 0, unit: "semitones", digits: 1, get: () => c.pitch, set: (v) => put({ pitch: v }) });
      this.syncs.push(sp, pt);
      const now = (x) => { put(x); this.drawPanels(); };
      kids.push(sp, check("Pitch follows speed", c.tape, (v) => put({ tape: v }), "Like changing the speed of a record"), pt, check("Play backwards", c.reverse, (v) => put({ reverse: v })),
        h("div", { class: "row wrap" }, btn("Slowed", null, () => now({ speed: .85, tape: true, pitch: 0 })), btn("Sped up", null, () => now({ speed: 1.22, tape: true, pitch: 0 })), btn("Reset", null, () => now({ speed: 1, pitch: 0, reverse: false, tape: true }), "ghost")));
      if (got.length === 1) kids.push(h("div", { class: "row wrap" }, btn("Set tempo from this", "metronome", attempt(() => this.listen(c)), "", { title: "Finds this song's tempo and lines the grid up with it" }), btn("Fit to tempo", null, attempt(() => this.fitTempo(c)), "", { title: "Changes this clip's speed to match the project's tempo, without changing its pitch" })));
    }
    return panel(title, true, kids);
  }
  trackPanel() {
    const t = this.track, fx = t.fx, syncs = [];
    const set = (o) => { Object.assign(fx, o); syncs.forEach((s) => s()); this.live?.tune(); this.commit(); this.heads.querySelector(`[data-id="${t.id}"] .fx`)?.setAttribute("aria-pressed", active(fx).length > 0); };
    const sl = (label, k, min, max, step, o = {}) => { const s = slider({ label, min, max, step, def: PLAIN[k], get: () => fx[k], set: (v) => set({ [k]: v }), ...o }); syncs.push(s.sync); return s; }, pct = { scale: 100, digits: 0, unit: "%" };
    const chips = h("div", { class: "fxs" }), pickSound = (o) => Object.fromEntries(EFFECT.map((k) => [k, o[k]])), same = (o) => EFFECT.every((k) => fx[k] === o[k]) && active(fx).length > 0;
    syncs.push(() => chips.replaceChildren(...SOUNDS.map(([n, ic, o]) => { const cur = same(o); return h("button", { type: "button", "aria-pressed": cur, onclick: () => set(pickSound(cur ? PLAIN : o)) }, icon(ic), h("span", {}, n)); })));
    const eq = select("Flat", [...Object.keys(CURVES), ["", "Custom"]], (v) => { if (v) set({ eq: [...CURVES[v]] }); }); syncs.push(() => { eq.value = Object.entries(CURVES).find(([, v]) => v.every((x, i) => x === fx.eq[i]))?.[0] ?? ""; });
    const pan = slider({ label: "Left or right", min: -1, max: 1, step: .01, def: 0, scale: 100, digits: 0, get: () => t.pan, set: (v) => { t.pan = v; this.live?.tune(); this.commit(); } });
    const lap = slider({ label: "Crossfade between clips", min: 0, max: Math.max(.5, Math.min(12, Math.floor(Math.min(...t.clips.map((c) => c.len), 24) * 4.8) / 10)), step: .1, def: 0, unit: "s", digits: 1, get: () => t.lap || 0, set: (v) => { t.lap = v; this.line(t, true); } });
    syncs.forEach((s) => s());
    return panel(`Track: ${t.name}`, true, chips, sl("Reverb", "reverb", 0, 1, .01, pct), sl("Echo", "echo", 0, 1, .01, pct), field("Equaliser", eq), pan,
      h("details", { class: "sxmore" }, h("summary", {}, "More", icon("chevron-down")), h("div", { class: "pin" }, sl("Room size", "size", 0, 1, .01, pct), sl("Echo gap", "gap", .05, 1, .01, { unit: "s", digits: 2 }), sl("Muffle", "muffle", 0, 1, .01, pct), sl("Thin", "thin", 0, 1, .01, pct), sl("Warmth", "warm", 0, 1, .01, pct), sl("Wobble", "wobble", 0, 1, .01, pct), sl("Crackle", "crackle", 0, 1, .01, pct), sl("Move around you", "orbit", 0, 1, .01, pct), sl("Remove the voice", "vocals", 0, 1, .01, pct), sl("Width", "width", 0, 2, .01, pct))),
      t.clips.length > 1 && h("div", { class: "sxj" }, lap, btn("Line up one after another", "rows-3", () => this.line(t), "wide", { title: "Closes every gap on this track" })));
  }
  songPanel() {
    const s = (this.P.song ??= {}), mk = (k, l) => field(l, h("input", { type: "text", value: s[k] || "", onchange: (e) => { s[k] = e.target.value; this.commit(); } }));
    const box = h("div", { class: "coverbox" }), draw = () => box.replaceChildren(this.cover ? h("img", { src: url(`/thumb/${this.cover}`), alt: "Cover picture" }) : h("div", { class: "no" }, icon("music")), h("div", { style: { display: "grid", gap: "6px" } }, btn(this.cover ? "Change cover" : "Add cover", null, attempt(async () => { const [f] = await pick(["image"], "Choose a cover picture"); if (f) { this.cover = f.id; draw(); } })), this.cover && btn("Remove cover", null, () => { this.cover = null; draw(); }, "ghost")));
    draw();
    return panel("Song details", false, box, mk("title", "Title"), mk("artist", "Artist"), mk("album", "Album"));
  }
  drawFoot() {
    const o = this.o, lossy = LOSSY.includes(o.format);
    this.sumEl = h("div", { class: "sum" });
    this.expB = btn(`Export ${o.format.toUpperCase()}`, null, attempt(() => this.export()), "main wide", { title: "Ctrl+E" });
    this.partC = check("Only the repeated part", o.part, (v) => { o.part = v; this.sum(); });
    this.foot.replaceChildren(h("div", { class: "two" }, field("Format", select(o.format, FORMATS, (v) => { o.format = v; this.drawFoot(); })), lossy ? field("Quality", select(o.abitrate, [320, 256, 192, 160, 128].map((b) => [b, `${b} kbps`]), (v) => { o.abitrate = +v; this.sum(); })) : field("Bit depth", select(o.depth, [["16", "16-bit"], ["24", "24-bit"]], (v) => { o.depth = v; this.sum(); }))),
      check("Even out loudness", o.normalize, (v) => { o.normalize = v; }, "Sets the file to −14 LUFS, like streaming services"), this.partC, this.sumEl, this.expB);
    this.sum();
  }
  sum() {
    if (!this.sumEl) return;
    const o = this.o, [a, b] = this.range(), d = b - a;
    this.partC.hidden = !this.P.loop;
    this.sumEl.replaceChildren(h("span", {}, `${clock(d, 1)} long`), h("span", {}, LOSSY.includes(o.format) ? `about ${bytes(o.abitrate * 125 * d)}` : o.format === "wav" || o.format === "aiff" ? `about ${bytes(this.P.rate * 2 * (o.depth / 8) * d)}` : ""));
    if (!this.saving) this.expB.disabled = !(d > 0);
  }
  range() { const L = this.P.loop; return this.o.part && L ? [L.a, L.b] : [0, endOf(this.P)]; }

  // ---------------------------------------------------------------- the beat maker
  drawDrum() {
    const got = this.picked, c = got.length === 1 && got[0].c.kind === "beat" ? got[0].c : null;
    this.drum.hidden = !c; this.beat = c; this.dirty = true;
    if (!c) return this.drum.replaceChildren();
    const P = this.P, ch = () => { this.dirty = true; this.commit(); this.later(); };
    const grid = h("div", { class: "sxg", style: { "--s": c.steps } });
    const hear = (row, note) => { const x = this.engine().c; x.resume(); const d = hit(c.kit, row, P.rate, note), b = new AudioBuffer({ numberOfChannels: 1, length: d.length, sampleRate: P.rate }); b.copyToChannel(d, 0); const n = new AudioBufferSourceNode(x, { buffer: b }); n.connect(x.destination); n.start(); };
    let paint = null;
    for (const [row, name] of ROWS) {
      grid.append(h("button", { type: "button", class: "sxrow", title: "Hear it", onclick: () => hear(row, 0) }, name));
      for (let k = 0; k < c.steps; k++) {
        const b = h("button", { type: "button", class: "sxst", "data-row": row, "data-k": k, "aria-label": `${name}, step ${k + 1}` });
        const look = () => { const v = c.rows[row]?.[k] || 0; b.dataset.v = v === 1 ? 2 : v ? 1 : 0; b.setAttribute("aria-pressed", v > 0); b.textContent = row === "bass" && v ? NOTES[((c.notes[k] % 12) + 12) % 12] : ""; };
        const put = (v) => { (c.rows[row] ??= Array(32).fill(0))[k] = v; look(); ch(); };
        b.look = look; look();
        b.onpointerdown = (e) => { if (e.button) return; e.preventDefault(); paint = c.rows[row]?.[k] ? 0 : 1; put(paint); if (paint && !this.live?.playing) hear(row, c.notes[k]); grid.releasePointerCapture?.(e.pointerId); addEventListener("pointerup", () => { paint = null; }, { once: true }); };
        b.onpointerenter = () => { if (paint != null && (c.rows[row]?.[k] ? 1 : 0) !== paint) put(paint); };
        b.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); put(c.rows[row]?.[k] ? 0 : 1); } };
        b.oncontextmenu = (e) => { e.preventDefault(); put(c.rows[row]?.[k] === .5 ? 1 : .5); };
        if (row === "bass") b.addEventListener("wheel", (e) => { if (!c.rows.bass?.[k]) return; e.preventDefault(); c.notes[k] = clamp((c.notes[k] || 0) - Math.sign(e.deltaY), -12, 12); look(); ch(); hear("bass", c.notes[k]); }, { passive: false });
        grid.append(b);
      }
    }
    const steps = segmented(c.steps, [[16, "1 bar"], [32, "2 bars"]], (v) => { v = +v; if (v === c.steps) return; if (v === 32) for (const r in c.rows) { const a = c.rows[r].slice(0, 16); c.rows[r] = [...a, ...a]; } if (v === 32) c.notes = [...c.notes.slice(0, 16), ...c.notes.slice(0, 16)]; c.steps = v; this.drawDrum(); ch(); }, "Length of the pattern");
    const swing = slider({ label: "Swing", min: 0, max: 1, step: .01, def: 0, scale: 100, digits: 0, unit: "%", get: () => c.swing, set: (v) => { c.swing = v; ch(); } });
    this.drum.replaceChildren(h("div", { class: "row" }, select(c.kit, KITS, (v) => { c.kit = v; ch(); }, { "aria-label": "Drum sounds" }),
      select("", [["", "Patterns"], ...BEATS.map((b) => b.name)], (v) => { const b = BEATS.find((x) => x.name === v); if (!b) return; c.rows = copy(b.rows); c.kit = b.kit; c.steps = 16; c.name = b.name; c.notes = Array(32).fill(0); this.drawDrum(); ch(); }, { "aria-label": "Start from a pattern" }), steps, swing, h("div", { class: "sp" }),
      btn("Empty it", null, () => { c.rows = {}; this.drawDrum(); ch(); }, "ghost")), grid, h("p", { class: "dim small" }, "Right-click for a softer hit. Scroll on an 808 to change its note."));
  }

  // ---------------------------------------------------------------- changing things
  /** Change how a clip is played and keep the same stretch of the song under it. */
  respeed(c, x) {
    const s = c.speed, R = c.reverse, full = this.full(c) * s;
    Object.assign(c, x);
    const k = s / c.speed, d = full / c.speed;
    c.in *= k; c.len *= k; if (c.reverse !== R) c.in = Math.max(0, d - c.in - c.len);
    c.fi = Math.min(c.fi, c.len); c.fo = Math.min(c.fo, c.len);
    clearTimeout(this.rs); this.rs = setTimeout(attempt(async () => {
      await Promise.all(this.P.tracks.flatMap((t) => t.clips.filter((y) => y.kind === "audio").map(async (y) => { const st = await stemOf(this.P, y); if (st !== stemNow(this.P, y)) return; y.in = Math.min(y.in, Math.max(0, st.dur - .01)); y.len = Math.min(y.len, st.dur - y.in); })));
      this.dirty = true; this.commit(); this.live?.again();
    }), 350);
  }
  /** Length of the whole sound a clip was cut from, at the clip's own speed. */
  full(c) { return stemNow(this.P, c)?.dur ?? (this.files[c.file]?.duration || c.in + c.len) / c.speed; }
  drawSoon() { this.syncs?.forEach((s) => s.sync()); this.show(); }
  later() { clearTimeout(this.lt); this.lt = setTimeout(() => this.live?.again(), 90); }
  line(t, quiet) {
    if (t.clips.length < 2) return;
    t.clips.sort((a, b) => a.at - b.at);
    let x = t.clips[0].at;
    for (const c of t.clips) { c.at = x; x += c.len - Math.min(t.lap || 0, c.len / 2 - .01); }
    this.dirty = true; this.commit(); this.show(); this.later(); if (!quiet) this.fit();
  }
  /** Cut one clip in two and give back the id of the right half. */
  cut(t, c, at) {
    const cut = Math.round((at - c.at) * this.P.rate) / this.P.rate, b = copy(c);
    b.id = uid(); b.at = c.at + cut; b.in = c.in + cut; b.len = c.len - cut; b.fi = 0; c.len = cut; c.fo = 0; c.fi = Math.min(c.fi, cut); b.fo = Math.min(b.fo, b.len);
    t.clips.push(b);
    return b.id;
  }
  split(at = this.t) {
    const some = this.picked.some(({ c }) => at > c.at + .01 && at < c.at + c.len - .01), made = [];
    for (const t of this.P.tracks) for (const c of [...t.clips]) {
      if (!(at > c.at + .01 && at < c.at + c.len - .01) || (some && !this.sel.has(c.id))) continue;
      made.push(this.cut(t, c, at));
    }
    if (!made.length) return toast("Move the playhead over a clip first");
    this.sel = new Set(made); this.redraw(); this.commit(); this.live?.again();
  }
  remove() {
    if (!this.sel.size) return;
    for (const t of this.P.tracks) t.clips = t.clips.filter((c) => !this.sel.has(c.id));
    this.sel.clear(); this.redraw(); this.commit(); this.live?.again();
  }
  dup() {
    const got = this.picked; if (!got.length) return;
    const a = Math.min(...got.map((x) => x.c.at)), d = Math.max(...got.map((x) => x.c.at + x.c.len)) - a;
    this.put(got.map(({ t, c }) => ({ track: t.id, c: { ...c, at: c.at + d } })));
  }
  put(list) { // copies go back on the track they came from
    const ids = [];
    for (const { track, c } of list) { const t = this.P.tracks.find((x) => x.id === track) || this.track || this.P.tracks[0]; if (!t) continue; const n = copy(c); n.id = uid(); t.clips.push(n); ids.push(n.id); }
    this.sel = new Set(ids); this.redraw(); this.commit(); this.live?.again();
  }
  setTempo(v, beat) {
    const P = this.P, k = P.bpm / v;
    for (const t of P.tracks) for (const c of t.clips) if (c.kind === "beat") { c.at = Math.max(0, (beat ?? P.beat) + (c.at - P.beat) * k); c.in *= k; c.len *= k; }
    P.bpm = v; if (beat != null) P.beat = beat;
    this.commit(); this.show(); this.later();
  }
  async listen(c) {
    const off = this.wait("Finding the beat");
    let r; try { r = await tempo(await stemOf(this.P, c)); } finally { off(); }
    if (!r) return toast("No steady beat was found in this one", true);
    const b = 60 / r.bpm; let first = (c.at - c.in + r.first) % b; if (first < 0) first += b;
    this.setTempo(r.bpm, first); toast(`This song is at ${r.bpm} BPM`);
  }
  async fitTempo(c) {
    const off = this.wait("Finding the beat"); let r; try { r = await tempo(await stemOf(this.P, c)); } finally { off(); }
    if (!r) return toast("No steady beat was found in this one", true);
    let k = this.P.bpm / r.bpm; while (k > 1.45) k /= 2; while (k < .7) k *= 2;                   // half or double time counts as a match
    this.respeed(c, { speed: clamp(c.speed * k, .25, 4), tape: c.speed === 1 ? false : c.tape }); this.drawPanels(); this.show();
    toast(`Went from ${r.bpm} to ${+(r.bpm * k).toFixed(2)} BPM`);
  }
  loop() {
    const P = this.P; if (P.loop) P.loop.on = !P.loop.on; else { const g = this.picked, bar = 240 / P.bpm, a = g.length ? Math.min(...g.map((x) => x.c.at)) : Math.max(0, P.beat + Math.floor((this.t - P.beat) / bar) * bar), b = g.length ? Math.max(...g.map((x) => x.c.at + x.c.len)) : a + bar * 4; P.loop = { a, b, on: true }; }
    this.commit(); this.show(); this.live?.again();
  }
  metro() { this.clicks = !this.clicks; if (this.live) this.live.click.on = this.clicks; this.show(); this.live?.again(); }
  clear() {
    const old = { P: this.P, files: this.files }; this.reset(newProject()); this.files = {}; this.empty(); this.keep();
    toast("Started over", false, { label: "Bring it back", run: () => { if (this.P.tracks.length) return; this.files = old.files; this.reset(old.P); this.build(); this.fit(); this.keep(); } });
  }

  // ---------------------------------------------------------------- undo, saving, opening
  commit() {
    clearTimeout(this.ct);
    this.ct = setTimeout(() => {
      const s = JSON.stringify(this.P); if (s === this.hist[this.hi]) return;
      this.hist = [...this.hist.slice(0, this.hi + 1), s].slice(-120); this.hi = this.hist.length - 1;
      if (this.built) { this.undoB.disabled = false; this.redoB.disabled = true; this.sum(); this.sub.textContent = `${this.P.tracks.length} ${this.P.tracks.length === 1 ? "track" : "tracks"}, ${clock(endOf(this.P), 0)}`; }
      this.keep();
    }, 250);
  }
  step(d) {
    if (!this.hist[this.hi + d]) return;
    this.hi += d; this.P = JSON.parse(this.hist[this.hi]); if (this.live) this.live.P = this.P;
    const all = new Set(this.P.tracks.flatMap((t) => t.clips.map((c) => c.id))); this.sel = new Set([...this.sel].filter((x) => all.has(x)));
    if (!this.track) this.tsel = this.P.tracks[0]?.id;
    this.redraw(); this.keep(); this.warm(); this.live?.again();
  }
  warm() { for (const t of this.P.tracks) for (const c of t.clips) if (c.kind === "audio") stemOf(this.P, c).then(() => { this.dirty = true; }, () => {}); }
  body() { const used = new Set(this.P.tracks.flatMap((t) => t.clips.filter((c) => c.file).map((c) => c.file))); return { project: this.P, files: [...used] }; }
  keep() { clearTimeout(this.kt); this.kt = setTimeout(() => api("mixsave", { last: true, name: this.P.name, ...this.body() }).catch(() => {}), 700); }
  async save() {
    const P = this.P, go1 = async (n) => { P.name = n; await api("mixsave", { name: n, ...this.body() }); P.saved = n; this.show(); this.commit(); toast(`Saved ${n}`); };
    if (P.name && P.saved === P.name) return go1(P.name);
    const had = (await api("mixlist")).projects.map((x) => x.name.toLowerCase()), i = h("input", { type: "text", value: P.name, maxLength: 80, placeholder: "Name of the project", oninput: () => { note.hidden = !had.includes(i.value.trim().toLowerCase()); }, onkeydown: (e) => { if (e.key === "Enter") ok.click(); } });
    const note = h("p", { class: "small bad", hidden: !had.includes(P.name.toLowerCase()) }, "There's already a project with this name. Saving replaces it."), ok = btn("Save", null, attempt(async () => { const n = i.value.trim(); if (!n) return i.focus(); await go1(n); d.close(); }), "main");
    const d = modal("Save project", field("Name", i), note, h("p", { class: "dim small" }, "The project remembers where your files are, so keep them in place. Your mix is also kept by itself until you start over."), ok);
    i.select();
  }
  async projects() {
    const box = h("div", { class: "list", style: { "max-height": "52vh" } });
    const draw = (l) => box.replaceChildren(...(l.length ? l.map((x) => h("div", { class: "row sxp" }, h("button", { type: "button", onclick: attempt(async () => { const r = await api("mixopen", { name: x.name }); d.close(); this.take(r, x.name); }) }, h("b", {}, x.name), h("small", { class: "dim" }, `${x.tracks} ${x.tracks === 1 ? "track" : "tracks"}, ${new Date(x.at * 1000).toLocaleDateString()}`)), iconBtn("Delete this project. Your songs stay", "trash-2", (e) => { const b = e.currentTarget; if (b.dataset.sure) return attempt(async () => draw((await api("mixdelete", { name: x.name })).projects))(); b.dataset.sure = 1; b.replaceChildren("Delete?"); b.classList.add("bad", "sure"); }))) : [h("p", { class: "dim" }, "Nothing saved yet. Save a mix with Ctrl+S and it shows up here.")]));
    const l = (await api("mixlist")).projects, d = modal("Projects", box); draw(l);
  }
  take(r, name) {
    const P = { ...newProject(), ...r.project }; let gone = 0;
    for (const t of P.tracks) { t.fx = { ...PLAIN, ...t.fx }; t.clips = t.clips.filter((c) => { if (c.kind !== "audio") return true; const f = r.files[c.file]; if (!f) { gone++; return false; } c.file = f.id; return true; }); }
    if (name) { P.name = name; P.saved = name; }
    this.files = Object.fromEntries(Object.values(r.files).map((f) => [f.id, f])); this.reset(P); this.tsel = P.tracks[0]?.id;
    this.build(); this.fit(); this.warm(); this.keep();
    if (gone) toast(`${r.lost.length === 1 ? `${r.lost[0]} has` : `${r.lost.length} files have`} moved or been deleted, so ${gone === 1 ? "one clip is" : `${gone} clips are`} missing`, true);
  }
  async export() {
    if (this.saving) return;
    const P = this.P, o = this.o, [a, b] = this.range();
    if (!(b > a)) return;
    this.live?.pause(); this.saving = true; const label = this.expB.textContent, job = {}, b0 = this.expB, stop = btn("Stop", null, () => { job.stop = true; }, "wide");
    b0.disabled = true; b0.textContent = "Mixing"; b0.after(stop);
    const { key } = await api("mixbegin").catch((e) => { this.saving = false; stop.remove(); b0.textContent = label; throw e; });
    try {
      const snap = copy(P);
      const sink = async (d) => { const r = await fetch("/mixput", { method: "POST", headers: { "x-key": new URL(url("/"), location).searchParams.get("k"), "x-mix": key }, body: d }); const got = await r.json().catch(() => ({})); if (!r.ok) throw new Error(got.error || "The mix couldn't be written"); };
      const peak = await render(snap, a, b, { sink, on: (p) => { b0.textContent = `Mixing, ${Math.round(p * 100)}%`; }, stop: () => job.stop });
      const down = peak > .999 ? 20 * Math.log10(.989 / peak) : 0, s = P.song || {}, first = P.tracks.flatMap((t) => t.clips).filter((c) => c.kind === "audio").sort((p, q) => p.at - q.at)[0], tags = Object.fromEntries(["title", "artist", "album"].filter((k) => s[k]).map((k) => [k, s[k]]));
      await api("mixend", { key, rate: P.rate, tail: ring(snap), name: P.name || s.title || (first ? `${first.name} (mix)` : "Mix"), params: { format: o.format, abitrate: o.abitrate, depth: o.depth, normalize: o.normalize, gain: down, ...(Object.keys(tags).length ? { tags } : {}), ...(this.cover ? { cover: this.cover } : {}) } });
      if (down < -.3 && !o.normalize) toast(`Turned down ${(-down).toFixed(1)} dB so it doesn't distort`);
      openTray(true);
    } catch (e) { api("mixdrop", { key }).catch(() => {}); if (e.message !== "stopped") throw e; } finally { this.saving = false; stop.remove(); b0.textContent = label; b0.disabled = false; }
  }

  // ---------------------------------------------------------------- playing
  engine() { if (!this.live || this.live.c.state === "closed") { this.live = new Live(this.P); this.live.at = this.head; this.live.click.on = !!this.clicks; } return this.live; }
  get t() { return this.aim ?? (this.live ? this.live.t : this.head); }
  async toggle() { const L = this.engine(); if (L.playing) return L.pause(); await L.play(L.at >= endOf(this.P) - .01 && !this.P.loop?.on ? 0 : L.at); }
  async seek(t) { t = Math.max(0, t); clearTimeout(this.sk); this.sk = null; this.aim = null; this.head = t; this.dirty2 = true; if (this.live) await this.live.seek(t); }

  // ---------------------------------------------------------------- the tracks, drawn
  x(t) { return ((t - this.v0) / (this.v1 - this.v0)) * this.W; }
  time(x) { return this.v0 + (x / this.W) * (this.v1 - this.v0); }
  get most() { return Math.max(20, endOf(this.P) * 1.25 + 4); }
  fit() { this.away = false; this.v0 = 0; this.v1 = Math.max(8, endOf(this.P) * 1.04); this.dirty = true; }
  zoom(k, at) {
    const span = this.v1 - this.v0, max = Math.max(this.most, 8), n = clamp(span * k, .04, max);
    at ??= this.over.matches(":hover") && this.mx != null ? this.time(this.mx) : !this.live?.playing && this.sees() ? this.t : this.v0 + span / 2;
    this.hold();
    const f = (at - this.v0) / span; this.v0 = clamp(at - f * n, 0, Math.max(0, max - n)); this.v1 = this.v0 + n; this.dirty = true;
  }
  sees() { const t = this.t; return t >= this.v0 && t <= this.v1; }
  /** The view was moved by hand while playing, so it stays put instead of running after the playhead. */
  hold() { if (this.live?.playing) this.away = true; }
  get following() { return this.chase && !this.away; }
  follow() {
    this.chase = !this.following; this.away = false; this.dirty = true;
    if (this.chase && !this.sees()) this.pan(this.t - this.v0 - (this.v1 - this.v0) * .05);
  }
  setTool(k) {
    this.tool = k; this.knife = null; this.dirty2 = true; this.sliceB.setAttribute("aria-pressed", k === "slice");
    this.over.style.cursor = k === "slice" ? "crosshair" : "default";
  }
  /** Height of the tracks. What's at `y` on the screen stays there. */
  setTall(v, y = 0) {
    v = clamp(Math.round(v), LOW, TALL); const top = ((this.top + y) * v) / this.th - y; this.th = v;
    this.scroll.style.setProperty("--th", `${v}px`); this.scroll.classList.toggle("low", v < 70); this.scroll.classList.toggle("tiny", v < 44);
    this.scroll.scrollTop = top; this.top = this.scroll.scrollTop; this.dirty = true;
  }
  /** What the slice tool would cut: a moment, over the tracks from one row to another. */
  blade(e, from) {
    const row = (y) => clamp(Math.floor((y + this.top) / this.th), 0, this.P.tracks.length - 1), a = row(from ?? e.offsetY), b = row(e.offsetY);
    return { t: this.snap(clamp(this.time(e.offsetX), 0, endOf(this.P)), null, e.altKey), r0: Math.min(a, b), r1: Math.max(a, b), y: e.offsetY, empty: from == null && e.offsetY + this.top > this.P.tracks.length * this.th };
  }
  under1({ t, r0, r1, empty }) { return empty ? [] : this.P.tracks.slice(r0, r1 + 1).flatMap((k) => k.clips.filter((c) => t > c.at + .01 && t < c.at + c.len - .01).map((c) => ({ t: k, c }))); }
  slice(e) {
    const cv = this.over, from = e.offsetY; cv.setPointerCapture(e.pointerId); this.drag = "slice";
    const see = (m) => { this.knife = { ...this.blade(m, from), on: true }; this.dirty2 = true; };
    see(e); cv.onpointermove = see;
    const done = (ok) => {
      cv.onpointermove = cv.onpointerup = cv.onpointercancel = null; this.drag = null; const k = this.knife; this.knife = null; this.dirty2 = true;
      const got = ok && k && from + this.top < this.P.tracks.length * this.th ? this.under1(k) : [];
      if (!got.length) return;
      for (const { t, c } of got) this.cut(t, c, k.t);
      this.redraw(); this.commit(); this.live?.again();
    };
    cv.onpointerup = () => done(true); cv.onpointercancel = () => done(false);
  }
  /** The middle mouse button takes hold of the view. */
  hand(e) {
    const cv = this.over; let x = e.offsetX, y = e.offsetY; e.preventDefault(); cv.setPointerCapture(e.pointerId); this.drag = "hand"; cv.style.cursor = "grabbing";
    cv.onpointermove = (m) => { this.hold(); this.pan(((x - m.offsetX) / this.W) * (this.v1 - this.v0)); this.scroll.scrollTop += y - m.offsetY; x = m.offsetX; y = m.offsetY; };
    cv.onpointerup = cv.onpointercancel = () => { cv.onpointermove = cv.onpointerup = cv.onpointercancel = null; this.drag = null; this.setTool(this.tool); };
  }
  pan(d) { const s = this.v1 - this.v0; this.v0 = clamp(this.v0 + d, 0, Math.max(0, this.most - s * .4)); this.v1 = this.v0 + s; this.dirty = true; }
  grid() { const P = this.P, b = 60 / P.bpm, px = this.W / (this.v1 - this.v0); return [b / 4, b / 2, b, b * 4, b * 16, b * 64, b * 256].find((s) => s * px > 13) || b * 1024; }
  snap(t, skip, free) {
    if (!this.P.snap || free) return t;
    const P = this.P, g = this.grid(), px = this.W / (this.v1 - this.v0), c = [P.beat + Math.round((t - P.beat) / g) * g, 0]; if (!this.live?.playing) c.push(this.t);    // a moving playhead is nothing to snap to
    for (const k of P.tracks) for (const x of k.clips) if (!skip?.has(x.id)) c.push(x.at, x.at + x.len);
    let best = t, d = SNAP / px; for (const x of c) if (x >= 0 && Math.abs(x - t) < d) { d = Math.abs(x - t); best = x; }
    return best;
  }
  hit(x, y) {
    const i = Math.floor((y + this.top) / this.th), t = this.P.tracks[i]; if (!t) return { i };
    const yy = y + this.top - i * this.th, l = [...t.clips].sort((a, b) => (this.sel.has(a.id) - this.sel.has(b.id)) || a.at - b.at).reverse();
    for (const c of l) {
      const a = this.x(c.at), b = this.x(c.at + c.len); if (x < a - 5 || x > b + 5) continue;
      const wide = b - a > 46;
      if (wide && yy < 26 && this.sel.has(c.id)) { if (Math.abs(x - clamp(this.x(c.at + c.fi), a + 12, b - 12)) < 9) return { i, t, c, on: "fi" }; if (Math.abs(x - clamp(this.x(c.at + c.len - c.fo), a + 12, b - 12)) < 9) return { i, t, c, on: "fo" }; }
      const e = Math.min(8, (b - a) / 4 + 2);
      if (x < a + e) return { i, t, c, on: "in" }; if (x > b - e) return { i, t, c, on: "out" };
      return { i, t, c, on: "body" };
    }
    return { i, t };
  }
  wire() {
    const cv = this.over;
    cv.addEventListener("wheel", (e) => { e.preventDefault(); const s = this.v1 - this.v0; if (e.altKey) this.setTall(this.th * Math.exp(-clamp(e.deltaY || e.deltaX, -120, 120) * .0022), e.offsetY); else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { this.hold(); this.pan(((e.deltaX || e.deltaY) / this.W) * s); } else this.zoom(Math.exp(clamp(e.deltaY, -120, 120) * .0025), this.time(e.offsetX)); }, { passive: false });
    this.ruler.addEventListener("wheel", (e) => { e.preventDefault(); this.zoom(Math.exp(clamp(e.deltaY, -120, 120) * .0025), this.time(e.offsetX)); }, { passive: false });
    this.arr.addEventListener("dragover", (e) => { this.dropAt = { x: e.clientX, y: e.clientY, when: performance.now() }; });
    this.ruler.onpointerdown = (e) => {
      if (e.button) return; this.ruler.setPointerCapture(e.pointerId);
      const free = e.altKey, a = this.snap(Math.max(0, this.time(e.offsetX)), null, free), L = this.P.loop, near = (t) => L && Math.abs(this.x(t) - e.offsetX) < 7, end = near(L?.a) ? "a" : near(L?.b) ? "b" : null, mode = e.shiftKey ? "new" : end;
      let went = false; if (!mode) this.seekSoon(this.time(e.offsetX), true);
      this.ruler.onpointermove = (m) => {
        const t = Math.max(0, this.time(m.offsetX));
        if (!mode) { if (m.offsetX !== e.offsetX) went = true; if (went) this.seekSoon(t, true); return; }
        const s = this.snap(t, null, m.altKey);
        if (mode === "new") { if (Math.abs(s - a) > .02) this.P.loop = { a: Math.min(a, s), b: Math.max(a, s), on: true }; } else if (mode === "a") L.a = Math.min(s, L.b - .05); else L.b = Math.max(s, L.a + .05);
        this.show();
      };
      this.ruler.onpointerup = this.ruler.onpointercancel = () => { this.ruler.onpointermove = null; this.ruler.onpointerup = this.ruler.onpointercancel = null; if (!mode) { if (went) attempt(() => this.seek(this.head))(); else { this.holds = false; if (this.sk == null) this.aim = null; } } if (mode) { this.commit(); this.live?.again(); } };
    };
    this.ruler.ondblclick = () => { if (this.P.loop) { this.P.loop = null; this.commit(); this.show(); this.live?.again(); } };
    cv.addEventListener("mousedown", (e) => { if (e.button === 1) e.preventDefault(); });
    cv.addEventListener("pointerleave", () => { this.mx = null; if (this.knife && !this.drag) { this.knife = null; this.dirty2 = true; } });
    cv.addEventListener("pointermove", (e) => { this.mx = e.offsetX; if (this.drag) return; if (this.tool === "slice") { this.knife = this.blade(e); this.dirty2 = true; return; } const g = this.hit(e.offsetX, e.offsetY).on; cv.style.cursor = { in: "ew-resize", out: "ew-resize", fi: "pointer", fo: "pointer", body: "grab" }[g] || "default"; });
    cv.addEventListener("contextmenu", (e) => { e.preventDefault(); const g = this.hit(e.offsetX, e.offsetY); if (!g.c) { if (g.t) this.trackMenu(g.t, e.clientX, e.clientY); return; } if (!this.sel.has(g.c.id)) { this.sel = new Set([g.c.id]); this.tsel = g.t.id; this.redraw(); } this.clipMenu(g, this.time(e.offsetX), e.clientX, e.clientY); });
    cv.addEventListener("pointerdown", (e) => this.down(e));
    cv.addEventListener("dblclick", (e) => { if (this.tool === "slice") return; const g = this.hit(e.offsetX, e.offsetY); if (g.on === "fi" || g.on === "fo") { g.c[g.on] = 0; this.commit(); this.redraw(); this.later(); }; });
  }
  /** Move the playhead with the mouse. While playing, the sound follows along; `held` keeps the playhead under the mouse until it's let go. */
  seekSoon(t, held) {
    this.head = Math.max(0, t); this.dirty2 = true;
    if (!this.live?.playing) { this.aim = null; if (this.live) this.live.at = this.head; return; }
    this.aim = this.head; this.holds = held;
    this.sk ??= setTimeout(attempt(() => { this.sk = null; const p = this.live?.playing && this.live.seek(this.head); if (!this.holds) this.aim = null; return p; }), held && performance.now() - (this.sked || 0) < 140 ? 140 : 15);
    this.sked = performance.now();
  }
  clipMenu({ t, c }, at, x, y) {
    const i = [...t.clips].sort((a, b) => a.at - b.at).indexOf(c), swap = (d) => { const l = t.clips.sort((a, b) => a.at - b.at); [l[i], l[i + d]] = [l[i + d], l[i]]; let p = Math.min(...l.map((q) => q.at)); for (const q of l) { q.at = p; p += .001; } this.line(t); };
    menu(x, y, [{ label: "Split here", icon: "scissors", run: () => this.split(this.snap(at)) }, { label: "Copy", icon: "copy", key: "Ctrl+C", run: () => this.copyIt() }, { label: "Repeat after itself", icon: "list-plus", key: "Ctrl+D", run: () => this.dup() }, null,
      { label: "Move earlier", icon: "chevron-up", off: i <= 0, run: () => swap(-1) }, { label: "Move later", icon: "chevron-down", off: i >= t.clips.length - 1, run: () => swap(1) }, null, { label: "Delete", icon: "trash-2", key: "Del", run: () => this.remove() }]);
  }
  copyIt() { const g = this.picked; if (g.length) this.clip = g.map(({ t, c }) => ({ track: t.id, c: copy(c) })); }
  paste() { if (!this.clip) return; const a = Math.min(...this.clip.map((x) => x.c.at)), to = this.t; this.put(this.clip.map((x) => ({ track: x.track, c: { ...x.c, at: to + x.c.at - a } }))); }
  down(e) {
    if (this.drag) return;
    if (e.button === 1) return this.hand(e);
    if (e.button) return;
    if (this.tool === "slice") return this.slice(e);
    const cv = this.over, P = this.P, g = this.hit(e.offsetX, e.offsetY), x0 = e.offsetX, y0 = e.offsetY, t0 = this.time(x0), multi = e.ctrlKey || e.metaKey || e.shiftKey;
    cv.setPointerCapture(e.pointerId); this.drag = g.on || "box";
    if (g.c) {
      if (multi) { this.sel.has(g.c.id) ? this.sel.delete(g.c.id) : this.sel.add(g.c.id); } else if (!this.sel.has(g.c.id)) this.sel = new Set([g.c.id]);
      this.tsel = g.t.id; this.mark(); this.drawPanels(); this.drawDrum();
    } else if (!multi && this.sel.size) { this.sel.clear(); if (g.t) this.tsel = g.t.id; this.mark(); this.drawPanels(); this.drawDrum(); }
    const held = this.picked.map(({ t, c }) => ({ c, row: P.tracks.indexOf(t), at: c.at, in: c.in, len: c.len })), was = { ...g.c }, solo = !multi && g.c && this.sel.size > 1; let moved = false, kept = new Set(this.sel), extra = null;
    if (g.on === "body") this.scroll.classList.add("moving");
    const full = g.c?.kind === "audio" ? this.full(g.c) : Infinity;
    cv.onpointermove = (m) => {
      const dx = m.offsetX - x0, dy = m.offsetY - y0; if (!moved && Math.hypot(dx, dy) < 4) return; moved = true; this.dirty = true; this.edge = g.c && g.on === "body" ? { m, d: m.offsetY > this.scroll.clientHeight - 14 ? 1 : m.offsetY < 14 && this.top > 0 ? -1 : 0 } : null;
      const t = this.time(m.offsetX), d = t - t0, c = g.c;
      if (g.on === "body") {
        cv.style.cursor = "grabbing";
        const lead = held.find((q) => q.c === c); if (!lead) return;
        let to = Math.max(0, lead.at + d); const s1 = this.snap(to, this.sel, m.altKey), s2 = this.snap(to + c.len, this.sel, m.altKey) - c.len; to = Math.abs(s1 - to) && Math.abs(s2 - to) ? (Math.abs(s1 - to) <= Math.abs(s2 - to) ? s1 : s2) : s1 !== to ? s1 : s2;
        // one lane past the last track is on offer too, and becomes a track when a clip lands on it
        const n = P.tracks.length - (extra ? 1 : 0), rows = clamp(Math.floor((m.offsetY + this.top) / this.th) - lead.row, -Math.min(...held.map((q) => q.row)), n - Math.max(...held.map((q) => q.row)));
        if (m.shiftKey || (rows && !m.altKey && Math.abs(this.x(t0) - m.offsetX) < 9)) to = lead.at;      // straight up or down keeps its place in time
        const k = Math.max(to - lead.at, -Math.min(...held.map((q) => q.at))); for (const q of held) q.c.at = q.at + k;
        this.guide = [c.at, c.at + c.len];
        const more = held.some((q) => q.row + rows === n); if (more && !extra) { extra = newTrack(`Track ${n + 1}`); P.tracks.push(extra); this.drawHeads(); this.live?.tune(); }
        for (const q of held) { const into = P.tracks[q.row + rows]; if (!into.clips.includes(q.c)) { for (const z of P.tracks) z.clips = z.clips.filter((v) => v !== q.c); into.clips.push(q.c); if (q.c === c) { this.tsel = into.id; this.mark(); } } }
        if (extra && !more) { P.tracks = P.tracks.filter((q) => q !== extra); extra = null; this.drawHeads(); }
      } else if (g.on === "in") {
        const lo = c.kind === "audio" ? was.at - was.in : 0, n = clamp(this.snap(t, this.sel, m.altKey), Math.max(0, lo), was.at + was.len - .02); c.at = n; c.in = was.in + n - was.at; c.len = was.len - (n - was.at);
        if (c.kind === "beat") { const p = c.steps * stepLen(P); c.in = ((c.in % p) + p) % p; }
        c.fi = Math.min(c.fi, c.len);
      } else if (g.on === "out") { c.len = clamp(this.snap(t, this.sel, m.altKey) - c.at, .02, c.kind === "audio" ? full - c.in : 1e5); c.fo = Math.min(c.fo, c.len); }
      else if (g.on === "fi") { c.fi = clamp(t - c.at, 0, c.len - c.fo); this.syncs?.[1]?.sync(); }
      else if (g.on === "fo") { c.fo = clamp(c.at + c.len - t, 0, c.len - c.fi); this.syncs?.[2]?.sync(); }
      else { this.box = [Math.min(t0, t), Math.max(t0, t), Math.min(y0, m.offsetY) + this.top, Math.max(y0, m.offsetY) + this.top]; const [a, b, u, v] = this.box; this.sel = new Set(multi ? kept : []); P.tracks.forEach((q, i) => { if ((i + 1) * this.th > u && i * this.th < v) for (const z of q.clips) if (z.at < b && z.at + z.len > a) this.sel.add(z.id); }); }
    };
    cv.onpointerup = cv.onpointercancel = () => {
      cv.onpointermove = cv.onpointerup = cv.onpointercancel = null; const box = this.drag === "box"; this.drag = null; this.box = this.edge = this.guide = null; this.dirty = true; this.scroll.classList.remove("moving"); cv.style.cursor = g.on === "body" ? "grab" : cv.style.cursor;
      if (!moved) { if (!g.c || (g.on === "body" && !multi && this.onWave(y0))) this.seekSoon(t0); if (solo) { this.sel = new Set([g.c.id]); this.drawPanels(); this.drawDrum(); } return; }
      this.drawPanels(); this.drawDrum(); this.show(); if (!box) { this.commit(); this.live?.again(); }
    };
  }
  /** Below a clip's name, where a click jumps to that spot. The name itself only selects. */
  onWave(y) { return this.th < 60 || (y + this.top) % this.th > 23; }
  size(cv, w, hh) { const r = devicePixelRatio || 1; if (cv.width !== Math.round(w * r) || cv.height !== Math.round(hh * r)) { cv.width = Math.round(w * r); cv.height = Math.round(hh * r); } const g = cv.getContext("2d"); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, hh); return g; }
  tick() {
    const L = this.live, t = this.t, on = !!L?.playing;
    if (on !== this._on) { this._on = on; this.playB.replaceChildren(icon(on ? "pause" : "play")); this.playB.classList.toggle("on", on); if (!on) this.meters(true); else this.away = !this.sees(); }
    if (this.edge?.d) { const was = this.scroll.scrollTop; this.scroll.scrollTop += this.edge.d * 7; if (this.scroll.scrollTop !== was) { this.top = this.scroll.scrollTop; this.over.onpointermove?.(this.edge.m); } }
    const fo = this.following; if (fo !== this._fo) { this._fo = fo; this.followB.setAttribute("aria-pressed", fo); }
    if (on) { this.head = t; const s = this.v1 - this.v0; if (this.following && !this.drag && this.aim == null && (t > this.v1 || t < this.v0) && t !== this._t) { this.v0 = Math.max(0, t - s * .05); this.v1 = this.v0 + s; this.dirty = true; } this.meters(); }
    if (this.dirty) { this.dirty = false; this.paint(); this.dirty2 = true; }
    if (this.dirty2 || t !== this._t) { this.dirty2 = false; this.paintOver(t); }
    this._t = t;
    const s = clock(t, 2); if (s !== this._s) { this._s = s; this.clk.replaceChildren(s, h("span", {}, ` / ${clock(endOf(this.P), 2)}`)); }
    if (this.beat && on) { const c = this.beat, k = t >= c.at && t < c.at + c.len ? Math.floor((t - c.at + c.in) / stepLen(this.P) + 1e-3) % c.steps : -1; if (k !== this._k) { this._k = k; this.drum.querySelectorAll(".sxst.now").forEach((x) => x.classList.remove("now")); this.drum.querySelectorAll(`.sxst[data-k="${k}"]`).forEach((x) => x.classList.add("now")); } } else if (this._k !== -1) { this._k = -1; this.drum.querySelectorAll(".sxst.now").forEach((x) => x.classList.remove("now")); }
  }
  meters(off) {
    const L = this.live, put = (el, m, key) => { const old = this.lv?.[key] || 0, v = off ? 0 : Math.max(m, old * .92); (this.lv ??= {})[key] = v; el.firstChild.style.transform = `scaleX(${clamp((20 * Math.log10(v + 1e-5) + 48) / 48, 0, 1)})`; el.classList.toggle("hot", v > 1); };
    put(this.meter, off ? 0 : L.level(L.ana), "main");
    for (const el of this.heads.children) { const x = L?.chains.get(el.dataset.id); put(el.lastChild, off || !x ? 0 : L.level(x.ana), el.dataset.id); }
  }
  paint() {
    const P = this.P, TH = this.th, box = this.view.getBoundingClientRect(), W = (this.W = box.width), H = this.scroll.clientHeight; if (!W || !H) return;
    this.view.style.height = `${H}px`;
    const col = { text: css("--text"), dim: css("--dim"), line: css("--line"), ctl: css("--ctl2"), tone: css("--audio"), ink: css("--ink"), solid: css("--solid"), bad: css("--bad") }, tones = TONES.map((t) => css(`--${t}`));
    // ruler: beats when they're readable, and the time above
    const rg = this.size(this.ruler, W, 30), span = this.v1 - this.v0, step = [.01, .02, .05, .1, .2, .5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600].find((s) => (s / span) * W > 70) || 7200;
    rg.font = "11px UI, sans-serif"; rg.textBaseline = "middle"; rg.fillStyle = col.dim;
    if (P.loop) { const a = this.x(P.loop.a), b = this.x(P.loop.b); rg.globalAlpha = P.loop.on ? .3 : .12; rg.fillStyle = col.tone; rg.beginPath(); rg.roundRect(a, 2, b - a, 26, 7); rg.fill(); rg.globalAlpha = P.loop.on ? 1 : .4; rg.fillRect(a, 5, 2.5, 20); rg.fillRect(b - 2.5, 5, 2.5, 20); rg.globalAlpha = 1; rg.fillStyle = col.dim; }
    for (let k = Math.ceil(this.v0 / step) * step; k <= this.v1; k += step) { const x = this.x(k); rg.fillRect(Math.round(x), 23, 1, 5); if (x < W - 34) rg.fillText(clock(k, step < .1 ? 2 : step < 1 ? 1 : 0), x + (x < 2 ? 8 : 5), 13); }
    const g = this.size(this.cv, W, H), gs = this.grid(), bar = 240 / P.bpm;
    P.tracks.forEach((t, i) => { const y = i * TH - this.top; if (y > H || y < -TH) return; g.fillStyle = t.id === this.tsel ? col.ctl : col.line; g.globalAlpha = t.id === this.tsel ? .32 : .4; g.fillRect(0, y, W, TH - 1); g.globalAlpha = 1; });
    for (let k = Math.ceil((this.v0 - P.beat) / gs); ; k++) { const t = P.beat + k * gs; if (t > this.v1) break; const x = Math.round(this.x(t)), big = Math.abs(((t - P.beat) / bar) - Math.round((t - P.beat) / bar)) < 1e-3; g.globalAlpha = big ? .75 : .32; g.fillStyle = col.ctl; g.fillRect(x, 0, 1, Math.min(H, P.tracks.length * TH - this.top)); }
    g.globalAlpha = 1;
    P.tracks.forEach((t, i) => { const y = i * TH - this.top; if (y > H || y < -TH) return; const k = heard(P, t); for (const c of [...t.clips].sort((a, b) => a.at - b.at)) this.clipOn(g, t, c, y + 4, TH - 9, k ? tones[i % tones.length] : col.dim, col, W); });
    if (this.drag === "body") {
      const y = P.tracks.length * TH - this.top;
      if (y < H - 12) { g.save(); g.strokeStyle = g.fillStyle = col.dim; g.globalAlpha = .55; g.setLineDash([6, 5]); g.beginPath(); g.roundRect(4, y + 5, W - 8, TH - 11, 9); g.stroke(); g.font = "560 12.5px UI, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.globalAlpha = .9; g.fillText("Drop here for a new track", W / 2, y + TH / 2); g.restore(); }
    }
    if (!P.tracks.length) { g.fillStyle = col.dim; g.font = "14px UI, sans-serif"; g.textAlign = "center"; g.fillText("Drop songs here", W / 2, H / 2); g.textAlign = "left"; }
  }
  clipOn(g, t, c, y, H, tone, col, W) {
    const a = this.x(c.at), b = this.x(c.at + c.len); if (b < 0 || a > W) return;
    const on = this.sel.has(c.id), w = Math.max(2, b - a), f = fadesOf(this.P, t, c), loud = 10 ** (c.gain / 20);
    g.save(); g.beginPath(); g.roundRect(a + .5, y, w - 1, H, Math.min(9, w / 3)); g.fillStyle = tone; g.globalAlpha = on ? .34 : .2; g.fill(); g.globalAlpha = on ? 1 : .5; g.strokeStyle = on ? col.text : tone; g.lineWidth = on ? 1.75 : 1; g.stroke(); g.clip();
    const x0 = Math.max(0, Math.floor(a)), x1 = Math.min(W, Math.ceil(b)), cap = H < 38 ? 2 : 19, top = y + cap, mid = (top + y + H) / 2, amp = (y + H - top) / 2 - (cap > 2 ? 3 : 2);
    g.globalAlpha = 1; g.fillStyle = tone;
    if (c.kind === "beat") {
      const rows = ROWS.map(([r]) => r).filter((r) => c.rows[r]?.some(Boolean)), d = stepLen(this.P), px = (d / (this.v1 - this.v0)) * W, rh = Math.min(H > 130 ? 14 : 7, (H - cap - 3) / Math.max(1, rows.length));
      const k0 = Math.floor((this.time(x0) - c.at + c.in) / d), k1 = Math.ceil((this.time(x1) - c.at + c.in) / d);
      const by = px > .8 ? 1 : Math.ceil(.8 / px); for (let k = k0 - (k0 % by); k <= k1; k += by) rows.forEach((r, j) => { const v = c.rows[r][((k % c.steps) + c.steps) % c.steps]; if (v) { g.globalAlpha = v < 1 ? .5 : 1; g.fillRect(this.x(c.at - c.in + k * d), top + j * rh, Math.max(1, px - 1.2), Math.max(1.5, rh - 1.5)); } });
      const p = c.steps * d; g.globalAlpha = .4; if (p / (this.v1 - this.v0) * W > 24) for (let q = Math.ceil(c.in / p) * p; q < c.in + c.len; q += p) g.fillRect(this.x(c.at - c.in + q), y, 1, H);
    } else {
      const s = stemNow(this.P, c), old = s || this.oldStem?.[c.id];
      if (s) (this.oldStem ??= {})[c.id] = s;
      if (old) {
        const pk = old.peaks, N = pk.length / 2, k = s ? 1 : old.dur / this.full(c), per = old.pps * k; g.globalAlpha = s ? .95 : .4; g.beginPath();
        for (let x = x0; x < x1; x++) {
          const p = this.time(x) - c.at, i0 = Math.floor((p + c.in) * per), i1 = Math.max(i0 + 1, Math.floor((this.time(x + 1) - c.at + c.in) * per)); if (i0 < 0 || i0 >= N) continue;
          const st = Math.max(1, Math.floor((i1 - i0) / 60)); let lo = 255, hi = 0; for (let i = i0; i < i1 && i < N; i += st) { if (pk[i * 2] < lo) lo = pk[i * 2]; if (pk[i * 2 + 1] > hi) hi = pk[i * 2 + 1]; }
          const m = loud * gainAt(f, c, p), u = clamp(((hi - 128) / 127) * m, -1, 1), l = clamp(((lo - 128) / 127) * m, -1, 1); g.rect(x, mid - u * amp - .5, 1, (u - l) * amp + 1);
        }
        g.fill();
      }
    }
    // name, fades and their dots
    g.globalAlpha = .95; g.fillStyle = col.text; g.font = "600 11.5px UI, sans-serif"; g.textBaseline = "middle"; if (w > 34 && cap > 2) { g.save(); g.beginPath(); g.rect(a, y, w - 8, 20); g.clip(); g.fillText(c.name + (c.kind === "audio" && c.speed !== 1 ? `  ${+c.speed.toFixed(2)}×` : ""), on && w > 46 ? Math.max(0, clamp(this.x(c.at + c.fi), a + 12, b - 12) + 12) : Math.max(a, 0) + 9, y + 11); g.restore(); }
    g.strokeStyle = col.text; g.lineWidth = 1.5; g.globalAlpha = .75;
    const curve = (p, q) => { if (this.x(q) - this.x(p) < 3) return; g.beginPath(); for (let k = 0; k <= 24; k++) { const s = p + ((q - p) * k) / 24, v = gainAt(f, c, clamp(s, 1e-6, c.len - 1e-6)); g[k ? "lineTo" : "moveTo"](this.x(c.at + s), y + H - 2 - v * (H - 6)); } g.stroke(); };
    if (f.fi > .01) curve(0, f.fi); if (f.fo > .01) curve(c.len - f.fo, c.len);
    g.restore();
    if (on && w > 46) for (const x of [clamp(this.x(c.at + c.fi), a + 12, b - 12), clamp(this.x(c.at + c.len - c.fo), a + 12, b - 12)]) { g.beginPath(); g.arc(x, y + 11, 5, 0, 7); g.fillStyle = col.text; g.fill(); g.lineWidth = 2; g.strokeStyle = col.solid; g.stroke(); }
  }
  paintOver(t) {
    const W = this.W, H = this.scroll.clientHeight; if (!W || !H) return;
    const g = this.size(this.over, W, H), x = this.x(t); g.fillStyle = css("--text");
    if (x >= -1 && x <= W + 1) { g.shadowColor = "rgba(0,0,0,.5)"; g.shadowBlur = 5; g.fillRect(x - 1, 0, 2, H); g.shadowBlur = 0; }
    if (this.box) { const [a, b, u, v] = this.box; g.globalAlpha = .16; g.fillRect(this.x(a), u - this.top, this.x(b) - this.x(a), v - u); g.globalAlpha = 1; }
    if (this.guide) { g.save(); g.globalAlpha = .7; g.setLineDash([3, 4]); g.strokeStyle = css("--text"); g.lineWidth = 1; for (const q of this.guide) { const k = Math.round(this.x(q)) + .5; g.beginPath(); g.moveTo(k, 0); g.lineTo(k, H); g.stroke(); } g.restore(); this.flag(g, this.guide[0], 14, W); }
    if (this.knife && !this.knife.empty) {
      const n = this.knife, k = this.x(n.t), a = n.r0 * this.th - this.top, b = (n.r1 + 1) * this.th - this.top - 1, got = this.under1(n), bad = css("--bad");
      g.save(); g.lineWidth = n.on ? 2 : 1.5; g.strokeStyle = css("--text"); g.globalAlpha = .55; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(k, a); g.lineTo(k, b); g.stroke();
      g.setLineDash([]); g.globalAlpha = 1; g.strokeStyle = bad;
      for (const t of new Set(got.map((q) => q.t))) { const y = this.P.tracks.indexOf(t) * this.th - this.top; g.beginPath(); g.moveTo(k, y + 3); g.lineTo(k, y + this.th - 4); g.stroke(); }
      g.restore(); if (got.length) this.flag(g, n.t, clamp(n.y - 22, 12, H - 12), W);
    }
    if (!this.pin) { this.pin = h("i", { class: "sxpin" }); } if (!this.pin.isConnected) this.arr.append(this.pin);
    this.pin.hidden = x < -1 || x > W + 1; this.pin.style.transform = `translateX(${x}px)`;
  }

  /** A small label with the exact time beside a line. */
  flag(g, t, y, W) {
    const s = clock(t, 3), k = this.x(t); g.save(); g.font = "600 11.5px UI, sans-serif"; g.textBaseline = "middle"; const w = g.measureText(s).width + 12, x = k + 8 + w > W ? k - 8 - w : k + 8;
    g.fillStyle = css("--text"); g.beginPath(); g.roundRect(x, y - 10, w, 20, 7); g.fill(); g.fillStyle = css("--solid"); g.fillText(s, x + 6, y + .5); g.restore();
  }

  key(e) {
    const c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (!this.built) return false;
    if (c) switch (k) {
      case "z": this.step(e.shiftKey ? 1 : -1); return true; case "y": this.step(1); return true; case "e": this.expB.click(); return true; case "s": attempt(() => this.save())(); return true;
      case "c": this.copyIt(); return true; case "x": this.copyIt(); this.remove(); return true; case "v": if (!this.clip) return false; this.paste(); return true; case "d": this.dup(); return true;
      case "a": this.sel = new Set(this.P.tracks.flatMap((t) => t.clips.map((x) => x.id))); this.redraw(); return true; default: return false;
    }
    const beat = 60 / this.P.bpm;
    switch (k) {
      case " ": attempt(() => this.toggle())(); return true; case "s": this.split(); return true; case "c": this.setTool(this.tool === "slice" ? "move" : "slice"); return true; case "v": this.setTool("move"); return true; case "+": case "=": this.zoom(.6); return true; case "-": case "_": this.zoom(1.6); return true; case "delete": case "backspace": this.remove(); return true;
      case "arrowleft": attempt(() => this.seek(this.t - (e.shiftKey ? beat : 1)))(); return true; case "arrowright": attempt(() => this.seek(this.t + (e.shiftKey ? beat : 1)))(); return true;
      case "home": attempt(() => this.seek(0))(); return true; case "end": attempt(() => this.seek(endOf(this.P)))(); return true;
      case "l": this.loop(); return true; case "k": this.metro(); return true; case "n": this.snapB.click(); return true; case "f": this.fit(); return true;
      case "m": if (this.track) this.heads.querySelector(`[data-id="${this.track.id}"] .mute`)?.click(); return true; case "escape": if (this.tool === "slice") this.setTool("move"); else if (this.sel.size) { this.sel.clear(); this.redraw(); } return true;
    }
    return false;
  }
}

/** Two pages that share one place in the sidebar. Only the one in front carries the page's name, so the rest of the app sees a single page. */
export class Duo {
  constructor(tab, a, b, route, ...more) { Object.assign(this, { tab, a, b, route, now: a }); this.els = [a, b, ...more].map((p) => p.el); for (const e of this.els.slice(1)) e.dataset.tab = "-"; }
  swap(to) {
    if (this.now === to) return;
    const was = this.now; was.leave?.(); was.el.dataset.tab = "-"; was.el.classList.remove("on"); this.now = to; to.el.dataset.tab = this.tab; to.el.classList.toggle("on", S.tab === this.tab);
    if (S.tab === this.tab) to.enter?.();
  }
  get el() { return this.now.el; }
  /** Open these on the second page, whatever is in front. */
  beside(files) { this.swap(this.b); return this.b.accept(files); }
  accept(files) { const to = this.route(files, this.now); this.swap(to); return to.accept(files); }
  load(f) { this.swap(this.a); return this.a.load(f); }
  key(e) { return this.now.key?.(e); }
  enter() { return this.now.enter?.(); }
  leave() { return this.now.leave?.(); }
}
