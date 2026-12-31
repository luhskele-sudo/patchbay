// Find a cover or song details online. Taking just the cover is the main action;
// tags only change when they are ticked.
import { api, attempt, btn, clock, field, h, icon, iconBtn, modal, segmented, select, toast, upload } from "./core.js";

const ORDER = [["title", "Title"], ["artist", "Artist"], ["album", "Album"], ["albumartist", "Album artist"], ["date", "Year"], ["track", "Track"], ["disc", "Disc"], ["genre", "Genre"], ["advisory", "Advisory"], ["copyright", "Copyright"]];
const PER_SONG = ["title", "artist", "track", "disc", "advisory"], ADV = { 0: "None", 1: "Explicit", 2: "Clean" };
const COUNTRIES = ["US", "GB", "CA", "AU", "JP", "KR", "DE", "FR", "ES", "IT", "BR", "MX", "IN"];
const SOURCE = { apple: "Apple Music", deezer: "Deezer", musicbrainz: "MusicBrainz", link: "Link" };
const norm2 = (s) => (s || "").toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const plural = (n, w = "song") => `${n} ${w}${n === 1 ? "" : "s"}`;
const norm = (s) => s.toLowerCase().replace(/\(.*?\)|\[.*?\]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// Drop the clutter that file names of loose songs tend to carry.
export const tidyName = (s) => s.replace(/[_]+/g, " ").replace(/^\d+[\s.-]+/, "").replace(/\b(prod|produced)\b\.?( by)?.*$/i, "").replace(/[([](?:leak|snippet|og|v\d+|cdq|hq|lq|320|unreleased|official|audio|lyrics?)[^)\]]*[)\]]/gi, "").replace(/\s+/g, " ").trim();

// rows: [{ label, length, cover, get(tag) }]. onTags is left out where only a cover is wanted.
export function openFinder({ rows, guess, kind, onCover, onTags, u, remember }) {
  let what = kind, typed = false, found = [], turn = null, order = "best", state = {};
  u.sources ||= { apple: true, deezer: true, musicbrainz: true };
  const n = rows.length, body = h("div", { style: { display: "grid", gap: "14px" } });
  const isLink = (t) => /^(https?:\/\/|www\.)\S+$/i.test(t.trim()) || /^[\w-]+(\.[\w-]+)*\.(com|net|org|io|be|fm|co|app|gg|me)\/\S+$/i.test(t.trim());
  const isApple = (t) => /^(https?:\/\/)?(music|itunes)\.apple\.com\//i.test(t.trim());
  const q = h("input", { type: "text", value: guess(what), "aria-label": "Search", placeholder: "Artist and album, or paste a link or picture", oninput: () => { typed = true; }, onkeydown: (e) => { if (e.key === "Enter") find(); } });
  const out = h("div", { class: "tiles" }), note = h("div", { class: "small dim", style: { flex: 1, "min-width": "180px" } });
  const say = (t) => out.replaceChildren(...(/^(Searching|Looking)/.test(t) ? Array.from({ length: 8 }, (_, i) => h("div", { class: "tile ghost", "aria-hidden": "true" }, h("div", { class: "art wait", style: { "--i": i } }), h("i"), h("i"))) : []), h("p", { class: "dim said" }, t));
  const sized = (art, px) => art.replace(/\/\d+x\d+(bb)?(?=\.\w+$)/, `/${px}x${px}bb`).replace(/\/\d+x\d+(?=-000000-)/, `/${px}x${px}`);
  const pic = (x, px = 300) => { const im = h("img", { alt: "", referrerPolicy: "no-referrer", loading: "lazy", src: sized(x.art, px) }); im.onerror = () => { im.remove(); if (x.maybe) drop(x); }; return h("div", { class: "art" }, icon("music"), im); };
  // MusicBrainz lists albums that may have no picture; those leave the results once that is known
  const drop = (x) => { found = found.filter((y) => y !== x); x.el?.remove(); x.el = null; tell(); if (!found.length && !Object.values(state).includes("wait")) nothing(); };
  const fetchArt = async (x) => (await api("tagart", { url: x.art, size: u.artSize || 1200, source: x.source, square: x.square })).id;
  const busy = (b, fn) => attempt(async () => { const t = b.textContent; b.disabled = true; b.textContent = "Getting it"; try { await fn(); } finally { b.disabled = false; b.textContent = t; } });
  const tile = (x) => {
    if (x.el) return x.el;
    const use = btn(n > 1 ? `Use cover on ${n}` : "Use cover", null, null, "main sm wide");
    use.onclick = busy(use, async () => { const id = await fetchArt(x); d.close(); await onCover(id); });
    const nm = x.kind === "album" ? x.album : x.tags.title, by = x.kind === "album" ? x.artist : x.tags.artist;
    const about = [x.kind === "album" ? x.date : x.tags.date, x.kind === "album" ? x.type || (x.count ? plural(x.count, "track") : "") : x.tags.album].filter(Boolean).join(", ");
    return (x.el = h("div", { class: "tile" }, h("button", { type: "button", class: "artb", title: `Use the cover of ${nm}`, onclick: () => use.click() }, pic(x)),
      h("div", { class: "n", title: nm }, nm), h("div", { class: "dim small s", title: by }, by), h("div", { class: "dim small s", title: about }, about || "\u00a0"),
      h("div", { class: "row", style: { height: "18px", gap: "6px" } }, (x.kind === "album" ? x.explicit : x.tags.advisory === "1") && h("span", { class: "adv x" }, "Explicit"), h("span", { class: "dim small" }, SOURCE[x.source])), use,
      h("div", { class: "row" }, onTags && x.source !== "link" && btn("Choose tags", null, attempt(() => details(x)), "wide"), iconBtn("Save this picture to your output folder", "save", attempt(async () => { const r = await api("tagart", { url: x.art, size: u.artSize || 1200, source: x.source, square: x.square, save: `${by} - ${nm}` }); toast(`Saved ${r.name}`, false, { label: "Open folder", run: attempt(() => api("reveal")) }); })))));
  };
  const same = (x) => `${norm2(x.kind === "album" ? x.artist : x.tags.artist)}|${norm2(x.kind === "album" ? x.album.replace(/ - (single|ep)$/i, "") : x.tags.title + " " + x.tags.album)}`;
  const year = (x) => +(x.kind === "album" ? x.date : x.tags.date) || 0, title = (x) => (x.kind === "album" ? x.album : x.tags.title);
  const show = () => {
    const l = [...found];
    if (order === "new") l.sort((a, b) => year(b) - year(a)); else if (order === "old") l.sort((a, b) => (year(a) || 9999) - (year(b) || 9999)); else if (order === "az") l.sort((a, b) => title(a).localeCompare(title(b), undefined, { numeric: true }));
    if (l.length) out.replaceChildren(...l.map(tile));
  };
  const tell = () => { note.textContent = Object.entries(state).map(([k, v]) => (v === "wait" ? `${SOURCE[k]} is searching` : v === "bad" ? `${SOURCE[k]} didn't answer` : `${SOURCE[k]} ${found.filter((x) => x.source === k).length}`)).join(", "); };
  const nothing = () => out.replaceChildren(h("div", { class: "dim", style: { padding: "10px 2px", "grid-column": "1/-1", display: "grid", gap: "12px", "justify-items": "start" } }, what === "album" ? "Nothing found. Try fewer words, or just the artist's name to see everything they have." : "No songs found. Unreleased songs usually aren't listed, so try Albums, or paste a SoundCloud or YouTube link.", webB()));
  const webB = () => btn("Search pictures in my browser", "external-link", attempt(async () => { await api("tagweb", { term: q.value }); toast("Copy the picture you want, come back here and press Ctrl+V"); }), "", { title: "Opens a picture search. Copy a picture there and paste it here with Ctrl+V" });
  const find = attempt(async () => {
    const my = (turn = {}), term = q.value.trim();
    if (!term) return say("Type an artist and an album or song.");
    const apple = isApple(term), lk = !apple && isLink(term), use = lk ? ["link"] : apple ? ["apple"] : Object.keys(SOURCE).filter((k) => u.sources[k] && !(k === "musicbrainz" && what === "song"));
    if (!use.length) return say("Turn on at least one source.");
    found = []; state = Object.fromEntries(use.map((k) => [k, "wait"])); tell(); say(lk ? "Looking for the picture behind that link" : "Searching");
    const seen = new Set();
    let err = null;
    await Promise.all(use.map(async (k) => {
      try {
        const r = await api("tagsearch", { source: k, term, what, country: u.country });
        if (turn !== my) return;
        const add = r.found.filter((x) => { if (!x.art) return false; const s = same(x); if (seen.has(s)) return false; seen.add(s); return true; });
        found.push(...add); state[k] = "ok";
        // later answers join at the end, so nothing jumps while you look
        if (order === "best" && found.length > add.length) out.append(...add.map(tile)); else show();
      } catch (e) { if (turn !== my) return; state[k] = "bad"; err = e; }
      tell();
    }));
    if (turn !== my || found.length) return;
    if (err && Object.values(state).every((v) => v === "bad")) { say(err.message); return; }
    nothing();
  });
  const seg = segmented(what, [["album", "Albums"], ["song", "Songs"]], (v) => { what = v; if (!typed) q.value = guess(v); if (q.value.trim()) find(); else say("Type an artist and an album or song."); }, "Search for");
  const searchPage = () => body.replaceChildren(h("div", { class: "row" }, q, btn("Search", "search", find, "main")),
    h("div", { class: "row wrap" }, h("div", { style: { width: "190px" } }, seg), h("span", { style: { flex: 1 } }),
      h("label", { class: "row small dim" }, "Sort", select(order, [["best", "Best match"], ["new", "Newest"], ["old", "Oldest"], ["az", "A to Z"]], (v) => { order = v; show(); }, { style: { width: "116px" } })),
      h("label", { class: "row small dim" }, "Cover size", select(u.artSize || 1200, [[600, "600 px"], [1200, "1200 px"], [3000, "Largest"]], (v) => { u.artSize = +v; remember(); }, { style: { width: "104px" } })),
      h("label", { class: "row small dim" }, "Apple store", select(u.country, [...new Set([u.country, ...COUNTRIES])], (v) => { u.country = v; remember(); if (q.value.trim()) find(); }, { style: { width: "72px" } }))),
    h("div", { class: "row wrap" }, ...["apple", "deezer", "musicbrainz"].map((k) => { const b = btn(SOURCE[k], null, () => { u.sources = { ...u.sources, [k]: !u.sources[k] }; b.setAttribute("aria-pressed", u.sources[k]); remember(); if (q.value.trim()) find(); }, "chip", { "aria-pressed": String(!!u.sources[k]), title: `Search ${SOURCE[k]}` }); return b; }), note, webB()),
    out, h("p", { class: "dim small" }, (onTags ? "“Use cover” changes only the cover. “Choose tags” lets you pick exactly what to fill in. " : "Only the cover changes. ") + "You can also paste a link from SoundCloud, YouTube or Spotify, or paste a copied picture."));

  // ---- choosing tags
  async function details(x) {
    let songs = null;
    // MusicBrainz results only describe the album as a whole
    if (x.source === "musicbrainz") x = { ...x, tags: { album: x.album, albumartist: x.artist, date: x.date } };
    else if (x.kind === "album") { songs = (await api("tagsearch", { source: x.source, album: x.albumId, country: u.country })).songs; if (!songs.length) throw new Error("The tracks for this album aren't listed. You can still use its cover"); }
    else if (x.source === "deezer") x = { ...x, tags: (await api("tagsearch", { source: "deezer", song: x.songId })).tags };
    const to = new Map(rows.map((r) => [r, -1]));
    if (songs) {
      const score = (r, s) => { const t = norm(r.get("title") || r.label), v = norm(s.tags.title), k = +r.get("track").split("/")[0], disc = +r.get("disc").split("/")[0] || 1; return (v && (t === v ? 6 : t.includes(v) ? 4 : 0)) + (k && k === +s.tags.track.split("/")[0] && disc === (+s.tags.disc.split("/")[0] || 1) ? 3 : 0) + (Math.abs(r.length - s.ms / 1000) < 3 ? 2 : 0); };
      const used = new Set();
      for (const [, r, i] of rows.flatMap((r) => songs.map((s, i) => [score(r, s), r, i])).filter((p) => p[0] >= 4).sort((a, b) => b[0] - a[0])) if (to.get(r) < 0 && !used.has(i)) { to.set(r, i); used.add(i); }
    }
    // an unmatched song only gets what is true of the whole album
    const tagsFor = (r) => { if (!songs) return x.tags; const i = to.get(r); if (i >= 0) return songs[i].tags; const t = songs[0].tags; return { album: t.album, albumartist: t.albumartist, date: t.date, genre: t.genre, copyright: t.copyright }; };
    const set = new Map(), list = h("div", { class: "ticks" }), go = btn("", null, null, "main wide");
    const show = (k, v) => (k === "advisory" ? ADV[v] ?? v : v);
    const both = (k) => { const a = [...new Set(rows.map((r) => r.get(k)))], b = [...new Set(rows.map((r) => tagsFor(r)[k]).filter(Boolean))]; return { a, b, empty: a.every((v) => !v), same: rows.every((r) => !tagsFor(r)[k] || r.get(k) === tagsFor(r)[k]) }; };
    // start with only the gaps ticked, so nothing already filled in is replaced by surprise
    const ticked = (k) => set.get(k) ?? (k === "cover" ? rows.every((r) => !r.cover) : both(k).empty && !(n > 1 && !songs && ["title", "track", "disc"].includes(k)));
    const keys = () => ORDER.filter(([k]) => both(k).b.length);
    const draw = () => {
      const ks = keys(), on = ks.filter(([k]) => ticked(k) && !both(k).same).length + (ticked("cover") ? 1 : 0);
      list.replaceChildren(h("label", { class: "tick" }, h("input", { type: "checkbox", checked: ticked("cover"), onchange: (e) => { set.set("cover", e.target.checked); draw(); } }), h("b", {}, "Cover"), h("span", { class: "dim" }, rows.every((r) => r.cover) ? "Has one" : rows.some((r) => r.cover) ? "Some have one" : "Empty"), h("div", { class: "mini" }, pic({ art: x.art }, 120))),
        ...ks.map(([k, l]) => { const v = both(k); return h("label", { class: "tick" + (v.same ? " same" : "") }, h("input", { type: "checkbox", checked: ticked(k), onchange: (e) => { set.set(k, e.target.checked); draw(); } }), h("b", {}, l), h("span", { class: "dim", title: v.a.length === 1 ? show(k, v.a[0]) : null }, v.a.length > 1 ? `${v.a.length} different` : show(k, v.a[0]) || "Empty"), h("span", { class: "new", title: v.b.length === 1 ? show(k, v.b[0]) : null }, v.same ? "Already the same" : v.b.length > 1 ? "Different for each song" : show(k, v.b[0]))); }));
      go.textContent = on ? `Fill in ${plural(on, "thing")}${n > 1 ? ` on ${n} songs` : ""}` : "Nothing switched on"; go.disabled = !on;
    };
    const all = (f) => { for (const k of ["cover", ...keys().map((y) => y[0])]) f == null ? set.delete(k) : set.set(k, f); draw(); };
    go.onclick = busy(go, async () => {
      const id = ticked("cover") ? await fetchArt(x) : null, ks = keys().map((y) => y[0]).filter(ticked);
      const made = rows.map((r) => Object.fromEntries(ks.map((k) => [k, tagsFor(r)[k]]).filter(([, v]) => v)));
      d.close(); await onTags(made, id);
    });
    const opts = songs && songs.map((s, i) => [i, `${s.tags.track.split("/")[0]}. ${s.tags.title} (${clock(s.ms / 1000, 0)})`]);
    const chooser = songs && (n === 1 ? field("Which track is it?", select(to.get(rows[0]), [[-1, "Not on this album, or not sure"], ...opts], (v) => { to.set(rows[0], +v); draw(); }))
      : h("details", {}, h("summary", { style: { cursor: "pointer" } }, `Matched ${[...to.values()].filter((v) => v >= 0).length} of ${n} songs to tracks. Check them`), h("div", { class: "pv", style: { "max-height": "28vh", "margin-top": "8px" } }, rows.map((r) => h("div", { style: { "align-items": "center" } }, h("span", { title: r.label }, `${r.label} (${clock(r.length, 0)})`), select(to.get(r), [[-1, "Album details only"], ...opts], (v) => { to.set(r, +v); draw(); }))))));
    body.replaceChildren(h("div", { class: "row" }, btn("Back to results", "undo-2", () => { searchPage(); show(); }, "ghost"), h("b", { style: { overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" } }, x.kind === "album" ? x.album : x.tags.title)), chooser || "",
      h("div", { class: "row wrap small" }, h("span", { class: "dim", style: { flex: 1 } }, "Only the tags switched on will change."), btn("Only empty ones", null, () => all(null)), btn("All", null, () => all(true)), btn("None", null, () => all(false))), list, go);
    draw();
  }
  const d = modal(onTags ? "Find a cover or details" : "Find a cover", body);
  d.classList.add("wide2");
  // a picture pasted or dropped here becomes the cover straight away
  const take = attempt(async (files) => { const [f] = await upload(files.slice(0, 1)); if (f?.kind === "image") { d.close(); await onCover(f.id); } else if (f) toast("That isn't a picture", true); });
  d.addEventListener("paste", (e) => { const f = [...(e.clipboardData?.files || [])].filter((x) => x.type.startsWith("image/")); if (f.length) { e.preventDefault(); e.stopPropagation(); take(f); } else if (e.target === q && isLink(e.clipboardData.getData("text"))) setTimeout(find); });
  d.addEventListener("drop", (e) => { const f = [...e.dataTransfer.files]; if (f.length) { e.preventDefault(); e.stopPropagation(); take(f); } });
  searchPage();
  if (q.value.trim()) find(); else say("Type an artist and an album or song.");
  q.focus(); q.select();
}
