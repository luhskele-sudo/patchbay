// Moving covers: a short silent loop kept inside a song, shown over its ordinary cover while it plays.
import { S, api, attempt, btn, bytes, check, field, h, icon, onNews, modal, pick, slider, toast, upload, url } from "./core.js";
import { still } from "./motion.js";
import { music, onMusic } from "./music.js";

const LONGEST = 30;
let told = null;                                   // the open window hears how far along the work is
onNews("moving", (m) => told?.(m));
const silent = (p) => { const v = h("video", { loop: true, playsInline: true, preload: "auto", disablePictureInPicture: true, tabIndex: -1, "aria-hidden": "true", ...p }); v.muted = true; return v; };

/** Shows the moving cover of what is playing in a box, for as long as somebody can see that box. */
export class Loop {
  constructor(box, seen) {
    this.box = box; this.seen = seen; this.key = null; this.v = silent({ class: "mv" });
    this.v.addEventListener("loadeddata", () => this.v.classList.add("in"));
    this.v.addEventListener("error", () => this.v.classList.remove("in"));       // the ordinary cover is still there underneath
    onMusic((w) => { if (["song", "state", "library"].includes(w)) this.use(); });
    document.addEventListener("visibilitychange", () => this.use());
  }
  use() {
    const x = music.song, on = x?.mv && !still() && S.settings.ui?.stage?.moving !== false, seen = on && !document.hidden && this.seen(), key = on ? `${x.id}|${x.mv}` : null;
    if (key !== this.key && (seen || !on || this.key)) {
      this.v.classList.remove("in"); this.key = seen ? key : null;
      if (this.key) { this.v.src = `${url(`/moving/${x.id}`)}&v=${x.mv}`; this.v.load(); } else if (this.v.getAttribute("src")) { this.v.removeAttribute("src"); this.v.load(); }
    }
    if (this.key && this.v.parentNode !== this.box) this.box.append(this.v);
    if (seen && music.playing) { if (this.v.paused) this.v.play().catch(() => {}); } else if (!this.v.paused) this.v.pause();
  }
}
/** A moving cover on its own, for looking at outside the Player. */
export const loopOf = (src, poster) => { const v = silent({ src, poster, autoplay: !still() }); v.muted = true; return v; };

/**
 * The window for choosing one.
 * o.count: how many songs it is for. o.bare: how many of them have no cover at all. o.had: some have a moving cover now.
 * o.file: start with this file. o.done({ film, still, size, over }) puts it in; o.clear() takes it off.
 */
export function openMoving(o) {
  let f = null, made = null, from = 0, len = 0, v = null, turn = 0, tm, busy = false, over = false;
  const songs = o.count === 1 ? "this song" : `these ${o.count} songs`;
  const stage = h("div", { class: "mvs" }), say = h("p", { class: "dim small", role: "status" });
  const empty = () => stage.replaceChildren(h("div", { class: "no" }, icon("film"), h("span", {}, "Drop a GIF or a video here")));
  const wait = (on, t = "") => { busy = on; d?.classList.toggle("busy", on); say.textContent = t; for (const b of [fileB, getB, link]) b.disabled = on; addB.disabled = on || !f; };
  const total = () => f?.duration || 0;
  const cut = h("div", { class: "mvc", hidden: true });
  const part = () => {
    const long = slider({ label: "Length", min: .5, max: Math.min(LONGEST, total()), step: .1, def: len, unit: " s", get: () => len, set: (x) => { len = Math.min(x, total() - from); made = null; } });
    const start = slider({ label: "Start", min: 0, max: Math.max(.1, total() - .5), step: .1, def: 0, unit: " s", get: () => from, set: (x) => { from = x; len = Math.min(len, total() - from); made = null; long.sync(); v.currentTime = from; } });
    cut.replaceChildren(start, long); cut.hidden = false;
  };

  const use = async (file) => {
    if (file.kind === "audio" || (file.kind === "image" && !file.animated)) throw new Error("That picture doesn't move. Choose a GIF or a video");
    const my = ++turn; f = file; made = null; from = 0; cut.hidden = true; wait(true, "Opening");
    try {
      if (f.kind === "image") made = await api("movingmake", { id: f.id });                       // these can't be shown as they are, so what is shown is the result
      else await api("prepare", { id: f.id });
      if (my !== turn) return;
      len = total() <= LONGEST ? total() : 12;
      v = loopOf(url(`/media/${made ? made.film.id : f.id}`)); v.autoplay = true; stage.replaceChildren(v); v.play().catch(() => {});
      if (!made && total() > 1) part();
      wait(false, !made && Math.abs(f.w - f.h) > 2 ? "The middle square is used." : "");
    } catch (e) { if (my === turn) { f = null; empty(); wait(false); } throw e; }
  };
  const take = attempt(async (l) => { if (busy) return; const [x] = await upload(l.slice(0, 1)); if (x) await use(x); });
  const fileB = btn("Choose a file", "folder-open", attempt(async () => { const [x] = await pick(["video", "image"], "Choose a GIF or a video"); if (x) await use(x); }), "main");
  const link = h("input", { type: "text", placeholder: "https://www.youtube.com/watch?v=…", "aria-label": "Link to a video", onkeydown: (e) => { if (e.key === "Enter") getB.click(); } });
  const getB = btn("Get", "download", attempt(async () => {
    if (!link.value.trim()) return link.focus();
    wait(true, "Looking for the video"); let x;
    try { x = await api("movingget", { url: link.value.trim() }); } finally { wait(false); }
    if (d.open) await use(x);
  }));
  const addB = btn(o.had ? "Replace it" : `Add to ${songs}`, "check", attempt(async () => {
    wait(true, "Making the loop");
    try {
      made ||= await api("movingmake", { id: f.id, from, len });
      if (!d.open) return;
      say.textContent = "Saving"; await o.done({ ...made, over });
      d.close();
    } finally { wait(false); }
  }), "main", { disabled: true });
  const d = modal("Moving cover", h("div", { class: "mvg" }, stage, h("div", { class: "mvo" },
    h("p", { class: "dim" }, "Plays in place of the cover while the song is on. It is saved inside the song, and other players keep showing the ordinary cover."),
    fileB, h("div", { class: "row mvl" }, field("Or a YouTube link", link), getB), cut,
    o.bare < o.count && check("Change the ordinary cover too", false, (x) => { over = x; }, "Uses the first frame"),
    say, h("div", { class: "row wrap mve" }, addB, o.had && btn("Take it off", "trash-2", attempt(async () => { await o.clear(); d.close(); }), "ghost")))));
  d.classList.add("mvd");
  d.addEventListener("paste", (e) => { const l = [...(e.clipboardData?.files || [])]; e.stopPropagation(); if (l.length) { e.preventDefault(); take(l); } });
  d.addEventListener("drop", (e) => { const l = [...e.dataTransfer.files]; e.stopPropagation(); if (l.length) { e.preventDefault(); take(l); } });
  told = (m) => { if (busy) say.textContent = `${say.textContent.replace(/, \d+%$/, "").replace("Looking for the video", "Downloading")}, ${Math.round(m.p * 100)}%`; };
  tm = setInterval(() => { if (v && !cut.hidden && v.readyState > 0 && (v.currentTime >= from + len - .03 || v.currentTime < from - .3)) { v.currentTime = from; if (v.paused) v.play().catch(() => {}); } }, 40);
  d.addEventListener("close", () => { clearInterval(tm); told = null; turn++; v?.pause(); api("movingstop").catch(() => {}); });
  empty(); if (o.file) attempt(() => use(o.file))();
}
/** The same, for songs in the Player's library. */
export function movingFor(l) {
  const ids = l.map((x) => x.id), n = (k) => (k === 1 ? "" : ` to ${k} songs`);
  const say = (r, t) => { if (r.count) toast(t); if (r.bad.length) { const e = r.bad.length === 1 ? r.bad[0] : `${r.bad.length} songs weren't changed. ${r.bad[0]}`; if (!r.count) throw new Error(e); toast(e, true); } };
  openMoving({ count: l.length, bare: l.filter((x) => !x.cv).length, had: l.some((x) => x.mv),
    done: async (m) => { const r = await api("libmoving", { ids, film: m.film.id, still: m.still.id, over: m.over }); say(r, `Added the moving cover${n(r.count)}. It takes ${bytes(m.size)}${r.count > 1 ? " in each" : ""}`); },
    clear: async () => say(await api("libmoving", { ids, film: "none" }), "Took the moving cover off") });
}
