// The Appearance panel. It sits beside the page, so every choice shows at once.
import { S, attempt, btn, check, field, h, icon, iconBtn, segmented, slider, toast } from "./core.js";
import { BACKDROPS } from "./backdrop.js";
import { drawNav, fits, GROUPS, NAVS, tabs } from "./nav.js";
import { PARTS, hiddenParts, hidePart } from "./listen.js";
import { level, move, relight, still } from "./motion.js";
import { current, find, hex, keep, look, mine, own, paint, THEMES, wear } from "./themes.js";

let el = null, body, part = "theme";
const redraw = () => { for (const p of Object.values(S.pages)) { p.enter && S.pages[S.tab] === p && p.enter(); if (p.f) p.changed(); p.recolour?.(); } };

/** Dress the window from what was saved, before anything is shown. */
export function dress() {
  const s = S.settings;
  if (!s.ui?.look?.theme && s.theme === "light") keep({ theme: "daylight" });
  wear(current(), false);
  document.documentElement.dataset.glass = look("glass", "frost");
}
export function use(t) {
  const go = () => { wear(t); relight(); redraw(); };
  if (still() || !document.startViewTransition || document.hidden) go(); else document.startViewTransition(go);
  el?.querySelectorAll(".sw").forEach((b) => b.setAttribute("aria-pressed", b.dataset.id === t.id));
}
S.openLooks = (p) => {
  if (el) return p && p !== part ? show(p) : close();
  part = p || part;
  el = h("aside", { class: "looks glass", "aria-label": "Appearance" }, h("div", { class: "lh" }, h("h2", {}, "Appearance"), iconBtn("Close", "x", () => close())),
    h("div", { class: "lt" }, el0()), body = h("div", { class: "lb" }));
  document.body.append(el);
  document.querySelector(".looksb")?.setAttribute("aria-pressed", "true");
  move(el, [{ opacity: 0, transform: "translateX(26px)" }, { opacity: 1, transform: "none" }], { duration: 300 });
  show(part);
};
let seg;
const el0 = () => (seg = segmented(part, [["theme", "Theme"], ["back", "Background"], ["nav", "Sidebar"], ["bits", "Player"]], show, "What to change"));
function close() {
  const e = el; el = null;
  document.querySelector(".looksb")?.setAttribute("aria-pressed", "false");
  const a = move(e, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(26px)" }], { duration: 180, fill: "forwards" });
  a ? (a.onfinish = () => e.remove()) : e.remove();
}
addEventListener("keydown", (e) => { if (e.key === "Escape" && el && !document.querySelector("dialog[open],.menu:popover-open")) close(); });

function show(p) {
  part = p; seg.set(p);
  body.replaceChildren(...{ theme, back, nav, bits }[p]().filter(Boolean)); body.scrollTop = 0;
}
const part2 = (t, ...k) => h("section", { class: "ls" }, t && h("h3", {}, t), ...k);

// ---- themes
function swatch(t) {
  const v = paint(t), b = h("button", { type: "button", class: "sw", "data-id": t.id, "aria-pressed": current().id === t.id, title: t.note || "", onclick: () => use(t) },
    h("i", { class: "pic", style: v }, h("i", { class: "r" }, h("i"), h("i"), h("i")), h("i", { class: "m" }, h("i"), h("i"), h("i", { class: "go" }))), h("span", {}, t.name));
  b.firstChild.style.setProperty("--tone", v["--player"]); b.firstChild.style.setProperty("--hue", v["--h-player"]);
  return b;
}
function theme() {
  const all = mine();
  return [
    part2("Dark", h("div", { class: "sws" }, THEMES.filter((t) => t.mode === "dark").map(swatch))),
    part2("Light", h("div", { class: "sws" }, THEMES.filter((t) => t.mode === "light").map(swatch))),
    part2("Yours", all.length > 0 && h("div", { class: "sws" }, all.map((m) => h("div", { class: "swm" }, swatch(own(m)), iconBtn(`Change ${m.name}`, "pencil", () => maker(m))))),
      h("div", { class: "row wrap" }, btn("Make a theme", "plus", () => maker()), btn("Surprise me", "wand-sparkles", () => { const l = THEMES.filter((t) => t.id !== current().id && t.mode === current().mode); use(l[Math.floor(Math.random() * l.length)]); }))),
    part2("Panels", segmented(look("glass", "frost"), [["clear", "Clear"], ["frost", "Frosted"], ["solid", "Solid"]], (v) => { keep({ glass: v }); document.documentElement.dataset.glass = v; }, "Panels"), h("p", { class: "dim small" }, "How much of the background shows through the sidebar and panels")),
  ];
}
function maker(m) {
  const back = current(), t = current(), o = m ? { ...m } : { id: `own${Date.now().toString(36)}`, name: "", wall: hex(paint(t)["--room2"]), light: hex(paint(t)["--player"]), span: Math.min(1, t.span) };
  const live = () => { wear(own(o), false); relight(); }, box = h("div", { class: "mk" });
  const name = h("input", { type: "text", value: o.name, placeholder: "Name your theme", "aria-label": "Theme name", oninput: () => { o.name = name.value; } });
  const col = (label, k) => { const i = h("input", { type: "color", value: o[k], "aria-label": label, oninput: () => { o[k] = i.value; tx.value = i.value; live(); } }), tx = h("input", { type: "text", value: o[k], "aria-label": `${label}, code`, onchange: () => { if (/^#?[0-9a-f]{6}$/i.test(tx.value.trim())) { o[k] = i.value = "#" + tx.value.trim().replace("#", ""); live(); } tx.value = o[k]; } }); return field(label, h("div", { class: "row" }, i, tx)); };
  const leave = () => { body.replaceChildren(...theme()); };
  box.append(name, col("Walls", "wall"), col("Light", "light"),
    slider({ label: "Variety between pages", min: 0, max: 1.5, step: .05, def: .4, scale: 100, unit: "%", digits: 0, get: () => o.span, set: (v) => { o.span = v; live(); } }),
    h("p", { class: "dim small" }, "Text and buttons adjust themselves so they stay readable. Bright walls make a light theme."),
    h("div", { class: "row wrap" }, btn("Save theme", "check", () => { o.name = o.name.trim() || "My theme"; keep({ mine: [...mine().filter((x) => x.id !== o.id), o] }); use(own(o)); leave(); toast(`Saved ${o.name}`); }, "main"), btn("Cancel", null, () => { wear(back, false); relight(); leave(); }),
      m && btn("Delete", "trash-2", () => { keep({ mine: mine().filter((x) => x.id !== o.id) }); use(back.id === o.id ? find("graphite") : back); leave(); }, "ghost")));
  body.replaceChildren(part2(m ? "Change your theme" : "Make a theme", box)); body.scrollTop = 0; name.focus();
  live();
}

// ---- background
export function backdrop(style) { keep({ back: style }); S.drop.set({ style }); relight(); }
function back() {
  const pics = S.drop?.samples(BACKDROPS.map((b) => b[0])) || {}, on = look("back", "smoke");
  const tiles = h("div", { class: "bks" }, BACKDROPS.map(([k, n, ic]) => h("button", { type: "button", class: "bk", "aria-pressed": on === k, "data-id": k, onclick: () => { backdrop(k); tiles.querySelectorAll(".bk").forEach((b) => b.setAttribute("aria-pressed", b.dataset.id === k)); } }, h("i", { class: "pic" }, pics[k] || icon(ic)), h("span", {}, n))));
  return [
    !S.drop?.gl && h("p", { class: "note" }, "Moving backgrounds need graphics support that this window doesn't have, so the still one is shown."),
    part2("Style", tiles),
    part2("Movement", slider({ label: "Speed", min: .2, max: 3, step: .1, def: 1, unit: "×", get: () => look("speed", 1), set: (v) => { keep({ speed: v }); level(); } }), slider({ label: "Brightness", min: 0, max: 1, step: .05, def: .7, scale: 100, digits: 0, unit: "%", get: () => look("strength", .7), set: (v) => { keep({ strength: v }); level(); } })),
    part2("Colour", check("Take colours from artwork", look("art", true), (v) => { keep({ art: v }); relight(); }, "Uses the cover, picture or video you have open instead of the theme's colours"),
      check("Move with the music", look("beat", true), (v) => keep({ beat: v }), "The background breathes with whatever the Player is playing")),
  ];
}

// ---- sidebar
const SHAPE = {
  panel: '<rect x="4" y="4" width="26" height="52" rx="5"/><path d="M9 13h16M9 21h12M9 29h15M9 37h10"/>', compact: '<rect x="4" y="4" width="14" height="52" rx="5"/><path d="M9 12h4M8 16h6M9 24h4M8 28h6M9 36h4M8 40h6"/>', flush: '<path class="f" d="M0 0h28v60H0z"/><path d="M6 10h8M8 18h14M8 25h11M6 36h8M8 44h13"/>',
  islands: '<rect x="4" y="5" width="11" height="22" rx="5"/><rect x="4" y="30" width="11" height="13" rx="5"/><rect x="4" y="46" width="11" height="10" rx="5"/>', top: '<rect x="4" y="4" width="88" height="11" rx="5"/><path d="M10 9.5h8M24 9.5h10M39 9.5h10M54 9.5h10"/>', dock: '<rect x="22" y="44" width="52" height="12" rx="6"/><path d="M29 50h3M37 50h3M45 48h5M56 50h3M64 50h3"/>', tuck: '<path d="M1.5 20v20" stroke-width="3"/><rect x="4" y="4" width="22" height="52" rx="5" opacity=".35" stroke-dasharray="3 3"/>',
};
function nav() {
  const on = look("nav", "panel"), tiles = h("div", { class: "nvs" }, NAVS.map(([k, n, note]) => {
    const t = document.createElement("template"); t.innerHTML = `<svg viewBox="0 0 96 60" aria-hidden="true">${SHAPE[k]}</svg>`;
    return h("button", { type: "button", class: "nv", "aria-pressed": on === k, "data-id": k, onclick: () => { keep({ nav: k }); fits(); tiles.querySelectorAll(".nv").forEach((b) => b.setAttribute("aria-pressed", b.dataset.id === k)); } }, t.content.firstChild, h("span", {}, h("b", {}, n), h("small", {}, note)));
  }));
  const list = h("div", { class: "ord" });
  let held = null;
  const save = () => { keep({ order: [...list.children].map((r) => r.dataset.k) }); drawNav(); };
  const shift = (r, d) => { const o = d < 0 ? r.previousElementSibling : r.nextElementSibling; if (!o) return; d < 0 ? o.before(r) : o.after(r); save(); r.querySelector(".g").focus(); };
  const rows = () => list.replaceChildren(...tabs().map((t) => h("div", { class: "or", "data-k": t.k, draggable: true, ondragstart: (e) => { held = e.currentTarget; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", t.k); requestAnimationFrame(() => held.classList.add("drag")); },
    ondragover: (e) => { if (!held) return; e.preventDefault(); const r = e.currentTarget, b = r.getBoundingClientRect(); if (r !== held) (e.clientY < b.top + b.height / 2 ? r.before(held) : r.after(held)); }, ondragend: () => { held?.classList.remove("drag"); held = null; save(); } },
    h("button", { type: "button", class: "g", "aria-label": `Move ${t.name}. Use the up and down arrows`, onkeydown: (e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); shift(e.target.closest(".or"), e.key === "ArrowUp" ? -1 : 1); } } }, icon("grip-vertical")), icon(t.ic), h("span", {}, t.name),
    h("input", { type: "checkbox", checked: !t.off, "aria-label": `Show ${t.name}`, onchange: attempt((e) => { const off = new Set(look("off", [])); e.target.checked ? off.delete(t.k) : off.add(t.k); if (off.size >= tabs().length) { e.target.checked = true; throw new Error("Keep at least one page"); } keep({ off: [...off] }); drawNav(); }) }))));
  rows();
  return [part2("Style", tiles),
    part2("Logo", check("Show the Patchbay logo", look("logo", true), (v) => { keep({ logo: v }); fits(); }, "The icon and name at the start of the sidebar or top bar. Islands and Dock never show it")),
    part2("Pages", h("p", { class: "dim small" }, "Drag to reorder. Switch off the ones you don't use."), list, h("div", { class: "row" }, btn("Put it back", "undo-2", () => { keep({ order: [], off: [] }); drawNav(); rows(); }, "ghost")))];
}

// ---- the parts of the Player
function bits() {
  const off = new Set(hiddenParts());
  return [h("p", { class: "dim small" }, "Switch off anything you don't use. Keyboard shortcuts keep working."),
    ...Object.entries(PARTS).map(([g, [name, list]]) => part2(name, list.map(([k, l]) => check(l, !off.has(`${g}.${k}`), (v) => hidePart(`${g}.${k}`, !v))))),
    h("div", { class: "row" }, btn("Show everything", "undo-2", () => { for (const k of hiddenParts()) hidePart(k, false); show("bits"); }, "ghost"))];
}
