// Library pages that work themselves out: playlists that follow rules, songs you have twice, and what you listened to.
import { S, api, attempt, btn, clock, field, h, icon, iconBtn, modal, segmented, select, toast } from "./core.js";
import { art, artist, lib, like, loadLibrary, music, saveLists, title } from "./music.js";

const count = (n, one, many = one + "s") => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const order = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;
const bare = (t) => String(t || "").toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
const all = () => [...lib.songs.values()].filter((x) => !x.loose);
const pic = (x, s = 160) => { const u = art(x, s); return h("div", { class: "cv" }, u ? h("img", { class: "in", src: u, alt: "", loading: "lazy", draggable: false }) : icon("music-4")); };

// ---------------------------------------------------------------- smart playlists
const TEXT = [["has", "contains"], ["not", "doesn't contain"], ["is", "is exactly"]], MORE = [["min", "at least"], ["max", "at most"]];
const DAYS = (a, b) => [["in", a], ["out", b]];
const LOSSLESS = /flac|alac|wav|pcm|aiff|ape|wavpack|dsd/i;
// field: name, kind of value, what can be asked, how to read it from a song
const FIELDS = {
  a: ["Artist", "text", TEXT, (x) => [x.a, x.aa].filter(Boolean).join(" ")], t: ["Title", "text", TEXT, (x) => title(x)], al: ["Album", "text", TEXT, (x) => x.al], g: ["Genre", "text", TEXT, (x) => x.g],
  dir: ["Folder", "text", TEXT.slice(0, 2), (x) => x.dir], name: ["File name", "text", TEXT, (x) => x.name],
  ad: ["Added", "days", DAYS("in the last", "more than")], lp: ["Played", "days", DAYS("in the last", "not in the last")], p: ["Times played", "num", MORE, (x) => x.p || 0], k: ["Liked", "none", [["yes", "yes"], ["no", "no"]]],
  y: ["Year", "num", [...MORE, ["is", "is"]], (x) => parseInt(x.y) || null], l: ["Length in minutes", "num", MORE, (x) => (x.l || 0) / 60], b: ["Bitrate in kbps", "num", MORE, (x) => x.b || null], ll: ["Lossless", "none", [["yes", "yes"], ["no", "no"]]],
};
const UNITS = { 1: "days", 7: "weeks", 30: "months" };
function fits([k, op, v, u = 1], x, now) {
  const f = FIELDS[k]; if (!f) return true;
  if (k === "k") return !!x.k === (op === "yes");
  if (k === "ll") return LOSSLESS.test(x.c || x.e || "") === (op === "yes");
  if (f[1] === "text") { const a = bare(f[3](x)), b = bare(v).trim(); if (!b) return true; return op === "has" ? a.includes(b) : op === "not" ? !a.includes(b) : k === "a" ? [x.a, x.aa].some((s) => bare(s) === b) : a === b; }
  if (f[1] === "days") { if (v === "" || v == null) return true; const inside = !!x[k] && now - x[k] <= v * u * 86400; return op === "in" ? inside : !inside; }
  if (v === "" || v == null) return true;
  const n = f[3](x); if (n == null) return false;
  return op === "min" ? n >= +v : op === "max" ? n <= +v : n === +v;
}
const SORTS = { ad: ["Recently added", (a, b) => (b.ad || 0) - (a.ad || 0)], p: ["Most played", (a, b) => (b.p || 0) - (a.p || 0)], lp: ["Recently played", (a, b) => (b.lp || 0) - (a.lp || 0)], old: ["Not played for longest", (a, b) => (a.lp || 0) - (b.lp || 0)], a: ["Artist", (a, b) => order(a.aa || a.a || "\uffff", b.aa || b.a || "\uffff") || order(a.al || "", b.al || "")], t: ["Title", (a, b) => order(title(a), title(b))], y: ["Newest year", (a, b) => (parseInt(b.y) || 0) - (parseInt(a.y) || 0)], mix: ["Mixed up", null] };
/** The songs a set of rules finds right now. */
export function pick(r) {
  const now = Date.now() / 1000, l = all().filter((x) => (r.any && r.list.length ? r.list.some((q) => fits(q, x, now)) : r.list.every((q) => fits(q, x, now))));
  // mixed up, but the same all day, so the list doesn't move while it's open
  if (r.sort === "mix") { const day = Math.floor(now / 86400), k = (x) => { let n = day; for (const c of x.id) n = (n * 31 + c.charCodeAt(0)) | 0; return n; }; l.sort((a, b) => k(a) - k(b)); } else l.sort((a, b) => (SORTS[r.sort] || SORTS.ad)[1](a, b) || order(title(a), title(b)));
  return r.max > 0 ? l.slice(0, r.max) : l;
}
/** Bring smart playlists up to date. */
export function renew() { for (const p of lib.lists) if (p.rule) p.songs = pick(p.rule).map((x) => x.id); }

const IDEAS = [["New this month", { list: [["ad", "in", 1, 30]], sort: "ad" }], ["Never played", { list: [["p", "max", 0]], sort: "ad" }], ["Most played", { list: [["p", "min", 1]], sort: "p", max: 50 }], ["Liked, but not lately", { list: [["k", "yes"], ["lp", "out", 1, 30]], sort: "old" }]];
export function smartEditor(p, done) {
  const r = structuredClone(p?.rule || { any: false, list: [["a", "has", ""]], sort: "ad", max: 0 });
  const name = h("input", { type: "text", value: p?.name || "", placeholder: "New and not played yet", "aria-label": "Playlist name" }), rules = h("div", { class: "rules" }), said = h("p", { class: "dim small", role: "status" });
  const tell = () => { const l = pick(r); said.textContent = l.length ? `${count(l.length, "song")} right now, such as ${title(l[0])}` : "No songs match yet. It fills up by itself when some do."; };
  const draw = () => {
    rules.replaceChildren(...r.list.map((q, i) => {
      const f = FIELDS[q[0]], kind = f[1], set = (k, v) => { q[k] = v; tell(); };
      const val = kind === "none" ? h("span") : h("input", { type: kind === "text" ? "text" : "number", min: 0, value: q[2] ?? "", "aria-label": `${f[0]}, value`, oninput: (e) => set(2, kind === "text" ? e.target.value : e.target.value === "" ? "" : +e.target.value) });
      return h("div", { class: `rule ${kind}` }, select(q[0], Object.entries(FIELDS).map(([k, x]) => [k, x[0]]), (k) => { const n = FIELDS[k]; r.list[i] = n[1] === "days" ? [k, "in", 1, 30] : [k, n[2][0][0], n[1] === "text" && kind === "text" ? q[2] : ""]; draw(); }, { "aria-label": "What to look at" }), select(q[1], f[2], (v) => set(1, v), { "aria-label": "How to compare" }), val,
        kind === "days" && select(String(q[3] || 1), Object.entries(UNITS), (v) => set(3, +v), { "aria-label": "Unit" }), kind === "days" && q[1] === "out" && q[0] === "ad" && h("span", { class: "dim small" }, "ago"), iconBtn("Remove this rule", "x", () => { r.list.splice(i, 1); draw(); }));
    }));
    mode.hidden = r.list.length < 2; tell();
  };
  const mode = segmented(r.any ? "any" : "all", [["all", "Fits every rule"], ["any", "Fits any rule"]], (v) => { r.any = v === "any"; tell(); }, "Rules"), max = h("input", { type: "number", min: 0, value: r.max || "", placeholder: "No limit", "aria-label": "At most this many songs", oninput: () => { r.max = +max.value || 0; tell(); } }), sort = select(r.sort || "ad", Object.entries(SORTS).map(([k, v]) => [k, v[0]]), (v) => { r.sort = v; tell(); });
  const save = () => {
    const n = name.value.trim(); if (!n) return name.focus();
    if (p) Object.assign(p, { name: n, rule: r }); else lib.lists.push(p = { id: Date.now().toString(36), name: n, songs: [], rule: r });
    renew(); saveLists(); d.close(); done?.(p);
  };
  const d = modal(p?.rule ? "Edit smart playlist" : "New smart playlist", !p && h("div", { class: "chips" }, IDEAS.map(([n, x]) => btn(n, null, () => { Object.assign(r, { any: false, max: 0 }, structuredClone(x)); if (!name.value || IDEAS.some((y) => y[0] === name.value)) name.value = n; sort.value = r.sort; max.value = r.max || ""; mode.set("all"); draw(); }))),
    field("Name", name), h("div", { class: "rhead" }, h("span", { class: "dim small" }, "Songs that fit"), mode), rules, h("div", { class: "row" }, btn("Add a rule", "plus", () => { r.list.push(["a", "has", ""]); draw(); rules.lastChild.querySelector("input")?.focus(); }, "ghost")),
    h("div", { class: "two" }, field("Order", sort), field("At most", max)), said, h("div", { class: "row" }, btn(p ? "Save" : "Make playlist", "check", save, "main")));
  d.classList.add("smart"); draw(); if (!p) name.focus();
}

// ---------------------------------------------------------------- songs you have twice
const TRIM = /\s*[([](?:official|audio|video|lyrics?|visuali[sz]er|hq|hd|explicit|clean|copy|\d{1,2})[^)\]]*[)\]]|\s*[-–]\s*copy(?:\s*\(\d+\))?$|\.(?:mp3|flac|wav|m4a)$/gi;
const plainName = (t) => { const b = bare(t).replace(TRIM, " ").replace(/\b(?:feat|ft|featuring)\b\.?.*$/, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim(); return b || bare(t).trim(); };
/** Groups of songs with the same name, artist and length. `exact` holds groups of ids whose files are the same to the last byte. */
export function twins(l = all(), exact = []) {
  const by = new Map(), add = (k, x) => (by.get(k) || by.set(k, []).get(k)).push(x);
  for (const x of l) {
    if (!x.l) continue;
    const who = plainName((x.aa || x.a || "").split(/,|&| x | feat\.? | ft\.? /i)[0]), what = x.t ? plainName(x.t) : plainName(x.name.replace(/^\d{1,3}[\s._-]+/, "").replace(who ? new RegExp(`^${who.replace(/[^\p{L}\p{N}]/gu, ".")}\\s*[-–]\\s*`, "iu") : /^$/, ""));
    if (what) add(`n|${who}|${what}`, x);
  }
  const up = new Map(), root = (i) => { while (up.has(i)) i = up.get(i); return i; }, join = (a, b) => { a = root(a.id); b = root(b.id); if (a !== b) up.set(a, b); };
  for (const g of by.values()) { if (g.length < 2) continue; g.sort((a, b) => a.l - b.l); for (let i = 1; i < g.length; i++) if (g[i].l - g[i - 1].l <= 1.6) join(g[i], g[i - 1]); }
  const have = new Map(l.map((x) => [x.id, x])); for (const g of exact) { const s = g.map((i) => have.get(i)).filter(Boolean); for (let i = 1; i < s.length; i++) join(s[i], s[0]); }
  const out = new Map(); for (const x of l) { const r = root(x.id); (out.get(r) || out.set(r, []).get(r)).push(x); }
  return [...out.values()].filter((g) => g.length > 1);
}
const NEED = { aac: .8, m4a: .8, ogg: .8, vorbis: .8, opus: .65 };
const rough = (x) => { const c = (x.c || x.e || "").toLowerCase(); return LOSSLESS.test(c) ? 900 + (x.bits || 16) : (x.b || 128) / (Object.entries(NEED).find(([k]) => c.includes(k))?.[1] || 1); };
const judged = new Map();
const worth = (x) => { const j = judged.get(x.id); return (j ? j.score : rough(x)) + (x.cv ? .5 : 0) + (x.t ? .5 : 0) - (/copy|\(\d+\)$/i.test(x.name) ? .3 : 0) + Math.min(.1, (x.p || 0) / 1000); };
const codecName = (x) => { const c = String(x.c || x.e || "").toUpperCase(); return { "MPEG LAYER 3": "MP3" }[c] || (c.length > 8 ? String(x.e).toUpperCase() : c); };
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
const skipKey = (g) => g.map((x) => x.id).sort().join().slice(0, 400);

export class Twins {
  constructor(page) { this.page = page; this.keep = new Map(); this.el = h("div", { class: "cards twl" }); this.run = 0; }
  get skipped() { return S.settings.ui?.nottwins || []; }
  skip(g) {
    const was = this.skipped, set = (l) => { S.settings.ui = { ...S.settings.ui, nottwins: l }; api("settings", { ui: S.settings.ui }).catch(() => {}); this.draw(); };
    set([...was, skipKey(g)].slice(-2000)); toast("Those won't be shown again", false, { label: "Undo", run: () => set(was) });
  }
  best(g) { const k = this.keep.get(skipKey(g)); return g.find((x) => x.id === k) || [...g].sort((a, b) => worth(b) - worth(a))[0]; }
  async open() {
    this.draw(); const my = ++this.run; this.exact = (await api("libtwins").catch(() => ({ groups: [] }))).groups;
    if (my !== this.run) return; this.draw(); this.check();
  }
  close() { this.run++; }
  draw() {
    const skip = new Set(this.skipped), gs = this.gs = twins(all(), this.exact).filter((g) => !skip.has(skipKey(g))).sort((a, b) => order(title(a[0]), title(b[0]))), more = gs.reduce((n, g) => n + g.length - 1, 0), size = gs.reduce((n, g) => { const b = this.best(g); return n + g.reduce((m, x) => m + (x === b ? 0 : x.sz || 0), 0); }, 0);
    const st = this.el.scrollTop;
    this.say = h("span", { class: "dim small", role: "status" });
    this.el.replaceChildren(...[h("div", { class: "twh" }, iconBtn("Back", "arrow-left", () => this.page.leaveTwins()), h("div", { class: "tt" }, h("h2", {}, "Songs you have more than once"), h("p", { class: "dim" }, gs.length ? `${count(gs.length, "song")} with ${count(more, "extra copy", "extra copies")}, taking ${mb(size)}. The best copy of each is marked.` : "No song in your library is there twice."), this.say),
      gs.length > 0 && btn("Clean up all", "copy-check", () => this.clean(gs), "main")),
      ...gs.slice(0, 150).map((g) => this.group(g)), gs.length > 150 && h("p", { class: "nil dim" }, `and ${gs.length - 150} more, shown once these are done`)].filter(Boolean));
    this.el.scrollTop = st;
  }
  group(g) {
    const best = this.best(g), key = skipKey(g);
    return h("div", { class: "twin", "data-k": key }, [...g].sort((a, b) => (b === best) - (a === best) || worth(b) - worth(a)).map((x) => {
      const j = judged.get(x.id), on = music.song?.id === x.id && music.playing;
      return h("div", { class: "tw" + (x === best ? " best" : "") }, h("button", { type: "button", class: "ca", "aria-label": `Play ${title(x)}`, onclick: () => (music.song?.id === x.id ? music.toggle() : music.start([x.id])) }, pic(x), icon(on ? "pause" : "play")),
        h("div", { class: "a" }, h("b", {}, title(x)), h("span", { class: "dim", title: `${x.dir}\n${x.name}.${x.e}` }, `${x.dir.split(/[\\/]/).slice(-2).join(" / ")} / ${x.name}.${x.e}`)),
        h("div", { class: "q" }, h("b", {}, [codecName(x), LOSSLESS.test(x.c || x.e) ? x.bits && `${x.bits}-bit` : x.b && `${Math.round(x.b)} kbps`].filter(Boolean).join(", ")), h("span", { class: j?.fooled ? "worse" : "dim" }, j ? (j.fooled ? `Made from a worse file, stops at ${(j.cut / 1000).toFixed(1)} kHz` : j.cut ? `Sound up to ${(j.cut / 1000).toFixed(1)} kHz` : "Full sound") : `${mb(x.sz || 0)}, ${clock(x.l, 0)}`)),
        x === best ? h("span", { class: "keepm" }, icon("check"), "Keep") : btn("Keep this one", null, () => { this.keep.set(key, x.id); this.draw(); }, "sm"));
    }), h("div", { class: "row" }, h("div", { class: "spc" }), btn("Not the same song", null, () => this.skip(g), "ghost"), btn("Clean up", "copy-check", () => this.clean([g]))));
  }
  /** Listen to how good each copy really is, one at a time, a group after the other. */
  async check() {
    const my = ++this.run, todo = this.gs.slice(0, 150).flat().filter((x) => !judged.has(x.id)); let n = 0;
    for (const x of todo) {
      if (my !== this.run) return;
      this.say.textContent = `Checking the sound of each copy, ${n++} of ${todo.length}`;
      await api("libjudge", { id: x.id }).then((r) => judged.set(x.id, r)).catch(() => judged.set(x.id, { score: 0 }));
      if (my !== this.run) return;
      const g = this.gs.find((q) => q.includes(x)), old = g && this.el.querySelector(`[data-k="${CSS.escape(skipKey(g))}"]`); if (old && !old.contains(document.activeElement)) old.replaceWith(this.group(g));
    }
    if (this.say) this.say.textContent = ""; if (todo.length) this.draw();
  }
  clean(gs) {
    const pairs = gs.map((g) => { const b = this.best(g); return [b, g.filter((x) => x !== b)]; }), out = pairs.flatMap((p) => p[1]), ids = out.map((x) => x.id);
    const go = (bin) => attempt(async () => {
      d.close(); this.close();
      // playlists and likes move over to the copy that stays
      const to = new Map(pairs.flatMap(([b, l]) => l.map((x) => [x.id, b.id])));
      for (const [b, l] of pairs) if (!b.k && l.some((x) => x.k)) await like(b);
      if (lib.lists.some((p) => p.songs.some((i) => to.has(i)))) { for (const p of lib.lists) p.songs = [...new Set(p.songs.map((i) => to.get(i) || i))]; await api("liblists", { lists: lib.lists }); }
      music.drop(ids);
      if (bin) {
        const r = await api("libbin", { ids }); await loadLibrary(); this.draw();
        toast(r.kept ? `${count(r.kept, "file")} couldn't be moved, maybe because a program is using ${r.kept === 1 ? "it" : "them"}` : `Moved ${count(ids.length, "file")} to the Recycle Bin`, !!r.kept);
      } else { await api("libforget", { ids }); await loadLibrary(); this.draw(); toast(`Took ${count(ids.length, "copy", "copies")} out of the library`, false, { label: "Undo", run: attempt(async () => { await api("libreturn", { ids }); }) }); }
      this.check();
    });
    const d = modal(`Clean up ${count(out.length, "copy", "copies")}`, h("p", {}, gs.length === 1 ? `Keeps ${this.best(gs[0]).name}.${this.best(gs[0]).e}.` : "Keeps the marked copy of each song."), h("p", { class: "dim" }, "Playlists and likes move over to the copy you keep."),
      h("div", { class: "pickl" }, out.slice(0, 60).map((x) => h("div", { class: "pl" }, icon("music-4"), h("span", { title: `${x.dir}\\${x.name}.${x.e}` }, `${x.name}.${x.e}`), h("span", { class: "dim small" }, mb(x.sz || 0)))), out.length > 60 && h("p", { class: "dim small" }, `and ${out.length - 60} more`)),
      h("div", { class: "row wrap" }, btn("Move files to the Recycle Bin", "trash-2", go(true), "main"), btn("Only take out of the library", "circle-off", go(false))));
  }
}

// ---------------------------------------------------------------- what you listened to
const hrs = (s) => (s < 3600 ? count(Math.round(s / 60), "minute") : s < 36000 ? `${(s / 3600).toFixed(1)} hours` : count(Math.round(s / 3600), "hour"));
export class Recap {
  constructor(page) { this.page = page; this.span = "month"; this.el = h("div", { class: "cards rec" }); }
  range() { const d = new Date(), a = this.span === "month" ? new Date(d.getFullYear(), d.getMonth(), 1) : this.span === "year" ? new Date(d.getFullYear(), 0, 1) : new Date(0); return [a, d]; }
  async open() {
    const my = (this.my = {}), [a, b] = this.range(), r = await api("librecap", { from: a / 1000, to: b / 1000 + 1, zone: -d0() }).catch(() => ({ songs: [], days: {}, hours: [] }));
    if (my !== this.my) return;
    this.draw(r, a, b);
  }
  draw(r, a, b) {
    const by = new Map(); let songs = r.songs, secs = r.songs.reduce((n, x) => n + x.secs, 0);
    if (this.span === "all") {                      // from before times were kept, only the number of plays is known
      const seen = new Map(r.songs.map((x) => [x.id, x]));
      for (const x of all()) if (x.p) { const s = seen.get(x.id), more = Math.max(0, x.p - (s?.plays || 0)); if (s) { s.plays += more; s.secs += more * (x.l || 0); } else seen.set(x.id, { id: x.id, t: title(x), a: artist(x), plays: x.p, secs: x.p * (x.l || 0) }); secs += more * (x.l || 0); }
      songs = [...seen.values()];
    }
    for (const x of songs) for (const n of [String(x.a || "").split(/, | feat\.? | ft\.? /i)[0]]) if (n && n !== "Unknown artist") { const o = by.get(n.toLowerCase()) || by.set(n.toLowerCase(), { n, plays: 0, secs: 0, id: null, most: 0 }).get(n.toLowerCase()); o.plays += x.plays; o.secs += x.secs; if (x.secs > o.most && lib.songs.get(x.id)?.cv) { o.most = x.secs; o.id = x.id; } }
    const top = songs.filter((x) => x.plays).sort((p, q) => q.plays - p.plays || q.secs - p.secs).slice(0, 10), who = [...by.values()].filter((x) => x.plays).sort((p, q) => q.secs - p.secs).slice(0, 5), plays = songs.reduce((n, x) => n + x.plays, 0);
    const seg = segmented(this.span, [["month", "This month"], ["year", "This year"], ["all", "All time"]], (v) => { this.span = v; this.open(); }, "Which time");
    const num = (n, t) => h("div", { class: "rn" }, h("b", {}, n), h("span", { class: "dim" }, t));
    if (!plays && secs < 60) return this.el.replaceChildren(h("div", { class: "rtop" }, seg), h("p", { class: "nil dim" }, "Nothing here yet. Play some music and come back."));
    const have = top.map((x) => x.id).filter((i) => lib.songs.has(i)), late = r.first && r.first * 1000 > +a + 86400000 && this.span !== "all";
    this.el.replaceChildren(...[h("div", { class: "rtop" }, seg, h("div", { class: "spc" }), have.length > 0 && btn("Play the top songs", "play", () => music.start(have, 0, false), "main"), have.length > 0 && iconBtn("Save as a playlist", "list-plus", () => this.page.nameList(have))),
      h("div", { class: "rns" }, num(hrs(secs), "listened"), num(plays.toLocaleString(), plays === 1 ? "play" : "plays"), num(songs.filter((x) => x.plays).length.toLocaleString(), "different songs"), num(this.busiest(r.hours), "when you listen most")),
      this.span !== "all" && this.bars(r.days, a, b),
      h("div", { class: "r2" }, h("section", {}, h("h3", {}, "Top songs"), top.length ? top.map((x, i) => { const s = lib.songs.get(x.id); return h("button", { type: "button", class: "rs", disabled: !s, onclick: () => music.start(have, have.indexOf(x.id), false) }, h("i", {}, i + 1), pic(s || {}), h("span", {}, h("b", {}, x.t), h("span", { class: "dim" }, x.a)), h("span", { class: "dim" }, count(x.plays, "play"))); }) : h("p", { class: "dim" }, "A song counts once you've heard half of it.")),
        h("section", {}, h("h3", {}, "Top artists"), who.map((x, i) => h("button", { type: "button", class: "rs", onclick: () => this.page.show({ k: "artists", id: x.n.toLowerCase() }) }, h("i", {}, i + 1), h("div", { class: "round" }, pic(lib.songs.get(x.id) || {})), h("span", {}, h("b", {}, x.n), h("span", { class: "dim" }, hrs(x.secs))), h("span", { class: "dim" }, count(x.plays, "play")))))),
      late && h("p", { class: "dim small rnote" }, `Patchbay started keeping track of listening on ${new Date(r.first * 1000).toLocaleDateString(undefined, { day: "numeric", month: "long" })}. It stays on this computer.`)].filter(Boolean));
  }
  busiest(hours = []) { const m = Math.max(0, ...hours); if (!m) return "–"; const k = hours.indexOf(m), f = (n) => new Date(2020, 0, 1, n).toLocaleTimeString(undefined, { hour: "numeric" }); return f(k); }
  /** Minutes on each day of the month, or in each month of the year. */
  bars(days, a, b) {
    const year = this.span === "year", n = year ? 12 : new Date(a.getFullYear(), a.getMonth() + 1, 0).getDate(), v = Array(n).fill(0);
    for (const [k, s] of Object.entries(days)) { const d = new Date(k * 86400000); v[year ? d.getUTCMonth() : d.getUTCDate() - 1] += s; }
    const m = Math.max(60, ...v), name = (i) => (year ? new Date(2020, i, 1).toLocaleDateString(undefined, { month: "long" }) : new Date(a.getFullYear(), a.getMonth(), i + 1).toLocaleDateString(undefined, { day: "numeric", month: "long" })), now = year ? b.getMonth() : b.getDate() - 1;
    return h("div", { class: "rbars", role: "img", "aria-label": `Listening ${year ? "each month" : "each day"}` }, v.map((s, i) => h("div", { "data-tip": `${name(i)}: ${s ? hrs(s) : "nothing"}`, class: i === now ? "now" : "" }, h("i", { style: { height: `calc((100% - 22px) * ${s ? Math.max(.03, s / m) : 0})` } }), h("span", {}, year ? name(i).slice(0, 1) : i % 5 === 0 || i === now ? i + 1 : ""))));
  }
}
const d0 = () => new Date().getTimezoneOffset();
