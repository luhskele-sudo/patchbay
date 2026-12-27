// Change many files at once, and join files end to end.
import { KIND_ICON, S, api, attempt, btn, bytes, check, clock, describe, editFile, emptyState, field, go, h, icon, iconBtn, jobs, onJob, openTray, panel, pick, pickFolder, select, slider, toast, url } from "./core.js";
import { opened, rowMenu, settle, snap } from "./motion.js";

// Empties a list page and offers a way back.
const clearBtn = (page) => btn("Clear", "x", () => { const keep = page.items; page.items = []; page.draw(); toast("Cleared the list", false, { label: "Bring it back", run: () => { if (!page.items.length) { page.items = keep; page.draw(); } } }); }, "ghost", { title: "Empty the list and go back to the start" });
const AUD = [["mp3", "MP3"], ["m4a", "M4A"], ["flac", "FLAC"], ["wav", "WAV"], ["opus", "Opus"], ["ogg", "OGG"], ["aac", "AAC"], ["aiff", "AIFF"], ["alac", "ALAC"], ["wma", "WMA"]];
const VID = [["mp4", "MP4"], ["mov", "MOV"], ["mkv", "MKV"], ["webm", "WebM"], ["avi", "AVI"], ["wmv", "WMV"], ["gif", "GIF"]];
const NAME = { jpg: "JPG", png: "PNG", webp: "WebP", avif: "AVIF", heic: "HEIC", tiff: "TIFF", bmp: "BMP", ico: "ICO", gif: "GIF", pdf: "PDF" };

function targets(kind) {
  if (kind === "audio") return AUD;
  if (kind === "image") return S.images.map((x) => [x, NAME[x] || x]);
  return null;
}
function targetSelect(kind, value, on, label) {
  if (kind !== "video") return select(value, targets(kind), on, { "aria-label": label });
  const s = h("select", { "aria-label": label, onchange: () => on(s.value) }, h("optgroup", { label: "Video" }, VID.map(([v, l]) => h("option", { value: v }, l))), h("optgroup", { label: "Sound only" }, AUD.map(([v, l]) => h("option", { value: v }, l))));
  s.value = value;
  return s;
}

const facts = (f) => describe(f).replace(/^[^,]+, /, "");   // the type has its own badge

export class Convert {
  constructor() {
    this.items = [];
    const d = { to: { audio: "mp3", video: "mp4", image: "jpg" }, abitrate: "match", imgmatch: true, rate: "", channels: "", depth: "auto", normalize: false, quality: "auto", codec: "auto", height: 0, fps: 0, mute: false, targetMB: 10, imgq: 88, resize: "", resizeValue: 1920, strip: false };
    const got = S.settings.ui?.convert || {};
    this.o = { ...d, ...got, to: { ...d.to, ...got.to } };
    this.el = h("section", { class: "page on", "data-tab": "convert", "aria-label": "Convert" });
    onJob((j) => { const it = j.ref && this.items.find((x) => x.job === j.id); if (it) this.drawState(it, j); });
    this.draw();
  }
  save() { clearTimeout(this.sv); this.sv = setTimeout(() => { S.settings.ui = { ...S.settings.ui, convert: this.o }; api("settings", { ui: S.settings.ui }).catch(() => {}); }, 400); }
  async add(files) { await this.accept(files); }
  async accept(files) {
    this.items.push(...files.map((f) => ({ f, to: this.o.to[f.kind] })));
    this.draw();
  }
  draw() {
    const add = attempt(async () => this.accept(await pick(["audio", "video", "image"], "Add files to convert"))), folder = attempt(async () => this.accept(await pickFolder()));
    const was = snap(this.list);
    if (!this.items.length) {
      this.list = null;
      opened(this.el, false);
      this.el.replaceChildren(h("div", { class: "body", style: { "grid-row": "1/3", "padding-top": "20px" } }, emptyState({
        title: "Drop files here to convert them", text: "Music, video and pictures, all in one list. Add as many as you like and choose a format for each. Your originals are never changed.",
        left: ["flac", "mov", "heic", "wav", "mkv"], right: ["mp3", "mp4", "jpg", "opus", "webm"], buttons: [btn("Add files", "plus", add, "main"), btn("Add a folder", "folder", folder)] })));
      return;
    }
    const n = this.items.length;
    this.list = h("div", { class: "list" }, this.items.map((it) => this.row(it)));
    this.go = btn("", null, attempt(() => this.run()), "main wide", { title: "Ctrl+E" });
    this.count = h("div", { class: "sum" });
    this.where = h("div", { class: "small dim" });
    this.panels = h("div", { class: "panels" });
    opened(this.el);
    this.el.replaceChildren(h("div", { class: "head" }, h("div", { class: "t" }, h("h1", {}, `${n} ${n === 1 ? "file" : "files"} to convert`)), btn("Add files", "plus", add), iconBtn("Add a folder", "folder", folder, ""), clearBtn(this)),
      h("div", { class: "body" }, this.list), h("aside", { class: "side glass" }, this.panels, h("div", { class: "foot" }, this.count, this.go)));
    this.drawPanels(); this.foot(); this.plans();
    settle(was, this.list);
  }
  replan() { this.items.forEach((i) => { i.plan = null; }); if (this.items.length) this.plans(); }
  // show what "Match original" will do, worked out in the background
  async plans() {
    const my = (this.pt = {});
    if (this.o.abitrate !== "match") { this.items.forEach((i) => !i.job && this.drawState(i, null)); return; }
    for (const it of [...this.items]) {
      if (this.pt !== my) return;
      if (!it.f.acodec || !["mp3", "m4a", "opus", "ogg", "aac", "wma"].includes(it.to)) { if (!it.job) this.drawState(it, null); continue; }
      it.plan ||= {};
      if (!it.plan[it.to]) { try { Object.assign(it.plan, (await api("matchplan", { id: it.f.id, formats: ["mp3", "m4a", "opus", "ogg", "aac", "wma"] })).plans); } catch { continue; } }
      if (!it.job) this.drawState(it, null);
    }
  }
  planText(it) {
    const p = this.o.abitrate === "match" && it.plan?.[it.to];
    if (!p) return "";
    const same = p.copy && !this.o.normalize && !this.o.rate && !this.o.channels;
    return (same ? "Will copy the sound untouched" : `Will use ${p.kbps} kbps`) + (p.fooled && !same ? `, since it stops at ${(p.cutoff / 1000).toFixed(1)} kHz` : "") + ". ";
  }
  row(it) {
    const f = it.f;
    const th = h("div", { class: "th" }, icon(KIND_ICON[f.kind]));
    if (f.kind !== "audio" || f.cover) { const im = h("img", { alt: "", loading: "lazy", src: url(`/thumb/${f.id}`), onload: () => th.replaceChildren(im) }); im.loading = "eager"; }
    it.m = h("div", { class: "m" }, facts(f));
    it.pg = h("i", { class: "pg", hidden: true });
    it.sel = targetSelect(f.kind, it.to, (v) => { it.to = v; it.job = null; this.drawState(it, null); this.drawPanels(); this.foot(); this.plans(); }, `Format for ${f.name}`);
    it.show = iconBtn("Show in folder", "folder-open", attempt(() => api("reveal", { job: it.job, folder: true })), "ghost", { hidden: true });
    it.el = h("div", { class: "item", "data-id": f.id, style: { "--k": `var(--${f.kind})` } }, th, h("div", { style: { "min-width": 0 } }, h("div", { class: "n", title: f.name }, f.name), it.m), h("div", { class: "patch" }, h("span", { class: "from" }, f.ext.toUpperCase()), h("i", { class: "cord" }), it.sel),
      h("div", { class: "acts" }, it.show, f.acodec && iconBtn("See its spectrum", "chart-spline", attempt(async () => { go("spectrum"); await S.pages.spectrum.load(f); })), f.kind === "audio" && iconBtn("Edit tags", "tag", () => S.pages.tags.use([f.id])), iconBtn("Edit first", "pencil", () => editFile(f)), iconBtn("Remove from list", "x", () => { this.items = this.items.filter((x) => x !== it); this.draw(); })), it.pg);
    it.el.oncontextmenu = rowMenu(it.el);
    if (it.job) this.drawState(it, jobs.get(it.job));
    return it.el;
  }
  drawState(it, j) {
    if (!it.m) return;
    const st = j?.state || "";
    if (it.el) { it.el.dataset.state = st; it.show.hidden = st !== "done"; }
    it.m.className = "m" + (j?.state === "failed" ? " bad" : "");
    it.m.textContent = !j ? this.planText(it) + facts(it.f) : { waiting: "Waiting", running: `Converting, ${Math.round(j.progress * 100)}%`, done: `Saved as ${j.name}, ${bytes(j.size)}`, failed: j.error, cancelled: "Stopped" }[j.state];
    it.pg.hidden = j?.state !== "running";
    it.pg.style.width = `${(j?.progress || 0) * 100}%`;
    if (!j || ["done", "failed", "cancelled"].includes(j.state)) this.foot();
  }
  todo() { return this.items.filter((it) => !["done", "waiting", "running"].includes(it.job && jobs.get(it.job)?.state)); }
  foot() {
    if (!this.go) return;
    const todo = this.todo(), n = todo.length;
    this.go.textContent = n ? `Convert ${n} ${n === 1 ? "file" : "files"}` : "Convert again";
    this.count.replaceChildren(h("span", {}, bytes(this.items.reduce((a, i) => a + i.f.size, 0)) + " in the list"), h("button", { class: "link", type: "button", onclick: () => S.openSettings() }, "Where files go"));
  }
  drawPanels() {
    const o = this.o, kinds = new Set(this.items.map((i) => i.f.kind)), outs = new Set(this.items.map((i) => i.to));
    const put = (k, num) => (v) => { o[k] = num ? +v : v; this.save(); this.stale(); };
    const all = (kind) => field("Change all to", targetSelect(kind, o.to[kind], (v) => { o.to[kind] = v; this.items.forEach((i) => { if (i.f.kind === kind) { i.to = v; i.job = null; i.sel.value = v; this.drawState(i, null); } }); this.save(); this.drawPanels(); this.foot(); this.plans(); }, `Format for all ${kind}`));
    const toAudio = AUD.some(([v]) => outs.has(v)), lossy = ["mp3", "m4a", "opus", "ogg", "aac", "wma"].some((x) => outs.has(x)), deep = ["flac", "wav", "aiff", "alac"].some((x) => outs.has(x));
    const open = new Set([...this.panels.querySelectorAll("details")].filter((d) => !d.open).map((d) => d.dataset.k));
    const P = (k, t, ...kids) => { const d = panel(t, !open.has(k), ...kids); d.dataset.k = k; return d; };
    const kids = [];
    if (kinds.has("audio") || toAudio) kids.push(P("a", "Music", kinds.has("audio") && all("audio"),
      h("div", { class: "two" }, lossy && field("Quality", select(o.abitrate, [["match", "Match original"], ...[64, 96, 128, 160, 192, 256, 320].map((b) => [b, `${b} kbps`])], (v) => { put("abitrate")(v === "match" ? v : +v); this.drawPanels(); this.plans(); })), deep && field("Bit depth", select(o.depth, [["auto", "Original"], ["16", "16-bit"], ["24", "24-bit"]], put("depth"))),
        field("Sample rate", select(o.rate, [["", "Original"], ["44100", "44.1 kHz"], ["48000", "48 kHz"], ["96000", "96 kHz"]], put("rate"))), field("Channels", select(o.channels, [["", "Original"], ["2", "Stereo"], ["1", "Mono"]], put("channels")))),
      lossy && o.abitrate === "match" && h("p", { class: "dim small" }, "Picks a bitrate for each file from its real quality, so nothing is inflated. If the format stays the same, the sound is copied untouched."),
      check("Even out loudness", o.normalize, put("normalize"), "Makes every file equally loud, at −14 LUFS")));
    if (kinds.has("video")) {
      const vids = this.items.filter((i) => i.f.kind === "video"), gifOnly = vids.every((i) => i.to === "gif"), minSide = Math.max(...vids.map((i) => Math.min(i.f.w, i.f.h)));
      const vid = vids.some((i) => VID.some(([v]) => v === i.to));
      kids.push(P("v", "Video", all("video"), vid && !gifOnly && field("Quality", select(o.quality, [["auto", "Match original, fastest"], ["high", "High"], ["balanced", "Balanced"], ["small", "Small file"], ["size", "Fit a file size"]], (v) => { put("quality")(v); this.drawPanels(); })),
        vid && !gifOnly && o.quality === "auto" && h("p", { class: "dim small" }, "Switching between MP4, MOV and MKV is instant and loses nothing when the formats allow it. Otherwise the size stays close to the original."),
        vid && !gifOnly && o.quality === "size" && field("Aim for, in MB", h("input", { type: "number", min: .1, step: .1, value: o.targetMB, onchange: (e) => put("targetMB", 1)(e.target.value) })),
        vid && h("div", { class: "two" }, field("Size", select(o.height, [[0, "Original"], ...[2160, 1440, 1080, 720, 480, 360, 240].map((x) => [x, `${x}p`])], put("height", 1))), field("Frame rate", select(o.fps, [[0, "Original"], [60, "60 fps"], [30, "30 fps"], [24, "24 fps"], [15, "15 fps"], [10, "10 fps"]], put("fps", 1)))),
        vid && !gifOnly && field("Codec", select(o.codec, [["auto", "Best match"], ["h264", "H.264, plays everywhere"], ["h265", "H.265, smaller files"], ...(S.av1 ? [["av1", "AV1, smallest and slowest"]] : [])], put("codec"))),
        vid && !gifOnly && check("Remove the sound", o.mute, put("mute")), gifOnly && h("p", { class: "dim small" }, "GIFs start at 480p and 15 fps unless you choose otherwise. The GIF page has captions, size limits and more.")));
    }
    if (kinds.has("image")) kids.push(P("i", "Pictures", all("image"),
      ["jpg", "webp", "avif", "heic"].some((x) => outs.has(x)) && [check("Match original quality", o.imgmatch, (v) => { put("imgmatch")(v); this.drawPanels(); }, "Reads the quality a JPG was saved at and uses the same"), !o.imgmatch && slider({ label: "Quality", min: 10, max: 100, step: 1, def: 88, get: () => o.imgq, set: put("imgq", 1) })],
      h("div", { class: "two" }, field("Resize", select(o.resize, [["", "Keep size"], ["long", "Longest side, px"], ["width", "Width, px"], ["height", "Height, px"], ["percent", "Percent"]], (v) => { put("resize")(v); if (v === "percent" && o.resizeValue > 400) o.resizeValue = 50; if (v && v !== "percent" && o.resizeValue <= 100) o.resizeValue = 1920; this.drawPanels(); })),
        o.resize && field(o.resize === "percent" ? "Percent" : "Pixels", h("input", { type: "number", min: 1, value: o.resizeValue, onchange: (e) => put("resizeValue", 1)(e.target.value) })))));
    kids.push(P("p", "Privacy", check("Remove hidden details", o.strip, put("strip"), "Leaves out tags, camera details and location")));
    const top = this.panels.scrollTop;
    this.panels.replaceChildren(...kids); this.panels.scrollTop = top;
  }
  stale() { this.items.forEach((i) => !i.job && this.drawState(i, null)); this.items.forEach((i) => { if (i.job && jobs.get(i.job)?.state === "done") { i.job = null; this.drawState(i, null); } }); this.foot(); }
  async run() {
    if (!this.items.length) return;
    let todo = this.todo();
    if (!todo.length) { if (this.items.some((i) => ["waiting", "running"].includes(jobs.get(i.job)?.state))) return; todo = this.items; }
    const { to, ...options } = this.o;
    const bad = todo.find((i) => i.f.kind === "video" && !i.f.acodec && AUD.some(([v]) => v === i.to));
    if (bad) throw new Error(`${bad.f.name} has no sound, so it can't become ${bad.to.toUpperCase()}`);
    const r = await api("convert", { items: todo.map((i) => ({ id: i.f.id, format: i.to })), options });
    r.jobs.forEach((j, k) => { todo[k].job = j.id; this.drawState(todo[k], jobs.get(j.id) || j); });
    this.foot();
  }
  key(e) { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e" && this.items.length) { this.go.click(); return true; } return false; }
}

export class Join {
  constructor(back) {
    this.back = back; this.drop = "Drop to add to the end"; this.items = []; this.p = { crossfade: 0, name: "", abitrate: 320, quality: "high" }; this.fmt = null;
    this.el = h("section", { class: "page", "data-tab": "-", "aria-label": "Join clips" });
    this.draw();
  }
  async accept(files) {
    const ok = files.filter((f) => f.kind === "video");
    if (ok.length < files.length) toast(files.some((f) => f.kind === "audio") ? "Only videos can be joined here. Songs go together in the Studio on the Audio page" : "Only videos can be joined here. Use the GIF page to play pictures in a row", true);
    this.items.push(...ok); this.draw();
  }
  draw() {
    const add = attempt(async () => this.accept(await pick(["video"], "Add videos to join")));
    const was = snap(this.list);
    if (!this.items.length) {
      this.list = null;
      opened(this.el, false);
      this.el.replaceChildren(h("div", { class: "body", style: { "grid-row": "1/3", "padding-top": "20px" } }, emptyState({ title: "Join clips into one", text: "Put videos in order and save them as a single file, with a crossfade between them if you like.", tone: "video", left: ["one", "two", "three"], right: ["all"], buttons: [btn("Add videos", "plus", add, "main"), btn("Edit one video", "clapperboard", this.back, "ghost")] })));
      return;
    }
    const n = this.items.length, vid = this.items.every((f) => f.kind === "video"), total = this.items.reduce((a, f) => a + f.duration, 0);
    const fmts = [...(vid ? VID.slice(0, 4) : []), ...AUD.map(([v, l]) => [v, vid ? `${l}, sound only` : l])];
    if (!fmts.some(([v]) => v === this.fmt)) this.fmt = fmts[0][0];
    let from = null;
    const list = this.list = h("div", { class: "list" }, this.items.map((f, i) => {
      const th = h("div", { class: "th" }, icon(KIND_ICON[f.kind]));
      if (f.kind === "video" || f.cover) { const im = h("img", { alt: "", src: url(`/thumb/${f.id}`), onload: () => th.replaceChildren(im) }); }
      const mv = (d) => { const [x] = this.items.splice(i, 1); this.items.splice(i + d, 0, x); this.draw(); };
      const el = h("div", { class: "item j", draggable: "true", "data-id": f.id, style: { "--k": `var(--${f.kind})` },
        ondragstart: (e) => { from = i; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", ""); e.currentTarget.classList.add("drag"); }, ondragend: (e) => e.currentTarget.classList.remove("drag"),
        ondragover: (e) => { if (from != null) { e.preventDefault(); e.stopPropagation(); e.currentTarget.classList.add("over"); } }, ondragleave: (e) => e.currentTarget.classList.remove("over"),
        ondrop: (e) => { if (from == null) return; e.preventDefault(); e.stopPropagation(); const [x] = this.items.splice(from, 1); this.items.splice(i, 0, x); from = null; this.draw(); } },
      h("span", { class: "g" }, icon("grip-vertical")), h("b", { class: "no" }, i + 1), th, h("div", { style: { "min-width": 0 } }, h("div", { class: "n" }, f.name), h("div", { class: "m" }, describe(f))),
      h("div", { class: "acts" }, iconBtn("Move up", "chevron-up", () => mv(-1), "ghost", { disabled: !i }), iconBtn("Move down", "chevron-down", () => mv(1), "ghost", { disabled: i === n - 1 }), iconBtn("Remove", "x", () => { this.items.splice(i, 1); this.draw(); })));
      el.oncontextmenu = rowMenu(el);
      return el;
    }));
    // the finished file, drawn to scale
    const strip = h("div", { class: "strip", "aria-hidden": "true" }, this.items.map((f) => h("div", { class: "sg", style: { "--k": `var(--${f.kind})` } }, h("span", {}, f.name.replace(/\.[^.]+$/, "")), h("small", {}, clock(f.duration, 0)))));
    const lay = () => { const x = this.p.crossfade, all = total - x * (n - 1); let at = 0; [...strip.children].forEach((s, i) => { const d = this.items[i].duration; s.style.left = `${(at / all) * 100}%`; s.style.width = `${(d / all) * 100}%`; s.style.setProperty("--x", `${(x / d) * 100}%`); at += d - x; }); };
    const lossy = ["mp3", "m4a", "opus", "ogg", "aac", "wma"].includes(this.fmt), isV = VID.some(([v]) => v === this.fmt);
    const len = h("span"), sum = () => { lay(); len.textContent = `${Math.floor((total - this.p.crossfade * (n - 1)) / 60)}:${String(Math.round((total - this.p.crossfade * (n - 1)) % 60)).padStart(2, "0")} in total`; };
    sum();
    this.goB = btn(`Join ${n} clips`, null, attempt(async () => { await api("join", { ids: this.items.map((f) => f.id), params: { ...this.p, format: this.fmt } }); openTray(true); }), "main wide", { disabled: n < 2 });
    opened(this.el);
    this.el.replaceChildren(h("div", { class: "head" }, h("div", { class: "t" }, h("h1", {}, "Join in this order"), h("div", { class: "dim small" }, "Drag to rearrange")), btn("Add videos", "plus", add), btn("Edit one video", "clapperboard", this.back), clearBtn(this)), h("div", { class: "body" }, strip, list),
      h("aside", { class: "side glass" }, h("div", { class: "panels" }, panel("Joining", true, slider({ label: "Crossfade", min: 0, max: Math.max(.5, Math.min(10, Math.floor(Math.min(...this.items.map((f) => f.duration)) * 4.8) / 10)), step: .1, def: 0, unit: "s", digits: 1, get: () => this.p.crossfade, set: (v) => { this.p.crossfade = v; sum(); } }),
        isV && h("p", { class: "dim small" }, "Every clip is fitted to the size of the first one.")), panel("Output", true, field("File name", h("input", { type: "text", value: this.p.name, placeholder: this.items[0].name.replace(/\.[^.]+$/, "") + " (joined)", onchange: (e) => { this.p.name = e.target.value; } })),
        h("div", { class: "two" }, field("Format", select(this.fmt, fmts, (v) => { this.fmt = v; this.draw(); })), lossy && field("Quality", select(this.p.abitrate, [128, 160, 192, 256, 320].map((b) => [b, `${b} kbps`]), (v) => { this.p.abitrate = +v; })), isV && field("Quality", select(this.p.quality, [["high", "High"], ["balanced", "Balanced"], ["small", "Small file"]], (v) => { this.p.quality = v; }))))),
      h("div", { class: "foot" }, h("div", { class: "sum" }, len), this.goB)));
    settle(was, list);
  }
  key(e) { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e" && this.items.length > 1) { this.goB.click(); return true; } return false; }
}
