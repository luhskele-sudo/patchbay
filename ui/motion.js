// Movement and glass: the sliding lens, window light, menus, tips and list changes.
import { S, h, icon } from "./core.js";
import { wash, washArt } from "./backdrop.js";
import { artOn, washes, worn } from "./themes.js";

export const EASE = "cubic-bezier(.22,.8,.26,1)";
export const SPRING = "linear(0,.045,.15,.283,.42,.55,.664,.759,.835,.894,.938,.969,.99,1.003,1.011,1.014,1.015,1.015,1.013,1.011,1.009,1.007,1.005,1.004,1.003,1.002,1)";
const quiet = matchMedia("(prefers-reduced-motion:reduce)");
export const still = () => quiet.matches;
export const move = (el, frames, o) => (still() || document.hidden ? null : el.animate(frames, { easing: EASE, ...o }));

// ---- pages and their side panel
export function opened(el, on = true) {
  if (on && !el.classList.contains("open")) { el.classList.add("fresh"); setTimeout(() => el.classList.remove("fresh"), 600); }
  el.classList.toggle("open", on);
}

// ---- lists: note where rows are, redraw, then let each one travel to its new place
export function snap(list) {
  if (!list?.isConnected) return null;
  return { top: list.scrollTop, box: list.getBoundingClientRect(), at: new Map([...list.children].filter((c) => c.dataset.id).slice(0, 300).map((c) => [c.dataset.id, { el: c, r: c.getBoundingClientRect() }])) };
}
export function settle(was, list) {
  if (was) list.scrollTop = was.top;
  if (still() || !list.getClientRects().length) return;
  const box = list.getBoundingClientRect(), seen = new Set(), far = innerHeight;
  let k = 0;
  for (const c of [...list.children].filter((x) => x.dataset.id).slice(0, 300)) {
    const o = was?.at.get(c.dataset.id), r = c.getBoundingClientRect();
    seen.add(c.dataset.id);
    if (o) { const d = o.r.top - r.top; if (Math.abs(d) > 1 && r.top < far && r.bottom > 0) move(c, [{ transform: `translateY(${d}px)` }, { transform: "none" }], { duration: 340 }); } else if (r.top < box.bottom && k < 16) move(c, [{ opacity: 0, transform: "translateY(10px) scale(.985)" }, { opacity: 1, transform: "none" }], { duration: 280, delay: k++ * 22, fill: "backwards" });
  }
  let gone = 0;
  for (const [id, o] of was?.at || []) {
    if (seen.has(id) || gone > 12 || o.r.bottom < was.box.top || o.r.top > was.box.bottom) continue;
    gone++;
    const g = o.el;
    Object.assign(g.style, { position: "fixed", left: `${o.r.left}px`, top: `${o.r.top}px`, width: `${o.r.width}px`, height: `${o.r.height}px`, margin: 0, pointerEvents: "none", zIndex: 5 });
    g.inert = true; delete g.dataset.id; document.body.append(g);
    const a = move(g, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.965)" }], { duration: 190, fill: "forwards" });
    a ? (a.onfinish = () => g.remove()) : g.remove();
  }
}

// ---- segmented controls: one thumb that slides between choices
export function thumb(w) {
  const t = h("i", { class: "thumb" });
  const place = () => {
    const b = w.querySelector("[aria-pressed=true]");
    t.hidden = !b;
    if (!b || !b.offsetWidth) return;
    t.style.width = `${b.offsetWidth}px`; t.style.transform = `translate(${b.offsetLeft}px,${Math.max(0, b.offsetTop - 3)}px)`;
    if (!w.classList.contains("set")) requestAnimationFrame(() => w.classList.add("set"));
  };
  w.append(t);
  new ResizeObserver(place).observe(w);
  return place;
}

// ---- the sidebar lens. It bends what is under its rim, the way thick glass does
let lens, lensAt = null, lensSize = "";
function rim(w, hh, r, depth) {
  const c = document.createElement("canvas"); c.width = w; c.height = hh;
  const g = c.getContext("2d"), im = g.createImageData(w, hh), d = im.data;
  for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
    const px = x + .5 - w / 2, py = y + .5 - hh / 2, qx = Math.abs(px) - (w / 2 - r), qy = Math.abs(py) - (hh / 2 - r);
    let nx = 0, ny = 0, dist;
    if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy); dist = r - l; nx = (qx / l) * Math.sign(px); ny = (qy / l) * Math.sign(py); } else if (qx > qy) { dist = r - qx; nx = Math.sign(px); } else { dist = r - qy; ny = Math.sign(py); }
    const t = Math.min(1, Math.max(0, 1 - dist / depth)), m = t * t * (3 - 2 * t), i = (y * w + x) * 4;
    d[i] = 128 - nx * m * 127; d[i + 1] = 128 - ny * m * 127; d[i + 2] = 128; d[i + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  return c.toDataURL();
}
function shapeLens(w, hh) {
  const k = `${w}x${hh}`;
  if (k === lensSize || w < 20) return;
  lensSize = k;
  let s = document.getElementById("lens-defs");
  if (!s) { s = document.createElement("div"); s.id = "lens-defs"; s.setAttribute("aria-hidden", "true"); document.body.append(s); }
  s.innerHTML = `<svg width="0" height="0" style="position:absolute"><filter id="lens" x="0" y="0" width="${w}" height="${hh}" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feImage href="${rim(w, hh, 11, 11)}" x="0" y="0" width="${w}" height="${hh}" result="m"/><feDisplacementMap in="SourceGraphic" in2="m" scale="16" xChannelSelector="R" yChannelSelector="G"/></filter></svg>`;
}
export function aimLens(b, jump) {
  const rail = document.querySelector(".rail");
  if (!lens) {
    lens = h("i", { class: "lens" }); rail.append(lens);
    new ResizeObserver(() => { aimLens(rail.querySelector("[aria-current=page]"), true); clearTimeout(lens.tm); lens.tm = setTimeout(() => shapeLens(lens.offsetWidth, lens.offsetHeight), 90); }).observe(rail);
  }
  lens.hidden = !b || !b.offsetWidth;
  if (lens.hidden) { lensAt = null; return; }
  const seen = b.closest(".tabs")?.getBoundingClientRect(), v = b.getBoundingClientRect(), mx = v.left + v.width / 2, my = v.top + v.height / 2;
  lens.style.opacity = !seen || (mx >= seen.left && mx <= seen.right && my >= seen.top && my <= seen.bottom) ? "" : 0;   // scrolled out of sight
  const a = rail.getBoundingClientRect(), r = b.getBoundingClientRect(), x = r.left - a.left + rail.scrollLeft - rail.clientLeft, y = r.top - a.top + rail.scrollTop - rail.clientTop, from = lensAt;
  lensAt = [x, y];
  const at = (p, s = "") => `translate(${p[0]}px,${p[1]}px)${s}`;
  Object.assign(lens.style, { left: 0, top: 0, width: `${b.offsetWidth}px`, height: `${b.offsetHeight}px`, transform: at(lensAt) });
  if (jump || !from || (from[0] === x && from[1] === y)) return;
  const dx = x - from[0], dy = y - from[1], far = Math.min(1, Math.hypot(dx, dy) / 200), up = Math.abs(dy) > Math.abs(dx), mid = [from[0] + dx * .62, from[1] + dy * .62];
  move(lens, [{ transform: at(from) }, { transform: at(mid, up ? ` scale(${1 - .05 * far},${1 + .22 * far})` : ` scale(${1 + .16 * far},${1 - .08 * far})`), offset: .32 }, { transform: at(lensAt) }], { duration: 380 + 90 * far });
}

// ---- window light: a soft wash taken from the artwork on the open page
const lights = {};
export function setLight(tab, src) {
  if ((lights[tab] || null) === (src || null)) return;
  lights[tab] = src || null;
  if (S.tab === tab) showLight(tab);
}
let turn = 0;
/** Is a picture, video or GIF open on this page? Then its surroundings go dim and neutral, for judging colour. */
const judging = (tab) => ["video", "gif", "image"].includes(tab) && !!S.pages?.[tab]?.f;
const look = (k, d) => S.settings.ui?.look?.[k] ?? d;
/** How bright the moving background may get, so that text on top of it stays readable. */
export function level() {
  const d = S.drop; if (!d) return;
  const light = document.documentElement.dataset.theme === "light", big = S.tab === "player" && S.pages.player?.now, k = look("strength", .7), dim = judging(S.tab), calm = dim ? .55 : 1;
  d.cap = light ? -(1 - (big ? .3 : .17) * k * calm) : (big ? .07 + .27 * k : (.05 + .235 * k) * calm);
  document.documentElement.style.setProperty("--lift", `${light ? 0 : Math.max(0, k - .7) * 160}%`);       // brighter walls, brighter small text
  document.querySelector(".room")?.classList.toggle("soft", dim);
  const bare = S.tab === "player" && !big && !!S.pages.player?.apart?.bare;
  if (bare !== !!d.bare) { d.bare = bare; clearTimeout(d.nap); document.querySelector(".room")?.classList.toggle("bare", bare); if (bare) d.nap = setTimeout(() => { d.rest = true; }, 700); else { d.rest = false; d.go(); } }
  S.pages.player?.ar?.colour();
  d.full = !!big; d.speed = look("speed", 1); d.draw();
}
export async function showLight(tab) {
  const my = ++turn, room = document.querySelector(".room"), src = artOn() ? lights[tab] : null, light = document.documentElement.dataset.theme === "light", live = S.drop && S.drop.style !== "still", key = `${src || ""}|${live}`;
  level();
  if (!room || room.dataset.src === key) return;
  let paint = null, im = null;
  if (src) {
    try { im = new Image(); im.src = src; await im.decode(); } catch { im = null; }
    if (my !== turn) return;
    if (im && !live) try {
      const c = document.createElement("canvas"), n = 20; c.width = c.height = n;
      const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(im, 0, 0, n, n);
      const d = g.getImageData(0, 0, n, n), p = d.data;
      let hue = 0;
      for (let i = 0; i < p.length; i += 4) hue += Math.max(p[i], p[i + 1], p[i + 2]) - Math.min(p[i], p[i + 1], p[i + 2]);
      if (hue / (n * n) < 14) throw 0;                   // black and white artwork: the page's own light looks better
      for (let i = 0; i < p.length; i += 4) {           // keep text readable whatever the picture is
        const l = .3 * p[i] + .59 * p[i + 1] + .11 * p[i + 2];
        for (let k = 0; k < 3; k++) { let v = l + (p[i + k] - l) * 1.05; v = light ? 255 - (255 - v) * Math.min(1, 80 / Math.max(1, 255 - l)) : v * Math.min(1, 86 / Math.max(1, l)); p[i + k] = v; }
        p[i + 3] = 255;
      }
      g.putImageData(d, 0, 0); paint = c.toDataURL();
    } catch { /* no picture, so the plain light stays */ }
  }
  if (my !== turn) return;
  const first = !room.dataset.src;
  room.dataset.src = key;
  if (live) S.drop.colours(im ? washArt(im, light) : wash(washes(worn())), first);
  const old = room.querySelectorAll("i"), now = paint && h("i", { style: { "background-image": `url(${paint})` } });
  if (now) { room.append(now); requestAnimationFrame(() => requestAnimationFrame(() => now.classList.add("on"))); }
  old.forEach((o) => { o.classList.remove("on"); setTimeout(() => o.remove(), 700); });
}
export function relight() { const r = document.querySelector(".room"); if (r) { if (r.dataset.src) r.dataset.src = "-"; showLight(S.tab); } }

// ---- floating pieces share one way of finding their place
function put(el, x, y, w = 0, hh = 0, side) {
  const r = { width: el.offsetWidth, height: el.offsetHeight }, m = 8;
  let X = side ? x + w + 10 : x + w / 2 - r.width / 2, Y = side ? y + hh / 2 - r.height / 2 : y + hh + 8;
  let up = false;
  if (!side && Y + r.height > innerHeight - m) { Y = y - r.height - 8; up = true; }
  X = Math.max(m, Math.min(X, innerWidth - r.width - m)); Y = Math.max(m, Math.min(Y, innerHeight - r.height - m));
  el.style.left = `${X}px`; el.style.top = `${Y}px`;
  el.style.setProperty("--ox", `${Math.max(0, Math.min(r.width, x + w / 2 - X))}px`); el.style.setProperty("--oy", up ? "100%" : "0%");
}

// ---- tips
export function startTips() {
  const tip = h("div", { class: "tip", role: "tooltip", popover: "manual" });
  document.body.append(tip);
  let on = null, tm, last = 0, mx = 0;
  const hide = () => { clearTimeout(tm); on = null; if (tip.matches(":popover-open")) { tip.hidePopover(); last = performance.now(); } };
  const show = (t) => {
    if (!t.isConnected || on !== t) return;
    const s = t.getAttribute("data-tip"), said = t.textContent.trim() === s;
    const cut = [t, ...t.querySelectorAll("span,.n")].some((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth);
    const inRail = t.closest(".rail"), nav = document.body.dataset.nav, bare = inRail && ![...t.querySelectorAll("span")].some((e) => e.offsetWidth > 4 && getComputedStyle(e).opacity > .3), folded = inRail && bare && !["top", "dock"].includes(nav);
    if (!s || (said && !cut && !bare)) return;
    tip.textContent = s; tip.showPopover();
    const r = t.getBoundingClientRect(), wide = r.width > 260;
    put(tip, wide ? mx : r.left, r.top, wide ? 0 : r.width, r.height, !!folded);
  };
  const want = (t) => { if (t === on) return; hide(); if (!t) return; on = t; tm = setTimeout(() => show(t), performance.now() - last < 250 ? 60 : 480); };
  addEventListener("pointerover", (e) => { if (e.pointerType !== "touch") { mx = e.clientX; want(e.target.closest?.("[data-tip]")); } });
  addEventListener("pointermove", (e) => { mx = e.clientX; }, { passive: true });
  addEventListener("focusin", (e) => { if (e.target.matches?.("[data-tip]:focus-visible")) want(e.target); });
  for (const k of ["pointerdown", "keydown", "wheel", "blur"]) addEventListener(k, hide, { capture: true, passive: true });
  document.addEventListener("pointerleave", hide);
}

// ---- right-click menus
export function menu(x, y, items, cls = "") {
  document.querySelector(".menu")?.remove();
  const m = h("div", { class: `menu ${cls}`, role: "menu", popover: "auto" }, items.filter((i, k, a) => i || (k && a[k - 1])).map((i) => (i ? h("button", { type: "button", role: "menuitem", disabled: i.off, onclick: () => { m.hidePopover(); i.run(); } }, icon(i.icon || "x"), h("span", {}, i.label), i.key && h("kbd", {}, i.key), i.on && h("i", { class: "tk" }, icon("check"))) : h("hr"))));
  document.body.append(m);
  m.addEventListener("toggle", (e) => { if (e.newState === "closed") setTimeout(() => m.remove(), 200); });
  m.addEventListener("keydown", (e) => {
    const b = [...m.querySelectorAll("button:not(:disabled)")], i = b.indexOf(document.activeElement);
    if (e.key === "ArrowDown") b[(i + 1) % b.length].focus(); else if (e.key === "ArrowUp") b[(i - 1 + b.length) % b.length].focus(); else return;
    e.preventDefault(); e.stopPropagation();
  });
  m.showPopover();
  const w = m.offsetWidth, hh = m.offsetHeight, up = y + hh > innerHeight - 8, left = x + w > innerWidth - 8;
  m.style.left = `${left ? Math.max(8, x - w) : x}px`; m.style.top = `${up ? Math.max(8, y - hh) : Math.max(8, y)}px`;
  m.style.setProperty("--ox", left ? "100%" : "0%"); m.style.setProperty("--oy", up ? "100%" : "0%");
  m.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
  return m;
}
// a row's own buttons, offered as a menu
export const rowMenu = (row) => (e) => {
  const b = [...row.querySelectorAll(".btn.icon")].filter((x) => !x.hidden);
  if (!b.length || e.target.closest("input,textarea,select")) return;
  e.preventDefault();
  menu(e.clientX, e.clientY, b.map((x) => ({ label: x.getAttribute("aria-label"), icon: x.dataset.ic, off: x.disabled, run: () => x.click() })));
};

// ---- suggestions under a text box
export function suggest(i, values) {
  let box = null, at = -1, tm;
  const close = () => { box?.remove(); box = null; at = -1; };
  const take = (v) => { i.value = v; close(); i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); };
  const open = (all) => {
    const q = i.value.trim().toLowerCase(), v = values().filter((x) => x && (all || !q || x.toLowerCase().includes(q)) && x !== i.value).slice(0, 60);
    if (!v.length || document.activeElement !== i) return close();
    if (!box) { box = h("div", { class: "menu sugg", role: "listbox", popover: "manual" }); (i.closest("dialog") || document.body).append(box); box.showPopover(); }
    at = -1;
    box.replaceChildren(...v.map((x) => h("button", { type: "button", role: "option", tabIndex: -1, onpointerdown: (e) => { e.preventDefault(); take(x); } }, h("span", {}, x))));
    const r = i.getBoundingClientRect();
    box.style.minWidth = `${r.width}px`; box.style.left = `${Math.min(r.left, innerWidth - box.offsetWidth - 8)}px`;
    box.style.top = r.bottom + 6 + box.offsetHeight > innerHeight ? `${r.top - box.offsetHeight - 6}px` : `${r.bottom + 6}px`;
  };
  i.setAttribute("autocomplete", "off");
  i.addEventListener("pointerdown", () => { clearTimeout(tm); tm = setTimeout(() => open(true)); });
  i.addEventListener("input", (e) => { clearTimeout(tm); if (e.isTrusted) open(false); });
  i.addEventListener("blur", () => { clearTimeout(tm); close(); });
  i.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && !box) { e.preventDefault(); return open(true); }
    if (!box) return;
    const b = [...box.children];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); at = (at + (e.key === "ArrowDown" ? 1 : -1) + b.length) % b.length; b.forEach((x, k) => x.toggleAttribute("aria-selected", k === at)); b[at].scrollIntoView({ block: "nearest" }); } else if (e.key === "Enter" && at >= 0) { e.preventDefault(); e.stopImmediatePropagation(); take(b[at].textContent); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } else if (e.key === "Enter" || e.key === "Tab") close();
  }, true);
  return close;
}

// ---- a glint that follows the pointer along glass edges
export function startGlint() {
  let want = null, el = null;
  addEventListener("pointermove", (e) => {
    const g = e.target.closest?.(".glass");
    if (el && el !== g) el.style.setProperty("--glint", "0");
    el = g;
    if (!g || want || still()) return;
    want = requestAnimationFrame(() => { want = null; const r = g.getBoundingClientRect(); g.style.setProperty("--mx", `${e.clientX - r.left}px`); g.style.setProperty("--my", `${e.clientY - r.top}px`); g.style.setProperty("--glint", "1"); });
  }, { passive: true });
}
