// The Details page: everything a file says about itself.
import { S, api, attempt, btn, bytes, check, clock, describe, emptyState, field, go, h, icon, iconBtn, openTray, panel, pick, segmented, toast, url, KIND_ICON } from "./core.js";
import { opened, rowMenu, setLight } from "./motion.js";

// Where the file's own folder is written out: ours, and ExifTool's.
const isFolder = (g, k) => (g === "File" && k === "Folder") || (g === "ExifTool" && /(^|:)Directory$/.test(k));

export class Details {
  constructor() {
    this.items = []; this.cur = 0; this.vs = null; this.q = ""; this.only = false; this.shut = new Set();
    this.el = h("section", { class: "page", "data-tab": "details", "aria-label": "Details" });
    this.draw();
  }
  async choose() { await this.accept(await pick(["audio", "video", "image"], "Choose files to inspect")); }
  async load(f) { await this.accept([f]); }
  async accept(files) {
    if (!files.length) return;
    this.cur = this.items.length; this.vs = null;
    this.items.push(...files.map((f) => ({ f })));
    if (files.length === 2 && this.items.length === 2) { this.cur = 0; this.vs = 1; }
    this.draw();
    await Promise.all(files.map(async (f) => { const it = this.items.find((x) => x.f === f); try { const r = await api("details", { id: f.id }); it.g = r.groups; this.tool = r.exiftool; } catch (e) { it.g = [{ name: "Couldn't be read", rows: [["Reason", e.message]] }]; } this.table(); this.side(); }));
  }
  draw() {
    const add = attempt(() => this.choose());
    if (!this.items.length) {
      setLight("details", null);
      opened(this.el, false);
      this.el.replaceChildren(h("div", { class: "body", style: { "grid-row": "1/3", "padding-top": "20px" } }, emptyState({ title: "Read a file's hidden details", text: "Shows codecs, encoder settings, every tag, camera and location data, and how the file is built. Open two files to see what differs.", tone: "details", left: ["song", "video", "photo"], right: ["encoder", "camera", "location"], buttons: [btn("Choose files", "folder-open", add, "main")] })));
      return;
    }
    this.q$ = h("input", { type: "text", placeholder: "Search details", value: this.q, "aria-label": "Search details", style: { width: "220px" }, oninput: () => { this.q = this.q$.value; this.table(); } });
    this.tb = h("div", { class: "dt" });
    this.sd = h("div", { class: "panels" });
    this.title = h("div", { class: "t" });
    opened(this.el);
    this.el.replaceChildren(h("div", { class: "head" }, this.title, this.q$, btn("Add files", "plus", add), btn("Clear", "x", () => { const keep = [this.items, this.cur, this.vs]; this.items = []; this.vs = null; this.cur = 0; this.q = ""; this.draw(); toast("Cleared the files", false, { label: "Bring them back", run: () => { if (!this.items.length) { [this.items, this.cur, this.vs] = keep; this.draw(); } } }); }, "ghost", { title: "Close these files and go back to the start" })), h("div", { class: "body" }, this.tb), h("aside", { class: "side glass" }, this.sd));
    this.table(); this.side();
  }
  get hidden() { return !!S.settings.ui?.details?.hideFolder; }
  hide(on) {
    S.settings.ui = { ...S.settings.ui, details: { ...S.settings.ui?.details, hideFolder: on } };
    this.table();
    return api("settings", { ui: S.settings.ui });
  }
  /** A file's details as they may be shown, copied or saved. */
  groups(x) { const g = x.g || []; return this.hidden ? g.map((g) => ({ ...g, rows: g.rows.map(([k, v]) => [k, isFolder(g.name, k) ? "Hidden" : v]) })) : g; }
  get pair() { return [this.items[this.cur], this.vs != null ? this.items[this.vs] : null].filter(Boolean); }
  table() {
    if (!this.tb) return;
    const P = this.pair, two = P.length > 1, a = P[0];
    const pic = (x) => (x.f.kind !== "audio" || x.f.cover ? url(`/thumb/${x.f.id}`) : null);
    setLight("details", pic(a));
    this.title.replaceChildren(h("h1", { title: a.f.name }, two ? "Comparing two files" : a.f.name), h("div", { class: "dim small" }, two ? P.map((x) => x.f.name).join("  and  ") : describe(a.f)));
    if (P.some((x) => !x.g)) { this.tb.replaceChildren(h("p", { class: "dim", style: { padding: "16px" } }, "Reading")); return; }
    const q = this.q.trim().toLowerCase(), groups = new Map();
    P.forEach((x, i) => this.groups(x).forEach((g) => {
      const G = groups.get(g.name) || { ...g, map: new Map() };
      groups.set(g.name, G);
      const seen = {};
      g.rows.forEach(([k, v]) => { seen[k] = (seen[k] || 0) + 1; const id = `${k}\u0000${seen[k]}`; const r = G.map.get(id) || { k, v: ["", ""] }; r.v[i] = v; G.map.set(id, r); });
    }));
    const out = q || this.only ? [] : [h("div", { class: "heros" + (two ? " two" : "") }, P.map((x) => {
      const f = x.f, src = pic(x);
      const facts = [["Type", f.ext.toUpperCase()], f.w && ["Picture", `${f.w} × ${f.h}`], f.duration && ["Length", clock(f.duration, 0)], f.fps && f.kind === "video" && ["Frame rate", `${+f.fps.toFixed(2)} fps`], f.rate && ["Sample rate", `${f.rate / 1000} kHz`], f.kind === "audio" && f.abitrate && ["Bitrate", `${f.abitrate} kbps`], ["Size", bytes(f.size)]].filter(Boolean);
      return h("div", { class: "hero", style: { "--k": `var(--${f.kind})` } }, h("div", { class: "th" }, src ? h("img", { src, alt: "" }) : icon(KIND_ICON[f.kind])), h("div", { class: "hf" }, two && h("h3", { title: f.name }, f.name), h("dl", {}, facts.map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", {}, v))))));
    }))];
    for (const G of groups.values()) {
      const rows = [...G.map.values()].filter((r) => (!q || `${G.name} ${r.k} ${r.v.join(" ")}`.toLowerCase().includes(q)) && (!two || !this.only || r.v[0] !== r.v[1]));
      if (!rows.length) continue;
      const open = q ? true : this.shut.has(G.name) ? false : this.shut.has("+" + G.name) ? true : !G.closed;
      const cp = (t) => attempt(async () => { await navigator.clipboard.writeText(t); toast("Copied"); });
      const d = h("details", { open }, h("summary", {}, G.name, h("span", { class: "dim small" }, `${rows.length}`), icon("chevron-down")),
        G.cover && h("img", { src: url(`/cover/${a.f.id}`), alt: "Cover", class: "dcov" }),
        G.private && h("p", { class: "warn small" }, icon("triangle-alert"), "This photo records where it was taken. Use “Save a clean copy” before sharing it."),
        h("div", {}, rows.map((r) => h("div", { class: "dr" + (two ? " two" : "") + (two && r.v[0] !== r.v[1] ? " df" : "") }, h("span", { class: "k" }, r.k), ...(two ? r.v : [r.v[0]]).map((v) => h("span", { class: "v", title: "Click to copy", onclick: cp(v) }, v || h("i", { class: "dim" }, "Not present")))))));
      d.addEventListener("toggle", () => { if (this.q) return; this.shut.delete(G.name); this.shut.delete("+" + G.name); if (d.open === !!G.closed) this.shut.add(d.open ? "+" + G.name : G.name); });
      out.push(d);
    }
    this.tb.replaceChildren(...(out.some((d) => d.matches("details")) ? out : [h("p", { class: "dim", style: { padding: "16px" } }, two && this.only && !q ? "These files have no differences in their details." : "Nothing matches that search.")]));
  }
  side() {
    const a = this.items[this.cur];
    if (!a || !this.sd) return;
    const P = this.pair, all = () => P.map((x) => ({ file: x.f.name, details: Object.fromEntries(this.groups(x).map((g) => [g.name, g.rows])) }));
    const txt = () => P.map((x) => x.f.name + "\r\n" + this.groups(x).map((g) => `\r\n[${g.name}]\r\n` + g.rows.map(([k, v]) => `${k.padEnd(30)} ${v}`).join("\r\n")).join("\r\n")).join("\r\n\r\n\r\n");
    const save = (type, data) => attempt(async () => { const r = await api("savetext", { name: `${a.f.name.replace(/\.[^.]+$/, "")} details`, type, data: data() }); toast(`Saved ${r.name}`, false, { label: "Open folder", run: attempt(() => api("reveal")) }); });
    this.sd.replaceChildren(panel("Files", true, h("div", {}, this.items.map((it, i) => {
      const th = h("div", { class: "th", style: { color: `var(--${it.f.kind})` } }, icon(KIND_ICON[it.f.kind]));
      if (it.f.kind !== "audio" || it.f.cover) { const im = h("img", { alt: "", src: url(`/thumb/${it.f.id}`), onload: () => th.replaceChildren(im) }); }
      const on = i === this.cur || i === this.vs;
      const el = h("div", { class: "fi" + (on ? " on" : "") }, h("button", { type: "button", onclick: () => { this.cur = i; if (this.vs === i) this.vs = null; this.table(); this.side(); } }, th, h("span", {}, it.f.name)), i !== this.cur && iconBtn(this.vs === i ? "Stop comparing" : "Compare with the open file", "columns-2", () => { this.vs = this.vs === i ? null : i; this.table(); this.side(); }, this.vs === i ? "" : "ghost", { "aria-pressed": String(this.vs === i) }), iconBtn("Remove", "x", () => { this.items.splice(i, 1); this.vs = null; this.cur = Math.max(0, Math.min(this.cur - (i < this.cur ? 1 : 0), this.items.length - 1)); this.draw(); }));
      el.oncontextmenu = rowMenu(el);
      return el;
    })), this.vs != null && segmented(String(this.only), [["false", "Everything"], ["true", "Only differences"]], (v) => { this.only = v === "true"; this.table(); }, "Rows to show")),
    panel("Do something with it", true, btn("Save a clean copy", "eraser", attempt(async () => { await api("cleancopy", { id: a.f.id }); openTray(true); }), "", { title: "Copies the file without tags, camera details or location. Sound and picture are untouched where the format allows" }),
      btn("Fingerprints", "fingerprint", attempt(async (e) => { const b = e?.currentTarget; if (b) b.disabled = true; try { for (const x of P) if (!x.hash) { x.hash = await api("hashes", { id: x.f.id }); x.g.splice(1, 0, x.hash); } this.table(); toast("Added below File. Matching “Sound only” values mean identical audio, whatever the tags say"); } finally { if (b) b.disabled = false; } })),
      a.f.acodec && btn("Open in Spectrum", "chart-spline", attempt(async () => { go("spectrum"); this.vs != null && P[1].f.acodec ? await S.pages.spectrum.pair(a.f, P[1].f) : await S.pages.spectrum.load(a.f); })), a.f.kind === "audio" && btn("Edit tags", "tag", attempt(() => S.pages.tags.use([a.f.id])))),
    panel("Privacy", true, check("Hide folder path", this.hidden, attempt((on) => this.hide(on)), "Also hidden on the Tags page, and when you copy or save these details")),
    panel("Save these details", false, h("div", { class: "three" }, btn("Text", null, save("txt", txt)), btn("JSON", null, save("json", () => JSON.stringify(all(), null, 1))), btn("Copy", null, attempt(async () => { await navigator.clipboard.writeText(txt()); toast("Copied"); })))),
    ...(this.tool === false ? [h("p", { class: "dim small", style: { padding: "14px 20px" } }, "If you install ExifTool, its full output appears here as an extra section.")] : []));
  }
  key(e) { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && this.q$ && this.items.length) { this.q$.focus(); return true; } return false; }
}
