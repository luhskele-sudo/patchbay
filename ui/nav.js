// The sidebar, in all its shapes. The same buttons every time; the style decides where they live.
import { S, api, go, h, icon, toast } from "./core.js";
import { aimLens, move } from "./motion.js";
import { keep, look } from "./themes.js";

export const TABS = [
  ["convert", "Convert", "arrow-left-right", "make"], ["audio", "Audio", "audio-lines", "make"], ["video", "Video", "clapperboard", "make"], ["gif", "GIF", "film", "make"], ["image", "Image", "image", "make"], ["join", "Join", "layers", "make"],
  ["player", "Player", "disc-3", "music"], ["grab", "Grab", "download", "music"], ["tags", "Tags", "tag", "music"],
  ["spectrum", "Spectrum", "chart-spline", "check"], ["details", "Details", "scan-search", "check"]];
export const GROUPS = { make: "Make", music: "Music", check: "Inspect" };
export const NAVS = [
  ["panel", "Panel", "Names beside icons on floating glass. Fold it with Ctrl+B"], ["compact", "Compact", "Icons with small names under them"], ["flush", "Flush", "Full height against the edge, with headings"],
  ["islands", "Islands", "Three small groups that open up when you point at them"], ["top", "Top bar", "Everything in a row along the top"], ["dock", "Dock", "Along the bottom, growing under the pointer"], ["tuck", "Tucked away", "Hidden until you move to the left edge"]];

/** Pages in the order and number the person chose. */
export function tabs() {
  const o = look("order", []), off = look("off", []), at = (k) => { const i = o.indexOf(k); return i < 0 ? 100 + TABS.findIndex((t) => t[0] === k) : i; };
  return [...TABS].sort((a, b) => at(a[0]) - at(b[0])).map((t) => ({ k: t[0], name: t[1], ic: t[2], g: t[3], off: off.includes(t[0]) }));
}
const narrow = matchMedia("(max-width:1040px)");
const now = () => { const n = look("nav", "panel"); return narrow.matches && n === "flush" ? "compact" : n; };

export function drawNav() {
  const rail = document.querySelector(".rail"), list = tabs().filter((t) => !t.off), lens = rail.querySelector(".lens"), mini = rail.querySelector(".mini") || h("div", { class: "mini", hidden: true });
  const one = (t) => h("button", { type: "button", "data-tab": t.k, title: t.name, style: { "--t": `var(--${t.k})` }, onclick: () => go(t.k) }, icon(t.ic), h("span", {}, t.name));
  // neighbours of the same kind share a group, whatever order they were put in
  const runs = [];
  for (const t of list) { if (runs.at(-1)?.g === t.g) runs.at(-1).list.push(t); else runs.push({ g: t.g, list: [t] }); }
  rail.replaceChildren(
    h("div", { class: "brand" }, h("img", { src: "/ui/icon.svg", alt: "" }), h("span", {}, "Patchbay"), h("button", { type: "button", class: "fold", title: "Show or hide the names (Ctrl+B)", "aria-label": "Show or hide the names", onclick: () => fold() }, icon("panel-left"))),
    h("div", { class: "tabs", onscroll: () => aimLens(rail.querySelector("[aria-current=page]"), true) }, runs.map((r) => h("div", { class: "ng" }, h("b", { class: "gl" }, GROUPS[r.g]), r.list.map(one)))),
    h("div", { class: "gap" }), mini,
    h("div", { class: "ends" },
      S.update && h("button", { type: "button", title: S.update.ready ? "Restart to finish updating" : `Update to Patchbay ${S.update.newest}`, class: "updb", style: { "--t": "var(--good)" }, onclick: () => S.openUpdate() }, icon("arrow-down-to-line"), h("span", {}, "Update")),
      h("button", { type: "button", title: "Appearance", class: "looksb", "aria-pressed": "false", style: { "--t": "var(--dim)" }, onclick: () => S.openLooks() }, icon("palette"), h("span", {}, "Appearance")),
      h("button", { type: "button", title: "Settings", style: { "--t": "var(--dim)" }, onclick: () => S.openSettings() }, icon("settings"), h("span", {}, "Settings"))),
    ...(lens ? [lens] : []));
  const cur = rail.querySelector(`button[data-tab="${S.tab}"]`);
  cur?.setAttribute("aria-current", "page");
  room.disconnect(); room.observe(rail.querySelector(".tabs"));
  fits();
}
/** The mini player coming or going changes how many buttons fit, so keep the open page's button in view. */
const room = new ResizeObserver(() => {
  const b = document.querySelector(".rail [aria-current=page]");
  b?.scrollIntoView({ block: "nearest", inline: "nearest" });
  aimLens(b, true);
});
/** The top bar gives up space in steps, only when something would be covered: first the mini player keeps just its cover, then names go. */
function squeeze() {
  const b = document.body, rail = document.querySelector(".rail"), row = rail.querySelector(".tabs");
  const over = () => row.scrollWidth > row.clientWidth + 1;
  b.classList.remove("t1", "t2", "t3");
  if (b.dataset.nav === "top") for (const c of ["t1", "t2", "t3"]) { if (!over()) break; b.classList.add(c); }
}
export function fits() {
  const b = document.body, n = now(), was = b.dataset.nav;
  b.dataset.nav = n;
  b.classList.toggle("slim", n === "panel" && (narrow.matches || !!look("slim", false)));
  b.classList.remove("peek");
  b.classList.toggle("nologo", !look("logo", true));
  squeeze();
  const rail = document.querySelector(".rail");
  aimLens(rail.querySelector("[aria-current=page]"), true);
  if (was && was !== n) { move(rail, [{ opacity: 0, transform: n === "top" ? "translateY(-14px)" : n === "dock" ? "translate(-50%,18px)" : "translateX(-14px)" }, { opacity: 1, transform: n === "dock" ? "translate(-50%,0)" : "none" }], { duration: 340 }); setTimeout(() => aimLens(rail.querySelector("[aria-current=page]"), true), 380); }
}
export function fold() {
  const n = now();
  if (n === "tuck") return document.body.classList.toggle("peek");
  if (n !== "panel") return toast("Folding works with the Panel sidebar");
  if (narrow.matches) return toast("Make the window wider to show the names");
  keep({ slim: !look("slim", false) }); fits();
}
narrow.addEventListener("change", fits);

/** Things only some styles need: growing icons on the dock, the tucked sidebar's edge. */
export function startNav() {
  const rail = document.querySelector(".rail");
  let raf = 0;
  const grow = (x) => { raf = 0; for (const b of rail.querySelectorAll("button")) { const s = b.querySelector("svg"); if (!s) continue; if (x == null) { s.style.scale = ""; s.style.translate = ""; continue; } const r = b.getBoundingClientRect(), k = Math.max(0, 1 - Math.abs(x - r.left - r.width / 2) / 105), e = k * k * (3 - 2 * k); s.style.scale = 1 + .52 * e; s.style.translate = `0 ${-7 * e}px`; } };
  rail.addEventListener("pointermove", (e) => { if (document.body.dataset.nav === "dock" && !raf) raf = requestAnimationFrame(() => grow(e.clientX)); });
  rail.addEventListener("pointerleave", () => { cancelAnimationFrame(raf); grow(null); });
  const edge = document.querySelector(".edge");
  let tm;
  const peek = (on, wait) => { clearTimeout(tm); tm = setTimeout(() => document.body.classList.toggle("peek", on), wait); };
  edge.addEventListener("pointerenter", () => peek(true, 70)); edge.addEventListener("click", () => peek(true, 0));
  rail.addEventListener("pointerenter", () => { if (document.body.dataset.nav === "tuck") clearTimeout(tm); });
  rail.addEventListener("pointerleave", (e) => { if (document.body.dataset.nav === "tuck" && e.clientX > 6) peek(false, 260); });
  edge.addEventListener("pointerleave", (e) => { if (!rail.contains(e.relatedTarget) && e.clientX > 24) peek(false, 200); });
  rail.addEventListener("click", (e) => { if (document.body.dataset.nav === "tuck" && e.target.closest("[data-tab]")) peek(false, 160); });
  // measured again whenever the window, the song or the page changes
  const again = () => { if (document.body.dataset.nav !== "top") return; squeeze(); aimLens(rail.querySelector("[aria-current=page]"), true); };
  new ResizeObserver(again).observe(rail);
  new MutationObserver(again).observe(rail.querySelector(".mini"), { childList: true, attributes: true, attributeFilter: ["hidden"] });
  let page = null; new MutationObserver(() => { if (page !== document.body.dataset.tab) { page = document.body.dataset.tab; if (document.body.dataset.nav === "top") squeeze(); } }).observe(document.body, { attributes: true, attributeFilter: ["data-tab"] });
  document.fonts?.ready?.then(again);
  if (document.fonts?.ready) document.fonts.ready.then(() => aimLens(rail.querySelector("[aria-current=page]"), true));
}
