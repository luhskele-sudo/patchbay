// The small player: the window shrinks to a strip or a cover that stays on top of other programs.
import { S, api, clamp, clock, h, icon } from "./core.js";
import { Loop } from "./moving.js";
import { ends } from "./quickedit.js";
import { art, artist, like, music, onMusic, title } from "./music.js";
import { playFace, progress, skipFace } from "./skins.js";

const SIZE = { strip: [400, 92], cover: [280, 280] };
const mine = () => S.settings.ui?.small || "strip";
let el, on = false, parts, loop, held = false, down = null;

const b = (name, ic, run, cls = "") => h("button", { type: "button", class: cls, title: name, "aria-label": name, onclick: run }, icon(ic));
function build() {
  const p = parts = {
    pic: h("div", { class: "kc" }), t: h("b"), a: h("span"),
    pp: b("Play (Space)", "play", () => music.toggle(), "pp"), heart: b("Like (H)", "heart", () => music.song && like(music.song), "hb"),
    seek: h("input", { type: "range", class: "ln", min: 0, max: 1000, step: 1, value: 0, "aria-label": "Position", oninput: () => { held = true; fill(p.seek.value / 1000); }, onchange: () => { held = false; music.seek(p.seek.value / 1000 * music.dur); p.seek.blur(); } }), left: h("span", { class: "tm" }),
  };
  el = h("section", { class: "smallp", "aria-label": "Small player", hidden: true }, p.pic,
    h("div", { class: "kw" }, h("div", { class: "kt" }, p.t, p.a), h("div", { class: "kb" }, p.pv = b("Previous", "skip-back", () => music.prev(), "sk"), p.pp, p.nx = b("Next", "skip-forward", () => music.next(), "sk")),
      h("div", { class: "kx" }, p.heart, b("Change shape", "square", () => shape(mine() === "strip" ? "cover" : "strip"), "sq"), b("Back to the whole window (Esc)", "maximize-2", () => small(false)))),
    h("div", { class: "ks" }, p.seek, p.left));
  document.body.append(el);
  loop = new Loop(p.pic, () => on);
  // anywhere that isn't a control moves the window
  el.addEventListener("pointerdown", (e) => { if (e.button === 0 && !e.target.closest("button,input")) down = [e.screenX, e.screenY]; });
  el.addEventListener("pointermove", (e) => { if (down && Math.hypot(e.screenX - down[0], e.screenY - down[1]) > 3) { down = null; api("window", { op: "drag" }).catch(() => {}); } });
  addEventListener("pointerup", () => { down = null; });
  el.addEventListener("dblclick", (e) => { if (!e.target.closest("button,input")) small(false); });
  el.addEventListener("wheel", (e) => { e.preventDefault(); music.setVol(music.vol - Math.sign(e.deltaY) * .04); parts.left.dataset.v = `${Math.round(music.vol * 100)}%`; el.classList.add("loud"); clearTimeout(el.tm); el.tm = setTimeout(() => el.classList.remove("loud"), 900); }, { passive: false });
  el.addEventListener("contextmenu", (e) => e.preventDefault());
  onMusic((w) => { if (on && w !== "frame" && w !== "quiet") draw(); });
  setInterval(() => on && time(), 250);
}
const fill = (f) => parts.seek.style.setProperty("--f", `${f * 100}%`);
function time() { if (held) return; const d = music.dur, a = music.from, b = music.till, f = d ? clamp(music.t / d, 0, 1) : 0; parts.seek.value = f * 1000; fill(f); ends(parts.seek); progress(parts.pp, b > a ? clamp((music.t - a) / (b - a), 0, 1) : 0); parts.left.textContent = d ? `−${clock(Math.ceil(b - Math.min(music.t, b)), 0)}` : ""; }
function draw() {
  const x = music.song, p = parts;
  p.t.textContent = x ? title(x) : "Nothing playing"; p.a.textContent = x ? artist(x) : ""; p.t.title = p.t.textContent;
  playFace(p.pp, music.playing); skipFace(p.pv, -1); skipFace(p.nx, 1);
  p.heart.classList.toggle("liked", !!x?.k); p.heart.hidden = !x || x.loose;
  const src = art(x, 480) || ""; if (p.src !== src) { p.src = src; p.pic.replaceChildren(src ? h("img", { src, alt: "" }) : icon("music-4")); el.style.setProperty("--pic", src ? `url("${src}")` : "none"); }
  loop.use(); time();
}
function shape(k) {
  S.settings.ui = { ...S.settings.ui, small: k }; api("settings", { ui: S.settings.ui }).catch(() => {});
  el.dataset.shape = k; const [w, hh] = SIZE[k];
  api("window", { op: "small", on: true, w, h: hh }).catch(() => {});
}
export function small(to = !on) {
  if (to === on) return;
  if (to && !S.native && !S.tryout) return false;               // a browser window can't do this
  if (!el) build();
  on = S.small.on = to;
  document.querySelector(":is(.pop,.menu):popover-open")?.hidePopover();
  if (to) S.pages.player.full && S.pages.player.wide(false);
  document.body.classList.toggle("tiny", to); el.hidden = !to; S.drop?.hold?.(to);
  if (to) { draw(); shape(mine()); } else api("window", { op: "small", on: false }).catch(() => {});
  loop.use(); S.pages.player.eyes();
}
S.small = small; small.redraw = () => on && draw();
addEventListener("keydown", (e) => {
  if (!on) return;
  e.stopImmediatePropagation();
  if (e.key === "Escape" || e.key.toLowerCase() === "w") { small(false); e.preventDefault(); return; }
  if (e.key === " " && e.target.matches("button")) return;
  if ([" ", "ArrowLeft", "ArrowRight", "m", "h"].includes(e.key) && S.pages.player.key(e)) e.preventDefault();
}, true);
