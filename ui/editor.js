// One editor for sound, video, GIFs and pictures. Each kind shows the tools it needs.
import { KIND_ICON, S, api, attempt, btn, bytes, check, clamp, clock, describe, emptyState, field, h, icon, iconBtn, modal, onJob, onPrep, openTray, panel, parseClock, pick, segmented, select, slider, toast, upload, url, whenDone } from "./core.js";
import { openFinder, tidyName } from "./find.js";
import { BANDS, Player, Q, audioCtx } from "./player.js";
import { FONTS, Stage, captionPNG, newCaption } from "./stage.js";
import { Timeline } from "./timeline.js";
import { level, opened, setLight } from "./motion.js";

const COPY = {
  audio: { name: "Audio", kinds: ["audio", "video"], title: "Edit a song or recording", text: "Trim it, fade it in and out, change speed and pitch, shape it with the EQ and update its tags. Videos work too, for their sound.", left: ["mp3", "flac", "wav"], right: ["trim", "fade", "EQ", "pitch"] },
  video: { name: "Video", kinds: ["video"], title: "Edit a video", text: "Trim, crop, turn, colour, caption and fade it. The sound gets the same speed, pitch and EQ tools as the Audio page.", left: ["mp4", "mov", "mkv"], right: ["trim", "crop", "text", "sound"] },
  gif: { name: "GIF", kinds: ["video", "image"], title: "Make a GIF", text: "Start from a video, or choose several pictures to play one after another. Pick the moment, add captions and set a size limit if you need one.", left: ["video", "pictures", "gif"], right: ["gif", "webp", "apng", "mp4"] },
  image: { name: "Image", kinds: ["image"], title: "Edit a picture", text: "Crop, resize, turn, adjust colour and add text, then save it in any format.", left: ["heic", "png", "jpg"], right: ["crop", "resize", "text", "webp"] },
};
const ADVISORY = [["", "Not set"], ["1", "Explicit"], ["2", "Clean"], ["0", "None"]]; // iTunes advisory
const EQ_PRESETS = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], "Bass boost": [6, 6.5, 5, 2.5, 0, 0, 0, 0, 0, 0], "Treble boost": [0, 0, 0, 0, 0, 0, 1.5, 3.5, 5, 6],
  "Clearer voice": [-9, -7, -3, -1, 0, 2, 4, 4, 1.5, 0], Warm: [1, 2, 3, 2.5, 1, 0, -1, -2, -2.5, -3], "Loud and bright": [5, 4, 1.5, -1, -2, -1, 1.5, 3.5, 4.5, 5],
  "Old radio": [-15, -15, -9, -1, 4, 6, 4, -4, -14, -15], Podcast: [-12, -5, 1, 1.5, -1.5, 0, 2.5, 3, 1, -1], "Bass cut": [-15, -12, -7, -3, 0, 0, 0, 0, 0, 0],
};
export const base = () => ({
  start: 0, end: 0, mode: "keep", fadeIn: 0, fadeOut: 0, curve: "smooth", speed: 1, vinyl: false, pitch: 0, eq: Array(10).fill(0), gain: 0,
  normalize: false, reverb: 0, mono: false, denoise: false, reverse: false, rotate: 0, flipH: false, flipV: false, crop: null, bright: 1, contrast: 1, sat: 1,
  captions: [], width: 0, height: 0, fps: 0, mute: false,
});
const OUT = { // export choices, kept while the window is open
  audio: { format: "mp3", abitrate: "match", depth: "auto", lossless: false },
  video: { format: "mp4", quality: "high", codec: "auto", height: 0, fps: 0, lossless: false, abitrate: "match" },
  gif: { format: "gif", width: 480, fps: 15, colors: 256, dither: "smooth", palette: "full", loops: 0, maxMB: 0, webpq: 75 },
  image: { format: "png", imgq: 90 },
};
const LOSSY = ["mp3", "m4a", "opus", "ogg", "aac", "wma"];

export class Editor {
  constructor(kind, ...more) {
    this.kind = kind; [this.more] = this.mores = more; this.o = OUT[kind];
    this.el = h("section", { class: "page", "data-tab": kind, "aria-label": COPY[kind].name });
    this.empty();
    const loop = () => { if (S.tab === kind && this.f) this.tick(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }
  empty() {
    setLight(this.kind, null); level();
    const c = COPY[this.kind], choose = attempt(() => this.choose());
    opened(this.el, false);
    this.el.replaceChildren(h("div", { class: "body", style: { "grid-row": "1/3", "padding-top": "20px" } },
      emptyState({ title: c.title, text: c.text, tone: this.kind, left: c.left, right: c.right,
        buttons: [btn(this.kind === "gif" ? "Choose a video or pictures" : this.kind === "image" ? "Choose a picture" : "Choose a file", "folder-open", choose, "main"), this.mores.map((m) => btn(m.label, m.icon, attempt(() => m.run()), "", { title: m.title }))].flat() })));
  }
  fresh() { return base(); }
  async choose() { await this.accept(await pick(COPY[this.kind].kinds, "Choose a file")); }
  async accept(files) {
    const ok = files.filter((f) => COPY[this.kind].kinds.includes(f.kind));
    if (!ok.length) { if (files.length) toast(`The ${COPY[this.kind].name} page can't use that kind of file`, true); return; }
    if (this.kind === "gif" && ok.every((f) => f.kind === "image")) return this.sequence(ok);
    if (this.kind === "gif") { await this.load(ok.find((f) => f.kind === "video")); return; }
    if (ok.length > 1) toast(`Opened ${ok[0].name}. This page works on one file at a time`);
    await this.load(ok[0]);
  }
  leave() { this.player?.pause(); }
  enter() { if (this.tl) this.tl.dirty = true; if (this.stage) this.stage.dirty = true; }
  close() {
    this.player?.destroy(); this.tl?.destroy(); this.stage?.destroy();
    this.f = this.player = this.tl = this.stage = null;
  }

  clear() {
    const f = this.f, p = JSON.stringify(this.p, (k, v) => (k === "_b" ? undefined : v)), o = { ...this.o }, cover = this.cover;
    clearTimeout(this.ct);
    this.token = {}; this.close(); this.empty();
    toast(`Closed ${f.name}`, false, { label: "Bring it back", run: attempt(async () => {
      if (this.f) return;
      await this.load(f);
      if (this.f !== f) return;
      Object.assign(this.p, JSON.parse(p)); Object.assign(this.o, o); this.cover = cover;
      if (this.kind === "gif") this.build2(); else if (this.coverBox && this.kind === "audio" && f.kind === "audio") this.drawCover();
      this.drawCaps(); if (this.tags0) this.fillTags(this.tags0); this.drawFoot(); this.changed(); this.commit();
    }) });
  }

  // ---------------------------------------------------------------- opening
  async load(f) {
    if (this.kind === "audio" && f.kind === "video" && !f.acodec) return toast(`${f.name} has no sound`, true);
    this.close();
    const my = (this.token = {});
    this.f = f; this.p = this.fresh(); this.p.end = f.duration || 0;
    if (this.kind === "gif") this.p.end = Math.min(f.duration, f.duration <= 8 ? f.duration : 4);
    this.p.tags = null; this.cover = null; this.o.lossless = false;
    if (this.kind === "gif") this.o.width = Math.min(f.w, 480);
    this.hist = [JSON.stringify(this.p)]; this.hi = 0;
    this.build();
    const bar = h("i"), msg = h("p", {}, f.kind === "image" ? "Opening the picture" : "Getting the file ready"), wait = h("div", { class: "busy" }, msg, h("div", { class: "bar" }, bar));
    this.view.append(wait);
    onPrep(f.id, (p) => { bar.style.width = `${p * 100}%`; if (p > .02) msg.textContent = "Making a copy your screen can play. The original stays untouched"; });
    try {
      const r = await api("prepare", { id: f.id });
      if (this.token !== my) return;
      if (f.kind === "image") {
        const im = new Image(); im.src = url(`/media/${f.id}`); await im.decode();
        if (this.token !== my) return;
        this.stage.src = im;
      } else {
        this.media.src = url(`/media/${f.id}`);
        await new Promise((ok, no) => { this.media.onloadeddata = ok; this.media.onerror = () => no(new Error("This file couldn't be played back for editing")); });
        if (this.token !== my) return;
        if (r.pps && this.kind !== "gif") this.tl.setPeaks(await (await fetch(url(`/peaks/${f.id}`))).arrayBuffer(), r.pps);
        if (f.kind === "video" && this.kind !== "audio") {
          const im = new Image(); im.onload = () => { this.tl?.setStrip(im); }; im.src = url(`/strip/${f.id}`);
        }
      }
      if (r.tags) { this.tags0 = r.tags; this.fillTags(r.tags); }
      wait.remove();
      this.changed(true);
    } catch (e) {
      if (this.token !== my) return;
      toast(e.message, true); this.close(); this.empty();
    } finally { onPrep(f.id, null); }
  }

  // ---------------------------------------------------------------- layout
  build() {
    this._fo = null;
    const { kind, f } = this, still = kind === "image", pic = kind !== "audio";
    const getP = () => this.p, setP = (x) => this.set(x), commit = () => this.commit();
    this.syncs = [];
    const head = this.header(btn("Open another", "folder-open", attempt(() => this.choose())));
    this.view = h("div", { class: pic ? "stage" + (still ? " checker" : "") : "tl big", style: {} });
    const inner = h("div", { style: { position: "absolute", inset: 0 } });
    this.view.append(inner);
    const body = h("div", { class: "body" }, this.view);
    if (!still) {
      this.media = document.createElement(f.kind === "video" && pic ? "video" : "audio");
      this.media.preload = "auto"; this.media.playsInline = true;
      this.player = new Player(this.media, f.duration, getP);
      const tb = pic ? h("div", { class: "tl", style: { height: kind === "gif" ? "84px" : "132px" } }) : inner;
      this.tl = new Timeline(tb, { D: f.duration, tone: kind, getP, setP, player: this.player, commit });
      body.append(this.transport());
      if (pic) body.append(tb);
      body.append(this.times());
    }
    if (pic) {
      this.stage = new Stage(inner, { src: this.media, w: f.w, h: f.h, getP, setP, commit, player: this.player, onpick: () => this.drawCaps() });
    }
    this.panels = h("div", { class: "panels" }, this.makePanels());
    this.foot = h("div", { class: "foot" });
    opened(this.el);
    this.el.replaceChildren(head, body, h("aside", { class: "side glass" }, this.panels, this.foot));
    this.drawFoot();
  }
  header(open) {
    const { f } = this;
    this.undoB = iconBtn("Undo (Ctrl+Z)", "undo-2", () => this.step(-1)); this.redoB = iconBtn("Redo (Ctrl+Y)", "redo-2", () => this.step(1));
    const head = h("div", { class: "head" }, this.face = h("div", { class: "th" }), h("div", { class: "t" }, h("h1", { title: f.name }, f.name), h("div", { class: "dim small" }, describe(f))),
      this.undoB, this.redoB, this.mores.map((m) => btn(m.label, m.icon, attempt(() => { this.player?.pause(); return m.run(this.f); }), "nm", { title: m.title || m.label })), open, btn("Clear", "x", () => this.clear(), "ghost", { title: "Close this file and go back to the start" }));
    this.lookUp();
    return head;
  }
  // the small picture in the header, which also lights the window
  lookUp() {
    const { f } = this, id = this.cover === "none" ? null : this.cover || (f.kind !== "audio" || f.cover ? f.id : null), src = id && url(`/thumb/${id}`);
    this.face.style.setProperty("--k", `var(--${f.kind})`);
    this.face.replaceChildren(src ? h("img", { src, alt: "" }) : icon(KIND_ICON[f.kind]));
    setLight(this.kind, src); level();
  }
  transport() {
    const P = this.player;
    this.playB = h("button", { class: "playb", type: "button", title: "Play or pause (Space)", onclick: () => P.toggle() }, icon("play"));
    this.clk = h("div", { class: "clock" });
    const loop = iconBtn("Repeat the selection", "repeat", () => { P.loop = !P.loop; loop.setAttribute("aria-pressed", P.loop); }, "ghost", { "aria-pressed": "true" });
    const mode = this.kind === "gif" || this.plain ? null : segmented(this.p.mode, [["keep", "Keep selection"], ["cut", "Cut it out"]], (v) => { this.set({ mode: v }); this.commit(); }, "What happens to the selection");
    if (mode) { mode.style.minWidth = "226px"; this.syncs.push(() => mode.set(this.p.mode)); }
    return h("div", { class: "trans" }, iconBtn("Back to the start", "skip-back", () => P.seek(P.range[0])), this.playB, loop, this.clk, h("div", { class: "sp" }),
      this.kind === "video" && !this.plain && iconBtn("Save this frame as a picture", "camera", attempt(() => this.frame())), mode,
      this.kind === "audio" && btn("Slice", "slice", attempt(() => { P.pause(); return this.more.run(this.f, true); }), "cutb", { title: "Opens this in the Studio with the slice tool, where you can cut it into clips and move them around" }),
      this.followB = iconBtn("Follow the playhead. Turns itself off when you zoom or move the view while playing", "locate", () => this.tl.follow(), "ghost fol", { "aria-pressed": "true" }),
      iconBtn("Zoom out", "zoom-out", () => this.tl.zoom(1.6)), iconBtn("Zoom in (or scroll where you want to zoom)", "zoom-in", () => this.tl.zoom(.6)));
  }
  times() {
    const D = this.f.duration;
    const mk = (label, get, put) => {
      const i = h("input", { type: "text", onchange: () => { const v = parseClock(i.value); if (v != null) { put(v); this.commit(); } i.value = clock(get(), 3); }, onkeydown: (e) => { if (e.key === "Enter") i.blur(); if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); put(get() + (e.key === "ArrowUp" ? .1 : -.1)); i.value = clock(get(), 3); this.commit(); } } });
      this.syncs.push(() => { if (document.activeElement !== i) i.value = clock(get(), 3); });
      return field(label, i);
    };
    this.result = h("div", { class: "dim small", style: { "margin-left": "auto", "padding-bottom": "7px" } });
    return h("div", { class: "times" },
      mk("Start", () => this.p.start, (v) => this.set({ start: clamp(v, 0, this.p.end - .02) })),
      mk("End", () => this.p.end, (v) => this.set({ end: clamp(v, this.p.start + .02, D) })),
      mk("Length", () => this.p.end - this.p.start, (v) => this.set({ end: clamp(this.p.start + v, this.p.start + .02, D) })),
      btn("Start here", null, () => { const t = this.player.t; this.set(t < this.p.end - .02 ? { start: t } : { start: t, end: D }); this.commit(); }, "", { title: "Put the start at the playhead (I)" }),
      btn("End here", null, () => { const t = this.player.t; this.set(t > this.p.start + .02 ? { end: t } : { start: 0, end: Math.max(.02, t) }); this.commit(); }, "", { title: "Put the end at the playhead (O)" }),
      btn("Select all", null, () => { this.set({ start: 0, end: D }); this.commit(); }, "ghost"), this.result);
  }

  // ---------------------------------------------------------------- tool panels
  sl(label, key, min, max, step, def, unit, extra = {}) {
    const s = slider({ label, min, max, step, def, unit, get: () => this.p[key], set: (v) => { this.set({ [key]: v }); this.commit(); }, ...extra });
    this.syncs.push(s.sync);
    return s;
  }
  ck(label, key, note) {
    const c = check(label, this.p[key], (v) => { this.set({ [key]: v }); this.commit(); }, note);
    this.syncs.push(() => { c.input.checked = !!this.p[key]; });
    return c;
  }
  mark(p, fn) { this.syncs.push(() => p.mark(fn(this.p))); return p; }
  makePanels() {
    const { kind, f } = this, out = [], snd = kind === "audio" || (kind === "video" && f.acodec), pic = kind !== "audio", still = kind === "image";
    const maxFade = Math.min(30, Math.max(1, Math.ceil(f.duration || 1)));
    if (kind === "gif") out.push(this.gifPanel());
    if (kind === "audio" || kind === "video") {
      out.push(this.mark(panel("Fades", true, this.sl("Fade in", "fadeIn", 0, maxFade, .1, 0, "s"), this.sl("Fade out", "fadeOut", 0, maxFade, .1, 0, "s"),
        snd && (() => { const s = segmented(this.p.curve, [["smooth", "Smooth"], ["linear", "Even"], ["slow", "Slow start"]], (v) => { this.set({ curve: v }); this.commit(); }, "Fade shape"); this.syncs.push(() => s.set(this.p.curve)); return s; })()), (p) => p.fadeIn || p.fadeOut));
    }
    if (!still) out.push(this.speedPanel(snd));
    if (snd) out.push(this.eqPanel(), this.soundPanel());
    if (pic) out.push(this.framePanel(still), this.colorPanel(), this.capPanel(still));
    if (kind === "audio" && f.kind === "audio") out.push(this.tagPanel());
    return out;
  }
  speedPanel(snd) {
    const kids = [this.sl("Speed", "speed", .25, 4, .01, 1, "×", { log: true, digits: 2 })];
    if (snd) {
      kids.push(this.sl("Pitch", "pitch", -12, 12, .1, 0, "semitones", { digits: 1 }),
        this.ck("Pitch follows speed", "vinyl", "Like changing the speed of a record"),
        h("div", { class: "row wrap" },
          btn("Slowed + reverb", null, () => { this.set({ speed: .85, vinyl: true, pitch: 0, reverb: .3 }); this.commit(); }),
          btn("Nightcore", null, () => { this.set({ speed: 1.25, vinyl: true, pitch: 0, reverb: 0 }); this.commit(); }),
          btn("Reset", null, () => { this.set({ speed: 1, vinyl: false, pitch: 0, reverb: 0 }); this.commit(); }, "ghost")));
    }
    kids.push(this.ck("Play backwards", "reverse", this.kind === "gif" ? "Use Preview to see it" : "You'll hear this in the exported file, not in the live preview"));
    return this.mark(panel(snd ? "Speed and pitch" : "Speed", true, kids), (p) => p.speed !== 1 || p.pitch || p.reverse);
  }
  eqPanel() {
    const cv = h("canvas"), bands = h("div", { class: "bands" });
    const ins = BANDS.map((f, i) => {
      const r = h("input", { type: "range", min: -15, max: 15, step: .5, "aria-label": `${f} hertz` });
      r.oninput = () => { const eq = [...this.p.eq]; eq[i] = Math.abs(r.value) < .6 ? 0 : +r.value; this.set({ eq }); this.commit(); };
      r.ondblclick = () => { const eq = [...this.p.eq]; eq[i] = 0; this.set({ eq }); this.commit(); };
      bands.append(h("label", {}, r, h("span", {}, f >= 1000 ? `${f / 1000}k` : f)));
      return r;
    });
    const preset = select("Flat", [...Object.keys(EQ_PRESETS), ["", "Custom"]], (v) => { if (v) { this.set({ eq: [...EQ_PRESETS[v]] }); this.commit(); } });
    const draw = () => {
      const eq = this.p.eq;
      ins.forEach((r, i) => { r.value = eq[i]; r.title = `${eq[i] > 0 ? "+" : ""}${eq[i]} dB`; });
      preset.value = Object.entries(EQ_PRESETS).find(([, v]) => v.every((x, i) => x === eq[i]))?.[0] ?? "";
      const W = cv.clientWidth, H = cv.clientHeight, dpr = devicePixelRatio || 1;
      if (!W) return;
      cv.width = W * dpr; cv.height = H * dpr;
      const g = cv.getContext("2d"), st = getComputedStyle(document.documentElement);
      g.scale(dpr, dpr);
      // the thumb travels less than the full height, so match its range
      const y = (db) => H / 2 - (clamp(db, -17, 17) / 15) * (H / 2 - 7.5), n = 160, fr = new Float32Array(n), cw = W / 10;
      for (let i = 0; i < n; i++) { const b = (i / (n - 1)) * W / cw - .5; fr[i] = 31.25 * 2 ** b; }
      const tot = new Float32Array(n), m = new Float32Array(n), ph = new Float32Array(n), c = audioCtx();
      BANDS.forEach((f, i) => { if (!eq[i]) return; new BiquadFilterNode(c, { type: "peaking", frequency: f, Q, gain: eq[i] }).getFrequencyResponse(fr, m, ph); for (let k = 0; k < n; k++) if (isFinite(m[k])) tot[k] += 20 * Math.log10(m[k]); });
      g.strokeStyle = st.getPropertyValue("--ctl2"); g.lineWidth = 1; g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
      g.beginPath(); for (let i = 0; i < n; i++) g[i ? "lineTo" : "moveTo"]((i / (n - 1)) * W, y(tot[i]));
      g.strokeStyle = st.getPropertyValue(`--${this.kind}`); g.lineWidth = 2; g.stroke();
      g.lineTo(W, H / 2); g.lineTo(0, H / 2); g.globalAlpha = .16; g.fillStyle = g.strokeStyle; g.fill();
    };
    this.syncs.push(draw);
    const p = panel("Equaliser", this.kind === "audio", field("Preset", preset), h("div", { class: "eq" }, cv, bands));
    p.addEventListener("toggle", draw);
    return this.mark(p, (x) => x.eq.some(Boolean));
  }
  soundPanel() {
    return this.mark(panel("Volume and sound", false, this.kind === "video" && this.ck("Remove the sound", "mute"),
      this.sl("Volume", "gain", -24, 18, .5, 0, "dB"), this.sl("Reverb", "reverb", 0, 1, .01, 0, "%", { scale: 100, digits: 0 }),
      this.ck("Even out loudness", "normalize", "Sets the finished file to −14 LUFS, the level streaming services use"),
      this.ck("Reduce background noise", "denoise", "For hiss and hum in recordings. Applied when you export"), this.ck("Mix to mono", "mono")),
    (p) => p.mute || p.gain || p.reverb || p.normalize || p.denoise || p.mono);
  }
  framePanel(still) {
    const st = () => this.stage;
    const ratio = select("free", [["free", "Any shape"], ["same", "Same as the original"], ["1:1", "1:1 square"], ["9:16", "9:16 tall"], ["4:5", "4:5 portrait"], ["4:3", "4:3"], ["3:2", "3:2"], ["16:9", "16:9 wide"], ["21:9", "21:9 cinema"]],
      (v) => { crop(true); st().setRatio(v); this.commit(); });
    const cb = btn("Crop", "crop", () => crop(!st().cropping), "wide", { "aria-pressed": "false" });
    const crop = (on) => { st().cropping = on; st().dirty = true; cb.setAttribute("aria-pressed", on); cb.lastChild.textContent = on ? "Done cropping" : "Crop"; };
    this.endCrop = () => crop(false);
    const turn = (d) => { this.set({ rotate: (this.p.rotate + d + 360) % 360, crop: null }); this.commit(); };
    const kids = [h("div", { class: "two" }, cb, ratio),
      h("div", { class: "row" }, iconBtn("Turn left", "rotate-ccw", () => turn(270), ""), iconBtn("Turn right", "rotate-cw", () => turn(90), ""),
        iconBtn("Flip left to right", "flip-vertical-2", () => { this.set({ flipH: !this.p.flipH }); this.commit(); }, ""), iconBtn("Flip upside down", "flip-horizontal-2", () => { this.set({ flipV: !this.p.flipV }); this.commit(); }, ""),
        btn("Reset", null, () => { crop(false); ratio.value = "free"; st().ratio = "free"; this.set({ rotate: 0, flipH: false, flipV: false, crop: null }); this.commit(); }, "ghost"))];
    if (still) {
      const w = h("input", { type: "number", min: 1, "aria-label": "Width in pixels" }), hh = h("input", { type: "number", min: 1, "aria-label": "Height in pixels" });
      const lock = { on: true };
      const nat = () => { const s = this.p.width, k = this.p.outH; this.p.width = 0; const r = st().outSize(false); this.p.width = s; this.p.outH = k; return r; };
      w.onchange = () => { const [a, b] = nat(), v = clamp(Math.round(+w.value) || a, 1, 20000); this.set({ width: v, outH: lock.on ? 0 : +hh.value || Math.round((b * v) / a) }); this.commit(); };
      hh.onchange = () => { const [a, b] = nat(), v = clamp(Math.round(+hh.value) || b, 1, 20000); this.set(lock.on ? { width: Math.max(1, Math.round((a * v) / b)), outH: 0 } : { width: +w.value || a, outH: v }); this.commit(); };
      this.syncs.push(() => { const [a, b] = this.outWH(); if (document.activeElement !== w) w.value = a; if (document.activeElement !== hh) hh.value = b; });
      kids.push(h("div", { class: "two" }, field("Width, px", w), field("Height, px", hh)), check("Keep proportions", true, (v) => { lock.on = v; if (v) { this.set({ outH: 0 }); this.commit(); } }),
        h("div", { class: "row wrap" }, [[25, "25%"], [50, "50%"], [100, "Original size"], [200, "200%"]].map(([k, l]) => btn(l, null, () => { const [a] = nat(); this.set({ width: k === 100 ? 0 : Math.max(1, Math.round((a * k) / 100)), outH: 0 }); this.commit(); }))));
    }
    return this.mark(panel(still ? "Crop and size" : "Crop and turn", still, kids), (p) => p.crop || p.rotate || p.flipH || p.flipV || (still && p.width));
  }
  outWH() {
    const s = this.stage.outSize(this.kind !== "image" && !(this.kind === "gif" && this.o.format !== "mp4"));
    return this.kind === "image" && this.p.width && this.p.outH ? [this.p.width, this.p.outH] : s;
  }
  colorPanel() {
    const pc = { scale: 100, digits: 0 }, look = (l, b, c, s) => btn(l, null, () => { this.set({ bright: b, contrast: c, sat: s }); this.commit(); });
    return this.mark(panel("Colour", this.kind === "image", this.sl("Brightness", "bright", .2, 2, .01, 1, "%", pc), this.sl("Contrast", "contrast", .2, 2, .01, 1, "%", pc), this.sl("Colour strength", "sat", 0, 2.5, .01, 1, "%", pc),
      h("div", { class: "row wrap" }, look("Vivid", 1.03, 1.12, 1.4), look("Faded", 1.1, .84, .72), look("Black and white", 1, 1.12, 0), look("Reset", 1, 1, 1))),
    (p) => p.bright !== 1 || p.contrast !== 1 || p.sat !== 1);
  }
  capPanel(still) {
    this.capList = h("div", { class: "pin", style: { padding: 0 } });
    const p = panel("Text", this.kind === "gif", h("p", { class: "dim small" }, "Drag text on the picture to move it."), this.capList,
      btn("Add text", "type", () => { const c = newCaption(this.p.captions.length); this.set({ captions: [...this.p.captions, c] }); this.stage.sel = c; this.endCrop(); this.drawCaps(); this.commit(); this.capList.querySelector(".cap.on textarea")?.select(); }, "wide"));
    this.still = still;
    this.drawCaps();
    return this.mark(p, (x) => x.captions.length);
  }
  drawCaps() {
    if (!this.capList || !this.f) return;
    const up = () => { if (this.stage) this.stage.dirty = true; this.commit(); this.sum(); };
    this.capList.replaceChildren(...this.p.captions.map((c) => {
      const on = this.stage?.sel?.id === c.id;
      const ta = h("textarea", { value: c.text, rows: 2, "aria-label": "Text", oninput: () => { c.text = ta.value; up(); }, onfocus: () => { if (this.stage.sel?.id !== c.id) { this.stage.sel = c; this.stage.dirty = true; this.capList.querySelectorAll(".cap").forEach((x) => x.classList.toggle("on", x === card)); more.hidden = false; } } });
      const len = () => this.player?.outDur || 0;
      const tm = (k, l) => { const i = h("input", { type: "text", value: c.to ? clock(c[k], 2) : k === "to" ? clock(len(), 2) : "0:00.00", onchange: () => { const v = parseClock(i.value); if (v != null) { if (!c.to) c.to = len(); c[k] = clamp(v, 0, len()); if (c.to <= c.from) c.to = Math.min(len(), c.from + .1); } this.drawCaps(); up(); } }); return field(l, i); };
      const more = h("div", { style: { display: "grid", gap: "10px" }, hidden: !on },
        slider({ label: "Size", min: 2, max: 40, step: .5, def: 11, digits: 1, get: () => c.size, set: (v) => { c.size = v; up(); } }),
        !c.box && slider({ label: "Outline", min: 0, max: 30, step: 1, def: 12, get: () => c.thick, set: (v) => { c.thick = v; up(); } }),
        h("div", { class: "row" }, select(c.font, FONTS, (v) => { c.font = v; up(); }, { "aria-label": "Font" }),
          h("input", { type: "color", value: c.color, title: "Text colour", oninput: (e) => { c.color = e.target.value; up(); } }), h("input", { type: "color", value: c.outline, title: "Outline or background colour", oninput: (e) => { c.outline = e.target.value; up(); } })),
        check("Solid background", c.box, (v) => { c.box = v; this.drawCaps(); up(); }),
        !this.still && h("div", { class: "two" }, tm("from", "Appears at"), tm("to", "Goes away at")));
      const card = h("div", { class: "cap" + (on ? " on" : "") }, h("div", { class: "row" }, ta, iconBtn("Remove this text", "trash-2", () => { this.set({ captions: this.p.captions.filter((x) => x !== c) }); this.stage.sel = null; this.drawCaps(); this.commit(); })), more);
      return card;
    }));
  }
  tagPanel() {
    this.tagIn = {};
    const mk = (k, l) => { const i = h("input", { type: "text", onchange: () => { this.p.tags = { ...this.p.tags, [k]: i.value }; this.commit(); this.sum(); } }); this.tagIn[k] = i; return field(l, i); };
    this.coverBox = h("div", { class: "coverbox" });
    this.drawCover();
    return panel("Song details", false, this.coverBox, mk("title", "Title"), mk("artist", "Artist"), mk("album", "Album"), h("div", { class: "two" }, mk("albumartist", "Album artist"), field("Advisory", (this.tagIn.advisory = select("", ADVISORY, (v) => { this.p.tags = { ...this.p.tags, advisory: v }; this.commit(); this.sum(); })))), h("div", { class: "three" }, mk("date", "Year"), mk("track", "Track"), mk("genre", "Genre")));
  }
  fillTags(t) { for (const k in this.tagIn || {}) this.tagIn[k].value = this.p.tags?.[k] ?? t[k] ?? ""; }
  drawCover() {
    if (this.face?.isConnected) this.lookUp();
    const has = this.cover === "none" ? null : this.cover ? url(`/thumb/${this.cover}`) : this.f.cover ? url(`/thumb/${this.f.id}`) : null;
    this.coverBox.replaceChildren(has ? h("img", { src: has, alt: "Cover picture" }) : h("div", { class: "no" }, icon("music")),
      h("div", { style: { display: "grid", gap: "6px" } }, btn(has ? "Change cover" : "Add cover", null, attempt(async () => { const [f] = await pick(["image"], "Choose a cover picture"); if (f) { this.cover = f.id; this.drawCover(); this.sum(); } })),
        btn("Find online", "search", () => this.findCover()),
        has && btn("Remove cover", null, () => { this.cover = "none"; this.drawCover(); this.sum(); }, "ghost")));
  }
  findCover() {
    const t = (k) => this.p.tags?.[k] ?? this.tags0?.[k] ?? "", page = S.pages.tags, stem = tidyName(this.f.name.replace(/\.[^.]+$/, ""));
    openFinder({ u: page.u, remember: () => page.remember(), kind: t("album") ? "album" : "song", rows: [{ label: stem, length: this.f.duration, cover: !!this.f.cover, get: t }],
      guess: (w) => [t("artist") || t("albumartist"), w === "album" ? t("album") : t("title")].filter(Boolean).join(" ") || stem, onCover: (id) => { this.cover = id; this.drawCover(); this.sum(); } });
  }
  gifPanel() {
    const o = this.o, ch = () => { this.sum(); this.stage.dirty = true; };
    const w = slider({ label: "Width", min: 32, max: Math.max(64, Math.min(1920, this.f.w)), step: 2, def: Math.min(this.f.w, 480), unit: "px", get: () => o.width, set: (v) => { o.width = v; ch(); } });
    const fps = slider({ label: "Frames per second", min: 5, max: 50, step: 1, def: 15, get: () => o.fps, set: (v) => { o.fps = v; ch(); } });
    const style = segmented(this.p.loopStyle || "normal", [["normal", "Forwards"], ["bounce", "There and back"]], (v) => { this.set({ loopStyle: v }); this.commit(); }, "Direction");
    this.syncs.push(() => style.set(this.p.loopStyle || "normal"));
    const col = h("div", { style: { display: "grid", gap: "13px" } }, slider({ label: "Colours", min: 4, max: 256, step: 1, def: 256, get: () => o.colors, set: (v) => { o.colors = v; } }),
      h("div", { class: "two" }, field("Blending", select(o.dither, [["smooth", "Smooth"], ["pattern", "Pattern"], ["none", "None, flat"]], (v) => { o.dither = v; })),
        field("Colours chosen from", select(o.palette, [["full", "Whole clip"], ["motion", "Moving parts"], ["frame", "Each frame"]], (v) => { o.palette = v; }))));
    const q = slider({ label: "Quality", min: 10, max: 100, step: 1, def: 75, get: () => o.webpq, set: (v) => { o.webpq = v; } });
    this.gifFmt = () => { col.hidden = o.format !== "gif"; q.hidden = o.format !== "webp"; };
    this.gifFmt();
    return panel("GIF settings", true, w, fps, style, h("div", { class: "two" },
      field("Repeat", select(o.loops, [[0, "Forever"], [1, "Play once"], [2, "2 times"], [3, "3 times"], [5, "5 times"], [10, "10 times"]], (v) => { o.loops = +v; })),
      field("Keep file under", select(o.maxMB, [[0, "Any size"], [25, "25 MB"], [10, "10 MB"], [8, "8 MB"], [5, "5 MB"], [2, "2 MB"], [1, "1 MB"], [.5, "512 KB"], [.25, "256 KB"]], (v) => { o.maxMB = +v; }))), col, q);
  }

  // ---------------------------------------------------------------- export
  drawFoot() {
    const { kind, o, f } = this, re = () => this.drawFoot(), kids = [];
    const fmts = { audio: ["mp3", "m4a", "flac", "wav", "opus", "ogg", "aac", "aiff", ["alac", "ALAC (m4a)"], "wma"], gif: ["gif", ["webp", "WebP"], ["apng", "APNG"], ["mp4", "MP4 video"]], image: S.images,
      video: ["mp4", "mov", "mkv", "webm", "avi", "wmv", ...(f.acodec ? [["mp3", "MP3, sound only"], ["wav", "WAV, sound only"]] : [])] }[kind].map((x) => (Array.isArray(x) ? x : [x, x.toUpperCase()]));
    if (kind === "video" && !fmts.some(([v]) => v === o.format)) o.format = "mp4";
    const fsel = select(o.format, fmts, (v) => { o.format = v; this.gifFmt?.(); re(); });
    if (kind === "audio" || kind === "video") {
      const ok = this.clean();
      if (!ok) o.lossless = false;
      const c = check("Keep original quality", o.lossless, (v) => { o.lossless = v; re(); }, ok ? (kind === "video" ? "Cuts without re-encoding. The start moves to the nearest key frame" : `Cuts the ${f.ext.toUpperCase()} without re-encoding`) : "Available when you only trim");
      c.input.disabled = !ok;
      if (!(kind === "audio" && f.kind === "video")) kids.push(c);
      this.wasClean = ok;
    }
    if (!o.lossless) {
      const two = [field("Format", fsel)], snd = kind === "audio" || ["mp3", "wav"].includes(o.format);
      if (snd && LOSSY.includes(o.format)) two.push(field("Quality", select(o.abitrate, [["match", "Match original"], ...[64, 96, 128, 160, 192, 256, 320].filter((b) => b <= (["opus", "wma"].includes(o.format) ? 256 : 320)).map((b) => [b, `${b} kbps`])], (v) => { o.abitrate = v === "match" ? v : +v; this.sum(); this.plan(); })));
      else if (snd) two.push(field("Bit depth", select(o.depth || "auto", [["auto", "Original"], ["16", "16-bit"], ["24", "24-bit"]], (v) => { o.depth = v; })));
      else if (kind === "video") two.push(field("Quality", select(o.quality, [["high", "High"], ["balanced", "Balanced"], ["small", "Small file"]], (v) => { o.quality = v; })));
      else if (kind === "image" && ["jpg", "webp", "avif", "heic"].includes(o.format)) two.push(field("Quality", select(o.imgq, [[100, o.format === "webp" ? "Lossless" : "Best"], [90, "High"], [80, "Good"], [65, "Small file"], [40, "Tiny"]], (v) => { o.imgq = +v; })));
      kids.push(h("div", { class: two.length > 1 ? "two" : "" }, two));
      if (kind === "video" && !snd) {
        kids.push(h("div", { class: "three" },
          field("Size", select(o.height, [[0, "Original"], ...[2160, 1440, 1080, 720, 480, 360].filter((x) => x < Math.min(f.w, f.h)).map((x) => [x, `${x}p`])], (v) => { o.height = +v; this.stage.dirty = true; this.sum(); })),
          field("Frame rate", select(o.fps, [[0, "Original"], ...[60, 30, 24, 15].filter((x) => x < f.fps - .5).map((x) => [x, `${x} fps`])], (v) => { o.fps = +v; })),
          field("Codec", select(o.codec, ["avi", "wmv"].includes(o.format) ? [["auto", "Standard"]] : o.format === "webm" ? [["auto", "VP9"], ...(S.av1 ? [["av1", "AV1"]] : [])] : [["auto", "H.264"], ["h265", "H.265"], ...(S.av1 ? [["av1", "AV1"]] : [])], (v) => { o.codec = v; }))));
        if (![...kids.at(-1).querySelectorAll("select")][2].value) { o.codec = "auto"; [...kids.at(-1).querySelectorAll("select")][2].value = "auto"; }
        for (const [k, i] of [["height", 0], ["fps", 1]]) { const s = kids.at(-1).querySelectorAll("select")[i]; if (!s.value) { o[k] = 0; s.value = 0; } }
      }
    }
    this.sumEl = h("div", { class: "sum" });
    kids.push(this.sumEl);
    const label = o.lossless ? `Export ${f.ext.toUpperCase()}` : `Export ${o.format.toUpperCase()}`;
    this.expB = btn(label, null, attempt(() => this.export()), "main wide", { title: "Ctrl+E" });
    kids.push(kind === "gif" ? h("div", { class: "two" }, btn("Preview", "play", attempt(() => this.preview())), this.expB) : this.expB);
    this.foot.replaceChildren(...kids);
    this.sum(); this.plan();
  }
  clean() {
    const p = this.p;
    return p.mode === "keep" && !p.fadeIn && !p.fadeOut && p.speed === 1 && !p.pitch && !p.reverse && !p.eq.some(Boolean) && !p.gain && !p.normalize && !p.reverb && !p.mono && !p.denoise
      && !p.rotate && !p.flipH && !p.flipV && !p.crop && p.bright === 1 && p.contrast === 1 && p.sat === 1 && !p.captions.length && !p.mute;
  }
  sum() {
    if (!this.sumEl) return;
    const { kind, o, p } = this, L = [], R = [];
    if (kind !== "image") {
      const d = this.player.outDur * (p.loopStyle === "bounce" ? 2 : 1);
      L.push(`${clock(d, 2)} long`);
      if (this.result) this.result.textContent = p.mode === "cut" ? `Removes ${clock(p.end - p.start, 2)}, leaves ${clock(d, 2)}` : p.speed !== 1 ? `${clock(d, 2)} after the speed change` : "";
      const snd = kind === "audio" || ["mp3", "wav"].includes(o.format);
      if (kind === "gif") { const n = Math.round(d * o.fps); L[0] = `${n} frames, ${clock(d, 1)}`; if (n > 450) L[0] += ". Shorten it to keep the file small"; }
      if (!o.lossless && snd && LOSSY.includes(o.format)) { const k = o.abitrate === "match" ? this.pl?.[o.format]?.kbps : o.abitrate; if (k) R.push(`${o.abitrate === "match" ? `${k} kbps, ` : ""}about ${bytes(k * 125 * d)}`); }
      if (!o.lossless && snd && o.format === "wav") R.push(`about ${bytes(this.f.rate * (p.mono ? 2 : 4) * d)}`);
    }
    if (kind !== "audio" && !["mp3", "wav"].includes(o.format)) { const [w, hh] = this.outWHx(); R.push(`${w} × ${hh}`); }
    this.sumEl.replaceChildren(h("span", {}, L.join("")), h("span", {}, R.join("")));
  }
  async plan() {
    const f = this.f;
    if (this.o.abitrate !== "match" || !f?.acodec || this.pl?.id === f.id) return;
    try { const r = await api("matchplan", { id: f.id, formats: ["mp3", "m4a", "opus", "ogg", "aac", "wma"] }); if (this.f === f) { this.pl = { ...r.plans, id: f.id }; this.sum(); } } catch { /* the export works it out anyway */ }
  }
  outWHx() { // finished size including the export panel's own choices
    const p = this.p, keep = [p.width, p.height];
    if (this.kind === "gif") p.width = this.o.width;
    if (this.kind === "video") p.height = this.o.height;
    const r = this.outWH();
    [p.width, p.height] = keep;
    return r;
  }
  params() {
    const { p, o } = this, q = { ...p, ...o };
    const [W, H] = this.kind === "audio" ? [0, 0] : this.outWHx();
    q.captions = p.captions.filter((c) => c.text.trim()).map((c) => ({ png: captionPNG(c, W, H), from: c.from, to: c.to }));
    if (this.cover) q.cover = this.cover;
    if (!q.tags) delete q.tags;
    return q;
  }
  async export() {
    if (!this.f) return;
    const kind = this.kind;
    await document.fonts.ready;
    if (kind === "video" && !this.p.mute && !this.f.acodec && ["mp3", "wav"].includes(this.o.format)) throw new Error("This video has no sound to save");
    this.expB.disabled = true;
    try { await api("export", { id: this.f.id, type: kind === "audio" ? "audio" : kind, params: this.params() }); openTray(true); } finally { this.expB.disabled = false; }
  }
  async frame() {
    this.player.pause();
    await api("export", { id: this.f.id, type: "frame", params: { ...this.p, captions: [], at: this.player.t } });
    openTray(true);
  }
  async preview() {
    this.player.pause();
    const bar = h("i"), msg = h("p", { class: "dim" }, "Making the preview"), box = h("div", { style: { display: "grid", gap: "12px", "justify-items": "center" } }, msg, h("div", { class: "bar" }, bar));
    const d = modal("Preview", box);
    let job;
    d.addEventListener("close", () => { if (job && !job.done) api("cancel", { job: job.id }).catch(() => {}); off(); });
    const off = onJob((j) => { if (job && j.id === job.id) bar.style.width = `${j.progress * 100}%`; });
    try {
      job = (await api("export", { id: this.f.id, type: "gif", params: { ...this.params(), preview: true } })).job;
      const j = await whenDone(job);
      job.done = true;
      if (!d.isConnected) return;
      if (j.state !== "done") throw new Error(j.error || "The preview was stopped");
      const src = url(`/result/${j.id}`);
      box.replaceChildren(this.o.format === "mp4" ? h("video", { class: "shot", src, autoplay: true, loop: true, muted: true }) : h("img", { class: "shot", src, alt: "The finished GIF" }),
        h("p", {}, `${bytes(j.size)}` + (j.note ? `. ${j.note}` : "")), btn(`Export ${this.o.format.toUpperCase()}`, null, attempt(async () => { d.close(); await this.export(); }), "main"));
    } catch (e) { d.close(); throw e; }
  }

  // ---------------------------------------------------------------- pictures into a GIF
  sequence(files) {
    let list = [...files], secs = .5, fit = "fit", width = Math.min(files[0].w, 800);
    const rows = h("div", { class: "list", style: { "max-height": "38vh" } }), info = h("p", { class: "dim small" });
    const draw = () => {
      rows.replaceChildren(...list.map((f, i) => h("div", { class: "row seqr", "data-id": f.id },
        h("img", { src: url(`/thumb/${f.id}`), alt: "", class: "seqi" }), h("span", { style: { flex: 1, overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" } }, f.name),
        iconBtn("Move up", "chevron-up", () => { if (i) { [list[i - 1], list[i]] = [list[i], list[i - 1]]; draw(); } }), iconBtn("Move down", "chevron-down", () => { if (i < list.length - 1) { [list[i + 1], list[i]] = [list[i], list[i + 1]]; draw(); } }),
        iconBtn("Remove", "x", () => { list.splice(i, 1); draw(); }))));
      info.textContent = `${list.length} ${list.length === 1 ? "picture" : "pictures"}, ${clock(list.length * secs, 1)} in total`;
      go.disabled = !list.length;
    };
    const go = btn("Continue to the GIF editor", null, attempt(async () => {
      go.disabled = true; go.textContent = "Putting the pictures together";
      try { const f = await api("sequence", { ids: list.map((f) => f.id), secs, fit, width }); d.close(); await this.load(f); this.set({ start: 0, end: f.duration }); this.commit(); this.o.fps = clamp(Math.ceil(1 / secs), 5, 50); this.build2(); } finally { go.disabled = false; go.textContent = "Continue to the GIF editor"; }
    }), "main");
    const d = modal("Pictures into a GIF", rows, h("div", { class: "row" }, btn("Add more", "plus", attempt(async () => { list.push(...(await pick(["image"], "Add pictures")).filter((f) => f.kind === "image")); draw(); })), btn("Sort by name", null, () => { list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })); draw(); }), btn("Reverse", null, () => { list.reverse(); draw(); }), info),
      slider({ label: "Time per picture", min: .02, max: 5, step: .01, def: .5, unit: "s", digits: 2, get: () => secs, set: (v) => { secs = v; draw(); } }),
      field("When shapes differ", select(fit, [["fit", "Show all of it, with black bars"], ["fill", "Fill the frame, cropping edges"], ["stretch", "Stretch to fit"]], (v) => { fit = v; })), go);
    draw();
  }
  build2() { this.panels.replaceChildren(...this.makePanels()); this.changed(); }

  // ---------------------------------------------------------------- state
  set(x) { Object.assign(this.p, x); this.changed(); }
  changed() {
    if (!this.f) return;
    this.syncs.forEach((s) => s());
    this.player?.apply();
    if (this.tl) this.tl.dirty = true;
    if (this.stage) this.stage.dirty = true;
    if ((this.kind === "audio" || this.kind === "video") && this.clean() !== this.wasClean) this.drawFoot(); else this.sum();
    this.undoB.disabled = this.hi <= 0; this.redoB.disabled = this.hi >= this.hist.length - 1;
  }
  commit() {
    clearTimeout(this.ct);
    this.ct = setTimeout(() => {
      if (!this.p) return;
      const s = JSON.stringify(this.p, (k, v) => (k === "_b" ? undefined : v));
      if (s === this.hist[this.hi]) return;
      this.hist = [...this.hist.slice(0, this.hi + 1), s].slice(-100); this.hi = this.hist.length - 1;
      this.undoB.disabled = this.hi <= 0; this.redoB.disabled = true;
    }, 250);
  }
  step(d) {
    if (!this.hist?.[this.hi + d]) return;
    this.hi += d; this.p = JSON.parse(this.hist[this.hi]); this.stage && (this.stage.sel = null);
    this.drawCaps(); if (this.tags0) this.fillTags(this.tags0); this.changed();
  }
  tick() {
    this.tl?.draw(); this.stage?.draw();
    if (this.player) {
      const on = this.player.playing;
      if (on !== this._on) { this._on = on; this.playB.replaceChildren(icon(on ? "pause" : "play")); this.playB.classList.toggle("on", on); }
      const fo = this.tl.following; if (fo !== this._fo) { this._fo = fo; this.followB.setAttribute("aria-pressed", fo); }
      const s = clock(this.player.t, 2);
      if (s !== this._s) { this._s = s; this.clk.replaceChildren(s, h("span", {}, ` / ${clock(this.f.duration, 2)}`)); }
    }
  }
  key(e) {
    if (!this.f) return false;
    const P = this.player, c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (c && k === "z") return this.step(e.shiftKey ? 1 : -1), true;
    if (c && k === "y") return this.step(1), true;
    if (c && k === "e") return this.expB.click(), true;
    if (c || !P) return false;
    const fr = this.f.fps ? 1 / this.f.fps : .05;
    switch (e.key) {
      case " ": P.toggle(); return true;
      case "ArrowLeft": P.seek(P.t - (e.shiftKey ? fr : 1)); return true;
      case "ArrowRight": P.seek(P.t + (e.shiftKey ? fr : 1)); return true;
      case "Home": P.seek(P.range[0]); return true;
      case "End": P.seek(P.range[1]); return true;
      case "i": case "I": this.set(P.t < this.p.end - .02 ? { start: P.t } : { start: P.t, end: this.f.duration }); this.commit(); return true;
      case "o": case "O": if (P.t > .02) { this.set(P.t > this.p.start + .02 ? { end: P.t } : { start: 0, end: P.t }); this.commit(); } return true;
    }
    return false;
  }
}
