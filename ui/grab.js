// The Grab page: find a song online or paste a link, choose how to keep it, and it arrives tagged.
import { S, api, attempt, btn, check, clock, emptyState, field, h, icon, iconBtn, jobs, modal, onJob, onNews, panel, select, toast } from "./core.js";
import { move, opened } from "./motion.js";
import { lib, loadLibrary, music, onMusic, saveLists } from "./music.js";

const KEEP = [["best", "Original sound"], ["mp3", "MP3"], ["m4a", "M4A"], ["flac", "FLAC"], ["wav", "WAV"], ["opus", "Opus"], ["mp4", "Video (MP4)"]];
/** How much louder to save songs, in dB. Artist pages use it too. */
export const LOUDER = [[0, "As it is"], [3, "A little louder (up to 3 dB)"], [6, "Louder (up to 6 dB)"], [9, "Much louder (up to 9 dB)"]];
export const louderNote = (o) => !!o.louder && h("p", { class: "dim small" }, `Turned up with the peaks held back so it doesn't crackle. ${o.format === "best" || o.format === "mp4" ? "The song has to be compressed once more, so it's no longer an exact copy of the original. " : ""}Songs that are already loud gain less, and can sound flatter.`);
export const RATES = [320, 256, 192, 160, 128].map((b) => [b, `${b} kbps`]);
/** The switch that keeps a song at the bitrate it came with, shown when saving would compress it again. */
export const upscale = (o, set) => (["mp3", "m4a", "opus"].includes(o.format) || (!!o.louder && ["best", "mp4"].includes(o.format))) && check("Don't upscale", o.noup, (x) => set({ noup: x }), "Never saves at more kbps than the site sent, which is often 130 to 160. Smaller files, but an MP3 at that rate loses some of the highest sounds. Original sound with Loudness as it is keeps everything");
const isLink = (t) => /^https?:\/\/\S+$/i.test(t.trim());
const songs = (n) => `${n} ${n === 1 ? "song" : "songs"}`;
/** Whether a row can be chosen. Songs from an Apple Music playlist have to be found first. */
const able = (x) => !x.live && !x.list && (!x.apple || !!x.url || !!x.own);
const views = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : `${n}`) + " plays";

export class Grab {
  constructor() {
    this.o = { format: "best", abitrate: 320, height: 1080, proper: true, trim: false, library: true, link: true, album: true, louder: 0, noup: false, asList: true, ...S.settings.ui?.grab };
    this.found = null; this.sel = new Set(); this.jobs = new Map(); this.tool = null;
    this.q = h("input", { type: "text", placeholder: "Song and artist, or paste a link", "aria-label": "Song and artist, or a link", spellcheck: false, oninput: () => this.kindOf(), onkeydown: (e) => { if (e.key === "Enter") this.look(); }, onpaste: () => setTimeout(() => { if (isLink(this.q.value)) this.look(); }) });
    this.goB = btn("Find", "search", () => this.look(), "main");
    this.head = h("div", { class: "gq" }, h("label", { class: "seekbox big" }, icon("search"), this.q), this.goB);
    this.clearB = btn("Clear", "x", () => this.clear(), "ghost", { title: "Close these results and go back to the start" });
    this.note = h("div", { class: "gnote", hidden: true });
    this.list = h("div", { class: "gl0" });
    this.pan = h("div", { class: "panels" }); this.sum = h("div", { class: "sum" }); this.saveB = btn("Save", "download", attempt(() => this.grab()), "main wide", { title: "Ctrl+E" });
    this.side = h("aside", { class: "side glass" }, this.pan, h("div", { class: "foot" }, this.sum, this.saveB));
    this.ver = h("div", { class: "gver" });
    this.hh = h("div", { class: "head" });
    this.body = h("div", { class: "body" });
    this.el = h("section", { class: "page", "data-tab": "grab", "aria-label": "Grab" }, this.hh, this.body, this.side);
    this.el.addEventListener("dragover", (e) => { if ([...e.dataTransfer.types].includes("text/uri-list")) e.preventDefault(); });
    this.el.addEventListener("drop", (e) => { const u = e.dataTransfer.getData("text/uri-list").split("\n").find((l) => isLink(l)); if (u) { e.preventDefault(); this.ask(u.trim()); } });
    onNews("tool", (m) => { if (this.getB) { this.getB.querySelector(".l").textContent = `Getting yt-dlp, ${Math.round(m.p * 100)}%`; this.getB.style.setProperty("--p", m.p); } });
    onJob((j) => { const x = this.jobs.get(j.id); if (!x) return; const old = x.job; x.job = j; this.mark(x); if (j.state === "done" && old?.state !== "done") this.sel.delete(x), this.foot(); });
    onMusic((w) => { if (w === "library" && this.info?.id && this.found) { clearTimeout(this.otm); this.otm = setTimeout(() => this.owned(), 200); } });
    const going = new Set(); this.flat = [];       // songs in mono, told once and together
    onJob((j) => { if (["waiting", "running"].includes(j.state)) return going.add(j.id); if (!going.delete(j.id) || j.state !== "done" || !j.mono) return; this.flat.push(j); clearTimeout(this.ftm); this.ftm = setTimeout(() => this.tellMono(), 1200); });
    this.draw();
  }
  tellMono() {
    const l = this.flat.splice(0); if (!l.length || S.queue?.on) return;             // the big window already says it
    toast(l.length > 1 ? `${l.length} downloads are in mono, so left and right play the same sound. The exports list says which` : l[0].kind === "zip" ? `Some songs in ${l[0].title} are in mono. The exports list says which` : `${l[0].name || l[0].title} is in mono, so left and right play the same sound. Another upload of it may sound wider`, true);
  }
  save() { clearTimeout(this.tm); this.tm = setTimeout(() => { S.settings.ui = { ...S.settings.ui, grab: this.o }; api("settings", { ui: S.settings.ui }).catch(() => {}); }, 300); }
  async enter() { if (!this.tool) { try { this.tool = await api("grabtool"); } catch { return; } this.draw(); if (this.tool.have) this.fresh(); } }
  accept() { throw new Error("Grab works with links. Paste one, or type a song"); }
  key(e) { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e") { if (this.sel.size) this.grab().catch((x) => toast(x.message, true)); return true; } if (e.key === "/") { this.q.focus(); this.q.select(); return true; } return false; }
  async ask(t) { this.q.value = t; this.kindOf(); if (!this.tool) await this.enter(); if (this.tool?.have) this.look(); }
  kindOf() { this.goB.querySelector(".l").textContent = isLink(this.q.value) ? "Open link" : "Find"; }

  // ---- yt-dlp itself
  async fresh() {                                  // once a day, quietly
    if (Date.now() - (this.o.asked || 0) < 864e5) return this.drawVer();
    const r = await api("grabtool", { op: "check" }).catch(() => null);
    if (r) { this.tool = { ...this.tool, ...r }; if (r.newest) { this.o.asked = Date.now(); this.save(); } }
    this.drawVer();
  }
  drawVer() {
    const t = this.tool; if (!t?.have) return this.ver.replaceChildren();
    this.ver.replaceChildren(h("span", { class: "dim small" }, t.version ? `yt-dlp ${t.version}` : "yt-dlp"), t.old ? btn("Update", "arrow-down-to-line", attempt(async (e) => { this.getB = e.currentTarget; await this.fetchTool(); }), "sm") : iconBtn("Check for a newer yt-dlp", "refresh-cw", attempt(async () => { const r = await api("grabtool", { op: "check" }); this.tool = { ...this.tool, ...r }; this.o.asked = Date.now(); this.save(); this.drawVer(); if (!r.newest) throw new Error("Couldn't reach GitHub to check"); toast(r.old ? `yt-dlp ${r.newest} is out` : "yt-dlp is up to date"); })));
  }
  async fetchTool() { const b = this.getB; b.disabled = true; try { this.tool = { ...await api("grabtool", { op: "get" }), old: false }; this.o.asked = Date.now(); this.save(); toast("yt-dlp is ready"); } finally { b.disabled = false; this.getB = null; if (!this.tool?.have || b.isConnected) this.draw(); } if (this.q.value.trim() && !this.found) this.look(); }

  // ---- the page
  draw() {
    const full = this.tool?.have && this.found;
    opened(this.el, !!full); this.side.hidden = !full; this.drawVer();
    this.hh.replaceChildren(...(full ? [this.head, this.clearB] : [h("div", { class: "spc" }), this.ver]));
    if (this.tool && !this.tool.have) {
      this.body.replaceChildren(emptyState({ title: "Save music from a link", text: "Grab uses yt-dlp, a free program that knows how to read YouTube, Bandcamp and hundreds of other sites. Patchbay fetches it from its makers on GitHub (about 24 MB), checks it, and keeps it in its own folder.", tone: "grab", left: ["YouTube", "Bandcamp", "A playlist", "A link"], right: ["MP3", "FLAC", "M4A", "Library"],
        buttons: [btn("Get yt-dlp", "download", attempt(async (e) => { this.getB = e.currentTarget; await this.fetchTool(); }), "main getb")] }));
      return;
    }
    if (!this.found) {
      const e = emptyState({ title: "What are you after?", text: "Type a song and artist, or paste a link to a song, video, album or playlist. Apple Music playlists work too. It arrives with its name, artist and cover filled in.", tone: "grab", left: ["YouTube", "Bandcamp", "Apple Music", "A link"], right: ["MP3", "FLAC", "M4A", "Library"], buttons: [] });
      e.querySelector(".row").replaceWith(this.head, this.note, h("p", { class: "small dim fair" }, "Only save what you have the right to keep."));
      this.body.replaceChildren(e); return;
    }
    if (this.list.parentNode !== this.body) this.body.replaceChildren(this.note, this.list);
    this.rows(); this.panel(); this.foot();
  }
  clear() {
    const keep = [this.found, this.info, this.sel, this.q.value];
    this.at = (this.at || 0) + 1;                  // an answer still on its way is no longer wanted
    this.goB.disabled = false; this.el.classList.remove("looking"); this.note.hidden = true;
    this.found = null; this.info = null; this.sel = new Set(); this.last = null; this.q.value = ""; this.kindOf(); this.draw(); this.q.focus();
    toast("Cleared the results", false, { label: "Bring them back", run: () => { if (this.found) return; this.at++; this.goB.disabled = false; this.el.classList.remove("looking"); this.note.hidden = true; [this.found, this.info, this.sel, this.q.value] = keep; this.kindOf(); this.draw(); if (this.info?.id) this.match(); } });
  }
  async look() {
    const q = this.q.value.trim(); if (!q) return this.q.focus();
    const my = (this.at = (this.at || 0) + 1);
    this.goB.disabled = true; this.note.hidden = true; this.el.classList.add("looking");
    if (this.found) this.list.replaceChildren(...Array.from({ length: 7 }, () => h("div", { class: "hit skel" }, h("i"), h("i"), h("i")))); else this.say("Looking");
    try {
      const r = await api("grabfind", { q, album: this.o.album && this.o.format !== "mp4" });
      if (my !== this.at) return;
      this.found = r.found.map((x) => ({ ...x })); this.info = r.list; this.pair = isLink(q) && this.found[1]?.mv ? this.found.slice(0, 2) : null; this.sel = new Set(isLink(q) ? this.found.filter((x) => !x.live && !x.list).slice(0, r.list ? 300 : 1) : []); this.last = null;
      if (r.list?.id) { this.sel = new Set(); this.note.hidden = true; this.draw(); this.match(); }
      else this.note.hidden = true, this.draw(); if (r.said) this.say(r.said); else if (this.pair) this.say("This link is the music video, so the album version is chosen instead. Pick the video below it if you want its own sound.");
      this.list.scrollTop = 0; move(this.list, [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 280 });
    } catch (e) { if (my === this.at) { if (this.found) this.draw(); this.say(e.message, true); } } finally { if (my === this.at) { this.goB.disabled = false; this.el.classList.remove("looking"); } }
  }
  // ---- a playlist from Apple Music: each song is looked for on YouTube Music
  async match() {
    const my = this.at, left = this.found.filter((x) => !x.url && !x.none && !x.err), all = this.found.length; if (!left.length) return this.told();
    if (!lib.loaded) await loadLibrary().catch(() => {});
    this.owned(); let rests = 0;
    while (left.length) {
      if (my !== this.at) return;
      const l = left.splice(0, 4); this.say(`Looking for the songs, ${all - left.length - l.length} of ${all}`);
      let r; try { r = (await api("grabmatch", { songs: l.map((x) => ({ title: x.title, by: x.by, album: x.album, secs: x.secs, ex: x.ex })) })).found; } catch (e) { r = l.map(() => ({ error: e.message })); }
      if (my !== this.at) return;
      const later = l.filter((x, i) => /asking for a break/.test(r[i]?.error)), some = later.length < l.length;
      if (later.length && rests < 4) {                 // long lists can be too much at once, so wait a little and go on
        left.unshift(...later); rests++; l.forEach((x, i) => { if (later.includes(x)) r[i] = null; });
      } else if (some) rests = 0;
      l.forEach((x, i) => { const m = r[i]; if (!m) return; if (m.v) this.settle(x, m); else if (m.error) x.err = m.error; else x.none = true; this.redo(x); });
      this.foot();
      if (later.length && left[0] === later[0]) {
        for (let s = 15 * rests; s > 0; s--) { this.say(`YouTube Music asked for a short break. Going on in ${s} ${s === 1 ? "second" : "seconds"}, ${all - left.length} of ${all} looked for`); await new Promise((ok) => setTimeout(ok, this.tick || 1000)); if (my !== this.at) return; }
        continue;
      }
      if (r.every((m) => m?.error)) { for (const x of left) { x.err = r[0].error; this.redo(x); } break; }          // no use asking for the rest
    }
    this.told();
  }
  /** `m` is the song to save for this row. */
  settle(x, m) {
    x.v = m.v; x.url = `https://music.youtube.com/watch?v=${m.v}`; x.far = m.far && m; x.none = x.err = null;
    x.same = this.found.find((y) => y !== x && y.v === x.v && !y.same); if (!x.same && !x.far) this.sel.add(x);
  }
  told() {
    const f = this.found, n = (k) => f.filter((x) => x[k] && !x.own).length, i = this.info, bad = n("err"), none = n("none"), far = n("far"), bits = [];
    if (bad) bits.push(`${songs(bad)} couldn't be looked for. ${f.find((x) => x.err).err}`);
    if (none) bits.push(`${songs(none)} couldn't be found on YouTube Music. Press the magnifying glass beside ${none === 1 ? "it" : "one"} to look by hand`);
    if (far) bits.push(`${songs(far)} may be another version, so ${far === 1 ? "it isn't" : "they aren't"} chosen`);
    if (i.cut) bits.push(i.all > f.length + i.twice ? `Apple's page only lists ${f.length + i.twice} of its ${i.all} songs. Split it into smaller playlists to get the rest` : `Apple's page lists 300 songs at most. If your playlist has more, split it into smaller ones`);
    this.say(bits.length ? bits.join(". ") + "." : `Found all ${songs(f.length)}. The sound comes from YouTube Music, because Apple's own files are copy-protected.`, !!bad);
    if (bad) this.note.append(btn("Try again", "refresh-cw", () => { for (const x of f) if (x.err) { x.err = null; this.redo(x); } this.match(); }, "sm"));
  }
  /** Notice the songs that are on this computer already. */
  owned() {
    const a = S.pages.player?.ar; if (!a) return; let any = false;
    for (const x of this.found) { const id = x.apple && !["waiting", "running"].includes(x.job?.state) ? a.own(this.asSong(x)) : null; if (!x.apple || (x.own || null) === id) continue; const first = id && !x.own && !x.job; x.own = id; if (first) this.sel.add(x); if (!able(x)) this.sel.delete(x); any = true; this.redo(x); }
    if (any) this.foot();
  }
  asSong(x) { return { v: x.v || "", t: x.title, by: x.by, al: x.album, secs: x.secs }; }
  redo(x) { const old = x.el; if (!old?.isConnected) return; old.replaceWith(this.row(x, this.found.indexOf(x))); }
  /** Another recording for this row, chosen from a search. */
  byHand(x) {
    const my = this.at, q = h("input", { type: "text", value: `${x.by} ${x.title}`, "aria-label": "What to look for", spellcheck: false, onkeydown: (e) => { if (e.key === "Enter") look(); } }), box = h("div", { class: "pickl", role: "status" }); let turn = 0;
    const look = async () => {
      const t = ++turn; box.replaceChildren(h("p", { class: "dim" }, "Looking"));
      try {
        const r = await api("grabfind", { q: q.value, album: true }); if (t !== turn) return;
        const l = r.found.map((y) => ({ ...y, v: y.url.match(/(?:[?&]v=|youtu\.be\/)([\w-]{11})/)?.[1] })).filter((y) => y.v && !y.live && !y.list);
        box.replaceChildren(...(l.length ? l.map((y) => h("button", { type: "button", class: "pl", title: `${y.title}, ${y.by}`, onclick: () => { d.close(); if (my !== this.at) return; this.settle(x, y); x.own = null; x.job = null; this.redo(x); this.owned(); this.foot(); this.told(); } }, icon("music-4"), h("span", {}, y.title), h("span", { class: "dim small" }, [y.album != null ? "Album version" : y.by, y.secs && clock(y.secs, 0)].filter(Boolean).join(", ")))) : [h("p", { class: "dim" }, "Nothing was found")]));
      } catch (e) { if (t === turn) box.replaceChildren(h("p", { class: "dim" }, e.message)); }
    };
    const d = modal("Choose the song", h("p", { class: "dim" }, `For ${x.title} by ${x.by}${x.secs ? `, ${clock(x.secs, 0)}` : ""}. It keeps this name and cover.`), h("div", { class: "gq" }, h("label", { class: "seekbox grow" }, icon("search"), q), btn("Find", null, () => look(), "main")), box);
    d.addEventListener("close", () => { turn = -1; }); look();
  }
  /** The playlist these songs belong in. The same Apple Music playlist fills the same one again. */
  shelf() {
    const i = this.info; let p = lib.lists.find((y) => y.from === i.id && !y.rule);
    if (!p) { p = { id: Date.now().toString(36), name: i.title || "Apple Music playlist", songs: [], from: i.id }; lib.lists.push(p); saveLists(); }
    return p;
  }
  say(t, bad) { this.note.hidden = false; this.note.className = "gnote" + (bad ? " bad" : ""); this.note.replaceChildren(icon(bad ? "triangle-alert" : "info"), h("span", {}, t)); }
  rows() {
    const f = this.found;
    this.list.replaceChildren(...[this.info && h("div", { class: "ghd" }, h("div", {}, h("b", {}, this.info.title || "Playlist"), h("span", { class: "dim" }, [this.info.by, `${f.length} ${f.length === 1 ? "song" : "songs"}`].filter(Boolean).join(", "))), btn("Choose all", null, () => { this.sel = new Set(f.filter((x) => able(x) && !x.same)); this.rows(); this.foot(); }, "ghost"), btn("Choose none", null, () => { this.sel.clear(); this.rows(); this.foot(); }, "ghost")),
      ...f.map((x, i) => this.row(x, i))].filter(Boolean));
  }
  row(x, i) {
        const im = x.art && /^https:/.test(x.art) && h("img", { src: x.art, alt: "", loading: "lazy", referrerPolicy: "no-referrer", onerror: () => im.remove() });
        const box = h("input", { type: "checkbox", checked: this.sel.has(x), disabled: !able(x), "aria-label": `Choose ${x.title}` });
        x.st = h("div", { class: "gst" });
        const r = x.el = h("div", { class: "hit" + (this.sel.has(x) ? " sel" : ""), onclick: (e) => { if (e.target.closest(".gst button,.hth")) return; e.preventDefault(); if (x.list) return this.ask(x.url); if (able(x)) this.pick(i, e); } },
          h("button", { type: "button", class: "hth", "aria-label": `Open the page for ${x.title}`, title: "Open its page", onclick: () => open(x.url || x.apple, "_blank", "noopener") }, icon("music-4"), im, icon("external-link")), h("div", { class: "a" }, h("b", { title: x.title }, x.title), h("span", { class: "dim" }, [x.album != null && !x.apple && h("em", { class: "alv" }, "Album version"), [x.by, x.album && x.album !== x.title && x.album, x.plays, x.views > 0 && views(x.views), x.mv && "music video"].filter(Boolean).join(", ")])), h("span", { class: "d dim" }, x.live ? "Live now" : x.list ? "Playlist" : x.secs ? clock(x.secs, 0) : ""), x.st, box);
        this.mark(x); return r;
  }
  pick(i, e) {
    const x = this.found[i], on = !this.sel.has(x);
    if (e.shiftKey && this.last != null) for (let k = Math.min(i, this.last); k <= Math.max(i, this.last); k++) { const y = this.found[k]; if (able(y)) this.sel.add(y); } else on ? this.sel.add(x) : this.sel.delete(x);
    this.last = i;
    for (const y of this.found) { y.el.classList.toggle("sel", this.sel.has(y)); y.el.lastChild.checked = this.sel.has(y); }
    this.foot();
  }
  mark(x) {
    const j = x.job; if (!x.st) return;
    if (x.apple && !["waiting", "running"].includes(j?.state) && (!j || x.own)) {
      const small = (t, bad, tip) => h("span", { class: "small " + (bad ? "bad" : "dim"), title: tip || "" }, t), hand = () => iconBtn("Look for it by hand", "search", () => this.byHand(x)), get = (t) => iconBtn(t, "download", attempt(() => this.grab([x])));
      x.st.replaceChildren(...(x.own ? [h("span", { class: "ok", title: "On this computer" }, icon("check")), iconBtn("Play", "play", attempt(() => music.start([x.own], 0, false))), x.url && get("Save it again")]
        : x.err ? [small("Couldn't look", true, x.err)] : x.none ? [small("Not found", true), hand()] : !x.url ? [small("Looking")]
        : [x.same ? small("Same song as above") : x.far ? small(`This one is ${clock(x.far.secs, 0)}`, false, `${x.far.t}, ${x.far.by}, ${x.far.al}. The length is different, so it may be another version`) : null, hand(), get("Save this one")]).filter(Boolean));
      return;
    }
    if (!j) { x.st.replaceChildren(!x.live && !x.list ? iconBtn("Save this one", "download", attempt(() => this.grab([x]))) : ""); return; }
    const run = ["waiting", "running"].includes(j.state);
    if (run) { if (!x.ring || x.ring.parentNode !== x.st) { x.lab = h("span", { class: "small dim" }); x.ring = h("button", { type: "button", class: "ring", "aria-label": `Stop saving ${x.title}`, title: "Stop", onclick: attempt(() => api("cancel", { job: j.id })) }, icon("x")); x.st.replaceChildren(x.lab, x.ring); } x.ring.style.setProperty("--p", j.progress); x.lab.textContent = j.state === "waiting" ? "Waiting" : j.step || "Working"; return; }
    x.ring = null;
    x.st.replaceChildren(...(j.state === "done" ? [j.mono && h("span", { class: "small mono", title: "Left and right play the same sound. Another upload of it may sound wider" }, "Mono"), h("span", { class: "ok" }, icon("check")), j.kind === "audio" && iconBtn("Play", "play", attempt(async () => { const f = await api("useresult", { job: j.id }); if (f.error) throw new Error(f.error); const { songs } = await api("libfrom", { ids: [f.id] }); if (!lib.songs.has(songs[0].id)) lib.songs.set(songs[0].id, songs[0]); await music.start([songs[0].id], 0, false); })), iconBtn("Show in folder", "folder", attempt(() => api("reveal", { job: j.id, folder: true })))].filter(Boolean)
      : [h("span", { class: "small bad", title: j.error || "" }, j.state === "failed" ? "Didn't work" : "Stopped"), iconBtn("Try again", "refresh-cw", attempt(() => this.grab([x])))]));
  }
  panel() {
    const o = this.o, set = (x) => { Object.assign(o, x); this.save(); this.panel(); this.foot(); }, v = o.format === "mp4";
    const note = { best: !o.louder && "Exactly what the site streams, with nothing re-encoded. The best sounding choice.", flac: "A bigger file with the same sound. Streaming sites send compressed audio, and FLAC can't add back what was lost.", wav: "A bigger file with the same sound. Streaming sites send compressed audio, and WAV can't add back what was lost." }[o.format];
    this.pan.replaceChildren(panel("Save as", true, field("Format", select(o.format, KEEP, (x) => { set({ format: x }); this.swapPair(); })), ["mp3", "m4a", "opus"].includes(o.format) && field(o.noup ? "Quality, at most" : "Quality", select(o.abitrate, RATES, (x) => set({ abitrate: +x }))), v && field("Up to", select(o.height, [[4320, "Best there is"], [2160, "4K"], [1440, "1440p"], [1080, "1080p"], [720, "720p"], [480, "480p"]], (x) => set({ height: +x }))), note && h("p", { class: "dim small" }, note), !v && field("Loudness", select(o.louder, LOUDER, (x) => set({ louder: +x }))), !v && louderNote(o), upscale(o, set)),
      this.info?.id && !v && panel("Playlist", true, check("Make it a playlist in the Player", o.asList && o.library, (x) => set({ asList: x, ...(x ? { library: true } : {}) }), "With the same name and order. Songs you already have go in too. Paste the link again later to add what's new")),
      ...(v ? [] : [panel("On arrival", true, !this.info?.id && check("Prefer the album version", o.album, (x) => { set({ album: x }); if (this.found) this.look(); }, "Album versions come first, and stand in for official music videos. A video often has a different mix, or only mono sound"), check("Match with Apple", o.proper, (x) => set({ proper: x }), "Proper title, album, year and a sharp square cover when the song is recognised"), check("Cut parts that aren't music", o.trim, (x) => set({ trim: x }), "Intros and talking that SponsorBlock users have marked, on YouTube"), check("Keep the link in the comment", o.link, (x) => set({ link: x })), check("Add to the Player's library", o.library, (x) => set({ library: x })))].filter(Boolean)));
  }
  /** Saving as a video means the video itself, and back again for sound. */
  swapPair() { const [a, b] = this.pair || [], v = this.o.format === "mp4", from = v ? a : b, to = v ? b : a; if (!a || !this.sel.has(from) || this.sel.has(to)) return; this.note.hidden = true; this.sel.delete(from); this.sel.add(to); this.rows(); this.foot(); }
  foot() {
    const all = [...this.sel], have = all.filter((x) => x.own).length, l = all.filter((x) => !x.own), n = l.length, t = l.reduce((a, x) => a + (x.secs || 0), 0);
    this.sum.replaceChildren(h("span", {}, have ? `${n ? `${n} to save, ` : ""}${have} already here` : n ? `${n} chosen` : "Choose something to save"), h("span", {}, t ? clock(t, 0) : ""));
    const list = have > 0 && this.listing(); this.saveB.disabled = !n && !list; this.saveB.querySelector(".l").textContent = !n && list ? "Make playlist" : n > 1 ? `Save ${n} ${this.o.format === "mp4" ? "videos" : "songs"}` : this.o.format === "mp4" ? "Save video" : "Save song";
  }
  listing() { return !!this.info?.id && this.o.asList && this.o.library && this.o.format !== "mp4"; }
  async grab(only) {
    const l = only || [...this.sel].sort((a, b) => this.found.indexOf(a) - this.found.indexOf(b)); if (!l.length) return;
    const busy = l.filter((x) => !["waiting", "running"].includes(x.job?.state) && x.url && (only || !x.own)), o = this.o, a = S.pages.player?.ar, p = a && this.listing() && this.shelf(), rows = p && l.map((x) => [x, this.asSong(x)]), wish = p && { id: p.id, l: rows.map(([, y]) => ({ x: y, in: false })), going: true };
    if (p && !busy.length) { a.want(wish); this.sel.clear(); this.rows(); this.foot(); return; }
    const { jobs: made } = await api("grab", { items: busy.map((x) => ({ url: x.url, title: x.title, art: x.art, ...(x.apple ? { apple: x.apple, tags: { title: x.title, artist: x.by, album: x.album, art: x.art } } : { swap: !!this.info && o.album }) })), options: { format: o.format, abitrate: o.abitrate, height: o.height, proper: o.proper, trim: o.trim, library: o.library, louder: o.format === "mp4" ? 0 : o.louder, noup: o.noup, source: o.link, country: S.pages.tags?.u?.country || "US" } });
    made.forEach((j, i) => { const x = busy[i], id = j.id ?? j; this.jobs.set(id, x); x.job = jobs.get(id) || (j.id ? j : { id, state: "waiting", progress: 0 }); this.sel.delete(x); x.el?.classList.remove("sel"); if (x.el) x.el.lastChild.checked = false; this.mark(x); if (p) a.track(j.id ?? j, x.v, x.job); });
    if (p) { for (const x of l) if (x.own) { this.sel.delete(x); this.redo(x); } a.want(wish); }
    this.foot();
  }
}
