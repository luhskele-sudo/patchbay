// Trackers: the spreadsheets fans keep of an artist's songs, browsed like a library and matched to the files you have.
import { KEY, S, api, attempt, btn, check, clock, emptyState, field, go, h, icon, iconBtn, modal, onNews, parseClock, pick, segmented, select, toast } from "./core.js";
import { Rows } from "./listen.js";
import { menu, move } from "./motion.js";
import { art, lib, music, onMusic } from "./music.js";

const U = () => (S.settings.ui?.trackers || {});
let ktm;
function put(x) { S.settings.ui = { ...S.settings.ui, trackers: { ...U(), ...x } }; clearTimeout(ktm); ktm = setTimeout(() => api("settings", { ui: S.settings.ui }).catch(() => {}), 300); }
const count = (n, one, many = one + "s") => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const icb = (tip, ic, fn, cls = "", p = {}) => iconBtn(tip, ic, fn, `ghost ${cls}`, p);
export const flat = (t) => String(t || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
export const bare = (t) => flat(t).replace(/[([]\s*(feat|ft|with|prod|v\d|og|demo|ref|official|explicit|clean)\b[^)\]]*[)\]]/g, "").replace(/\b(feat|ft)\.? .*$/, "").replace(/\$/g, "s").replace(/[^\p{L}\p{N}]+/gu, "");
const pic = (id) => (id ? `/era/${id}?k=${encodeURIComponent(KEY)}` : null);
const MARK = { best: ["star", "Best of"], special: ["wand-sparkles", "Special"], grail: ["heart", "Grail"], wanted: ["heart", "Most wanted"], worst: ["circle-off", "Worst of"], ai: ["info", "AI"] };
// sections that list things around the music rather than songs
const SIDE = /fake|stem|sample|\bart\b|artwork|video|cop(y|ies)|tracklist|misc|media|interview|fundrais|tattoo|jewel|triller|live|soundcloud|timeline|social|merch|tour/i;
export const hue = (t) => [...t].reduce((a, c) => (a * 31 + c.codePointAt(0)) % 360, 7);

/** A picture from the tracker, or `alt` where that one is missing or won't load. */
function cover(id, cls = "", alt = null) {
  const e = h("div", { class: `cv ${cls}` }, icon("disc-3")), from = [pic(id), alt].filter(Boolean);
  if (from.length) { const i = h("img", { alt: "", loading: "lazy", decoding: "async", draggable: false, onload: () => i.classList.add("in"), onerror: () => { const n = from.shift(); if (n) i.src = n; else i.remove(); } }); i.src = from.shift(); e.append(i); }
  return e;
}
const eraArt = (e, cls, size = 480) => cover(e.pic, cls, e.cv && art({ cv: e.cv }, size));
const faces = new Map();
function face(name, cls = "") {
  const e = h("div", { class: `cv round fc0 ${cls}`, style: { "--fh": hue(name) } }, h("b", {}, name.replace(/[^\p{L}\p{N}$]/gu, "").slice(0, 1).toUpperCase() || "?"));
  const on = (id) => { if (id) { const i = h("img", { src: pic(id), alt: "", draggable: false, onload: () => i.classList.add("in"), onerror: () => i.remove() }); e.append(i); } };
  if (!faces.has(name)) faces.set(name, api("trackface", { name }).then((r) => r.pic, () => null));
  faces.get(name).then(on);
  return e;
}

export class Trackers {
  constructor(page) {
    this.page = page; this.at = "home"; this.data = new Map(); this.f = this.blank(); this.hubQ = "";
    this.el = h("div", { class: "trk", hidden: true });
    this.rows = new Rows((x, i) => this.row(x, i), 58);
    this.det = h("aside", { class: "tdet glass", "aria-label": "Song details", inert: true });
    this.main = h("div", { class: "tmain" }); this.el.append(this.main, this.det);
    onNews("tracker", (m) => {
      if (m.total) { this.load = m; if (this.bar && this.wait === m.id) { this.bar.firstChild.style.width = `${m.done / m.total * 100}%`; this.barT.textContent = `Reading section ${Math.min(m.done + 1, m.total)} of ${m.total}`; } }
      if (m.ready && this.data.has(m.id)) api("trackopen", { id: m.id }).then((d) => { this.data.set(m.id, this.digest(d, this.data.get(m.id).artist)); if (this.id === m.id && this.at === "artist") { this.draw(true); } }).catch(() => {});
    });
    onMusic((w) => { if (w === "library") for (const d of this.data.values()) d.stale = true; if (this.shown() && (w === "library" || w === "song" || w === "state")) { if (w === "library" && this.at === "artist") this.draw(true); else this.rows.draw(true); } });
  }
  shown() { return !this.el.hidden && S.tab === "player" && !this.page.now; }
  blank() { return { q: "", tab: "", era: "", av: "", ql: "", ty: "", have: "", sort: "sheet" }; }
  get mine() { return U().mine || []; }
  get d() { return this.data.get(this.id); }
  open() { this.draw(true); this.tidy(); }
  /** Show what changed while this was out of sight, such as another song. */
  seen() { if (this.shown()) this.rows.draw(true); }
  /** Saved copies of sheets that were taken off this page are cleared away. */
  tidy() { clearTimeout(this.ttm); this.ttm = setTimeout(() => { const keep = this.mine.map((a) => a.id); if (this.at === "artist" && this.id) keep.push(this.id); api("tracktidy", { keep }).catch(() => {}); for (const k of this.data.keys()) if (!keep.includes(k)) this.data.delete(k); }, 9000); }
  key(e) {
    if (e.key === "Escape") { if (this.sel) { this.detail(null); return true; } if (this.at !== "home") { this.back(); return true; } return false; }
    if (e.key === "/" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f")) { const i = this.main.querySelector(".seekbox input"); if (i) { i.focus(); i.select(); return true; } }
    return false;
  }
  back() {
    this.detail(null);
    if (this.at === "artist" && this.listing()) { this.f = this.blank(); return this.draw(); }
    this.at = "home"; this.draw();
  }
  draw(keep) {
    if (this.at === "home") return this.home();
    if (this.at === "hub") return this.hubPage(keep);
    if (this.d) this.artist(keep); else this.home();
  }

  // ---------------------------------------------------------------- choosing artists
  home() {
    this.at = "home"; const l = this.mine;
    if (!l.length) {
      this.main.replaceChildren(emptyState({ title: "Explore an artist's whole catalogue", text: "Trackers are spreadsheets fans keep of every known song, by era, with notes and dates. Pick the artists you follow and Patchbay turns theirs into something you can browse, and shows which songs you already have.", tone: "player", left: ["Eras", "Songs", "Notes"], right: ["Browse", "Match", "Tag"],
        buttons: [btn("Choose artists", "users", attempt(() => this.hub()), "main"), btn("Add a link", "link", () => this.addLink())] }));
      return;
    }
    const card = (a) => { const d = this.data.get(a.id); return h("div", { class: "card" }, h("button", { type: "button", class: "cb round", "aria-label": `Open ${a.name}`, onclick: attempt(() => this.show(a)), oncontextmenu: (e) => { e.preventDefault(); this.artistMenu(e, a); } }, face(a.name)), h("b", {}, a.name), h("span", { class: "dim" }, d ? count(d.songs.length, "song") : a.n ? count(a.n, "song") : "Not opened yet"), icb(`More for ${a.name}`, "ellipsis", (e) => this.artistMenu(e, a), "cm")); };
    this.main.replaceChildren(h("div", { class: "cards" }, l.map(card), h("div", { class: "card" }, h("button", { type: "button", class: "cb round newc", "aria-label": "Choose more artists", onclick: attempt(() => this.hub()) }, h("div", { class: "cv round" }, icon("plus"))), h("b", {}, "More artists"))));
  }
  artistMenu(e, a) {
    const r = e.clientX ? null : e.target.closest("button").getBoundingClientRect();
    menu(e.clientX || r.left, e.clientY || r.bottom + 4, [{ label: "Open", icon: "disc-3", run: attempt(() => this.show(a)) }, { label: "Update from the sheet", icon: "refresh-cw", run: attempt(() => this.show(a, true)) }, { label: "Open the spreadsheet", icon: "external-link", run: attempt(() => api("trackweb", { id: a.id })) }, null, { label: "Take off this page", icon: "x", run: attempt(async () => { const was = this.mine; put({ mine: was.filter((x) => x.id !== a.id) }); this.home(); this.tidy(); toast(`Removed ${a.name}`, false, { label: "Undo", run: () => { put({ mine: was }); this.home(); } }); }) }]);
  }
  async hub(refresh) {
    this.at = "hub"; this.detail(null);
    if (!this.hubD || refresh) { this.waiting("Reading the list of artists"); try { this.hubD = await api("trackhub", { url: U().hub || "", refresh: !!refresh }); } catch (e) { if (this.at === "hub") this.trouble(e.message, () => this.hub(true)); return; } }
    if (this.at === "hub") this.hubPage();
  }
  hubPage(keep) {
    if (!this.hubD) return;
    const inp = h("input", { type: "text", value: this.hubQ, placeholder: "Find an artist", "aria-label": "Find an artist", oninput: () => { this.hubQ = inp.value; fill(); }, onkeydown: (e) => { if (e.key === "Enter" && list.firstChild?.click) list.firstChild.querySelector(".hb0")?.click(); } });
    const list = h("div", { class: "hubl" });
    const fill = () => {
      const q = flat(this.hubQ), l = this.hubD.artists.filter((a) => !q || flat(a.name).includes(q)).sort((a, b) => (q ? !flat(a.name).startsWith(q) - !flat(b.name).startsWith(q) : 0)), have = new Set(this.mine.map((m) => m.id));
      list.replaceChildren(...(l.length ? l.map((a) => h("div", { class: "hbr" }, h("button", { type: "button", class: "hb0", onclick: attempt(() => this.fromHub(a)) }, h("div", { class: "cv round fc0", style: { "--fh": hue(a.name) } }, h("b", {}, a.name.replace(/[^\p{L}\p{N}$]/gu, "").slice(0, 1).toUpperCase())), h("span", {}, h("b", {}, a.name, a.best && h("i", { class: "mk", title: "Recommended by the list" }, icon("star"))), h("span", { class: "dim" }, a.by ? `Kept by ${a.by.replace(/\n/g, ", ")}` : "")), a.old && h("span", { class: "tagb" }, "Out of date"), have.has(a.id) && h("span", { class: "tagb on" }, "On your page"), icon("chevron-down")))) : [h("p", { class: "nil dim" }, `No artist matches “${this.hubQ}”`)]));
    };
    this.main.replaceChildren(h("div", { class: "tbar" }, icb("Back", "arrow-left", () => this.back()), h("label", { class: "seekbox grow" }, icon("search"), inp), btn("Add a link", "link", () => this.addLink()), icb("Read the list again", "refresh-cw", attempt(() => this.hub(true)))), list);
    fill(); if (!keep) inp.focus();
  }
  async fromHub(a) { const id = a.id || (await api("trackfind", { url: a.url })).id; a.id = id; await this.show({ id, name: a.name }); }
  addLink() {
    const u = h("input", { type: "text", placeholder: "https://docs.google.com/spreadsheets/d/…", "aria-label": "Link", spellcheck: false }), n = h("input", { type: "text", placeholder: "Artist", "aria-label": "Artist" });
    const ok = attempt(async () => { const l = u.value.trim(); if (!l) return u.focus(); const { id } = await api("trackfind", { url: l }); d.close(); await this.show({ id, name: n.value.trim() || "" }); });
    const list = h("input", { type: "text", value: U().hub || "", placeholder: "TrackerHub", "aria-label": "List of artists", spellcheck: false });
    const d = modal("Add a tracker", field("Link to the Google Sheet", u), field("Artist", n), h("div", { class: "row" }, btn("Add tracker", "plus", ok, "main")), h("details", {}, h("summary", { class: "dim" }, "Use a different list of artists"), h("div", { class: "row", style: { "margin-top": "10px" } }, list, btn("Use it", null, attempt(async () => { put({ hub: list.value.trim() }); this.hubD = null; d.close(); await this.hub(true); })))));
    u.onkeydown = n.onkeydown = (e) => { if (e.key === "Enter") ok(); }; u.focus();
  }
  waiting(t, id) { this.wait = id; this.bar = h("div", { class: "bar" }, h("i")); this.barT = h("p", { class: "dim" }, t); this.main.replaceChildren(h("div", { class: "twait" }, icon("loader-circle"), this.barT, id && this.bar)); }
  trouble(t, again) { this.main.replaceChildren(h("div", { class: "twait" }, icon("triangle-alert"), h("p", {}, t), h("div", { class: "row" }, btn("Try again", "refresh-cw", attempt(again)), btn("Back", "arrow-left", () => { this.at = "home"; this.draw(); }, "ghost")))); }
  async show(a, refresh) {
    this.detail(null); this.id = a.id; this.at = "artist"; this.f = this.blank();
    if (!this.d || refresh) {
      this.waiting(`Opening ${a.name || "the tracker"}`, a.id);
      try { const d = await api("trackopen", { id: a.id, refresh: !!refresh }); const nm = a.name || d.title.replace(/\s*(track[eë]r|unreleased|spreadsheet|sheet|catalog(ue)?).*$/i, "").trim() || "Untitled"; this.data.set(a.id, this.digest(d, nm)); } catch (e) { if (this.id === a.id && this.at === "artist") this.trouble(e.message, () => this.show(a, refresh)); return; }
    }
    const d = this.data.get(a.id), l = this.mine; if (a.name && d.artist !== a.name) { d.artist = a.name; d.stale = true; }
    const i = l.findIndex((x) => x.id === a.id), me = { id: a.id, name: d.artist, n: d.songs.length };
    put({ mine: i < 0 ? [...l, me] : l.map((x, k) => (k === i ? me : x)) });
    if (this.id === a.id && this.at === "artist") this.draw();
  }

  // ---------------------------------------------------------------- making sense of one tracker
  digest(d, artist) {
    const all = new Map(), eras = new Map(), tabs = d.tabs.filter((t) => t.kind === "songs");
    const era = (n) => { const k = flat(n); return eras.get(k) || eras.set(k, { n: n || "No era", k, songs: [] }).get(k); };
    // the tab with the most eras sets their order; quick lists such as Recent come after
    for (const t of [...tabs].sort((a, b) => b.eras.length - a.eras.length)) for (const e of t.eras) { const x = era(e.n); for (const k of ["pic", "st", "more", "tl", "about"]) if (!x[k] && e[k]) x[k] = e[k]; }
    const core = tabs.filter((t) => !SIDE.test(t.name)), order = core.length ? [...core, ...tabs.filter((t) => !core.includes(t))] : tabs;
    for (const t of order) {
      t.list = []; const side = core.length && !core.includes(t);
      for (const x of t.songs) {
        let s = all.get(x.k);
        if (!s) { s = { ...x, gid: t.gid, in: [] }; all.set(x.k, s); s.era = era(x.e); s.side = side; if (!side) s.era.songs.push(s); s.secs = parseClock(x.len || "") || 0; s.find = flat([x.t, x.by, x.v, ...(x.alt || []), x.f, x.w, x.p, x.ref, x.e, x.sub, x.n].filter(Boolean).join(" ")); } else for (const k of Object.keys(x)) if (s[k] == null) s[k] = x[k];
        if (!s.in.includes(t.name)) s.in.push(t.name);
        t.list.push(s);
      }
    }
    const songs = [...all.values()].filter((s) => !s.side), every = [...all.values()];
    for (const s of every) s.rel = s.in.some((n) => /^\W*(released|official|discography)/i.test(n)) || /^(released|official)/i.test(s.ty || "");
    const o = { ...d, artist, songs, every, eras: [...eras.values()].filter((e) => e.songs.length), lists: tabs, texts: d.tabs.filter((t) => t.kind === "text") };
    this.match(o);
    return o;
  }
  /** Which of these songs are already in the library. */
  match(d) {
    d.stale = false;
    const by = new Map(), who = bare(d.artist);
    for (const x of lib.songs.values()) {
      if (x.loose) continue;
      let t = x.t || x.name; const cut = t.match(/^(.{2,40}?)\s+[-–—]\s+(.+)$/); if (cut && !x.t) t = cut[2];
      const v = (`${x.t || ""} ${x.name}`.match(/\bv(\d+)\b/i) || [])[1];
      for (const k of new Set([bare(t), bare(x.name.replace(/^\d+[\s.-]+/, "")), cut && bare(cut[2])])) if (k && k.length > 1) (by.get(k) || by.set(k, []).get(k)).push({ x, v, w: bare(`${x.a || ""}${x.aa || ""}${x.a ? "" : x.name}`) });
    }
    for (const s of d.every) {
      s.own = s.near = null;
      if (/^\W*$|^(unknown|untitled)$/i.test(s.t)) continue;
      const v = (s.v?.match(/\bv(\d+)\b/i) || [])[1], artists = [who, s.by && bare(s.by)].filter(Boolean);
      let best = 9;
      for (const n of [s.t, ...(s.alt || [])]) for (const c of by.get(bare(n)) || []) {
        if (c.w && !artists.some((a) => c.w.includes(a))) continue;
        if (v && c.v && v !== c.v) continue;
        const gap = s.secs && c.x.l ? Math.abs(s.secs - c.x.l) : null, sure = gap != null ? gap <= 3.5 : v ? c.v === v : true, sc = sure ? gap ?? 1 : 5;
        if (sc < best) { best = sc; s.own = sure ? c.x.id : null; s.near = sure ? null : c.x.id; }
      }
    }
    for (const e of d.eras) {
      const mine = e.songs.map((s) => lib.songs.get(s.own)).filter(Boolean), n = new Map(); e.have = mine.length;
      for (const x of new Set(mine)) if (x.cv) n.set(x.cv, (n.get(x.cv) || 0) + 1);
      e.cv = [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || null;              // the cover most of your songs from this era share
    }
    d.have = d.songs.filter((s) => s.own).length;
  }
  saved(s) { return (U().saved?.[this.id] || []).includes(s.k); }
  star(s) { const l = U().saved?.[this.id] || [], on = !l.includes(s.k); put({ saved: { ...U().saved, [this.id]: on ? [...l, s.k] : l.filter((k) => k !== s.k) } }); this.rows.draw(true); if (this.sel === s) this.detail(s, true); if (this.f.have === "saved") this.fillList(true); }

  // ---------------------------------------------------------------- one artist
  listing() { const f = this.f; return !!(f.q.trim() || f.tab || f.era || f.av || f.ql || f.ty || f.have); }
  found() {
    const d = this.d, f = this.f, w = flat(f.q).split(/\s+/).filter(Boolean);
    let l = f.tab ? d.lists.find((t) => t.name === f.tab)?.list || [] : f.era ? d.eras.find((e) => e.k === f.era)?.songs || [] : d.songs;
    l = l.filter((s) => (!f.era || s.era.k === f.era) && (!f.av || s.av === f.av) && (!f.ql || s.q === f.ql) && (!f.ty || s.ty === f.ty) && (!f.have || (f.have === "own" ? s.own : f.have === "not" ? !s.own : f.have === "saved" ? this.saved(s) : f.have === "new" ? s.nw : (s.mk || []).includes(f.have))) && w.every((k) => s.find.includes(k)));
    if (w.length && f.sort === "sheet") { const q = flat(f.q.trim()); l = [...l].sort((a, b) => rank(a) - rank(b)); function rank(s) { const t = flat(s.t); return t === q ? 0 : t.startsWith(q) ? 1 : t.includes(q) ? 2 : 3; } }
    const day = (t) => Date.parse(t || "") || 0;
    if (f.sort === "title") l = [...l].sort((a, b) => a.t.localeCompare(b.t)); if (f.sort === "new") l = [...l].sort((a, b) => Math.max(day(b.lk), day(b.rd)) - Math.max(day(a.lk), day(a.rd))); if (f.sort === "made") l = [...l].sort((a, b) => (day(a.fd) || 9e15) - (day(b.fd) || 9e15)); if (f.sort === "len") l = [...l].sort((a, b) => b.secs - a.secs);
    return l;
  }
  artist(keep) {
    const d = this.d, f = this.f; if (d.stale) this.match(d);
    const opts = (k, any) => { const m = new Map(); for (const s of d.songs) if (s[k]) m.set(s[k], (m.get(s[k]) || 0) + 1); return [["", any], ...[...m].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([v, n]) => [v, `${v} (${n.toLocaleString()})`])]; };
    const set = (x) => { Object.assign(f, x); this.detail(null); this.draw(); }, sel = (k, o, l) => { const e = select(f[k], o, (v) => set({ [k]: v }), { "aria-label": l, class: f[k] && k !== "sort" ? "set" : "" }); return o.length > 1 && e; };
    const inp = h("input", { type: "text", value: f.q, placeholder: "Songs, features, eras, notes", "aria-label": "Search this tracker", oninput: () => { const was = this.listing(); f.q = inp.value; if (was && this.listing()) this.fillList(); else { this.draw(); const n = this.main.querySelector(".seekbox input"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, onkeydown: (e) => { if (e.key === "Escape") { e.stopPropagation(); if (f.q) set({ q: "" }); else inp.blur(); } } });
    const fresh = d.songs.filter((s) => s.nw).length, marks = [...new Set(d.songs.flatMap((s) => s.mk || []))].filter((m) => MARK[m]);
    const bar = h("div", { class: "tbar" }, icb("Back", "arrow-left", () => this.back()), h("button", { type: "button", class: "tname", title: "The whole catalogue", onclick: () => { this.f = this.blank(); this.detail(null); this.draw(); } }, face(d.artist), h("b", {}, d.artist)), h("label", { class: "seekbox grow" }, icon("search"), inp),
      icb("More", "ellipsis", (e) => { const r = e.target.closest("button").getBoundingClientRect(); menu(r.left - 150, r.bottom + 4, [{ label: "Update from the sheet", icon: "refresh-cw", run: attempt(() => this.show({ id: this.id, name: d.artist }, true)) }, { label: "Open the spreadsheet", icon: "external-link", run: attempt(() => api("trackweb", { id: this.id })) }, { label: "Tag all my songs from this", icon: "tag", off: !d.have, run: () => this.tagFrom(d.songs.filter((s) => s.own)) }]); }));
    const filters = h("div", { class: "tflt" }, sel("tab", [["", "Every section"], ...d.lists.map((t) => [t.name, `${t.name} (${t.list.length.toLocaleString()})`])], "Section"), sel("era", [["", "Every era"], ...d.eras.map((e) => [e.k, e.n])], "Era"), sel("av", opts("av", "Any version"), "Available version"), sel("ql", opts("q", "Any quality"), "Quality"), sel("ty", opts("ty", "Any type"), "Type"),
      sel("have", [["", "Everything"], ["own", `In my library (${d.have.toLocaleString()})`], ["not", "Not in my library"], ["saved", "Starred"], ...(fresh ? [["new", `New on the tracker (${fresh})`]] : []), ...marks.map((m) => [m, MARK[m][1]])], "Show"),
      h("div", { class: "spc" }), this.listing() && sel("sort", [["sheet", "Tracker order"], ["title", "By title"], ["new", "Newest first"], ["made", "Oldest recording first"], ["len", "Longest"]], "Order"), this.listing() && icb("Clear the filters", "x", () => { this.f = this.blank(); this.detail(null); this.draw(); }));
    if (this.listing()) { this.main.replaceChildren(bar, filters, this.rows.el); this.fillList(keep); return; }
    const top = this.main.querySelector(".tscr")?.scrollTop;
    const line = (n, c, run, ic) => h("button", { type: "button", class: "tsec", onclick: run }, ic && icon(ic), h("span", {}, n), h("span", { class: "dim" }, c), icon("chevron-down"));
    const big = [...d.lists].filter((t) => t.list.length), more = big.length > 8 && !this.allTabs;
    const scr = h("div", { class: "tscr" },
      h("div", { class: "thead" }, face(d.artist, "big"), h("div", { class: "ct" }, h("h2", {}, d.artist), h("p", { class: "dim" }, `${count(d.songs.length, "song")} across ${count(d.eras.length, "era")}`), h("p", {}, d.have ? `You have ${count(d.have, "of them", "of them")}` : lib.songs.size ? "None of these are in your library yet" : "Add your music folder in Library to see which ones you have"), d.have > 0 && h("div", { class: "row wrap" }, btn("Play what I have", "play", () => this.play(d.songs.filter((s) => s.own), 0), "main"), btn("Tag them from this", "tag", () => this.tagFrom(d.songs.filter((s) => s.own)))))),
      h("h3", {}, "Sections"), h("div", { class: "tsecs" }, fresh > 0 && line("New since you last looked", fresh.toLocaleString(), () => set({ have: "new" }), "clock"), (more ? big.slice(0, 8) : big).map((t) => line(t.name, t.list.length.toLocaleString(), () => set({ tab: t.name }))), more && line("Show every section", big.length, () => { this.allTabs = true; this.draw(true); }), (this.allTabs || big.length <= 8) && d.texts.map((t) => line(t.name, "Guide", () => this.guide(t), "info"))),
      h("h3", {}, "Eras"), h("div", { class: "ecards" }, d.eras.map((e) => h("button", { type: "button", class: "ecard", onclick: () => set({ era: e.k }) }, eraArt(e), h("b", {}, e.n), h("span", { class: "dim" }, e.have ? `${e.have} of ${count(e.songs.length, "song")}` : count(e.songs.length, "song")), h("i", { class: "bar", style: { "--v": e.have / e.songs.length } })))));
    this.main.replaceChildren(bar, filters, scr); if (keep && top) scr.scrollTop = top;
  }
  fillList(keep) {
    const d = this.d, f = this.f, l = (this.list = this.found()), head = [], e = f.era && d.eras.find((x) => x.k === f.era), own = l.filter((s) => s.own);
    if (e && !f.q && !f.tab) {
      const open = (t, b) => b && h("details", {}, h("summary", {}, t), h("p", { class: "tx" }, b));
      head.push(h("div", { class: "chead era" }, eraArt(e, "big"), h("div", { class: "ct" }, h("h2", {}, e.n), e.more?.length > 0 && h("p", { class: "dim" }, e.more.map((m) => m.replace(/^\((.*)\)$/, "$1")).join(", ")), h("p", {}, `${count(e.songs.length, "song")}${e.have ? `, ${e.have} in your library` : ""}`), e.st && h("p", { class: "dim small st" }, e.st.replace(/\s*\n\s*/g, ", ")),
        own.length > 0 && h("div", { class: "row wrap" }, btn("Play what I have", "play", () => this.play(l, 0), "main"), btn("Tag them from this", "tag", () => this.tagFrom(own))), h("div", { class: "eabout" }, open("Timeline", e.tl), open("About this era", e.about)))));
    } else head.push(h("p", { class: "tcount dim" }, count(l.length, "song"), own.length > 0 && `, ${own.length} in your library`, own.length > 0 && btn("Play them", "play", () => this.play(l, 0), "ghost sm")));
    this.rows.set(l, l.length ? head : [...head, h("p", { class: "nil dim" }, f.have === "saved" ? "Nothing starred yet. Press the star beside a song." : f.q ? `Nothing matches “${f.q}”` : "Nothing fits those filters")], keep);
  }
  play(l, i) { const ids = l.filter((s) => s.own).map((s) => s.own), at = l[i]?.own; music.start([...new Set(ids)], Math.max(0, at ? [...new Set(ids)].indexOf(at) : 0), false); }
  credits(s) { return [s.by && `By ${s.by}`, s.f && `feat. ${s.f}`, s.w && `with ${s.w}`, s.p && `prod. ${s.p}`, s.ref && `ref. ${s.ref}`].filter(Boolean).join(", ") || (s.alt?.length ? s.alt.join(", ") : ""); }
  marks(s) { return (s.mk || []).filter((m) => MARK[m]).map((m) => h("i", { class: `mk ${m}`, title: MARK[m][1] }, icon(MARK[m][0]))); }
  row(s, i) {
    const x = s.own && lib.songs.get(s.own), on = x && music.song?.id === x.id, bad = /not available|unavailable|confirmed|rumou?red/i.test(`${s.q || ""} ${s.av || ""}`);
    const r = h("div", { class: "song trow" + (on ? " on" : "") + (on && music.playing ? " going" : "") + (this.sel === s ? " sel" : "") + (x ? " own" : "") + (bad && !x ? " far" : ""), "data-i": i, role: "listitem", tabIndex: 0, onclick: (e) => { if (!e.target.closest("button")) this.detail(this.sel === s ? null : s); }, ondblclick: (e) => { if (x && !e.target.closest("button")) this.play(this.list, i); },
      onkeydown: (e) => { if (e.target !== r) return; if (e.key === "Enter") this.detail(s); else if (e.key === "ArrowDown" || e.key === "ArrowUp") { const j = i + (e.key === "ArrowDown" ? 1 : -1); if (j >= 0 && j < this.list.length) { this.rows.see(j); this.rows.draw(); this.rows.in.querySelector(`[data-i="${j}"]`)?.focus({ preventScroll: true }); if (this.sel) this.detail(this.list[j]); } } else return; e.preventDefault(); e.stopPropagation(); }, oncontextmenu: (e) => { e.preventDefault(); this.songMenu(e, s); } },
      x ? h("button", { type: "button", class: "ca", tabIndex: -1, "aria-label": on && music.playing ? "Pause" : `Play ${s.t}`, onclick: () => (on ? music.toggle() : this.play(this.list, i)) }, x.cv ? h("div", { class: "cv" }, h("img", { class: "in", src: art(x), alt: "" })) : eraArt(s.era, "", 160), h("i", { class: "eqz" }, h("i"), h("i"), h("i")), icon(on && music.playing ? "pause" : "play")) : eraArt(s.era, "ca0", 160),
      h("div", { class: "a" }, h("b", {}, s.t, s.v && h("em", { class: "ver" }, s.v), this.marks(s), s.nw && h("em", { class: "ver new1" }, "New")), h("span", {}, this.credits(s) || (this.f.era ? s.ty || s.av || "" : s.era.n))), h("span", { class: "b" }, this.f.era ? s.sub || "" : s.era.n), h("span", { class: "b q" }, s.q || s.av || ""), h("span", { class: "own1" }, x ? h("span", { title: "In your library" }, icon("check")) : s.near ? h("span", { class: "dim", title: "You have another version" }, icon("layers")) : ""),
      icb(this.saved(s) ? "Remove the star" : "Star", "star", () => this.star(s), "hb" + (this.saved(s) ? " liked" : "")), h("span", { class: "d" }, s.secs ? clock(s.secs, 0) : ""), icb("More", "ellipsis", (e) => this.songMenu(e, s), "mb"));
    return r;
  }
  songMenu(e, s) {
    const r = e.clientX ? null : e.target.closest("button,.song").getBoundingClientRect(), near = s.own || s.near;
    menu(e.clientX || r.left, e.clientY || r.bottom + 4, [s.own && { label: "Play", icon: "play", run: () => this.play([s], 0) }, s.own && { label: "Add to the queue", icon: "list-plus", run: () => { music.add([s.own]); toast(`Added ${s.t} to the queue`); } }, { label: "Details", icon: "info", run: () => this.detail(s) }, { label: this.saved(s) ? "Remove the star" : "Star", icon: "star", run: () => this.star(s) }, null,
      near && { label: "Fill in my file's tags", icon: "tag", run: () => this.tagFrom([s]) }, { label: "Tag a file with this", icon: "folder-open", run: attempt(() => this.tagFile(s)) }, s.rel && { label: "Find in Grab", icon: "download", run: () => this.grab(s) }, { label: "Copy the name", icon: "copy", run: attempt(() => navigator.clipboard.writeText(this.titleOf(s))) }, { label: "Show in the spreadsheet", icon: "external-link", run: attempt(() => api("trackweb", { id: this.id, gid: s.gid, row: s.r })) }].filter((x) => x !== false && x !== undefined && x !== ""));
  }
  grab(s) { go("grab"); S.pages.grab.ask(`${s.by || this.d.artist} ${s.t}`); }
  detail(s, still) {
    const was = this.sel; this.sel = s; this.el.classList.toggle("det", !!s); this.det.inert = !s;
    if (!s) { if (was) this.rows.draw(true); return; }
    const d = this.d, f = [["Era", s.era.n + (s.sub ? `, ${s.sub}` : "")], ["Also called", s.alt?.join(", ")], ["Features", s.f], ["With", s.w], ["Producer", s.p], ["Reference", s.ref], ["Length", s.secs ? clock(s.secs, 0) : ""], ["Type", s.ty], ["Available", s.av], ["Quality", s.q], ["Recorded", s.fd], ["Previewed", s.pv], ["Leaked", s.lk], ["Released", s.rd], ["Listed in", s.in.join(", ")]].filter((x) => x[1]);
    const near = s.own || s.near, x = near && lib.songs.get(near);
    this.det.replaceChildren(h("div", { class: "lh" }, h("div", {}), icb(this.saved(s) ? "Remove the star" : "Star", "star", () => this.star(s), "hb" + (this.saved(s) ? " liked" : "")), icb("Close", "x", () => this.detail(null))),
      h("div", { class: "tdb" }, s.own && x?.cv ? h("div", { class: "cv big" }, h("img", { class: "in", src: art(x, 480), alt: "" })) : eraArt(s.era, "big"), h("h2", {}, s.t, s.v && h("em", { class: "ver" }, s.v), this.marks(s)), h("p", { class: "dim" }, s.by ? `${s.by}, on ${d.artist}'s tracker` : d.artist),
        x ? h("div", { class: "mineb" }, icon(s.own ? "check" : "layers"), h("span", {}, s.own ? "In your library" : "You have another version", h("small", { class: "dim" }, x.name)), icb("Play", "play", () => music.start([x.id], 0, false)), icb("Fill in its tags from this", "tag", () => this.tagFrom([s]))) : null,
        h("dl", {}, f.flatMap(([a, b]) => [h("dt", {}, a), h("dd", {}, b)])), s.n && h("h3", {}, "Notes"), s.n && h("p", { class: "tx" }, s.n),
        h("div", { class: "row wrap" }, s.rel && btn("Find in Grab", "download", () => this.grab(s)), btn("Tag a file with this", "tag", attempt(() => this.tagFile(s))), btn("Spreadsheet", "external-link", attempt(() => api("trackweb", { id: this.id, gid: s.gid, row: s.r })), "ghost"))));
    if (was !== s) { this.rows.draw(true); if (was && !still) move(this.det.querySelector(".tdb"), [{ opacity: .2 }, { opacity: 1 }], { duration: 200 }); }
  }
  guide(t) { const d = modal(t.name, h("div", { class: "guide" }, t.rows.map((r) => h("div", {}, h("b", {}, r[0]), r.length > 1 && h("span", {}, r.slice(1).join("\n")))))); d.classList.add("big"); }

  // ---------------------------------------------------------------- tags from the tracker
  titleOf(s) { return `${s.t}${s.v ? ` [${s.v}]` : ""}${s.f ? ` (feat. ${s.f})` : ""}`; }
  async tagFile(s) { const f = (await pick(["audio"], "Which file is this song?"))[0]; if (f) this.tagFrom([s], f); }
  tagFrom(l, file) {
    const o = { title: true, artist: true, album: true, composer: true, date: true, cover: true, blank: false, ...U().tag }, t = (k, label, note) => check(label, o[k], (v) => { o[k] = v; put({ tag: { ...o } }); }, note);
    const x = l[0], ex = l.length === 1;
    const d = modal(ex ? `Tags for ${x.t}` : `Tags for ${count(l.length, "song")}`, h("p", { class: "dim" }, "Pick what to take from the tracker. It opens in Tags for you to look over, and nothing changes until you save."),
      h("div", { class: "tchk" }, t("title", "Title and features", ex && this.titleOf(x)), t("artist", "Artist", ex && (x.by || this.d.artist) + (x.w ? `, ${x.w}` : "")), t("album", "Era as the album", ex && x.era.n), t("composer", "Producer as the composer", ex && (x.p || "Not listed")), t("date", "Year", ex && (this.year(x) || "Not listed")), t("cover", "Era artwork as the cover", ex && !x.era.pic && (x.era.cv ? "The one most of your songs from this era have" : "This era has no artwork")), t("blank", "Only fill in what's empty")),
      h("div", { class: "row" }, btn("Open in Tags", "tag", attempt(async () => { d.close(); await this.fillTags(l, o, file); }), "main")));
  }
  year(s) { return ((s.rd || s.fd || "").match(/\b(19|20)\d\d\b/) || [])[0] || ""; }
  async fillTags(l, o, file) {
    if (l.length > 2000) throw new Error("Choose 2,000 songs or fewer");
    const pairs = []; for (const s of l) pairs.push([s, file || await api("libopen", { id: s.own || s.near })]);
    const bad = pairs.filter((p) => p[1].error); if (bad.length === pairs.length) throw new Error(bad[0][1].error);
    const T = S.pages.tags, artist = this.d.artist; await T.use(pairs.map((p) => p[1].id).filter(Boolean));
    const pics = new Map(); if (o.cover) for (const e of new Set(l.map((s) => s.era))) if (e.pic || e.cv) pics.set(e, await api("trackart", { pic: e.pic || "", cv: e.cv || "" }).then((r) => r.id, () => null));
    // a song that was already open there keeps its place, so find it by where it is
    const by = new Map(pairs.map(([s, f]) => [f.id, s])), place = new Map(file ? [] : l.map((s) => { const x = lib.songs.get(s.own || s.near); return [`${x.dir}\\${x.name}.${x.e}`, s]; })), rows = [];
    for (const r of T.rows) { const s = by.get(r.id) || (!r.copy && place.get(`${r.dir}\\${r.stem}.${r.ext}`)); if (s) { by.set(r.id, s); rows.push(r); } }
    if (!rows.length) throw new Error("Those files are already open in Tags. Clear them there first");
    T.sel = new Set(rows.map((r) => r.id)); T.cur = rows[0].id;
    const n = T.edit(rows, (r) => {
      const s = by.get(r.id), put1 = (k, v) => { if (v && !(o.blank && T.get(r, k))) r.n[k] = v; };
      if (o.title) put1("title", this.titleOf(s)); if (o.artist) { put1("artist", (s.by || artist) + (s.w ? `, ${s.w}` : "")); put1("albumartist", s.by || artist); } if (o.album) put1("album", s.era.n); if (o.composer) put1("composer", s.p); if (o.date) put1("date", this.year(s));
      const c = o.cover && pics.get(s.era); if (c && !(o.blank && r.cover)) { r.nc = c; r.max = 0; }
    });
    toast(n ? `Filled in ${count(n, "song")}. Look them over, then save` : "Those tags already match the tracker");
  }
}
