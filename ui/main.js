import { S, api, attempt, btn, busy, byPath, droppedFiles, go, h, initTray, keep, listen, modal, onNews, upload } from "./core.js";
import { startGlint, startTips } from "./motion.js";
import { Backdrop } from "./backdrop.js";
import { look } from "./themes.js";
import { drawNav, fits, fold, startNav, tabs } from "./nav.js";
import { dress } from "./looks.js";
import { Grab } from "./grab.js";
import { PlayerPage } from "./listen.js";
import { Convert, Join } from "./convert.js";
import { Editor } from "./editor.js";
import { SongVideo } from "./songvideo.js";
import { Pixels } from "./px.js";
import { Duo, Studio } from "./studio.js";
import { Tags } from "./tags.js";
import { Spectrum } from "./spectrum.js";
import { Details } from "./details.js";
import { openUpdate, startRundown, startUpdates } from "./update.js";
import { endLaunch, launch } from "./launch.js";
import { startQueue } from "./queue.js";
import "./settings.js";

// two pages have more than one side: Audio has the Studio, and Video can put clips together and turn songs into videos
function soundPage() {
  const quick = new Editor("audio", { label: "Studio", icon: "layers", title: "Several tracks, more cuts, effects and beats", run: async (f, slice) => { duo.swap(studio); if (f) await studio.accept([f]); if (slice && studio.built) studio.setTool("slice"); } }), studio = new Studio(() => duo.swap(quick));
  const duo = new Duo("audio", quick, studio, (files, now) => (now === studio || files.filter((f) => f.acodec).length > 1 ? studio : quick));
  return duo;
}
function videoPage() {
  const one = new Editor("video", { label: "Join clips", icon: "layers", title: "Put several videos together into one file", run: (f) => { duo.swap(join); if (f) return join.accept([f]); } },
    { label: "Song to video", icon: "music", title: "Put a picture or a video behind a song and save it as a video", run: (f) => { duo.swap(song); if (f) return song.accept([f]); } }), join = new Join(() => duo.swap(one)), song = new SongVideo(() => duo.swap(one));
  const duo = new Duo("video", one, join, (files, now) => (now === song || (now !== join && files.some((f) => f.kind === "audio")) ? song : now === join || files.filter((f) => f.kind === "video").length > 1 ? join : one), song);
  return duo;
}

async function start() {
  const st = await api("state");
  Object.assign(S, { settings: st.settings, images: st.images, av1: st.av1, irScale: st.irScale, version: st.version, native: st.native, menu: st.menu });
  dress();
  S.drop = new Backdrop(document.querySelector(".room canvas"));
  S.drop.set({ style: look("back", "smoke") });
  const main = document.getElementById("main");
  S.pages = { convert: new Convert(), audio: soundPage(), video: videoPage(), gif: new Editor("gif"), image: new Pixels(), player: new PlayerPage(), grab: new Grab(), tags: new Tags(), spectrum: new Spectrum(), details: new Details() };
  main.append(...Object.values(S.pages).flatMap((p) => p.els || p.el));
  drawNav(); startNav();
  startQueue(st);
  initTray(st.jobs);
  listen();
  startTips(); startGlint();
  go(tabs().find((x) => !x.off).k);
  // shown once there is something to see, so the window never flashes empty
  if (S.native) setTimeout(() => api("window", { op: "ready" }).catch(() => {}), 30);   // not a frame callback: hidden windows don't get those
  onNews("open", takeIn); onNews("front", () => S.small(false));
  if (st.waiting) takeIn();
  // one after the other: the launch screen, what changed since last time, and a newer version. Files that are waiting come before all of them
  const greet = st.intro && !st.waiting;
  if (!greet) { document.body.classList.add("boot"); setTimeout(() => document.body.classList.remove("boot"), 1700); }
  startUpdates((greet ? launch() : Promise.resolve()).then(() => (st.waiting ? null : startRundown(st.from))).then(() => !st.waiting));
}

// files opened with Patchbay, from the right-click menu for one. The engine says when there are some, and may say it twice
let taking = false;
const takeIn = attempt(async () => {
  if (taking) return;
  taking = true; endLaunch();
  try {
    for (let r; (r = await api("opened")).tab;) {
      document.querySelectorAll("dialog[open]").forEach((d) => d.close());
      const tab = S.pages[r.tab] ? r.tab : "convert";
      go(tab);
      if (tab === "tags") { S.pages.tags.opened(r); continue; }
      const f = keep(r.files);
      if (f.length) attempt(() => S.pages[tab].accept(f))();
    }
  } finally { taking = false; }
});

S.openUpdate = openUpdate;

// ---- keyboard, drag and drop, paste
addEventListener("keydown", (e) => {
  if (document.querySelector("dialog[open]") || (e.key === "Escape" && document.querySelector(":is(.menu,.pop):popover-open"))) return;
  if ((e.ctrlKey || e.metaKey) && e.key >= "1" && e.key <= "9") { e.preventDefault(); const l = tabs().filter((x) => !x.off); if (l[e.key - 1]) go(l[e.key - 1].k); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") { e.preventDefault(); fold(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key === ",") { e.preventDefault(); S.openLooks(); return; }
  const t = e.target, typing = t.matches("textarea,select,input[type=text],input[type=number]"), onRange = t.matches("input[type=range]") && e.key.startsWith("Arrow");
  if (typing && !((e.ctrlKey || e.metaKey) && ["e", "s"].includes(e.key.toLowerCase()))) return;
  if (onRange || (e.key === " " && t.matches("button,input,summary"))) return;
  if (S.pages[S.tab]?.key?.(e)) e.preventDefault();
});
// Alt is a helper key on the timelines. Windows would otherwise open the window's hidden menu when it's let go, and everything would wait for that menu
for (const k of ["keydown", "keyup"]) addEventListener(k, (e) => { if (e.key === "Alt") e.preventDefault(); });
const veil = document.querySelector(".dropveil");
let deep = 0;
const DROP = { convert: "Drop to add to the list", audio: "Drop to edit the sound", video: "Drop a video to edit it, or a song to make it one", gif: "Drop to make a GIF", image: "Drop to edit the picture", tags: "Drop songs, or a picture for the cover", spectrum: "Drop one file, or two to compare", details: "Drop to read the details", player: "Drop to play", grab: "Drop a link" };
const veiled = (on) => {
  veil.firstChild.textContent = document.querySelector("dialog[open].wide2") ? "Drop a picture to use it as the cover" : document.querySelector("dialog[open].lcard") ? "Drop a picture to use it as the background" : document.querySelector("dialog[open].mvd") ? "Drop a GIF or a video for the moving cover" : (S.pages[S.tab]?.now?.drop || S.pages[S.tab]?.drop || DROP[S.tab]);
  veil.classList.toggle("on", on); document.body.classList.toggle("dragging", on);
};
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
addEventListener("dragenter", (e) => { if (hasFiles(e)) { endLaunch(); deep++; veiled(true); } });
addEventListener("dragleave", (e) => { if (hasFiles(e) && --deep <= 0) { deep = 0; veiled(false); } });
addEventListener("drop", () => { deep = 0; veiled(false); }, true);   // also when a dialog takes the drop
addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener("drop", attempt(async (e) => {
  deep = 0; veiled(false);
  if (!hasFiles(e)) return;
  e.preventDefault();
  document.querySelectorAll("dialog[open]").forEach((d) => d.close());
  const layered = S.tab === "image" && [...e.dataTransfer.files].find((f) => /\.(psd|pbimg)$/i.test(f.name));
  if (layered) return S.pages.image.openRaw(layered);
  const tab = S.tab, copies = droppedFiles(e.dataTransfer), got = await byPath(e.dataTransfer, tab === "tags");   // both have to start before the drop is over
  if (tab === "tags") return got ? S.pages.tags.opened(got) : S.pages.tags.dropped(await copies);
  const files = got ? keep(got.files) : await upload(await copies);
  if (files.length) await S.pages[tab].accept(files);
}));
addEventListener("paste", attempt(async (e) => {
  const fs = [...(e.clipboardData?.files || [])];
  if (!fs.length) return;
  e.preventDefault(); endLaunch();
  if (S.tab === "tags") return S.pages.tags.dropped(fs);
  const tab = S.tab, files = await upload(fs);
  if (files.length) await S.pages[tab].accept(files);
}));
// Patchbay's own window asks before it closes
globalThis.closing = (again = false) => {
  const n = S.pages.tags?.dirty().length;
  const mixing = S.pages.audio?.b.saving;
  if (!busy() && !n && !mixing) return Promise.all([Promise.race([S.pages.player?.wrap(), new Promise((ok) => setTimeout(ok, 400))]), Promise.race([S.pages.image?.flush(), new Promise((ok) => setTimeout(ok, 6000))])]).then(() => api("window", { op: "close", again }));
  S.small(false);
  api("window", { op: "asked" });
  if (document.querySelector("dialog.leaving")) return;
  document.querySelectorAll("dialog[open]").forEach((d) => d.close());
  const d = modal(again ? "Restart Patchbay?" : "Close Patchbay?", h("p", {}, busy() || mixing ? `An export is still running. ${again ? "Restarting" : "Closing"} now stops it.` : `${n} ${n === 1 ? "song has" : "songs have"} tag changes that aren't saved.`),
    h("div", { class: "row" }, !busy() && n > 0 && btn(`Save, then ${again ? "restart" : "close"}`, null, attempt(async () => { await S.pages.tags.save(); if (S.pages.tags.dirty().length) d.close(); else api("window", { op: "close", again }); })),
      btn(`${again ? "Restart" : "Close"} anyway`, null, () => api("window", { op: "close", again })), h("button", { class: "btn main", type: "button", onclick: () => d.close() }, busy() || mixing ? "Keep exporting" : "Go back")));
  d.classList.add("leaving");
};
addEventListener("beforeunload", (e) => { if (!S.native && (busy() || S.pages.tags?.dirty().length)) { e.preventDefault(); e.returnValue = ""; } });
addEventListener("contextmenu", (e) => { if (!e.target.matches("input,textarea")) e.preventDefault(); });

start().catch((e) => { document.getElementById("main").append(h("div", { class: "empty", style: { height: "80%" } }, h("h2", {}, "Patchbay couldn't start"), h("p", {}, e.message))); });
