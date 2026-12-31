// Artists: the people you follow, with their songs, albums, singles and videos from YouTube Music, saved into your library when you ask.
import { KEY, S, api, attempt, btn, check, clock, emptyState, field, h, icon, iconBtn, jobs, modal, onJob, onNews, select, toast } from "./core.js";
import { level, menu, move, still } from "./motion.js";
import { lib, music, onMusic, saveLists } from "./music.js";
import { LOUDER, RATES, louderNote, upscale } from "./grab.js";
import { quality } from "./film.js";
import { fromArt, lend, paint, worn } from "./themes.js";
import { bare, flat, hue } from "./trackers.js";

const U = () => (S.settings.ui?.artists || {});
let ktm;
function put(x) { S.settings.ui = { ...S.settings.ui, artists: { ...U(), ...x } }; clearTimeout(ktm); ktm = setTimeout(() => api("settings", { ui: S.settings.ui }).catch(() => {}), 300); }
const count = (n, one, many = one + "s") => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const icb = (tip, ic, fn, cls = "", p = {}) => iconBtn(tip, ic, fn, `ghost ${cls}`, p);
const busy = (j) => !!j && ["waiting", "running"].includes(j.state);
const web = (v) => `https://music.youtube.com/watch?v=${v}`;
const kept = (id) => (id ? `/artist/${id}?k=${encodeURIComponent(KEY)}` : null);
const long = (s) => { const m = Math.round(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr ${m % 60} min`; };
/** Google's covers come in whatever size the address asks for. */
const sized = (u, n) => (/googleusercontent\.com|ggpht\.com/.test(u || "") ? u.replace(/=[wsh]\d+[^/]*$/, `=w${n}-h${n}-l90-rj`) : u);
/** YouTube Music says "monthly audience" where everyone else says listeners. */
const heard = (s) => (s || "").replace(/\bmonthly audience\b/i, "monthly listeners");
/** How far an album's colours reach: the whole window, only its page, or nowhere. */
export const DYES = [["all", "Whole window"], ["page", "Only the page"], ["off", "Off"]];
export const dye = () => U().dye || "all";
export const setDye = (v) => { put({ dye: v }); S.pages.player?.ar?.colour(); };
/** An album's name without what stores add to it, so that "Solo - Single" is "Solo", and with `base` a deluxe edition is its album. */
const named = (t, base) => { const x = String(t || "").replace(/\s+[-\u2013]\s+(single|ep)\s*$/i, ""); return bare(base ? x.replace(/\s*[([][^)\]]*\b(deluxe|edition|expanded|extended|bonus|complete|remaster(ed)?)\b[^)\]]*[)\]]/gi, "") : x) || flat(t).trim(); };
/** Whether two names are the same album written a little differently: a slip or two, or "Vol. 1" left out. Other numbers have to agree. */
function near(a, b) {
  const vol = /\W*\b(vol(ume)?|pt|part)\b\W*(\d+)\W*$/i, [p, q] = [a, b].map((t) => String(t).match(vol)?.[3]); if (p && q && p !== q) return false;
  const [m, n] = [a, b].map((t) => named(String(t).replace(vol, ""), true)), num = (t) => t.replace(/\D+/g, " ").trim(); if (m === n) return true;
  if (Math.min(m.length, n.length) < 7 || Math.abs(m.length - n.length) > 2 || num(m) !== num(n)) return false;
  let row = Array.from({ length: n.length + 1 }, (_, i) => i);
  for (let i = 1; i <= m.length; i++) { const next = [i]; for (let k = 1; k <= n.length; k++) next[k] = Math.min(next[k - 1] + 1, row[k] + 1, row[k - 1] + (m[i - 1] !== n[k - 1])); row = next; }
  return row[n.length] <= (m.length < 12 ? 1 : 2);
}
export const strict = () => !!U().strict;
/** The switch for it, the same in Settings and under How songs are saved. */
export const strictSwitch = () => check("Only count released copies as songs you have", strict(), (v) => { put({ strict: v }); const a = S.pages.player?.ar; if (a?.at.k !== "home") a?.marks(); }, "On artist pages, a file counts only if the album in its tags is by that artist and really has the song. Leaks and files without an album don't, so the released song can be saved or streamed instead");
const LISTS = { albums: "Albums", singles: "Singles & EPs", videos: "Music videos", live: "Live performances", top: "Top songs" };

function cover(u, n = 400, cls = "", ic = "disc-3") {
  const e = h("div", { class: `cv ${cls}` }, icon(ic));
  if (/^(https:|\/artist\/)/.test(u || "")) { const i = h("img", { alt: "", loading: "lazy", decoding: "async", draggable: false, referrerPolicy: "no-referrer", onload: () => i.classList.add("in"), onerror: () => i.remove() }); i.src = sized(u, n); e.append(i); if (i.complete && i.naturalWidth) i.classList.add("in"); }
  return e;
}
/** An artist's picture, over their first letter until it arrives. */
function face(a, n = 480) {
  const e = cover(a.face ? kept(a.face) : a.pic, n, "round fc0"); e.style.setProperty("--fh", hue(a.name));
  e.firstChild.replaceWith(h("b", {}, a.name.replace(/[^\p{L}\p{N}$]/gu, "").slice(0, 1).toUpperCase() || "?")); return e;
}

export class Artists {
  constructor(page) {
    this.page = page; this.trail = [{ k: "home" }]; this.people = new Map(); this.albums = new Map(); this.tops = new Map(); this.vids = new Map(); this.asked = new Map(); this.jobs = new Map(); this.byJob = new Map(); this.zips = new Map(); this.picked = new Map(); this.wishes = []; this.dyes = new Map(); this.lost = new Set(); this.q = ""; this.hits = null;
    this.back0 = icb("Back", "arrow-left", () => this.back(), "round1"); this.barN = h("b", {}); this.starB = icb("", "star", () => this.star(this.who), "round1 hb"); this.allB = icb("Save everything", "download", () => this.everything(this.who), "round1"); this.moreB = icb("More", "ellipsis", (e) => this.artistMenu(e, this.who), "round1");
    this.bar = h("div", { class: "abar", hidden: true }, this.back0, this.barN, h("div", { class: "spc" }), this.starB, this.allB, this.moreB);
    this.dyeE = h("div", { class: "dye", "aria-hidden": "true" }); this.aph = h("div", { class: "aph" }); this.main = h("div", { class: "tmain" });
    this.pickN = h("b", {}); this.pickB = h("div", { class: "pickbar glass", role: "toolbar", "aria-label": "Picked albums", inert: true }, this.pickN, btn("Save songs", "download", attempt(() => this.takePicked(false)), "main"), btn("Save as zip", "archive", attempt(() => this.takePicked(true))), btn("Add to a playlist", "list-plus", attempt(() => this.listPicked())), icb("Stop picking", "x", () => this.unpick()));
    this.el = h("div", { class: "trk arts", hidden: true }, this.dyeE, this.aph, this.main, this.bar, this.pickB);
    onNews("artist", (m) => { if (this.people.has(m.id)) this.person(m.id, true).then(() => { if (this.at.k === "artist" && this.at.id === m.id) this.draw(true); }).catch(() => {}); });
    onNews("tool", (m) => { if (this.getB) this.getB.querySelector(".l").textContent = `Getting yt-dlp, ${Math.round(m.p * 100)}%`; });
    onMusic((w) => { if (w === "library") { this.index = null; this.settle(); } if (this.shown() && ["library", "song", "state"].includes(w)) this.marks(); });
    onJob((j) => { if (j.kind === "zip") { const id = [...this.zips].find(([, x]) => x.id === j.id)?.[0]; if (id) { this.zips.set(id, j); this.albumActs(); } return; } const v = this.byJob.get(j.id); if (!v) return; const was = this.jobs.get(v); this.jobs.set(v, j); if (was?.state !== j.state) { this.marks(v); this.settle(); } else this.el.querySelectorAll(`[data-v="${v}"] .ring`).forEach((r) => r.style.setProperty("--p", j.progress)); });
  }
  get at() { return this.trail.at(-1); }
  get mine() { return U().mine || []; }
  get who() { return this.at.id && this.at.k !== "album" ? this.people.get(this.at.id) || this.at.card : this.people.get(this.at.from) || null; }
  shown() { return !this.el.hidden && S.tab === "player" && !this.page.now; }
  open() { this.draw(true); }
  /** Show what changed while this was out of sight, such as another song. */
  seen() { if (this.shown()) this.marks(); }
  /** Past the favourites, the photos and covers have the wall to themselves. */
  get bare() { return this.at.k !== "home" && this.at.k !== "find"; }
  key(e) {
    if (e.key === "Escape" && this.picked.size) { this.unpick(); return true; }
    if (e.key === "Escape" && this.trail.length > 1) { this.back(); return true; }
    if (e.key === "/" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f")) { this.find(); return true; }
    return false;
  }

  // ---------------------------------------------------------------- moving between pages
  go(to, from) {
    this.at.top = this.scr?.scrollTop || 0; const r = from?.getBoundingClientRect();
    this.trail.push(to); if (to.k !== "list") this.unpick(); this.draw(false, r);
  }
  back() {
    if (this.trail.length < 2) return;
    if (this.at.k !== "list") this.unpick(); const was = this.trail.pop(), big = this.main.querySelector(".cv.big"), r = was.k === "album" && big?.getBoundingClientRect();
    this.draw(true, r, was.id);
  }
  draw(keep, from, id) {
    const a = this.at, my = (this.my = (this.my || 0) + 1), deep = !["home", "find"].includes(a.k), again = this.scr && this.drawn === a ? this.scr.scrollTop : a.top || 0;
    this.drawn = a; this.scr = null; this.backing(a.k === "artist" ? this.people.get(a.id) : null); this.colour();
    this.el.classList.toggle("deep", deep); this.page.libEl.classList.toggle("over", deep && !this.el.hidden); this.bar.hidden = !deep;
    if (deep) this.el.style.setProperty("--hh", `${this.page.libEl.firstChild.offsetHeight || 70}px`);
    ({ home: () => this.home(), find: () => this.findPage(), artist: () => this.artist(a, my), list: () => this.list(a, my), album: () => this.album(a, my) })[a.k]();
    this.scr = this.main.querySelector(".ascr,.cards,.hubl");
    if (this.scr) { this.scr.scrollTop = keep ? again : 0; if (deep) { this.scr.addEventListener("scroll", () => this.slide(), { passive: true }); this.slide(); } }
    this.drawBar(); level();
    // a cover travels between its place on a shelf and the top of its own page
    const to = from && (id ? [...this.main.querySelectorAll("[data-id]")].find((x) => x.dataset.id === id)?.querySelector(".cv") : this.main.querySelector(".cv.big"));
    if (from?.width && to) { const b = to.getBoundingClientRect(); if (b.width && b.bottom > 0 && b.top < innerHeight) { to.classList.add("fly"); const m = move(to, [{ transform: `translate(${from.left - b.left}px,${from.top - b.top}px) scale(${from.width / b.width})`, transformOrigin: "0 0" }, { transform: "none", transformOrigin: "0 0" }], { duration: 460 }); m ? (m.onfinish = () => to.classList.remove("fly")) : to.classList.remove("fly"); } }
    if (this.moved !== a) { this.moved = a; for (const [i, x] of [...this.main.querySelectorAll("[data-in]")].slice(0, 9).entries()) move(x, [{ opacity: 0, transform: `translateY(${keep ? 0 : 16}px)` }, { opacity: 1, transform: "none" }], { duration: 380, delay: i * 38, fill: "backwards" }); }
  }
  /** The big photo sits behind the page, so it can run under the scroll bar and to every edge. */
  backing(p) {
    const id = p?.hero || ""; if (this.aph.dataset.id === id) return; this.aph.dataset.id = id;
    const old = [...this.aph.children]; if (!id) return this.aph.replaceChildren();
    const i = h("div", {}), m = h("img", { alt: "", draggable: false, decoding: "async", onload: () => { i.classList.add("in"); setTimeout(() => old.forEach((o) => o.remove()), 600); }, onerror: () => { i.remove(); old.forEach((o) => o.remove()); } }), far = h("img", { alt: "", class: "far", draggable: false, decoding: "async" }); m.src = far.src = kept(id); i.append(far, m); this.aph.append(i);
  }
  /** The photo drifts and fades as the page moves over it, and the name turns up in the bar. */
  slide() {
    const t = this.scr.scrollTop, hero = this.main.querySelector(".ahero"), H = hero?.offsetHeight || 0;
    this.scr.style.setProperty("--mt", `${Math.min(1, t / (hero ? 180 : 40))}`);
    if (hero) { this.aph.style.transform = still() ? `translateY(${-t}px)` : `translateY(${-t * .55}px)`; this.aph.style.opacity = Math.max(0, 1 - t / (H * .92)); }
    this.bar.classList.toggle("named", t > (hero ? H - 130 : (this.main.querySelector(".chead")?.offsetHeight || 60) - 20));
  }
  /** An open album lends its colours to the page or to the whole window, and takes them back when you leave it. While Appearance is open, the window shows the person's own theme. */
  async colour() {
    const a = this.at, how = dye(), pic = a.k === "album" && how !== "off" && !S.dressing && this.shown() ? (this.albums.get(a.id) || a.card).pic || a.card.pic : "", base = worn(), key = pic ? `${how}|${pic}|${base.id}|${base.mode}|${base.room}` : "";
    if (this.dyed === key) return; this.dyed = key; let t = null;
    if (pic) {
      const k = `${pic}|${base.id}|${base.mode}|${base.room}`; t = this.dyes.get(k);
      if (!t) try {
        const i = new Image(), c = document.createElement("canvas"), g = c.getContext("2d", { willReadFrequently: true }); c.width = c.height = 32; i.crossOrigin = "anonymous"; i.referrerPolicy = "no-referrer"; i.src = sized(pic, 96); await i.decode();
        g.drawImage(i, 0, 0, 32, 32); t = fromArt(g.getImageData(0, 0, 32, 32).data, base); this.dyes.set(k, t);
      } catch { /* no picture, so the window keeps its own colours */ }
      if (this.dyed !== key) return; if (!t) this.dyed = null;
    }
    lend(t && how === "all" ? t : null);
    const st = this.el.style, v = t && how === "page" ? paint(t) : {}; for (const x of this.vars || []) st.removeProperty(x);
    if (v["--dim"]) Object.assign(v, { "--tone": v["--player"], "--hue": v["--h-player"] }); this.vars = Object.keys(v); for (const x of this.vars) st.setProperty(x, v[x]);
    this.el.classList.toggle("dyed", !!t); if (t) t.back.forEach((x, i) => this.dyeE.style.setProperty(`--d${i + 1}`, x));       // when it goes, the wash fades out in the colours it had
  }
  drawBar() {
    const a = this.at, p = this.who, on = p && this.liked(p.id);
    this.barN.textContent = a.k === "album" ? a.card.t : a.k === "list" ? `${p?.name || ""}, ${LISTS[a.what]}` : p?.name || "";
    this.starB.hidden = this.moreB.hidden = !p; this.allB.hidden = a.k === "album" || !this.people.get(p?.id)?.out.length; if (!p) return;
    this.starB.classList.toggle("liked", on); this.starB.dataset.tip = on ? `Take ${p.name} off your artists` : `Add ${p.name} to your artists`; this.starB.setAttribute("aria-label", this.starB.dataset.tip); this.starB.setAttribute("aria-pressed", !!on);
  }

  // ---------------------------------------------------------------- getting things, once each
  once(k, get) { let p = this.asked.get(k); if (!p) { p = get().finally(() => this.asked.delete(k)); this.asked.set(k, p); } return p; }
  person(id, again, refresh) {
    if (this.people.has(id) && !again) return Promise.resolve(this.people.get(id));
    return this.once(`p${id}`, async () => {
      const d = await api("artistopen", { id, refresh: !!refresh });
      d.albums = d.out.filter((x) => x.kind === "Album"); d.singles = d.out.filter((x) => x.kind !== "Album"); this.people.set(id, d);
      const l = this.mine, i = l.findIndex((x) => x.id === id); if (i >= 0 && (l[i].face !== d.face || l[i].name !== d.name || l[i].aud !== d.aud)) put({ mine: l.map((x, k) => (k === i ? this.brief(d) : x)) });
      return d;
    });
  }
  record(id) { return this.albums.has(id) ? Promise.resolve(this.albums.get(id)) : this.once(`a${id}`, async () => { const d = await api("artistalbum", { id }); for (const x of d.songs) Object.assign(x, { al: x.al || d.t, alid: id }); this.albums.set(id, d); return d; }); }
  topOf(p) { return this.tops.has(p.id) ? Promise.resolve(this.tops.get(p.id)) : this.once(`t${p.id}`, async () => { const have = new Map(p.top.map((x) => [bare(x.t), x])), seen = new Set();
    const l = (p.topId ? (await api("artistsongs", { id: p.topId })).songs : p.top).map((x) => (x.alid ? x : have.get(bare(x.t)) || x)).filter((x) => !seen.has(x.v) && seen.add(x.v));      // the song itself rather than its music video
    this.tops.set(p.id, l.length ? l : p.top); return this.tops.get(p.id); }); }
  /** Every music video: the page's own ten, which say how often they were watched, and then the rest. */
  videosOf(p) { return this.vids.has(p.id) || !p.vidsId ? Promise.resolve(this.vids.get(p.id) || p.videos) : this.once(`v${p.id}`, async () => { const l = (await api("artistvideos", { id: p.vidsId })).videos, len = new Map(l.map((x) => [x.v, x.secs])), have = new Set(p.videos.map((x) => x.v));
    const all = [...p.videos.map((x) => ({ ...x, secs: len.get(x.v) || 0 })), ...l.filter((x) => !have.has(x.v) && have.add(x.v))]; this.vids.set(p.id, all); return all; }); }

  // ---------------------------------------------------------------- favourites
  brief(p) { return { id: p.id, name: p.name, face: p.face || "", aud: p.aud || p.sub || "" }; }
  liked(id) { return this.mine.some((x) => x.id === id); }
  star(p) {
    if (!p) return; const was = this.mine, on = !this.liked(p.id);
    put({ mine: on ? [...was, this.brief(p)] : was.filter((x) => x.id !== p.id) });
    if (on && !p.face) this.person(p.id).then((d) => { put({ mine: this.mine.map((x) => (x.id === d.id ? this.brief(d) : x)) }); if (this.at.k === "home") this.draw(true); }).catch(() => {});
    toast(on ? `Added ${p.name} to your artists` : `Took ${p.name} off your artists`, false, on ? null : { label: "Undo", run: () => { put({ mine: was }); this.stars(); } }); this.stars(p.id);
  }
  stars(id) {
    if (this.at.k === "home") this.draw(true); this.drawBar();
    for (const b of this.el.querySelectorAll("[data-star]")) { const on = this.liked(b.dataset.star); b.classList.toggle("liked", on); b.setAttribute("aria-pressed", on); b.dataset.tip = on ? "Take off your artists" : "Add to your artists"; if (b.dataset.star === id && on) move(b.querySelector("svg"), [{ transform: "scale(.6) rotate(-40deg)" }, { transform: "none" }], { duration: 460 }); }
  }
  starBtn(p, cls = "") { return icb(this.liked(p.id) ? "Take off your artists" : "Add to your artists", "star", (e) => { e.stopPropagation(); this.star(p); }, `hb ${cls}` + (this.liked(p.id) ? " liked" : ""), { "data-star": p.id, "aria-pressed": this.liked(p.id), "aria-label": `${p.name} in your artists` }); }
  home() {
    const l = this.mine;
    if (!l.length) {
      this.main.replaceChildren(emptyState({ title: "Keep your favorite artists here", text: "Follow an artist to browse their top songs, albums, singles and videos from YouTube Music. Play them straight away, or save what you like and it arrives in your library with its cover, album and track number.", tone: "player", left: ["Albums", "Singles", "Videos"], right: ["Browse", "Play", "Save"], buttons: [btn("Find an artist", "search", () => this.find(), "main")] }));
      return;
    }
    const card = (a) => h("div", { class: "card", "data-in": "" }, h("button", { type: "button", class: "cb round", "aria-label": `Open ${a.name}`, onclick: () => this.show(a), onpointerenter: () => this.soon(() => this.person(a.id)), onpointerleave: () => clearTimeout(this.stm), oncontextmenu: (e) => { e.preventDefault(); this.artistMenu(e, a); } }, face(a)), h("b", {}, a.name), h("span", { class: "dim" }, heard(a.aud)), icb(`More for ${a.name}`, "ellipsis", (e) => this.artistMenu(e, a), "cm"));
    this.main.replaceChildren(h("div", { class: "cards" }, l.map(card), h("div", { class: "card", "data-in": "" }, h("button", { type: "button", class: "cb round newc", "aria-label": "Find more artists", onclick: () => this.find() }, h("div", { class: "cv round" }, icon("plus"))), h("b", {}, "More artists"))));
  }
  show(a) { this.go({ k: "artist", id: a.id, card: a }); }
  /** Fetch what the pointer rests on, so that opening it doesn't wait. */
  soon(f) { clearTimeout(this.stm); this.stm = setTimeout(() => f().catch(() => {}), 140); }
  artistMenu(e, a) {
    if (!a) return; const r = e.clientX && e.type === "contextmenu" ? null : e.target.closest("button").getBoundingClientRect(), mine = this.liked(a.id), here = this.at.k !== "home";
    menu(r ? Math.max(8, r.right - 230) : e.clientX, r ? r.bottom + 4 : e.clientY, [!here && { label: "Open", icon: "disc-3", run: () => this.show(a) }, { label: "Look for new releases", icon: "refresh-cw", run: attempt(async () => { await this.person(a.id, true, true); this.tops.delete(a.id); this.vids.delete(a.id); if (this.at.k !== "home") this.draw(true); toast(`${a.name} is up to date`); }) }, { label: "Open in YouTube Music", icon: "external-link", run: () => open(`https://music.youtube.com/channel/${a.id}`, "_blank", "noopener") }, { label: "How songs are saved", icon: "sliders-horizontal", run: () => this.how() }, { label: "Streaming", icon: "radio", run: () => this.about0() }, this.at.k === "album" && { label: "Album colours", icon: "palette", run: () => S.openSettings("artists") }, busy(this.zips.get(a.id)) ? { label: "Stop the zip", icon: "x", run: attempt(() => api("cancel", { job: this.zips.get(a.id).id })) } : { label: "Save everything", icon: "download", run: () => this.everything(a) }, null, { label: mine ? "Take off your artists" : "Add to your artists", icon: mine ? "x" : "star", run: () => this.star(a) }].filter(Boolean));
  }

  // ---------------------------------------------------------------- finding someone
  find() { if (this.at.k === "find") { const i = this.main.querySelector("input"); i.focus(); i.select(); } else this.go({ k: "find" }); }
  findPage() {
    const inp = h("input", { type: "text", value: this.q, placeholder: "Find an artist", "aria-label": "Find an artist", spellcheck: false, oninput: () => { this.q = inp.value; clearTimeout(this.ftm); if (!this.q.trim()) { this.hits = null; fill(); } else this.ftm = setTimeout(look, 260); }, onkeydown: (e) => { if (e.key === "Enter") { clearTimeout(this.ftm); this.hits?.q === this.q.trim() ? box.querySelector(".hb0")?.click() : look(); } if (e.key === "Escape") { e.stopPropagation(); this.back(); } } });
    const box = h("div", { class: "hubl" }), a = this.at;
    const note = (t) => box.replaceChildren(h("p", { class: "nil dim" }, t));
    const look = async () => {
      const q = this.q.trim(); if (!q) return; const my = (this.fq = (this.fq || 0) + 1); wrap.classList.add("looking");
      try { const r = await api("artistfind", { q }); if (my !== this.fq) return; this.hits = { q, l: r.found }; if (this.at === a) fill(); } catch (e) { if (my === this.fq && this.at === a) note(e.message); } finally { if (my === this.fq) wrap.classList.remove("looking"); }
    };
    const row = (p) => h("div", { class: "hbr arow1" }, h("button", { type: "button", class: "hb0", onclick: () => this.show(p), onpointerenter: () => this.soon(() => this.person(p.id)), onpointerleave: () => clearTimeout(this.stm) }, face(p, 120), h("span", {}, h("b", {}, p.name), h("span", { class: "dim" }, heard(p.sub))), icon("chevron-down")), this.starBtn(p));
    const fill = () => {
      if (this.hits) { if (!this.hits.l.length) return note(`No artist matches “${this.hits.q}”`); box.replaceChildren(...this.hits.l.map(row)); return; }
      const n = new Map(); for (const x of lib.songs.values()) { const w = x.loose ? "" : (x.aa || x.a || "").split(/, | & /)[0]; if (w && !/^various/i.test(w)) n.set(w, (n.get(w) || 0) + 1); }
      const have = new Set(this.mine.map((m) => bare(m.name))), l = [...n].filter(([w]) => !have.has(bare(w))).sort((x, y) => y[1] - x[1]).slice(0, 14);
      box.replaceChildren(...(l.length ? [h("p", { class: "dim small afrom" }, "From your library"), h("div", { class: "achips" }, l.map(([w]) => btn(w, null, () => { this.q = inp.value = w; look(); }, "sm")))] : [h("p", { class: "nil dim" }, "Type a name to search YouTube Music")]));
    };
    const wrap = h("div", { class: "tbar gq0" }, icb("Back", "arrow-left", () => this.back()), h("label", { class: "seekbox grow" }, icon("search"), inp));
    this.main.replaceChildren(wrap, box); fill(); setTimeout(() => inp.isConnected && inp.focus());
  }

  // ---------------------------------------------------------------- one artist
  trouble(t, again) { this.main.replaceChildren(h("div", { class: "twait" }, icon("triangle-alert"), h("p", {}, t), h("div", { class: "row" }, btn("Try again", "refresh-cw", again), btn("Back", "arrow-left", () => this.back(), "ghost")))); }
  need(p, my, again) { p.then(() => { if (my === this.my) again(); }, (e) => { if (my === this.my) this.trouble(e.message, () => this.draw()); }); }
  artist(a, my) {
    const p = this.people.get(a.id), c = p || a.card;
    if (!p) { this.need(this.person(a.id), my, () => { this.draw(true); this.fresh(); }); }
    const own = p ? this.ownBy(p.name) : [], tops = () => this.tops.get(p.id) || p.top;
    const hero = h("div", { class: "ahero" + (p && !p.hero ? " plain" : "") }, h("div", { class: "aname" }, p && !p.hero && face(c), h("h2", {}, c.name), h("p", { class: "dim" }, heard(c.aud || c.sub)),
      h("div", { class: "around" }, p?.about && icb(`About ${c.name}`, "info", () => this.about(p), "round1"), p && (own.length > 0 || p.top.length > 0) && h("button", { type: "button", class: "aplay", "aria-label": `Play ${c.name}`, title: own.length ? `Play the ${count(own.length, "song")} you have` : "Stream their top songs", onclick: () => (own.length ? music.start(own.map((x) => x.id), 0, false) : this.play(tops(), 0)) }, icon("play")), this.starBtn(c, "round1"))));
    if (!p) { this.main.replaceChildren(h("div", { class: "ascr" }, hero, h("div", { class: "ain" }, this.ghosts(5), this.ghosts(6)))); return; }
    const shelf = (what, l, one, cls = "") => l.length > 0 && this.shelf(LISTS[what], l, one, cls, () => this.go({ k: "list", id: p.id, what, card: a.card }));
    const top = this.tops.get(p.id) || p.top, last = p.out[0], slots = h("div", { class: "tops" }, this.topRows(top));
    if (!this.tops.has(p.id) && p.topId) { for (let i = p.top.length; i < 9; i++) slots.append(h("div", { class: "song askel skel" }, h("i"), h("i"))); this.topOf(p).then((l) => { if (slots.isConnected) { const n = this.topRows(l); slots.replaceChildren(...n); this.marks(); n.slice(p.top.length).forEach((x) => move(x, [{ opacity: 0 }, { opacity: 1 }], { duration: 300 })); } }, () => slots.querySelectorAll(".askel").forEach((x) => x.remove())); }
    const vids = this.vids.get(p.id) || p.videos;
    this.main.replaceChildren(h("div", { class: "ascr" }, hero, h("div", { class: "ain" },
      h("div", { class: "afirst" + (last && top.length ? "" : " solo"), "data-in": "" },
        last && h("section", {}, h("h3", {}, "Latest release"), h("button", { type: "button", class: "alast", "data-id": last.id, onclick: (e) => this.openAlbum(last, p, e.currentTarget), onpointerenter: () => this.soon(() => this.record(last.id)), onpointerleave: () => clearTimeout(this.stm) }, cover(last.pic, 480), h("span", {}, h("span", { class: "dim" }, last.kind || "Release"), h("b", {}, last.t, last.ex && this.ex()), h("span", { class: "dim" }, last.y)))),
        top.length > 0 && h("section", {}, this.title(LISTS.top, () => this.go({ k: "list", id: p.id, what: "top", card: a.card })), slots)),
      shelf("albums", p.albums, (x) => this.release(x, p)), shelf("singles", p.singles, (x) => this.release(x, p)), shelf("videos", vids, (x) => this.video(x, p, this.vids.get(p.id) || vids), "wide vids"), shelf("live", p.live, (x) => this.video(x, p, p.live), "wide"),
      p.like.length > 0 && this.shelf("Similar artists", p.like, (x) => { const w = { id: x.id, name: x.t, pic: x.pic, sub: x.sub }; return h("div", { class: "card" }, h("button", { type: "button", class: "cb round", "aria-label": `Open ${x.t}`, onclick: () => this.show(w), onpointerenter: () => this.soon(() => this.person(x.id)), onpointerleave: () => clearTimeout(this.stm) }, face(w, 400)), h("b", {}, x.t), h("span", { class: "dim" }, heard(x.sub))); }))));
    this.marks();
    // the row starts with the page's ten videos and grows when the rest are known
    if (vids.length && p.vidsId && !this.vids.has(p.id)) { const row = this.main.querySelector(".ashelf.vids"); this.videosOf(p).then((l) => { if (!row?.isConnected) return; [...row.children].forEach((c, i) => { if (l[i].secs) c.querySelector(".vcv").append(this.len(l[i])); }); row.append(...l.slice(row.children.length, 24).map((x) => this.video(x, p, l))); row.dispatchEvent(new Event("scroll")); this.marks(); }, () => {}); }
  }
  /** What was waited for comes in softly. */
  fresh() { move(this.main.querySelector(".ain"), [{ opacity: 0, transform: "translateY(12px)" }, { opacity: 1, transform: "none" }], { duration: 380 }); }
  ghosts(n) { return h("div", { class: "aghost skel", "aria-hidden": "true" }, Array.from({ length: n }, () => h("i"))); }
  about(p) { modal(p.name, h("p", { class: "dim" }, heard(p.aud)), h("p", { class: "tx" }, p.about)); }
  ex() { return h("em", { class: "ex", title: "Explicit" }, "E"); }
  title(t, all) { return h("h3", {}, all ? h("button", { type: "button", class: "amore", onclick: all }, t, icon("chevron-down")) : t); }
  shelf(name, l, one, cls = "", all) {
    const by = (d) => { row.scrollBy({ left: d * row.clientWidth * .82, behavior: still() ? "auto" : "smooth" }); }, L = icb("Earlier in the row", "chevron-down", () => by(-1), "sL"), R = icb("Further along the row", "chevron-down", () => by(1), "sR");
    const ends = () => { L.disabled = row.scrollLeft < 4; R.disabled = row.scrollLeft + row.clientWidth > row.scrollWidth - 4; L.parentNode.classList.toggle("none", L.disabled && R.disabled); };
    const row = h("div", { class: `ashelf ${cls}`, onscroll: ends }, l.slice(0, 24).map(one)); new ResizeObserver(ends).observe(row);
    return h("section", { "data-in": "" }, h("div", { class: "ahd" }, this.title(name, all), h("div", { class: "aarr" }, L, R)), row);
  }
  release(x, p) {
    return h("div", { class: "card rel" + (this.picked.has(x.id) ? " picked" : ""), "data-id": x.id }, h("button", { type: "button", class: "cb", "aria-label": `Open ${x.t}`, onclick: (e) => (this.picked.size || e.ctrlKey || e.metaKey ? this.pick([x]) : this.openAlbum(x, p, e.currentTarget)), onpointerenter: () => this.soon(() => this.record(x.id)), onpointerleave: () => clearTimeout(this.stm), oncontextmenu: (e) => { e.preventDefault(); menu(e.clientX, e.clientY, [{ label: "Open", icon: "disc-3", run: () => this.openAlbum(x, p) }, { label: "Save it all", icon: "download", run: attempt(async () => { const d = await this.record(x.id); await this.save(d.songs.filter((s) => s.v && !this.own(s)).map((s) => ({ ...s, alid: x.id }))); }) }, busy(this.zips.get(x.id)) ? { label: "Stop the zip", icon: "x", run: attempt(() => api("cancel", { job: this.zips.get(x.id).id })) } : { label: "Save all as zip", icon: "archive", run: attempt(async () => this.zip(await this.record(x.id))) }, { label: "Add to a playlist", icon: "list-plus", run: attempt(async () => this.toPlaylist(this.songsOf(await this.record(x.id)))) }, { label: this.picked.has(x.id) ? "Unpick" : "Pick several", icon: "list-checks", run: () => this.pick([x]) }]); } }, cover(x.pic)), h("button", { type: "button", class: "pickt", "aria-label": `Pick ${x.t}`, "aria-pressed": this.picked.has(x.id), "data-tip": "Pick", onclick: () => this.pick([x]) }, icon("check")), h("b", {}, x.t, x.ex && this.ex()), h("span", { class: "dim" }, x.y || x.sub));
  }
  openAlbum(x, p, el) { this.go({ k: "album", id: x.id, card: x, from: p?.id }, el?.querySelector(".cv")); }
  len(x) { return h("em", { class: "vlen" }, clock(x.secs, 0)); }
  video(x, p, l) {
    const pick = (e) => { const r = e.currentTarget.getBoundingClientRect(); menu(e.clientX || r.left, e.clientY || r.bottom, [{ label: "Watch", icon: "play", run: () => this.watch(l, x, p) }, { label: "Save the video", icon: "clapperboard", run: attempt(() => this.save([x], "mp4")) }, { label: "Save only the sound", icon: "music-4", run: attempt(() => this.save([x])) }, { label: "Watch on YouTube", icon: "external-link", run: () => open(`https://www.youtube.com/watch?v=${x.v}`, "_blank", "noopener") }]); };
    return h("div", { class: "card", "data-v": x.v, "data-vid": "" }, h("button", { type: "button", class: "cb", "aria-label": `Watch ${x.t}`, onclick: () => this.watch(l, x, p), oncontextmenu: (e) => { e.preventDefault(); pick(e); } }, h("span", { class: "vcv" }, cover(x.pic, 400, "wide", "clapperboard"), h("i", { class: "cp vp" }, icon("play")), x.secs > 0 && this.len(x))), icb("More", "ellipsis", pick, "cm"), h("div", { class: "gst onv" }), h("b", {}, x.t), h("span", { class: "dim" }, x.sub.replaceAll(" • ", ", ")));
  }

  // ---------------------------------------------------------------- everything of one kind
  list(a, my) {
    const p = this.people.get(a.id), w = a.what, top = w === "top" ? this.tops.get(a.id) : null, wait = p && w === "videos" && p.vidsId && !this.vids.has(a.id) && !a.short;
    if (!p || (w === "top" && !top)) this.need(p ? this.topOf(p) : this.person(a.id), my, () => { this.draw(true); this.fresh(); });
    if (wait) this.videosOf(p).catch((e) => { a.short = true; toast(`Couldn't load all the videos. ${e.message}`, true); }).then(() => { if (my === this.my) this.draw(true); });
    const head = h("h2", { class: "alh" }, LISTS[w]);
    if (!p) return this.main.replaceChildren(h("div", { class: "ascr low" }, head));
    const l = w === "top" ? top || p.top : w === "videos" ? this.vids.get(a.id) || p.videos : p[w];
    this.main.replaceChildren(h("div", { class: "ascr low" }, h("div", { class: "ahd" }, head, h("span", { class: "dim" }, (w === "top" && !top) || wait ? "" : count(l.length, { top: "song", videos: "video", live: "video", albums: "album" }[w] || "release")), (w === "albums" || w === "singles") && l.length > 1 && h("span", { class: "spc" }), (w === "albums" || w === "singles") && l.length > 1 && btn("Pick all", "list-checks", () => this.pick(l, true), "ghost")), h("div", { class: "ain" }, w === "top" ? h("div", { class: "asongs" }, l.map((x, i) => this.row(x, l, i))) : h("div", { class: "agrid" + (w === "videos" || w === "live" ? " wide" : ""), "data-in": "" }, l.map((x) => (w === "videos" || w === "live" ? this.video(x, p, l) : this.release(x, p)))))));
    this.marks();
  }

  // ---------------------------------------------------------------- one album or single
  album(a, my) {
    const d = this.albums.get(a.id), c = d || a.card, secs = d ? d.songs.reduce((n, x) => n + x.secs, 0) : 0;
    if (!d) this.need(this.record(a.id), my, () => { this.draw(true); this.fresh(); });
    this.acts = h("div", { class: "row wrap" });
    this.main.replaceChildren(h("div", { class: "ascr low" }, h("div", { class: "chead" }, cover(c.pic, 600, "big"), h("div", { class: "ct" }, h("h2", {}, c.t), h("p", {}, d?.by || this.who?.name || ""), h("p", { class: "dim" }, [c.kind, c.y, d && count(d.songs.length, "song"), secs && long(secs)].filter(Boolean).join(", ")), this.acts)),
      h("div", { class: "ain asongs inalbum" }, d ? d.songs.map((x, i) => this.row({ ...x, alid: a.id }, d.songs, i, true)) : Array.from({ length: 6 }, () => h("div", { class: "song askel skel" }, h("i"), h("i")))), d?.about && h("p", { class: "tx aabout" }, d.about), this.moreE = h("div", { class: "ain" })));
    this.marks(); if (d) this.moreBy(a, my);
  }
  /** Under the songs: what else they released, starting with what came out closest to this one. */
  async moreBy(a, my) {
    const p = a.from && await this.person(a.from).catch(() => null); if (!p || my !== this.my) return;
    const y = +(this.albums.get(a.id)?.y || a.card.y) || 0, l = p.out.filter((x) => x.id !== a.id && bare(x.t) !== bare(a.card.t)), al = l.filter((x) => x.kind === "Album"), near = (x) => (y && +x.y ? Math.abs(x.y - y) : 99);
    const show = (al.length > 2 ? al : l).map((x, i) => [x, near(x), i]).sort((m, n) => m[1] - n[1] || m[2] - n[2]).map((x) => x[0]).slice(0, 12); if (!show.length) return;
    this.moreE.replaceChildren(this.shelf(`More by ${p.name}`, show, (x) => this.release(x, p), "", () => this.show({ id: p.id, name: p.name, ...p }))); this.picks(); if (a.top && this.scr) this.scr.scrollTop = a.top;
  }
  albumActs() {
    const d = this.at.k === "album" && this.albums.get(this.at.id); if (!d || !this.acts) return;
    const can = d.songs.filter((x) => x.v), have = can.filter((x) => this.own(x)), run = can.filter((x) => busy(this.jobs.get(x.v))), left = can.filter((x) => !this.own(x) && !busy(this.jobs.get(x.v)) && this.jobs.get(x.v)?.state !== "done"), z = this.zips.get(d.id), zip = busy(z), k = [have.length, run.length, left.length, can.length, zip].join();
    if (zip && this.zipB?.isConnected) this.zipB.querySelector(".l").textContent = this.zipping(z);
    if (this.acts.dataset.k === k) return; this.acts.dataset.k = k;
    const what = (n) => (n === can.length ? (n === 1 ? "Save song" : `Save all ${n}`) : `Save the other ${n === 1 ? "one" : n}`);
    this.acts.replaceChildren(...[can.length > 0 && btn("Play", "play", () => this.play(d.songs, 0), "main"), left.length > 0 && !run.length && btn(what(left.length), "download", attempt(() => this.save(left.map((x) => ({ ...x, alid: d.id }))))), run.length > 0 && btn(`Saving ${run.length === 1 ? "1 song" : `${run.length} songs`}. Stop`, "x", attempt(() => Promise.all(run.map((x) => api("cancel", { job: this.jobs.get(x.v).id }))))), can.length > 0 && (this.zipB = zip ? btn(this.zipping(z), "x", attempt(() => api("cancel", { job: this.zips.get(d.id).id }))) : btn(can.length === 1 ? "Save as zip" : "Save all as zip", "archive", attempt(() => this.zip(d)))), can.length > 0 && btn("Add to a playlist", "list-plus", attempt(() => this.toPlaylist(this.songsOf(d))))].filter(Boolean));
  }

  zipping(z) { return `Zipping, ${Math.round(z.progress * 100)}%. Stop`; }

  // ---------------------------------------------------------------- songs
  topRows(l) { return l.slice(0, 9).map((x, i) => this.row(x, l, i, false, true)); }
  row(x, l, i, numbered, small) {
    const sub = small ? [x.al, x.plays].filter((y) => y?.trim()).join(", ") : x.by, r = h("div", { class: "song arow" + (small ? " sm" : "") + (x.v ? "" : " gone"), "data-v": x.v, tabIndex: 0, ondblclick: (e) => { if (!e.target.closest("button") && x.v) this.play(l, i); }, onkeydown: (e) => { if (e.target !== r) return; if (e.key === "Enter") { if (x.v) this.play(l, i); } else if (e.key === "ArrowDown" || e.key === "ArrowUp") (e.key === "ArrowDown" ? r.nextElementSibling : r.previousElementSibling)?.focus(); else return; e.preventDefault(); e.stopPropagation(); }, oncontextmenu: (e) => { e.preventDefault(); this.songMenu(e, x, l, i); } },
      h("button", { type: "button", class: "ca", tabIndex: -1, "aria-label": `Play ${x.t}`, onclick: () => { if (x.v) this.isOn(x) ? music.toggle() : this.play(l, i); } }, numbered ? h("span", { class: "no" }, x.n) : cover(x.pic, 120, "", "music-4"), h("i", { class: "eqz" }, h("i"), h("i"), h("i")), icon("play")),
      h("div", { class: "a" }, h("b", {}, x.t, x.ex && this.ex()), h("span", {}, sub)), !small && h("span", { class: "b" }, numbered ? x.plays : x.al), h("div", { class: "gst" }), !small && h("span", { class: "d" }, x.secs ? clock(x.secs, 0) : ""), icb("More", "ellipsis", (e) => this.songMenu(e, x, l, i), "mb"));
    r.song = x; return r;
  }
  songMenu(e, x, l, i) {
    const r = e.type === "contextmenu" ? null : e.target.closest("button").getBoundingClientRect(), o = this.own(x), j = this.jobs.get(x.v);
    menu(r ? r.right - 230 : e.clientX, r ? r.bottom + 4 : e.clientY, [x.v && { label: "Play", icon: "play", run: () => this.play(l, i) }, x.v && { label: "Add to the queue", icon: "list-plus", run: attempt(async () => { if (!o && !(await this.gate())) return; music.add([o || this.web(x)]); toast(`Added ${x.t} to the queue`); }) }, x.v && !busy(j) && { label: o ? "Save it again" : "Save song", icon: "download", run: attempt(() => this.save([x])) }, x.v && { label: "Add to a playlist", icon: "library-big", run: attempt(() => this.toPlaylist([x])) }, x.alid && this.at.id !== x.alid && { label: "Open its album", icon: "disc-album", run: () => this.openAlbum({ id: x.alid, t: x.al, pic: x.pic, y: "", kind: "" }, this.who) }, o && { label: "Show in folder", icon: "folder", run: attempt(() => api("libreveal", { id: o })) }, x.v && { label: "Open in YouTube Music", icon: "external-link", run: () => open(web(x.v), "_blank", "noopener") }].filter(Boolean));
  }
  /** Play a list from one of its songs: the ones you have from your computer, the rest streamed. */
  play(l, i) { return this.begin(l, i, (x) => this.own(x) || this.web(x)); }
  begin(l, i, id, show) {
    return attempt(async () => {
      if (!l.vid) await this.sure(l);
      const own = l.every((x) => !x.v || (!l.vid && this.own(x))); if (!own && !(await this.gate())) return;
      const ids = l.map((x) => (x.v ? id(x) : null)), at = ids[i] || ids.find(Boolean), u = [...new Set(ids.filter(Boolean))], go = music.start(u, Math.max(0, u.indexOf(at)), false); if (show) this.page.open(true); await go;
    })();
  }
  watch(l, x, p) { const v = [...l]; v.vid = true; this.begin(v, l.indexOf(x), (y) => this.web({ ...y, by: p?.name || this.who?.name }, true), true); }
  webId(x, vid) { return `${vid ? "ytv" : "yt"}_${x.v}`; }
  /** Something to play that isn't on this computer. It lives beside the library until Patchbay closes. */
  web(x, vid) {
    const id = this.webId(x, vid), d = this.at.k === "album" ? this.albums.get(this.at.id) : null;
    lib.songs.set(id, { ...lib.songs.get(id), id, web: x.v, vid: !!vid, loose: true, name: x.t, t: x.t, a: x.by || d?.by || this.who?.name || "", al: vid ? "" : x.al || d?.t || "", l: x.secs || 0, y: d?.y || "", ex: x.ex ? "1" : "", pic: sized(x.pic || d?.pic || "", 720) });
    return id;
  }
  isOn(x) { const id = music.song?.id; return !!id && (id === this.own(x) || id === this.webId(x)); }
  notes() { return [h("p", {}, "Streaming plays songs and music videos straight from YouTube without saving them. It only works with an active internet connection, and it can take a few seconds to start, pause to load, or stop working for a while when YouTube changes something or turns requests away."), h("p", { class: "dim small" }, "Songs in your library always play from your computer.")]; }
  about0() { modal("Streaming", h("div", { class: "snote" }, this.notes(), field("Music videos", quality()))); }
  /** Before the first stream: yt-dlp has to be here, and what to expect is said once. */
  async gate() {
    if (!(await this.ready(true))) return false;
    if (U().told) return true;
    return new Promise((ok) => { let go = false; const d = modal("Before you stream", h("div", { class: "snote" }, this.notes(), field("Music videos", quality()), h("div", { class: "row" }, btn("Start playing", "play", () => { go = true; put({ told: true }); d.close(); }, "main")))); d.addEventListener("close", () => ok(go)); });
  }

  // ---- which of them are already here
  look() {
    if (this.index) return this.index; const by = new Map(), who = new Map(), files = new Map();
    for (const x of lib.songs.values()) { if (x.loose) continue; files.set(`${x.name}.${x.e}`, x.id); const t = bare(x.t || x.name), w = `${bare(x.a)} ${bare(x.aa)}`; if (t) (by.get(t) || by.set(t, []).get(t)).push({ x, w }); for (const n of new Set([x.aa, ...(x.a || "").split(/, | & /)].map(bare))) if (n) (who.get(n) || who.set(n, []).get(n)).push(x); }
    return (this.index = { by, who, files });
  }
  ownBy(name) { return [...(this.look().who.get(bare(name)) || [])].sort((a, b) => (b.y || "").localeCompare(a.y || "") || (a.al || "").localeCompare(b.al || "") || (parseInt(a.n) || 999) - (parseInt(b.n) || 999)); }
  /** Your files of a song by this artist, each with how well its album fits: 4 this very album, 3 another edition of it, 2 a name so close that it must be meant, 1 anything else. */
  copies(x) {
    const l = this.look().by.get(bare(x.t)); if (!l) return []; const names = [x.by, this.who?.name].filter(Boolean).flatMap((n) => [n, ...n.split(/, | & /)]).map(bare).filter(Boolean), al = this.albums.get(x.alid)?.t || x.al;
    return l.filter(({ w }) => names.some((n) => w.includes(n))).map(({ x: s }) => {
      const fit = !al || !s.al ? 1 : named(s.al) === named(al) ? 4 : named(s.al, true) === named(al, true) ? 3 : near(s.al, al) && !this.releases(s).length ? 2 : 1;
      return { s, fit, off: x.secs && s.l ? Math.abs(x.secs - s.l) : 1 };
    }).filter((c) => c.off < (c.fit > 1 ? 10 : 4));                                   // the album's own file may have a little more silence at its ends
  }
  /** Releases of theirs with the name of the album in a file's tags. */
  releases(s) { return (this.who?.out || []).filter((r) => s.al && named(r.t, true) === named(s.al, true)); }
  /** The file to use for a song: the one from its album first, then the closest in length. When strict, only files from a release that has the song. */
  own(x) {
    const j = this.jobs.get(x.v), made = j?.state === "done" && j.name && this.look().files.get(j.name); if (made) return made;       // saved from here a moment ago
    const has = (r) => this.albums.get(r.id)?.songs.some((y) => bare(y.t) === bare(x.t));
    const l = this.copies(x).filter((c) => !strict() || c.fit > 1 || this.releases(c.s).some(has));
    return l.sort((a, b) => b.fit - a.fit || a.off - b.off)[0]?.s.id || null;
  }
  /** When strict, a file from another release only counts once that release's songs are known. Reads the ones these songs need. */
  async sure(l) {
    if (!strict()) return false; const need = new Set();
    for (const x of l) { const c = this.copies(x); if (c.some((y) => y.fit > 1)) continue; for (const { s } of c) for (const r of this.releases(s)) if (!this.albums.has(r.id) && !this.lost.has(r.id)) need.add(r.id); }
    const q = [...need]; if (!q.length) return false;
    await Promise.all(Array.from({ length: 4 }, async () => { for (let id; (id = q.shift()); ) await this.record(id).catch(() => { this.lost.add(id); setTimeout(() => this.lost.delete(id), 60000); }); }));
    return true;
  }
  /** Bring every visible song's button and play sign up to date, or just one song's. */
  marks(v) {
    if (strict() && !v) this.sure([...this.el.querySelectorAll("[data-v]")].map((r) => r.song).filter(Boolean)).then((more) => { if (more) this.marks(); });
    for (const r of this.el.querySelectorAll(v ? `[data-v="${v}"]` : "[data-v]")) {
      const x = r.song, id = r.dataset.v, box = r.querySelector(".gst"), j = this.jobs.get(id), vid = "vid" in r.dataset, o = x && this.own(x), on = x ? this.isOn(x) : vid && music.song?.id === `ytv_${id}`;
      if (vid) r.classList.toggle("on", on);
      if (x) { r.classList.toggle("own", !!o); r.classList.toggle("on", !!on); r.classList.toggle("going", !!on && music.playing); const g = r.querySelector(".ca>svg"), k = on && music.playing ? "pause" : "play"; if (r.dataset.g !== k) { r.dataset.g = k; g.replaceWith(icon(k)); } }
      const st = busy(j) ? "run" : o || j?.state === "done" ? "have" : j?.state === "failed" ? "bad" : id ? (vid ? "" : "can") : "none"; if (box.dataset.s === st) { if (st === "run") box.firstChild.style.setProperty("--p", j.progress); continue; }
      const was = box.dataset.s; box.dataset.s = st;
      box.replaceChildren(...(st === "run" ? [h("button", { type: "button", class: "ring", "aria-label": "Stop saving", title: "Stop", style: { "--p": j.progress }, onclick: attempt(() => api("cancel", { job: this.jobs.get(id).id })) }, icon("x"))] : st === "have" ? [h("span", { class: "ok", title: vid ? "Saved" : "In your library" }, icon("check"))] : st === "bad" ? [icb(`Didn't work. ${j.error || ""} Try again`, "refresh-cw", attempt(() => this.save([x || { v: id }], j.fmt === "mp4" ? "mp4" : null)), "bad")] : st === "can" ? [icb("Save song", "download", attempt(() => this.save([x])))] : []));
      if (was === "run" && st === "have") move(box.firstChild, [{ transform: "scale(.4)", opacity: 0 }, { transform: "scale(1.18)", opacity: 1, offset: .6 }, { transform: "none" }], { duration: 420 });
    }
    this.albumActs();
  }

  // ---------------------------------------------------------------- saving
  how() {
    const g = S.pages.grab, o = g.o, set = (x) => { Object.assign(o, x); g.save(); if (g.found) g.panel(); draw(); }, box = h("div", { class: "tchk" }), draw = () => box.replaceChildren(...[field("Format", select(o.format === "mp4" ? "best" : o.format, [["best", "Original sound"], ["mp3", "MP3"], ["m4a", "M4A"], ["flac", "FLAC"], ["wav", "WAV"], ["opus", "Opus"]], (v) => set({ format: v }))), ["mp3", "m4a", "opus"].includes(o.format) && field(o.noup ? "Quality, at most" : "Quality", select(o.abitrate, RATES, (v) => set({ abitrate: +v }))), field("Loudness", select(o.louder, LOUDER, (v) => set({ louder: +v }))), louderNote(o), upscale(o, set), field("Videos up to", select(o.height, [[2160, "4K"], [1440, "1440p"], [1080, "1080p"], [720, "720p"], [480, "480p"]], (v) => set({ height: +v })))].filter(Boolean));
    draw(); modal("How songs are saved", box, h("div", { class: "tchk" }, strictSwitch()), h("p", { class: "dim small" }, "These are the same choices as on the Grab page. Songs go to your output folder and into the library, tagged with their album, number and cover."));
  }
  /** Saving is yt-dlp's work, so it has to be here first. */
  async ready(play) {
    if ((await api("grabtool")).have) return true;
    return new Promise((ok) => {
      let got = false; const b = (this.getB = btn("Get yt-dlp", "download", attempt(async () => { b.disabled = true; try { await api("grabtool", { op: "get" }); got = true; S.pages.grab.tool = null; toast("yt-dlp is ready"); d.close(); } finally { b.disabled = false; b.querySelector(".l").textContent = "Get yt-dlp"; } }), "main"));
      const d = modal("One thing first", h("p", {}, `${play ? "Streaming" : "Saving songs"} uses yt-dlp, a free program. Patchbay fetches it from its makers on GitHub (about 24 MB), checks it, and keeps it in its own folder.`), !play && h("p", { class: "dim small" }, "Only save what you have the right to keep."), h("div", { class: "row" }, b));
      d.addEventListener("close", () => { this.getB = null; ok(got); });
    });
  }
  async tagsFor(x) {
    const d = x.alid && await this.record(x.alid).catch(() => null), s = d && (d.songs.find((y) => y.v === x.v) || d.songs.find((y) => bare(y.t) === bare(x.t))); if (!s) return null;
    return { title: x.t, artist: s.by || x.by, album: d.t, albumartist: d.by, track: `${s.n}/${d.songs.length}`, date: d.y, advisory: s.ex ? "1" : "", art: d.pic };
  }
  opts(fmt) { const o = S.pages.grab.o; return { format: fmt || (o.format === "mp4" ? "best" : o.format), abitrate: o.abitrate, height: o.height, proper: o.proper, trim: false, library: true, louder: fmt === "mp4" ? 0 : o.louder, noup: o.noup, source: o.link, country: S.pages.tags?.u?.country || "US" }; }
  /** Releases in one file. Songs that are already here in the right format are copied in instead of fetched again. */
  async bundle(list, name, key) {
    if (busy(this.zips.get(key))) return;
    await this.sure(list.flatMap((y) => y.songs)); const options = this.opts(), items = [], many = list.length > 1, dirs = new Set();
    for (const { d, songs } of list) {
      let dir = ""; if (many) { const b = d.y ? `${d.t} (${d.y})` : d.t; for (let k = 1; !dir || dirs.has(flat(dir)); k++) dir = k > 1 ? `${b} ${k}` : b; dirs.add(flat(dir)); }
      for (const x of songs) { const o = this.own(x); items.push({ dir, url: web(x.v), swap: !!x.mv, title: x.t, n: parseInt(x.n) || d.songs.indexOf(x) + 1, have: o && !options.louder && !(options.noup && options.format === "mp3") && ["best", lib.songs.get(o)?.e].includes(options.format) ? o : "", tags: await this.tagsFor({ ...x, alid: d.id }) }); }
    }
    if (!items.length) throw new Error("None of these songs can be saved");
    if (items.some((x) => !x.have) && !(await this.ready())) return;
    const { job } = await api("grab", { items, options, zip: name, ref: key });
    this.zips.set(key, jobs.get(job.id) || job); this.albumActs(); toast(`Saving ${count(items.length, "song")} into one zip`);
  }
  zip(d) { return this.bundle([{ d, songs: d.songs.filter((x) => x.v) }], [d.by, d.t].filter(Boolean).join(" - "), d.id); }
  /** Look inside many releases, a few at a time. With `once`, a single that's also on an album counts once. */
  async inside(l, once, say) {
    const got = [], q = [...l.entries()]; let n = 0, lost = 0;
    await Promise.all(Array.from({ length: 4 }, async () => { for (let x; (x = q.shift()); ) { try { got[x[0]] = await this.record(x[1].id); } catch { lost++; } say?.(++n); } }));
    if (lost === l.length) throw new Error("Couldn't reach YouTube Music. Check your internet connection");
    if (lost) toast(`${count(lost, "release")} couldn't be read, so ${lost === 1 ? "it's" : "they're"} left out`, true);
    const seen = new Map(), ids = new Set();
    return got.filter(Boolean).map((d) => ({ d, songs: d.songs.filter((x) => {
      if (!x.v || ids.has(x.v)) return false; ids.add(x.v); if (!once) return true;
      const k = `${bare(x.t)} ${x.ex}`, a = seen.get(k) || []; if (a.some((s) => Math.abs(s - x.secs) < 4)) return false; seen.set(k, [...a, x.secs]); return true;
    }) })).filter((x) => x.songs.length);
  }
  async many(l, zip, name, key, once, say) {
    const list = await this.inside(l, once, say); if (zip) return this.bundle(list, name, key);
    await this.sure(list.flatMap((y) => y.songs));
    const left = list.flatMap(({ d, songs }) => songs.filter((x) => !this.own(x)).map((x) => ({ ...x, alid: d.id })));
    if (!left.length) { toast("You already have all of these"); return; }
    await this.save(left); toast(`Saving ${count(left.length, "song")}`);
  }

  // ---- into a playlist
  songsOf(d) { return d.songs.filter((x) => x.v).map((x) => ({ ...x, by: x.by || d.by, alid: d.id })); }
  /** Playlists hold songs on this computer, so the ones that aren't here yet are offered for download first. */
  async toPlaylist(l) {
    l = l.map((x) => ({ ...x, by: x.by || this.who?.name || "" })); await this.sure(l); const ids = l.map((x) => this.own(x)), have = [...new Set(ids.filter(Boolean))], n = l.length - ids.filter(Boolean).length;
    if (!l.length) throw new Error("None of these songs can be saved");
    if (!n) return this.page.toList(have);
    const one = l.length === 1, d = modal(one ? "Download this song?" : have.length ? `Download the other ${n === 1 ? "one" : n}?` : `Download all ${n}?`,
      h("p", {}, one ? `${l[0].t} isn't on this computer yet, and playlists only hold songs that are.` : have.length ? `You have ${l.length - n} of these ${l.length} songs. Playlists only hold songs that are on this computer.` : `You don't have any of these ${n} songs yet, and playlists only hold songs that are on this computer.`),
      h("p", { class: "dim small" }, `${n === 1 ? "It goes" : "They go"} into the playlist as soon as ${n === 1 ? "it's" : "they're"} downloaded${one ? "" : ", in the album's order"}.`),
      h("div", { class: "row wrap" }, btn(n === 1 ? "Download and add" : "Download and add all", "download", attempt(async () => { d.close(); if (await this.ready()) this.page.toList([], attempt((p) => this.fillList(p, l))); }), "main"), have.length > 0 && btn(`Add only the ${have.length === 1 ? "one" : have.length} I have`, "list-plus", () => { d.close(); this.page.toList(have); })));
  }
  async fillList(p, l) {
    const w = { id: p.id, l: l.map((x) => ({ x, in: false })), going: true }; this.wishes.push(w); this.settle();
    const left = w.l.filter((y) => !y.in).map((y) => y.x);
    try { await this.save(left); } catch (e) { this.wishes = this.wishes.filter((y) => y !== w); throw e; }
    w.going = false; toast(`Downloading ${count(left.length, "song")} for ${p.name}`); this.settle();
  }
  /** The same for songs that Grab is saving. */
  track(id, v, job) { this.byJob.set(id, v); this.jobs.set(v, job); }
  want(w) { this.wishes.push(w); this.settle(); w.going = false; this.settle(); }
  /** Put songs that have arrived into the playlists they were meant for, each in its own place among the others. */
  settle() {
    if (this.settling || !this.wishes.length) return; this.settling = true; let changed = false;
    for (const w of [...this.wishes]) {
      const p = lib.lists.find((y) => y.id === w.id), drop = () => { this.wishes = this.wishes.filter((y) => y !== w); }; if (!p) { drop(); continue; }
      w.l.forEach((y, i) => {
        if (y.in || busy(this.jobs.get(y.x.v))) return; const id = this.own(y.x); if (!id) return; y.in = id; w.said = false; if (p.songs.includes(id)) return;
        const near = (l) => l.map((z) => (z.in ? p.songs.indexOf(z.in) : -1)).find((k) => k >= 0), a = near(w.l.slice(0, i).reverse()), b = a == null ? near(w.l.slice(i + 1)) : null;
        p.songs.splice(a != null ? a + 1 : b ?? p.songs.length, 0, id); changed = true;
      });
      const out = w.l.filter((y) => !y.in), lost = out.filter((y) => { const j = this.jobs.get(y.x.v); return !j || (!busy(j) && j.state !== "done"); });
      if (w.going) continue;
      if (!out.length) { drop(); toast(w.l.length === 1 ? `${w.l[0].x.t} is in ${p.name}` : `All ${w.l.length} songs are in ${p.name}`); } else if (lost.length === out.length && !w.said) { w.said = true; toast(`${count(lost.length, "song")} couldn't be downloaded. Save ${lost.length === 1 ? "it" : "them"} again and ${lost.length === 1 ? "it goes" : "they go"} into ${p.name}`, true); }
    }
    this.settling = false; if (changed) saveLists();
  }
  async listPicked() { const l = [...this.picked.values()], got = await this.inside(l, false); await this.toPlaylist(got.flatMap(({ d, songs }) => this.songsOf({ ...d, songs }))); this.unpick(); }

  // ---- several releases at once
  pick(l, all) {
    const every = all && l.every((x) => this.picked.has(x.id));
    for (const x of l) (all ? every : this.picked.has(x.id)) ? this.picked.delete(x.id) : this.picked.set(x.id, x);
    this.picks();
  }
  unpick() { if (this.picked.size) { this.picked.clear(); this.picks(); } }
  picks() {
    const n = this.picked.size; this.el.classList.toggle("picking", n > 0); this.pickB.inert = !n; if (n) this.pickN.textContent = `${n} picked`;
    for (const c of this.main.querySelectorAll(".card.rel")) { const on = this.picked.has(c.dataset.id); c.classList.toggle("picked", on); c.querySelector(".pickt").setAttribute("aria-pressed", on); }
  }
  async takePicked(zip) {
    const l = [...this.picked.values()], who = this.who?.name || "", bs = this.pickB.querySelectorAll("button"); bs.forEach((b) => (b.disabled = true));
    try { await this.many(l, zip, l.length === 1 ? [who, l[0].t].filter(Boolean).join(" - ") : `${who}, ${count(l.length, "release")}`.replace(/^, /, ""), l.length === 1 ? l[0].id : `pick ${l.map((x) => x.id).join()}`, false, (n) => { if (this.picked.size) this.pickN.textContent = `Reading ${n} of ${l.length}`; }); this.unpick(); }
    finally { bs.forEach((b) => (b.disabled = false)); this.picks(); }
  }
  async everything(a) {
    const p = await this.person(a.id).catch((e) => { toast(e.message, true); }); if (!p) return;
    const want = { albums: p.albums.length > 0, singles: p.singles.length > 0 }, say = h("p", { class: "dim small" }), go = (zip) => attempt(async () => {
      const l = [...(want.albums ? p.albums : []), ...(want.singles ? p.singles : [])]; bs.forEach((b) => (b.disabled = true));
      try { await this.many(l, zip, p.name, p.id, true, (n) => { say.textContent = `Reading ${n} of ${count(l.length, "release")}`; }); d.close(); } finally { bs.forEach((b) => (b.disabled = false)); note(); }
    }), bs = [btn("Save songs", "download", go(false), "main"), btn("Save as one zip", "archive", go(true))];
    const note = () => { bs.forEach((b) => (b.disabled = !want.albums && !want.singles)); say.textContent = "A song that's on an album and a single is saved once. A big catalogue takes a while, and YouTube may ask you to pause."; };
    note(); const d = modal(`Save everything by ${p.name}`, h("div", { class: "tchk" }, p.albums.length > 0 && check(count(p.albums.length, "album"), true, (v) => { want.albums = v; note(); }), p.singles.length > 0 && check(`${p.singles.length} ${p.singles.length === 1 ? "single or EP" : "singles and EPs"}`, true, (v) => { want.singles = v; note(); })), say, h("div", { class: "row wrap" }, bs));
  }
  async save(l, fmt) {
    l = l.filter((x) => x.v && !busy(this.jobs.get(x.v))); if (!l.length || !(await this.ready())) return;
    const items = await Promise.all(l.map(async (x) => ({ url: fmt ? `https://www.youtube.com/watch?v=${x.v}` : web(x.v), swap: !fmt && !!x.mv, title: x.t || "", tags: fmt ? null : await this.tagsFor(x) })));
    const { jobs: made } = await api("grab", { items, options: this.opts(fmt) });
    made.forEach((j, i) => { const id = j.id ?? j, v = l[i].v; this.byJob.set(id, v); this.jobs.set(v, jobs.get(id) || (j.id ? j : { id, state: "waiting", progress: 0 })); });
    this.marks();
  }
}
