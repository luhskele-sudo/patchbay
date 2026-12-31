// The Tags page: a spreadsheet of songs with batch editing.
import { S, api, attempt, btn, bytes, check, clamp, clock, emptyState, field, go, h, icon, iconBtn, keep, modal, panel, pick, select, segmented, slider, toast, upload, url } from "./core.js";
import { openFinder, tidyName } from "./find.js";
import { loopOf, openMoving } from "./moving.js";
import { presetMenu } from "./presets.js";
import { menu, opened, setLight, suggest } from "./motion.js";
import { FUNCTIONS, format, matcher, recase } from "./pattern.js";

const SEP = "\\\\";
export const ADVISORY = [["", "Not set"], ["1", "Explicit"], ["2", "Clean"], ["0", "None"]];
const ADV = { 1: "Explicit", 2: "Clean", 0: "None" };
const LABEL = {
  title: "Title", artist: "Artist", album: "Album", albumartist: "Album artist", date: "Year", track: "Track", disc: "Disc", genre: "Genre", advisory: "Advisory", composer: "Composer", comment: "Comment",
  lyrics: "Lyrics", bpm: "BPM", compilation: "Compilation", grouping: "Grouping", copyright: "Copyright", publisher: "Publisher", isrc: "ISRC", titlesort: "Title sort", artistsort: "Artist sort", albumsort: "Album sort",
  albumartistsort: "Album artist sort", composersort: "Composer sort", encodedby: "Encoded by", encodersettings: "Encoder", conductor: "Conductor", remixer: "Remixer", lyricist: "Lyricist", initialkey: "Key", language: "Language",
  subtitle: "Subtitle", originalartist: "Original artist", mood: "Mood", description: "Description", catalognumber: "Catalogue number", barcode: "Barcode",
};
const name = (k) => LABEL[k] || k.toUpperCase();
const INFO = { cover: "Cover", stem: "File name", ext: "Type", dir: "Folder", length: "Length", codec: "Codec", bitrate: "Bitrate", rate: "Sample rate", size: "Size", mtime: "Modified", tagtype: "Tag type" };
/** A folder as it may be shown: Details has a switch that hides it. */
const place = (r) => (S.settings.ui?.details?.hideFolder && r.dir ? "Hidden" : r.dir);
const COLS = { cover: 62, stem: 230, title: 200, artist: 170, album: 170, albumartist: 150, track: 66, disc: 62, date: 66, genre: 110, advisory: 92, length: 70, codec: 80, bitrate: 84, dir: 220 };
const DEFAULT = ["cover", "stem", "title", "artist", "album", "track", "date", "genre", "advisory", "length", "codec"];
const GENRES = "Alternative,Ambient,Blues,Children's Music,Christian,Classical,Comedy,Country,Dance,Drum & Bass,Dubstep,Electronic,Folk,Funk,Gospel,Hip-Hop/Rap,Holiday,House,Indie,J-Pop,Jazz,K-Pop,Latin,Lo-Fi,Metal,New Age,Opera,Pop,Punk,R&B/Soul,Reggae,Rock,Singer/Songwriter,Soundtrack,Techno,Trance,Trap,Vocal,World".split(",");
const ROW = 38;

export class Tags {
  constructor() {
    const u = S.settings.ui?.tags || {};
    this.u = { cols: DEFAULT, widths: {}, actions: [], presets: [], keepTime: false, country: (navigator.language.split("-")[1] || "US").slice(0, 2), ...u };
    this.rows = []; this.sel = new Set(); this.cur = null; this.q = ""; this.sort = null; this.hist = []; this.batch = null;
    this.el = h("section", { class: "page", "data-tab": "tags", "aria-label": "Tags" });
    this.draw();
  }
  remember() { clearTimeout(this.sv); this.sv = setTimeout(() => { S.settings.ui = { ...S.settings.ui, tags: this.u }; api("settings", { ui: S.settings.ui }).catch(() => {}); }, 400); }
  enter() { this.paint(); }
  leave() { this.audio?.pause(); }

  // ---------------------------------------------------------------- files in
  async open(folder) { this.take(await api("tagopen", { folder })); }
  async use(ids) { go("tags"); this.take(await api("taguse", { ids })); }
  async load(f) { await this.use([f.id]); }
  async accept(files) { await this.use(files.filter((f) => f.kind !== "image").map((f) => f.id)); }
  async dropped(files) {
    const pics = files.filter((f) => /^image\//.test(f.type)), songs = files.filter((f) => !/^image\//.test(f.type));
    if (pics.length && !songs.length) { const [p] = await upload(pics.slice(0, 1)); if (p) this.usePicture(p); return; }
    const up = await upload(songs, true);
    if (up.length) this.take(await api("taguse", { ids: up.map((f) => f.id) }));
  }
  opened(got) {                                   // dropped on Patchbay's own window
    if (!got.cover) return this.take(got);
    const [p] = keep(got.cover);
    if (p) this.usePicture(p);
  }
  take({ files, more }) {
    const bad = files.filter((f) => f.error), have = new Set(this.rows.filter((r) => !r.copy).map((r) => r.dir + "\\" + r.stem + "." + r.ext));
    const good = files.filter((f) => !f.error && !(!f.copy && have.has(f.dir + "\\" + f.stem + "." + f.ext))).map((f) => ({ ...f, n: {}, nc: null, nm: null }));
    if (bad.length) toast(bad.length === 1 ? `${bad[0].name}: ${bad[0].error}` : `${bad.length} files couldn't be opened, starting with ${bad[0].name}`, true);
    if (more) toast(`Opened the first 5,000 songs. ${more} were left out`, true);
    if (!good.length) return;
    this.rows.push(...good);
    this.sel = new Set(good.map((r) => r.id)); this.cur = good[0].id;
    this.draw();
  }

  // ---------------------------------------------------------------- values and edits
  get(r, k) {
    if (k in r.n) return r.n[k];
    if (k === "stem") return r.stem;
    return r.clear ? "" : r.f[k] ?? "";
  }
  // names usable inside patterns
  look(r) {
    return (k) => {
      if (k === "_filename" || k === "filename") return this.get(r, "stem");
      if (k === "_ext") return r.ext;
      if (k === "_folder") return r.dir.split(/[\\/]/).pop() || "";
      if (k === "_length") return clock(r.length, 0);
      if (k === "_bitrate") return String(r.bitrate);
      if (k === "_codec") return r.codec;
      if (k === "year") k = "date";
      const v = this.get(r, k.replace(/total$/, ""));
      if (k === "track" || k === "disc") return v.split("/")[0];
      if (k === "tracktotal" || k === "disctotal") return v.split("/")[1] || "";
      if (k === "advisory" || k === "itunesadvisory") return this.get(r, "advisory");
      return v.split(SEP).join(", ");
    };
  }
  picked() { return this.shown.filter((r) => this.sel.has(r.id)); }
  dirty() { return this.rows.filter((r) => Object.keys(r.n).length || r.nc || r.nm || r.clear || r.max); }
  edit(rows, fn) {
    this.hist.push(new Map(rows.map((r) => [r, { n: { ...r.n }, nc: r.nc, nm: r.nm, clear: r.clear, max: r.max }])));
    if (this.hist.length > 60) this.hist.shift();
    let c = 0;
    rows.forEach((r, i) => {
      const before = JSON.stringify([r.n, r.nc, r.nm, r.clear, r.max]);
      fn(r, i);
      for (const k in r.n) { r.n[k] = String(r.n[k] ?? ""); if (!r.clear && r.n[k] === (k === "stem" ? r.stem : r.f[k] ?? "")) delete r.n[k]; }
      if (JSON.stringify([r.n, r.nc, r.nm, r.clear, r.max]) !== before) { c++; r.err = null; }
    });
    if (!c) this.hist.pop();
    this.changed();
    return c;
  }
  setAll(k, v) { this.edit(this.picked(), (r) => { r.n[k] = v; }); }
  setCover(id) {
    const p = this.picked();
    if (!p.length) return toast("Select some songs first", true);
    this.edit(p, (r) => { r.nc = id; r.max = 0; if (id === "none") r.nm = r.moving ? "none" : null; });
  }
  /** A picture somebody chose: one that moves becomes the moving cover. */
  usePicture(f) { if (f.animated) this.moving(f); else this.setCover(f.id); }
  /** What moves on a song now, counting edits that aren't saved yet. */
  film(r) { return r.nm ? (r.nm === "none" ? "" : `n${r.nm}`) : r.moving && !r.clear && !(r.nc && r.moving.key === r.cover?.key) ? r.moving.key : ""; }
  moving(file) {
    const p = this.picked();
    if (!p.length) return toast("Select some songs first", true);
    const bare = (r) => !(r.nc ? r.nc !== "none" : r.cover && !r.clear);
    openMoving({ count: p.length, bare: p.filter(bare).length, had: p.some((r) => this.film(r)), file,
      done: (m) => { this.edit(p, (r) => { r.nm = m.film.id; if (m.over || bare(r)) { r.nc = m.still.id; r.max = 0; } }); toast(`${bytes(m.size)} for each song. Press Save to keep it`); },
      clear: () => { this.edit(p, (r) => { r.nm = r.moving ? "none" : null; }); } });
  }
  undo() {
    const s = this.hist.pop();
    if (!s) return;
    s.forEach((v, r) => Object.assign(r, v));
    this.changed();
  }
  changed() { this.paint(true); this.side(); this.foot(); }

  // ---------------------------------------------------------------- page
  draw() {
    const add = attempt(() => this.open(false)), folder = attempt(() => this.open(true));
    if (!this.rows.length) {
      this.shown = []; setLight("tags", null);
      opened(this.el, false);
      this.el.replaceChildren(h("div", { class: "body", style: { "grid-row": "1/3", "padding-top": "20px" } }, emptyState({ title: "Tag your music", text: "Edit titles, artists, covers and advisories for one song or a thousand. Rename files from their tags, or fill tags from file names. Changes are saved into the files themselves.", tone: "tags", left: ["m4a", "mp3", "flac", "opus"], right: ["artist", "cover", "track", "explicit"], buttons: [btn("Add songs", "plus", add, "main"), btn("Add a folder", "folder", folder)] })));
      return;
    }
    this.title = h("h1");
    this.q$ = h("input", { type: "text", placeholder: "Filter", value: this.q, "aria-label": "Filter songs", oninput: () => { this.q = this.q$.value; this.refresh(); } });
    this.undoB = iconBtn("Undo edit (Ctrl+Z)", "undo-2", () => this.undo());
    this.backB = btn("Undo last save", null, attempt(() => this.unsave()), "ghost", { hidden: !this.batch });
    this.grid = h("div", { class: "grid", tabIndex: 0, role: "grid", "aria-label": "Songs", "aria-multiselectable": "true", onscroll: () => this.paint() });
    const tool = (l, i, f, t) => btn(l, i, attempt(async () => { if (!this.picked().length) throw new Error("Select some songs first"); await f(); }), "", { title: t, "aria-label": l });
    const gap = () => h("i", { class: "sep" }), tools = h("div", { class: "tools2" },
      btn("Presets", "bookmark", () => presetMenu(this, name, LABEL), "", { title: "Fill in several tags with one click (P)", "aria-label": "Presets" }),
      gap(), tool("Name to tags", "file-input", () => this.fromName(), "Fill in tags by reading the file names"), tool("Tags to name", "file-pen-line", () => this.toName(), "Rename files using their tags"),
      gap(), tool("Number", "list-ordered", () => this.number(), "Number tracks in the order shown"), tool("Case", "case-sensitive", () => this.casing(), "Change capitals"), tool("Replace", "replace", () => this.replacing(), "Find and replace"),
      tool("Fill", "copy", () => this.fill(), "Build one tag from others"), tool("Clean up", "eraser", () => this.cleaning(), "Tidy, shrink covers or remove tags"), gap(), tool("Find online", "search", () => this.online(), "Look up a cover, or fill in tags"),
      btn("Actions", "wand-sparkles", () => this.actions(), "", { title: "Run steps you have saved" }), h("label", { class: "find" }, icon("search"), this.q$));
    this.note = h("div", { class: "note", hidden: true }, "Songs you dragged in are copies. Saving puts the tagged version in your output folder. To change the originals, use Add songs or Add a folder.");
    this.panels = h("div", { class: "panels" });
    this.foot$ = h("div", { class: "foot" });
    opened(this.el);
    this.el.replaceChildren(h("div", { class: "head" }, h("div", { class: "t" }, this.title), this.backB, this.undoB, btn("Add songs", "plus", add), iconBtn("Add a folder", "folder", folder, ""), iconBtn("Choose columns", "table-properties", () => this.columns(), ""), iconBtn("Save a song list or playlist", "file-pen-line", () => this.lists(), ""), btn("Clear", "x", () => this.clearAll(), "ghost", { title: "Close every song and go back to the start. Files are not deleted" })),
      h("div", { class: "body" }, tools, this.note, this.grid), h("aside", { class: "side glass" }, this.panels, this.foot$));
    this.grid.addEventListener("pointerdown", (e) => this.press(e));
    this.grid.addEventListener("contextmenu", (e) => {
      const g = e.target.closest(".gr");
      if (!g || e.target.matches("input,select")) return;
      e.preventDefault();
      if (!this.sel.has(g.dataset.id)) this.choose(g.dataset.id, false, false);
      const one = this.picked().length === 1 && this.picked()[0], k = e.target.closest("span")?.dataset.k, run = (fn) => attempt(async () => { await fn(); });
      menu(e.clientX, e.clientY, [
        one && { label: "Play", icon: "play", key: "Space", run: run(() => this.play(one)) },
        one && k && k !== "cover" && !(k in INFO && k !== "stem") && { label: `Edit ${(INFO[k] || name(k)).toLowerCase()}`, icon: "pencil", key: "F2", run: () => this.cell(one.id, k) }, null,
        { label: "Presets", icon: "bookmark", key: "P", run: () => presetMenu(this, name, LABEL) }, { label: "Find online", icon: "search", run: () => this.online() }, { label: "Choose a cover", icon: "image", run: run(() => this.addCover()) }, { label: "Moving cover", icon: "film", run: () => this.moving() }, { label: "Clean up", icon: "eraser", run: () => this.cleaning() }, null,
        { label: "Copy tags", icon: "copy", key: "Ctrl+C", run: () => this.key({ ctrlKey: true, key: "c" }) }, { label: "Paste tags", icon: "file-input", key: "Ctrl+V", off: !this.clip, run: () => this.key({ ctrlKey: true, key: "v" }) }, null,
        { label: "Take off the list", icon: "x", key: "Del", run: () => this.key({ key: "Delete" }) },
      ].filter((x) => x !== false && x !== undefined));
    });
    // rows are redrawn between clicks, so a double-click is worked out from where they landed
    this.grid.addEventListener("pointerup", (e) => {
      const c = document.elementFromPoint(e.clientX, e.clientY)?.closest?.(".gr>span");
      if (!c || e.button || e.ctrlKey || e.shiftKey || e.metaKey) { this.tap = null; return; }
      const id = c.parentNode.dataset.id, t = `${id} ${c.dataset.k}`;
      if (this.tap?.t === t && e.timeStamp - this.tap.at < 450) { this.tap = null; this.cell(id, c.dataset.k); } else this.tap = { t, at: e.timeStamp };
    });
    this.ro?.disconnect(); this.ro = new ResizeObserver(() => this.paint()); this.ro.observe(this.grid);
    this.refresh();
  }
  clearAll() {
    const go = () => { const keep = { rows: this.rows, sel: this.sel, cur: this.cur }; this.audio?.pause(); this.rows = []; this.sel = new Set(); this.cur = null; this.q = ""; this.sort = null; this.hist = []; this.sideKey = null; this.batch = null; this.draw(); toast("Cleared the list", false, { label: "Bring it back", run: () => { if (!this.rows.length) { Object.assign(this, keep); this.draw(); } } }); };
    const n = this.dirty().length;
    if (!n) return go();
    const d = modal("Clear without saving?", h("p", {}, `${n} ${n === 1 ? "song has" : "songs have"} edits you haven't saved.`), h("div", { class: "row" }, btn("Save, then clear", null, attempt(async () => { d.close(); await this.save(); if (!this.dirty().length) go(); }), "main"), btn("Clear anyway", null, () => { d.close(); go(); }), btn("Cancel", null, () => d.close(), "ghost")));
  }
  text(r, k) {
    if (k === "length") return clock(r.length, 0);
    if (k === "bitrate") return r.bitrate ? `${r.bitrate} kbps` : "";
    if (k === "rate") return r.rate ? `${r.rate / 1000} kHz` : "";
    if (k === "size") return bytes(r.size);
    if (k === "mtime") return new Date(r.mtime * 1000).toLocaleDateString();
    if (k === "dir") return r.copy ? "Dragged in (copy)" : place(r);
    if (k in INFO && k !== "stem") return String(r[k] ?? "");
    if (k === "compilation") return this.get(r, k) ? "Yes" : "";
    return this.get(r, k).split(SEP).join("; ").replace(/\n/g, " ");
  }
  refresh() {
    const q = this.q.trim().toLowerCase();
    this.shown = this.rows.filter((r) => !q || [this.get(r, "stem"), r.dir, ...Object.keys({ ...r.f, ...r.n }).filter((k) => k !== "lyrics").map((k) => this.get(r, k))].join("\n").toLowerCase().includes(q));
    if (this.sort) {
      const [k, d] = this.sort, num = ["length", "bitrate", "rate", "size", "mtime", "bpm", "track", "disc"].includes(k);
      const v = (r) => (num ? (k in INFO ? r[k] : (([a]) => +a || 0)(this.get(r, k).split("/"))) : k === "cover" ? (r.nc ? r.nc !== "none" : !!r.cover) ? "1" : "0" : k in INFO && k !== "stem" ? String(r[k]) : this.get(r, k));
      const c = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
      this.shown.sort((a, b) => d * (num ? v(a) - v(b) : c.compare(v(a), v(b))));
    }
    for (const id of [...this.sel]) if (!this.shown.some((r) => r.id === id)) this.sel.delete(id);
    this.note.hidden = !this.rows.some((r) => r.copy);
    this.head = null;
    this.changed();
  }
  width(k) { return this.u.widths[k] || COLS[k] || (k in INFO ? 100 : 140); }
  paint(force) {
    if (!this.grid || !this.rows.length || S.tab !== "tags") return;
    const g = this.grid, cols = this.u.cols, W = cols.reduce((a, k) => a + this.width(k), 0), tpl = cols.map((k) => `${this.width(k)}px`).join(" ");
    if (!this.head) {
      this.head = h("div", { class: "gh", style: { "grid-template-columns": tpl, width: `${W}px` } }, cols.map((k) => {
        const on = this.sort?.[0] === k, b = h("button", { type: "button", title: `Sort by ${INFO[k] || name(k)}`, onclick: () => { this.sort = on ? (this.sort[1] > 0 ? [k, -1] : null) : [k, 1]; this.refresh(); } }, (INFO[k] || name(k)) + (on ? (this.sort[1] > 0 ? " ↑" : " ↓") : ""));
        const z = h("i", { class: "rz", onpointerdown: (e) => {
          e.stopPropagation(); e.preventDefault(); z.setPointerCapture(e.pointerId);
          const x = e.clientX, w = this.width(k);
          z.onpointermove = (m) => { this.u.widths[k] = clamp(w + m.clientX - x, 44, 700); this.head = null; this.sizing(); };
          z.onpointerup = () => { z.onpointermove = null; this.head = null; this.paint(true); this.remember(); };
        } });
        return h("div", {}, b, z);
      }));
      this.space = h("div", { style: { width: `${W}px`, height: `${this.shown.length * ROW + 4}px` } });
      this.lines = h("div");
      const top = g.scrollTop, left = g.scrollLeft;
      g.replaceChildren(this.head, this.space, this.lines); this.head.after(this.lines);
      g.scrollTop = top; g.scrollLeft = left; force = true;
    }
    const a = Math.max(0, Math.floor(g.scrollTop / ROW) - 6), b = Math.min(this.shown.length, Math.ceil((g.scrollTop + g.clientHeight) / ROW) + 6);
    if (!force && a === this.a && b === this.b) return;
    if (this.lines.querySelector("input") && !force) return;
    this.a = a; this.b = b;
    this.lines.replaceChildren(...this.shown.slice(a, b).map((r, i) => h("div", { class: "gr" + (this.sel.has(r.id) ? " sel" : "") + (r.id === this.cur ? " cur" : "") + (r.err ? " bad" : ""), role: "row", "aria-selected": this.sel.has(r.id) ? "true" : "false", "data-id": r.id, title: r.err || null, style: { "grid-template-columns": tpl, width: `${W}px`, top: `${(a + i) * ROW + ROW + 1}px` } },
      cols.map((k) => {
        const ro = k in INFO && k !== "stem" && k !== "cover";
        if (k === "cover") {
          const src = r.nc === "none" ? null : r.nc ? url(`/thumb/${r.nc}`) : r.cover && !r.clear ? url(`/cover/${r.id}`) + `&v=${r.cover.key}` : null;
          return h("span", { class: r.nc || r.nm ? "ed" : "ro", "data-k": k }, src ? h("img", { src, alt: "", loading: "lazy" }) : "", this.film(r) && h("i", { class: "mvm", title: "Has a moving cover" }));
        }
        const t = this.text(r, k), c = "data-k";
        if (k === "advisory") return h("span", { [c]: k, class: k in r.n ? "ed" : "" }, t && h("i", { class: `adv${t === "1" ? " x" : ""}`, style: { "font-style": "normal" } }, ADV[t] || t));
        return h("span", { [c]: k, class: k in r.n ? "ed" : ro ? "ro" : "", title: t.length > 18 ? t : null }, t);
      }))));
  }
  sizing() {
    const cols = this.u.cols, tpl = cols.map((k) => `${this.width(k)}px`).join(" "), W = `${cols.reduce((a, k) => a + this.width(k), 0)}px`;
    this.grid.querySelectorAll(".gh,.gr").forEach((e) => { e.style.gridTemplateColumns = tpl; e.style.width = W; });
    this.space.style.width = W;
  }

  // ---------------------------------------------------------------- choosing rows
  press(e) {
    const g = e.target.closest(".gr");
    if (!g || e.target.matches("input") || e.button) return;
    this.choose(g.dataset.id, e.ctrlKey || e.metaKey, e.shiftKey);
  }
  choose(id, add, range) {
    if (range && this.anchor) {
      const i = this.shown.findIndex((r) => r.id === this.anchor), j = this.shown.findIndex((r) => r.id === id);
      if (!add) this.sel.clear();
      this.shown.slice(Math.min(i, j), Math.max(i, j) + 1).forEach((r) => this.sel.add(r.id));
    } else if (add) { this.sel.has(id) ? this.sel.delete(id) : this.sel.add(id); this.anchor = id; } else { this.sel = new Set([id]); this.anchor = id; }
    this.cur = id;
    // let a half-typed field finish before the panel changes
    this.panels.contains(document.activeElement) && document.activeElement.blur();
    this.grid.focus({ preventScroll: true });
    this.changed();
  }
  step(d, range) {
    const i = this.shown.findIndex((r) => r.id === this.cur), n = this.shown[clamp(i + d, 0, this.shown.length - 1)];
    if (!n) return;
    if (range && !this.anchor) this.anchor = this.cur;
    this.choose(n.id, false, range);
    this.reveal(n.id);
  }
  reveal(id) {
    const y = this.shown.findIndex((r) => r.id === id) * ROW, g = this.grid;
    if (y < g.scrollTop) g.scrollTop = y; else if (y + ROW * 2 + 8 > g.scrollTop + g.clientHeight) g.scrollTop = y + ROW * 2 + 8 - g.clientHeight;
    this.paint(true);
  }
  cell(id, k) {
    if (k === "cover") return attempt(() => this.addCover())();
    if (!k || (k in INFO && k !== "stem")) return;
    const r = this.rows.find((x) => x.id === id), at = this.lines.querySelector(`[data-id="${id}"]>[data-k="${k}"]`);
    if (!r || !at) return;
    if (k === "lyrics" || k === "comment") return this.panels.querySelector(`[data-f="${k}"]`)?.focus();
    let done = false;
    const put = (go) => {
      if (done) return;
      done = true;
      if (i.value !== this.get(r, k)) this.edit([r], () => { r.n[k] = i.value; }); else this.paint(true);
      this.grid.focus({ preventScroll: true });
      if (go) { this.step(go); this.cell(this.cur, k); }
    };
    const i = k === "advisory" ? select(this.get(r, k), ADVISORY, () => put()) : h("input", { type: "text", value: this.get(r, k) });
    i.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") put(this.cur === this.shown.at(-1)?.id ? 0 : 1); if (e.key === "Escape") { done = true; this.paint(true); this.grid.focus(); } if (e.key === "Tab") { e.preventDefault(); const c = this.u.cols.filter((x) => x === "stem" || !(x in INFO)), n = c[c.indexOf(k) + (e.shiftKey ? -1 : 1)]; put(); if (n) this.cell(r.id, n); } });
    i.addEventListener("blur", () => put());
    at.replaceWith(i); i.dataset.k = k; i.focus(); i.select?.();
    this.lastK = k;
  }

  // ---------------------------------------------------------------- side panel
  side() {
    const p = this.picked(), key = p.map((r) => r.id).join() + "|" + p.length;
    const vals = (k) => { const s = new Set(); for (const r of p) { s.add(this.get(r, k)); } return [...s]; };
    const fresh = key !== this.sideKey;
    if (!fresh && this.binds) { this.binds.forEach((b) => b()); this.cover(p); this.others(p); return; }
    this.sideKey = key; this.binds = [];
    const open = [...this.panels.querySelectorAll("details")].map((d) => d.open), top = this.panels.scrollTop;
    if (!p.length) { this.binds = null; this.panels.replaceChildren(h("p", { class: "dim", style: { padding: "20px" } }, "Select songs to see and edit their tags. Hold Ctrl or Shift to pick several.")); return; }
    const mk = (k, tag = "input") => {
      const i = h(tag, tag === "input" ? { type: "text", "data-f": k } : { rows: k === "lyrics" ? 5 : 2, "data-f": k });
      const offer = tag === "input" && ["artist", "album", "albumartist", "genre", "composer", "date", "publisher"].includes(k);
      if (offer) suggest(i, () => { const s = new Set(this.rows.map((r) => this.get(r, k)).filter(Boolean)); if (k === "genre") GENRES.forEach((x) => s.add(x)); return [...s].sort(); });
      let touched = false;
      i.addEventListener("input", () => { touched = true; });
      i.addEventListener("change", () => { if (touched) { touched = false; this.setAll(k, i.value); } });
      if (tag === "input") i.addEventListener("keydown", (e) => { if (e.key === "Enter") i.blur(); });
      const clr = iconBtn(`Empty ${name(k)}`, "x", (e) => { e.preventDefault(); touched = false; i.value = ""; this.setAll(k, ""); }, "ghost clr", { tabIndex: -1 });
      const w = h("label", { class: "field tf" }, h("span", {}, name(k)), i, clr);
      this.binds.push(() => {
        const v = vals(k), many = v.length > 1;
        if (document.activeElement !== i || !touched) i.value = many ? "" : v[0];
        i.placeholder = many ? (["track", "disc", "date"].includes(k) ? "Mixed" : `${v.length} different values, kept`) : k === "track" || k === "disc" ? "1/12" : "";
        clr.hidden = !many && !v[0];
        w.classList.toggle("ed", p.some((r) => k in r.n));
      });
      return w;
    };
    const pickOne = (k, opts, label) => {
      const s = select("", [...opts], (v) => { if (v !== "*") this.setAll(k, v); }), w = h("label", { class: "field tf" }, h("span", {}, label), s);
      this.binds.push(() => { const v = vals(k); s.querySelector('[value="*"]')?.remove(); if (v.length > 1) s.prepend(h("option", { value: "*" }, "Different, kept")); s.value = v.length > 1 ? "*" : v[0]; w.classList.toggle("ed", p.some((r) => k in r.n)); });
      return w;
    };
    this.cov = h("div", { class: "coverbox" });
    this.oth = h("div", { style: { display: "grid", gap: "9px" } });
    const one = p.length === 1 ? p[0] : null, len = p.reduce((a, r) => a + r.length, 0);
    const pn = [
      panel(one ? "Tags" : `Tags for ${p.length} songs`, open[0] ?? true, this.cov, mk("title"), mk("artist"), mk("album"), mk("albumartist"), h("div", { class: "three" }, mk("date"), mk("track"), mk("disc")), h("div", { class: "two" }, mk("genre"), pickOne("advisory", ADVISORY, "iTunes advisory")), mk("composer"), mk("comment", "textarea")),
      panel("More", open[1] ?? false, h("div", { class: "two" }, mk("bpm"), mk("initialkey"), mk("grouping"), pickOne("compilation", [["", "No"], ["1", "Yes"]], "Compilation"), mk("isrc"), mk("publisher")), mk("copyright"), mk("lyrics", "textarea")),
      panel("Sort order", open[2] ?? false, mk("titlesort"), mk("artistsort"), mk("albumsort"), mk("albumartistsort")),
      panel("Every other tag", open[3] ?? false, this.oth, btn("Add a tag", "plus", () => this.addField())),
      panel("File", open[4] ?? false, one && mk("stem"), h("div", { class: "small dim", style: { "user-select": "text", "overflow-wrap": "anywhere" } }, one ? [`${one.ext.toUpperCase()}, ${one.codec}, ${one.bitrate} kbps, ${one.rate / 1000} kHz, ${clock(one.length, 0)}, ${bytes(one.size)}, ${one.tagtype} tags`, h("br"), place(one)] : `${p.length} songs, ${clock(len, 0)}, ${bytes(p.reduce((a, r) => a + r.size, 0))}`),
        h("div", { class: "row wrap" }, one && btn("Play", "play", attempt(() => this.play(one))), one && btn("Edit the sound", "audio-lines", attempt(async () => { if (this.dirty().includes(one)) throw new Error("Save this song's tags first, so the edited version gets them"); const f = await api("tagplay", { id: one.id }); go("audio"); await S.pages.audio.load(f); })), p.length < 3 && btn(p.length === 2 ? "Compare in Spectrum" : "Spectrum", "chart-spline", attempt(async () => { const f = []; for (const r of p) f.push(await api("tagplay", { id: r.id })); go("spectrum"); await S.pages.spectrum.accept(f); })), btn("Details", "scan-search", attempt(async () => { const f = []; for (const r of p.slice(0, 20)) f.push(await api("tagplay", { id: r.id })); go("details"); await S.pages.details.accept(f); })), btn("Convert", "arrow-left-right", attempt(async () => { const f = []; for (const r of p) f.push(await api("tagplay", { id: r.id })); go("convert"); await S.pages.convert.accept(f); })))),
    ];
    this.binds.forEach((b) => b());
    this.panels.replaceChildren(...pn);
    this.panels.scrollTop = top;
    if (one) pn[4].querySelector(".tf>span").textContent = "File name";
    this.cover(p); this.others(p);
  }
  cover(p) {
    const k = (r) => (r.nc === "none" ? "" : r.nc ? "n" + r.nc : r.cover && !r.clear ? r.cover.key : ""), ks = [...new Set(p.map(k))], r = p[0], has = ks.length === 1 && ks[0], fs = [...new Set(p.map((r) => this.film(r)))], film = fs.length === 1 && fs[0];
    const sig = ks.join() + p.length + fs.join();
    setLight("tags", has ? (r.nc ? url(`/thumb/${r.nc}`) : url(`/cover/${r.id}`) + `&v=${r.cover.key}`) : null);
    if (this.cov.dataset.s === sig) return;
    this.cov.dataset.s = sig;
    const c = r.nc ? null : r.cover;
    const pic = has && (r.nc ? url(`/thumb/${r.nc}`) : url(`/cover/${r.id}`) + `&v=${r.cover.key}`);
    this.cov.replaceChildren(film ? loopOf(r.nm ? url(`/media/${r.nm}`) : url(`/tagmoving/${r.id}`) + `&v=${film}`, pic || "") : has ? h("img", { src: pic, alt: "Cover" }) : h("div", { class: "no" }, ks.length > 1 ? "Different covers" : icon("music")),
      h("div", { style: { display: "grid", gap: "6px", "justify-items": "start" } }, h("div", { class: "row wrap" }, btn(has || ks.length > 1 ? "Change" : "Add cover", null, attempt(() => this.addCover())), btn("Find online", "search", () => this.online()), btn("Moving cover", "film", () => this.moving()), (has || ks.length > 1) && btn("Remove", null, () => this.setCover("none"), "ghost"), (has || ks.length > 1) && !r.nc && btn("Save picture", null, attempt(async () => { const x = await api("tagcoverout", { ids: p.map((q) => q.id) }); toast(`Saved ${x.count} ${x.count === 1 ? "cover" : "covers"} to your output folder`); }), "ghost")),
        h("span", { class: "dim small" }, has && c ? `${c.w} × ${c.h}, ${bytes(c.size)}` : "You can drop or paste a picture or a GIF")));
  }
  async addCover() { const [f] = await pick(["image"], "Choose a cover picture"); if (f) this.usePicture(f); }
  others(p) {
    const known = new Set(["title", "artist", "album", "albumartist", "date", "track", "disc", "genre", "advisory", "composer", "comment", "bpm", "initialkey", "grouping", "compilation", "isrc", "publisher", "copyright", "lyrics", "titlesort", "artistsort", "albumsort", "albumartistsort", "stem"]);
    const ks = [...new Set(p.flatMap((r) => [...Object.keys(r.clear ? {} : r.f), ...Object.keys(r.n).filter((k) => r.n[k])]))].filter((k) => !known.has(k)).sort();
    if (this.oth.contains(document.activeElement) && document.activeElement.matches("input")) return;
    this.oth.replaceChildren(...(ks.length ? ks.map((k) => {
      const v = [...new Set(p.map((r) => this.get(r, k)))], i = h("input", { type: "text", value: v.length > 1 ? "" : v[0], placeholder: v.length > 1 ? "Different values, kept" : "", "aria-label": name(k), onchange: () => this.setAll(k, i.value) });
      return h("label", { class: "field tf" + (p.some((r) => k in r.n) ? " ed" : "") }, h("span", {}, name(k)), h("div", { class: "row" }, i, iconBtn(`Remove ${name(k)}`, "trash-2", (e) => { e.preventDefault(); this.setAll(k, ""); })));
    }) : [h("p", { class: "dim small" }, "Nothing else is stored in these files.")]));
  }
  addField() {
    const n = h("input", { type: "text", placeholder: "Such as MOOD or CATALOGNUMBER" }), v = h("input", { type: "text" });
    suggest(n, () => Object.values(LABEL));
    const d = modal("Add a tag", field("Name", n), field("Value", v), btn("Add", null, attempt(async () => {
      const raw = n.value.trim(), k = Object.entries(LABEL).find(([, l]) => l.toLowerCase() === raw.toLowerCase())?.[0] || ({ itunesadvisory: "advisory", year: "date" }[raw.toLowerCase()] ?? raw.toLowerCase());
      if (!k || /[=\x00-\x1f]/.test(k) || k === "stem") throw new Error("Type a name for the tag");
      if (!v.value) throw new Error("Type a value for the tag");
      this.setAll(k, v.value); d.close();
    }), "main"));
  }
  async play(r) {
    if (this.audio && !this.audio.paused) { this.audio.pause(); if (this.playing === r.id) return; }
    const f = await api("tagplay", { id: r.id });
    this.audio ||= new Audio();
    this.audio.src = url(`/media/${f.id}`); this.playing = r.id;
    S.hush.forEach((f) => f());
    await this.audio.play().catch(() => { throw new Error("This file couldn't be played"); });
  }

  // ---------------------------------------------------------------- saving
  foot() {
    const n = this.dirty().length, s = this.picked().length;
    this.title.textContent = `${this.shown.length}${this.q ? ` of ${this.rows.length}` : ""} ${this.rows.length === 1 ? "song" : "songs"}` + (s && s < this.shown.length ? `, ${s} selected` : "");
    this.undoB.disabled = !this.hist.length;
    this.backB.hidden = !this.batch;
    this.saveB = btn(n ? `Save ${n} ${n === 1 ? "song" : "songs"}` : "Nothing to save", null, attempt(() => this.save()), "main wide", { disabled: !n || this.saving, title: "Ctrl+S" });
    this.foot$.replaceChildren(check("Keep the modified date", this.u.keepTime, (v) => { this.u.keepTime = v; this.remember(); }), n ? h("div", { class: "sum" }, h("span", {}, `${n} edited, not saved yet`), h("button", { class: "link", type: "button", onclick: () => this.edit(this.dirty(), (r) => { r.n = {}; r.nc = null; r.nm = null; r.clear = false; r.max = 0; }) }, "Discard edits")) : "", this.saveB);
  }
  async save() {
    document.activeElement?.blur?.();
    const d = this.dirty();
    if (!d.length || this.saving) return;
    this.saving = true;
    const batch = String(Date.now()) + Math.random(), byId = new Map(d.map((r) => [r.id, r]));
    let bad = 0, first = "";
    const fail = (r, e) => { r.err = e; bad++; first ||= `${r.stem}: ${e}`; };
    try {
      const w = d.filter((r) => r.nc || r.nm || r.clear || r.max || Object.keys(r.n).some((k) => k !== "stem") || r.copy);
      for (let i = 0; i < w.length; i += 20) {
        this.saveB.textContent = `Saving ${Math.min(i + 20, w.length)} of ${w.length}`; this.saveB.disabled = true;
        const part = w.slice(i, i + 20);
        const got = await api("tagsave", { batch, keepTime: this.u.keepTime, rows: part.map((r) => { const { stem, ...set } = r.n; return { id: r.id, set, cover: r.nc, moving: r.nm, coverMax: r.max, clear: r.clear }; }) });
        this.batch = batch;
        for (const x of got.rows) { const r = byId.get(x.id); if (x.error) fail(r, x.error); else { const stem = r.n.stem; Object.assign(r, x, { n: {}, nc: null, nm: null, clear: false, max: 0, err: null }); if (stem !== undefined && stem !== r.stem) r.n.stem = stem; } }
      }
      const ren = d.filter((r) => "stem" in r.n && !r.err);
      if (ren.length) {
        const got = await api("tagrename", { batch, rows: ren.map((r) => ({ id: r.id, stem: r.n.stem })) });
        this.batch = batch;
        for (const x of got.rows) { const r = byId.get(x.id), p = x.problem, want = r.n.stem; Object.assign(r, x, { n: { ...r.n } }); if (p) { r.n.stem = want; fail(r, p); } else { delete r.n.stem; r.err = null; } }
      }
      this.hist = [];
      const ok = d.length - bad;
      if (ok) toast(`Saved ${ok} ${ok === 1 ? "song" : "songs"}`, false, { label: "Undo", run: attempt(() => this.unsave()) });
      if (bad) toast(bad === 1 ? first : `${bad} songs weren't saved. ${first}`, true);
    } finally { this.saving = false; this.sideKey = null; this.refresh(); }
  }
  async unsave() {
    if (!this.batch) return;
    const b = this.batch; this.batch = null;
    const got = await api("tagundo", { batch: b }), byId = new Map(this.rows.map((r) => [r.id, r]));
    for (const x of got.rows) { const r = byId.get(x.id); if (r) Object.assign(r, x, { n: {}, nc: null, nm: null, clear: false, max: 0, err: null }); }
    this.sideKey = null; this.hist = []; this.refresh();
    toast(got.bad ? `${got.bad} files couldn't be put back` : "The last save was undone", !!got.bad);
  }

  // ---------------------------------------------------------------- operations: each is plain data, so it can be saved as an action
  apply(op, rows = this.picked()) {
    const L = (r) => this.look(r), each = (ks, r, fn) => { for (const k of ks[0] === "*" ? Object.keys({ ...r.f, ...r.n }).filter((x) => x !== "stem") : ks) { const v = this.get(r, k); if (v) r.n[k] = fn(v); } };
    const F = {
      name2tag: () => { const m = matcher(op.pat); return (r) => { const x = m(`${r.dir}\\${this.get(r, "stem")}`); if (x) for (const k in x) r.n[k === "year" ? "date" : k] = op.under ? x[k].replace(/_/g, " ") : x[k]; }; },
      tag2name: () => (r) => { const v = format(op.pat, L(r)).replace(/[<>:"/\\|?*\x00-\x1f]/g, (c) => ({ ":": " -", '"': "'", "/": "-", "\\": "-" }[c] ?? "")).replace(/\s+/g, " ").trim(); if (v) r.n.stem = v; },
      fill: () => (r) => { r.n[op.k] = format(op.pat, L(r)); },
      case: () => (r) => each(op.ks, r, (v) => recase(v, op.how)),
      replace: () => { let re; try { re = new RegExp(op.regex ? op.find : op.find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), op.exact ? "gu" : "giu"); } catch { throw new Error("That search pattern isn't valid"); } return (r) => each(op.ks, r, (v) => v.replace(re, op.regex ? op.to : () => op.to)); },
      number: () => {
        const key = (r) => (op.per === "folder" ? r.dir : op.per === "album" ? this.get(r, "album") : ""), tot = {}, at = {};
        rows.forEach((r) => { tot[key(r)] = (tot[key(r)] || 0) + 1; });
        return (r) => { const k = key(r); at[k] = (at[k] ?? op.from - 1) + 1; const p = (n) => String(n).padStart(op.pad ? 2 : 1, "0"); r.n.track = p(at[k]) + (op.total ? `/${p(tot[k] + op.from - 1)}` : ""); };
      },
      trim: () => (r) => each(["*"], r, (v) => v.split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).join("\n").trim()),
      under: () => (r) => each(["title", "artist", "album", "albumartist"], r, (v) => v.replace(/_/g, " ")),
      feat: () => (r) => { const m = /^(.*?)[\s(,]+(?:feat\.?|ft\.?|featuring)\s+(.+?)\)?$/i.exec(this.get(r, "artist")); if (m) { r.n.artist = m[1].trim(); if (!/feat\.|ft\./i.test(this.get(r, "title"))) r.n.title = `${this.get(r, "title")} (feat. ${m[2].trim()})`; } },
      swap: () => (r) => { const a = this.get(r, "artist"); r.n.artist = this.get(r, "title"); r.n.title = a; },
      aa: () => (r) => { if (!this.get(r, "albumartist")) r.n.albumartist = this.get(r, "artist").split(SEP)[0]; },
      set: () => (r) => { r.n[op.k] = op.v; },
      drop: () => (r) => { for (const k of op.ks) r.n[k] = ""; },
      shrink: () => (r) => { if (r.nc && r.nc !== "none") r.max = op.max; else if (r.cover && !r.nc && Math.max(r.cover.w, r.cover.h) > op.max) r.max = op.max; },
      nocover: () => (r) => { r.nc = "none"; r.nm = r.moving ? "none" : null; },
      wipe: () => (r) => { r.n = "stem" in r.n ? { stem: r.n.stem } : {}; r.nc = null; r.nm = null; r.clear = true; },
    };
    return F[op.op]();
  }
  run(op) {
    const rows = this.picked(), n = this.edit(rows, this.apply(op, rows));
    toast(n ? `Edited ${n} ${n === 1 ? "song" : "songs"}. Save to keep it` : "Nothing needed changing");
  }
  // try an operation on throwaway copies and describe the result
  preview(op, show) {
    const src = this.picked(), few = src.slice(0, op.op === "number" ? src.length : 40).map((r) => ({ ...r, n: { ...r.n } })), box = h("div", { class: "pv" });
    try {
      const fn = this.apply(op, few);
      few.forEach(fn);
      few.slice(0, 40).forEach((r, i) => {
        const o = src[i], ks = Object.keys(r.n).filter((k) => r.n[k] !== this.get(o, k));
        box.append(h("div", {}, h("span", { title: this.get(o, "stem") }, show ? show(o) : this.get(o, "stem")), ks.length ? h("b", {}, ks.map((k) => (op.op === "tag2name" || (ks.length === 1 && op.op !== "name2tag") ? r.n[k] || "(empty)" : `${name(k)}: ${r.n[k]}`)).join(", ")) : h("span", { class: "dim" }, "No change")));
      });
    } catch (e) { box.append(h("p", { class: "bad", style: { padding: "8px 0" } }, e.message)); }
    return box;
  }
  tool(title, op, build, show) {
    const pv = h("div"), up = () => pv.replaceChildren(this.preview(op, show)), nm = h("input", { type: "text", placeholder: "Name of the action" });
    suggest(nm, () => this.u.actions.map((a) => a.name));
    const body = build(up);
    const save = h("details", {}, h("summary", { class: "dim small", style: { cursor: "pointer" } }, "Save this as an action to use again"), h("div", { class: "row", style: { "padding-top": "8px" } }, nm, btn("Save action", null, attempt(async () => {
      const t = nm.value.trim();
      if (!t) throw new Error("Give the action a name");
      const a = this.u.actions.find((x) => x.name === t);
      a ? a.steps.push(structuredClone(op)) : this.u.actions.push({ name: t, steps: [structuredClone(op)] });
      this.remember(); toast(a ? `Added a step to ${t}` : `Saved the action ${t}`);
    }))), h("p", { class: "dim small", style: { "padding-top": "6px" } }, "Use the name of an existing action to add this as its next step."));
    const n = this.picked().length;
    const d = modal(title, body, pv, save, btn(`Apply to ${n} ${n === 1 ? "song" : "songs"}`, null, attempt(async () => { this.run(op); d.close(); }), "main"));
    d.classList.add("big");
    up();
    return d;
  }
  patternBox(op, up, chips, presets, id) {
    const i = h("input", { type: "text", value: op.pat, spellcheck: false, "aria-label": "Pattern", oninput: () => { op.pat = i.value; this.u[id] = op.pat; this.remember(); up(); } });
    const add = (t) => { i.setRangeText(t, i.selectionStart, i.selectionEnd, "end"); i.focus(); i.oninput?.(); i.dispatchEvent(new Event("input")); };
    return [field("Pattern", i), h("div", { class: "chips" }, chips.map((c) => btn(c, null, () => add(`%${c}%`)))), field("Ready-made patterns", select("", [["", "Choose one"], ...presets.map((p) => [p, p])], (v) => { if (v) { i.value = v; i.dispatchEvent(new Event("input")); } }))];
  }
  fromName() {
    const op = { op: "name2tag", pat: this.u.p1 || "%artist% - %title%", under: true };
    this.tool("Fill tags from file names", op, (up) => [...this.patternBox(op, up, ["artist", "title", "album", "track", "disc", "year", "genre", "dummy"], ["%artist% - %title%", "%track% - %title%", "%track%. %title%", "%track% %artist% - %title%", "%artist% - %album% - %track% - %title%", "%artist%\\%album%\\%track% %title%", "%album%\\%track% - %title%"], "p1"), h("p", { class: "dim small" }, "Use \\ to read folder names, and %dummy% to skip a part."), check("Turn _ into spaces", op.under, (v) => { op.under = v; up(); })]);
  }
  toName() {
    const op = { op: "tag2name", pat: this.u.p2 || "%artist% - %title%" };
    this.tool("Rename files from tags", op, (up) => [...this.patternBox(op, up, ["artist", "title", "album", "albumartist", "track", "disc", "year", "genre", "_filename"], ["%artist% - %title%", "$num(%track%,2) %title%", "$num(%track%,2) %artist% - %title%", "[%disc%-]$num(%track%,2) %title%", "%albumartist% - %album% - $num(%track%,2) - %title%", "%artist% - %title%[ (%year%)]", "%title%$if($eql(%advisory%,1), '[Explicit]',)"], "p2"), h("p", { class: "dim small" }, `Text in [ ] disappears when its tag is empty. Functions: ${FUNCTIONS.map((x) => "$" + x).join(", ")}.`)]);
  }
  fill() {
    const op = { op: "fill", k: "albumartist", pat: "%artist%" };
    this.tool("Build a tag from others", op, (up) => [field("Tag to fill", select(op.k, Object.keys(LABEL).filter((k) => k !== "encodersettings").map((k) => [k, name(k)]), (v) => { op.k = v; up(); })), ...this.patternBox(op, up, ["artist", "title", "album", "albumartist", "track", "year", "genre", "_filename", "_folder"], ["%artist%", "%title%", "%_filename%", "%_folder%", "%title%[ (feat. %remixer%)]"], "p3")], (o) => this.get(o, op.k) || "(empty)");
    op.pat = op.pat || "%artist%";
  }
  fieldPick(op, up, extra = []) { return field("In", select(op.ks[0], [["*", "All tags"], ["stem", "File name"], ...["title", "artist", "album", "albumartist", "genre", "composer", "comment"].map((k) => [k, name(k)]), ...extra], (v) => { op.ks = [v]; up(); })); }
  casing() {
    const op = { op: "case", ks: ["title"], how: "title" };
    this.tool("Change capitals", op, (up) => [h("div", { class: "two" }, this.fieldPick(op, up), field("Style", select(op.how, [["title", "Title Case for Songs"], ["words", "Every Word Capital"], ["sentence", "Sentence case"], ["upper", "UPPER CASE"], ["lower", "lower case"]], (v) => { op.how = v; up(); })))], (o) => (op.ks[0] === "*" ? this.get(o, "stem") : this.get(o, op.ks[0]) || "(empty)"));
  }
  replacing() {
    const op = { op: "replace", ks: ["title"], find: "", to: "", regex: false, exact: false };
    this.tool("Find and replace", op, (up) => [this.fieldPick(op, up), h("div", { class: "two" }, field("Find", h("input", { type: "text", oninput: (e) => { op.find = e.target.value; up(); } })), field("Replace with", h("input", { type: "text", oninput: (e) => { op.to = e.target.value; up(); } }))), check("Match capitals", false, (v) => { op.exact = v; up(); }), check("Use a regular expression", false, (v) => { op.regex = v; up(); }, "Refer to groups with $1, $2")], (o) => (op.ks[0] === "*" ? this.get(o, "stem") : this.get(o, op.ks[0]) || "(empty)"));
  }
  number() {
    const op = { op: "number", from: 1, pad: false, total: true, per: "" };
    this.tool("Number tracks in the order shown", op, (up) => [h("div", { class: "two" }, field("Start at", h("input", { type: "number", min: 0, value: 1, oninput: (e) => { op.from = clamp(Math.round(+e.target.value) || 0, 0, 9999); up(); } })), field("Start again for each", select("", [["", "Never"], ["folder", "Folder"], ["album", "Album"]], (v) => { op.per = v; up(); }))), check("Include the total, like 3/12", true, (v) => { op.total = v; up(); }), check("Leading zeros, like 03", false, (v) => { op.pad = v; up(); }, "M4A files store plain numbers either way")]);
  }
  cleaning() {
    const n = this.picked().length, d = modal("Clean up", h("p", { class: "dim" }, `For the ${n} selected ${n === 1 ? "song" : "songs"}. Nothing is written until you save.`), ...[
      ["Remove extra spaces", "Trims the ends and double spaces in every tag", { op: "trim" }], ["Turn _ into spaces", "In title, artist and album", { op: "under" }], ["Move featured artists to the title", "“A feat. B” becomes artist A, title “Song (feat. B)”", { op: "feat" }],
      ["Fill empty album artists", "Copies the artist when album artist is missing", { op: "aa" }], ["Swap title and artist", "For files tagged the wrong way round", { op: "swap" }], ["Shrink covers over 1000 px", "Makes files smaller and helps older players", { op: "shrink", max: 1000 }],
      ["Remove comments and lyrics", "", { op: "drop", ks: ["comment", "lyrics"] }], ["Remove covers", "", { op: "nocover" }], ["Remove every tag", "Leaves only the sound and the file name", { op: "wipe" }]].map(([t, s, op]) => h("div", { class: "row" }, h("div", { style: { flex: 1 } }, h("div", { style: { "font-weight": 560 } }, t), s && h("div", { class: "dim small" }, s)), btn("Apply", null, attempt(async () => this.run(op))))));
  }
  actions() {
    const word = (o) => ({ name2tag: `Fill tags from names: ${o.pat}`, tag2name: `Rename files: ${o.pat}`, fill: `Fill ${name(o.k || "")}: ${o.pat}`, case: `Change capitals in ${o.ks?.[0] === "*" ? "all tags" : name(o.ks?.[0] || "")}`, replace: `Replace “${o.find}” with “${o.to}”`, number: "Number tracks", set: `Set ${name(o.k || "")} to ${o.k === "advisory" ? ADV[o.v] || "not set" : o.v || "empty"}` }[o.op] || o.op);
    const box = h("div", { style: { display: "grid", gap: "12px" } });
    const k = select("advisory", Object.keys(LABEL).filter((x) => x !== "encodersettings").map((x) => [x, name(x)]), () => {}), v = h("input", { type: "text", placeholder: "Value (advisory: 1 explicit, 2 clean, 0 none)" }), nm = h("input", { type: "text", placeholder: "Action name" });
    const draw = () => box.replaceChildren(...(this.u.actions.length ? this.u.actions.map((a, i) => h("div", { class: "row", style: { "align-items": "start" } }, h("div", { style: { flex: 1, "min-width": 0 } }, h("div", { style: { "font-weight": 600 } }, a.name), a.steps.map((s, q) => h("div", { class: "dim small" }, `${q + 1}. ${word(s)}`))),
      btn("Run", "play", attempt(async () => { const rows = this.picked(); if (!rows.length) throw new Error("Select some songs first"); const made = []; const c = this.edit(rows, (r, x) => a.steps.forEach((s, q) => (made[q] ||= this.apply(s, rows))(r, x))); toast(c ? `Edited ${c} ${c === 1 ? "song" : "songs"}. Save to keep it` : "Nothing needed changing"); d.close(); })), iconBtn(`Delete ${a.name}`, "trash-2", () => { this.u.actions.splice(i, 1); this.remember(); draw(); }))) : [h("p", { class: "dim" }, "No actions yet. Open a tool such as Case or Tags to name, set it up, and choose “Save this as an action”.")]));
    const d = modal("Actions", box, h("details", {}, h("summary", { style: { cursor: "pointer" } }, "New action that sets a tag"), h("div", { style: { display: "grid", gap: "9px", "padding-top": "10px" } }, nm, h("div", { class: "two" }, k, v), btn("Save action", null, attempt(async () => { const t = nm.value.trim(); if (!t) throw new Error("Give the action a name"); if (k.value === "advisory" && !["", "0", "1", "2"].includes(v.value.trim())) throw new Error("The advisory has to be 0, 1 or 2"); const s = { op: "set", k: k.value, v: v.value.trim() }, a = this.u.actions.find((x) => x.name === t); a ? a.steps.push(s) : this.u.actions.push({ name: t, steps: [s] }); this.remember(); draw(); })))));
    draw();
  }
  columns() {
    const extra = [...new Set(this.rows.flatMap((r) => Object.keys(r.f)))].filter((k) => !(k in LABEL)), all = ["cover", "stem", ...Object.keys(LABEL), ...extra, ...Object.keys(INFO).filter((k) => !["cover", "stem"].includes(k))];
    const box = h("div", { style: { display: "grid", gap: "2px" } });
    const draw = () => box.replaceChildren(...[...this.u.cols, ...all.filter((k) => !this.u.cols.includes(k))].map((k) => {
      const i = this.u.cols.indexOf(k), on = i >= 0, mv = (d) => { const c = this.u.cols; [c[i], c[i + d]] = [c[i + d], c[i]]; upd(); };
      const c = check(INFO[k] || name(k), on, (v) => { if (!v && this.u.cols.length === 1) return draw(); v ? this.u.cols.push(k) : this.u.cols.splice(i, 1); upd(); });
      c.style.flex = 1;
      return h("div", { class: "row", style: { height: "34px" } }, on && iconBtn("Move left", "chevron-up", () => mv(-1), "ghost", { disabled: !i }), on && iconBtn("Move right", "chevron-down", () => mv(1), "ghost", { disabled: i === this.u.cols.length - 1 }), c);
    }));
    const upd = () => { this.u.cols = [...this.u.cols]; this.remember(); this.head = null; this.paint(true); draw(); };
    modal("Columns", box, btn("Back to the usual columns", null, () => { this.u.cols = [...DEFAULT]; this.u.widths = {}; upd(); }));
    draw();
  }
  lists() {
    const rows = () => (this.picked().length > 1 ? this.picked() : this.shown), said = (r) => toast(`Saved ${r.name} to your output folder`, false, { label: "Open folder", run: attempt(() => api("reveal")) });
    const d = modal("Save a list", h("p", { class: "dim" }, `Covers ${rows().length} songs, in the order shown.`), h("div", { class: "two" },
      btn("Spreadsheet (CSV)", "table-properties", attempt(async () => { const c = this.u.cols.filter((k) => k !== "cover"); said(await api("taglist", { type: "csv", table: [c.map((k) => INFO[k] || name(k)), ...rows().map((r) => c.map((k) => (k === "advisory" ? ADV[this.get(r, k)] || "" : this.text(r, k))))] })); d.close(); })),
      btn("Playlist (M3U8)", "music", attempt(async () => { if (rows().some((r) => r.copy)) throw new Error("Save the dragged-in songs first, so the playlist can point to them"); said(await api("taglist", { type: "m3u", rows: rows().map((r) => ({ id: r.id, length: r.length, label: [this.get(r, "artist"), this.get(r, "title") || r.stem].filter(Boolean).join(" - ") })) })); d.close(); }))));
  }

  // ---------------------------------------------------------------- online
  online() {
    const p = this.picked();
    if (!p.length) return toast("Select some songs first", true);
    const a = p.find((r) => r.id === this.cur) || p[0], artist = this.get(a, "albumartist") || this.get(a, "artist");
    const after = (n, what) => toast(n ? `${what} ${n} ${n === 1 ? "song" : "songs"}` : "Nothing needed changing", false, n ? { label: "Save now", run: attempt(() => this.save()) } : undefined);
    openFinder({
      u: this.u, remember: () => this.remember(), kind: this.get(a, "album") || p.length > 1 ? "album" : "song",
      rows: p.map((r) => ({ label: this.get(r, "stem"), length: r.length, cover: r.nc ? r.nc !== "none" : !!r.cover && !r.clear, get: (k) => this.get(r, k) })),
      guess: (what) => (what === "album" ? [artist, this.get(a, "album")] : [this.get(a, "artist"), this.get(a, "title") || (artist ? "" : tidyName(this.get(a, "stem")))]).filter(Boolean).join(" ") || tidyName(this.get(a, "stem")),
      onCover: (id) => after(this.edit(p, (r) => { r.nc = id; r.max = 0; }), "Put the cover on"),
      onTags: (made, id) => after(this.edit(p, (r, i) => { Object.assign(r.n, made[i]); if (id) { r.nc = id; r.max = 0; } }), "Filled in"),
    });
  }

  // ---------------------------------------------------------------- keys
  key(e) {
    if (!this.rows.length) return false;
    const c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (c && k === "s") { this.save().catch((x) => toast(x.message, true)); return true; }
    if (c && k === "z") { this.undo(); return true; }
    if (c && k === "a") { this.sel = new Set(this.shown.map((r) => r.id)); this.changed(); return true; }
    if (c && k === "f") { this.q$.focus(); this.q$.select(); return true; }
    if (c && k === "c") { const r = this.rows.find((x) => x.id === this.cur); if (r) { this.clip = { t: Object.fromEntries(Object.keys({ ...r.f, ...r.n }).filter((x) => !["stem", "encodersettings"].includes(x)).map((x) => [x, this.get(r, x)])) }; toast("Copied this song's tags. Ctrl+V pastes them onto the selection"); } return true; }
    if (c && k === "v" && this.clip) { const n = this.edit(this.picked(), (r) => Object.assign(r.n, this.clip.t)); toast(`Pasted onto ${n} ${n === 1 ? "song" : "songs"}`); return true; }
    if (c) return false;
    switch (e.key) {
      case "ArrowDown": this.step(1, e.shiftKey); return true;
      case "ArrowUp": this.step(-1, e.shiftKey); return true;
      case "PageDown": this.step(12, e.shiftKey); return true;
      case "PageUp": this.step(-12, e.shiftKey); return true;
      case "Home": this.step(-1e6, e.shiftKey); return true;
      case "End": this.step(1e6, e.shiftKey); return true;
      case "p": case "P": presetMenu(this, name, LABEL); return true;
      case "F2": case "Enter": this.cell(this.cur, this.lastK || "title"); return true;
      case " ": { const r = this.rows.find((x) => x.id === this.cur); if (r) attempt(() => this.play(r))(); return true; }
      case "Delete": {
        const p = this.picked(), left = p.filter((r) => this.dirty().includes(r));
        if (left.length) { toast("Save or discard the edits before taking these off the list", true); return true; }
        this.rows = this.rows.filter((r) => !this.sel.has(r.id)); this.sel.clear(); this.cur = null; this.draw(); return true;
      }
    }
    return false;
  }
}
