// Quick edits: a song's own start, end and volume in the Player. They are remembered beside the library, so the file stays as it is.
import { api, attempt, btn, clamp, clock, field, h, icon, modal, parseClock, slider, toast } from "./core.js";
import { art, artist, music, span, title } from "./music.js";

const MIN = 1, TOP = 12;
/** Show on a position slider which parts of the song are left out. */
export function ends(r) {
  const d = music.dur, a = music.from, b = music.till, on = d > 0 && (a > 0 || b < d);
  r.classList.toggle("cutl", on); if (on) { r.style.setProperty("--a", `${a / d * 100}%`); r.style.setProperty("--b", `${b / d * 100}%`); }
}
const db = (g) => `${Math.abs(g).toFixed(1).replace(".0", "")} dB ${g > 0 ? "louder" : "quieter"}`;
/** An edit in words. */
export const said = ({ ed }) => { const t = [ed?.s && `starts at ${clock(ed.s, 1)}`, ed?.e && `ends at ${clock(ed.e, 1)}`, ed?.g && db(ed.g)].filter(Boolean).join(", "); return t && t[0].toUpperCase() + t.slice(1); };

export function quickEdit(x) {
  let D = x.l || 0, wave = null, raf = 0, stopAt = null, shut = false, own = false;
  const was = music.song === x ? music.t : null, going = music.playing, p = { s: 0, e: 0, g: x.ed?.g || 0 };
  [p.s, p.e] = span(x, D);
  const T = music.tryout(x), el = T.el; T.turn(p.g);
  let at = was ?? p.s;                             // where the playhead is, also before the sound has loaded
  // until something is tried here, the line follows the song that's playing
  const follows = () => !own && music.song === x && music.loadedId === x.id && music.playing;
  const now = () => (follows() ? music.t : el.readyState > 0 && !el.seeking ? el.currentTime : at);
  const go = (t) => { own = true; at = clamp(t, 0, Math.max(0, D - .05)); stopAt = null; if (el.readyState > 0) el.currentTime = at; draw(); };
  el.addEventListener("loadedmetadata", () => { if (isFinite(el.duration) && el.duration > 0) { const all = p.e >= D - .05; D = el.duration; if (all || p.e > D) p.e = D; } el.currentTime = at; sync(); });
  el.addEventListener("error", () => { if (!shut) toast(`${title(x)} couldn't be played`, true); });
  for (const k of ["play", "pause", "seeked"]) el.addEventListener(k, () => { face(); draw(); });

  const cv = h("canvas", { class: "qew", role: "img", "aria-label": "The song's sound. Use the Start and End boxes to set them with the keyboard" });
  const draw = () => {
    const W = cv.clientWidth, H = cv.clientHeight, k = devicePixelRatio || 1; if (!W || !D) return;
    if (cv.width !== Math.round(W * k) || cv.height !== Math.round(H * k)) { cv.width = Math.round(W * k); cv.height = Math.round(H * k); }
    const g = cv.getContext("2d"), st = getComputedStyle(cv), tone = st.getPropertyValue("--tone"), text = st.color, X = (t) => t / D * W, a = X(p.s), b = X(p.e), up = 10 ** (p.g / 20), mid = H / 2, amp = H / 2 - 8;
    g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, W, H);
    const n = wave ? wave.length / 2 : 0, step = 3;
    for (let q = 0; q < W; q += step) {
      const i = Math.floor(q / W * n), j = Math.max(i + 1, Math.floor((q + step) / W * n)); let v = 0;
      for (let m = i; m < j && m < n; m++) v = Math.max(v, Math.abs(wave[m * 2] - 128), Math.abs(wave[m * 2 + 1] - 128));
      const r = Math.max(1, Math.min(1, v / 127 * up) * amp), on = q + 1 >= a && q + 1 <= b;
      g.globalAlpha = on ? 1 : .22; g.fillStyle = on ? tone : text; g.beginPath(); g.roundRect(q, mid - r, 2, r * 2, 1); g.fill();
    }
    g.globalAlpha = 1; g.fillStyle = text;
    for (const [t, dir] of [[a, 1], [b, -1]]) { const l = clamp(t - (dir < 0 ? 3 : 0), 0, W - 3); g.beginPath(); g.roundRect(l, 0, 3, H, 1.5); g.fill(); g.beginPath(); g.roundRect(dir > 0 ? l : l - 7, mid - 13, 10, 26, 4); g.fill(); }
    g.globalAlpha = .9; g.fillRect(clamp(X(now()) - .75, 0, W - 1.5), 4, 1.5, H - 8); g.globalAlpha = 1;
  };
  const where = (e) => clamp((e.clientX - cv.getBoundingClientRect().left) / cv.clientWidth, 0, 1) * D;
  const near = (e) => { const px = cv.clientWidth / D, t = where(e), a = Math.abs(t - p.s) * px, b = Math.abs(t - p.e) * px; return Math.min(a, b) > 11 ? null : a < b || (a === b && t < p.s) ? "s" : "e"; };
  let held = null;
  cv.addEventListener("pointerdown", (e) => { if (e.button) return; held = near(e) || "t"; cv.setPointerCapture(e.pointerId); if (held === "t") go(where(e)); });
  cv.addEventListener("pointermove", (e) => { if (held === "t") go(where(e)); else if (held) put(held, where(e)); else cv.style.cursor = near(e) ? "ew-resize" : "pointer"; });
  for (const k of ["pointerup", "pointercancel"]) cv.addEventListener(k, () => { if (held === "s") go(p.s); held = null; });

  const put = (k, t) => { if (D > MIN) p[k] = k === "s" ? clamp(t, 0, p.e - MIN) : clamp(t, p.s + MIN, D); sync(); };
  const box = (k, label) => h("input", { type: "text", inputMode: "numeric", "aria-label": label, onchange: (e) => { const t = parseClock(e.target.value); if (t !== null && e.target.value.trim()) put(k, t); else sync(); }, onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); } else if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); put(k, p[k] + (e.key === "ArrowUp" ? .1 : -.1)); e.target.value = clock(p[k], 1); } } });
  const sB = box("s", "Start"), eB = box("e", "End");
  const vol = slider({ label: "Volume", min: -TOP, max: TOP, step: .5, def: 0, unit: "dB", get: () => p.g, set: (v) => { p.g = v; T.turn(v); draw(); } });
  const pp = btn("Play", "play", () => (el.paused ? play(now() >= p.e - .05 || now() < p.s ? p.s : now()) : el.pause()), "main");
  const pl = pp.querySelector(".l") || pp.lastChild;
  const face = () => { pl.textContent = el.paused ? "Play" : "Pause"; pp.querySelector("svg").replaceWith(icon(el.paused ? "play" : "pause")); };
  const play = async (t, to = null) => { music.pause(); go(t); stopAt = to ?? p.e; await T.play(); tick(); };
  const tick = () => { cancelAnimationFrame(raf); if (shut) return; at = now(); if (follows()) raf = requestAnimationFrame(tick); else if (!el.paused) { if (stopAt !== null ? at >= Math.min(stopAt, p.e) : at >= p.e && at < p.e + .3) el.pause(); raf = requestAnimationFrame(tick); } draw(); };
  const resetB = btn("Take the edit off", "undo-2", () => { p.s = 0; p.e = D; p.g = 0; T.turn(0); sync(); }, "ghost");
  const sync = () => {
    for (const [i, k] of [[sB, "s"], [eB, "e"]]) if (document.activeElement !== i) i.value = clock(p[k], 1);
    vol.sync(); resetB.disabled = p.s < .05 && p.e >= D - .05 && !p.g; draw();
  };
  const here = (k, label) => btn(label, null, () => put(k, now()), "sm", { title: "Uses the spot where the line is now" });
  const save = attempt(async () => {
    const r = (v) => Math.round(v * 100) / 100, ed = { s: p.s < .05 ? 0 : r(p.s), e: p.e >= D - .05 ? 0 : r(p.e), g: p.g };
    await music.edit(x, ed); d.close(); toast(ed.s || ed.e || ed.g ? `${title(x)}: ${said({ ed }).replace(/^./, (c) => c.toLowerCase())}` : `${title(x)} plays as it is in the file`);
  });
  const src = art(x, 160);
  const d = modal("Quick edit",
    h("div", { class: "qeh" }, h("div", { class: "cv" }, icon("music-4"), src && h("img", { src, alt: "", class: "in" })), h("div", {}, h("b", {}, title(x)), h("span", { class: "dim" }, artist(x)))),
    cv, h("div", { class: "qet" }, h("div", {}, field("Start", sB), here("s", "Start here")), h("div", { class: "row qep" }, pp, btn("Hear the ending", null, () => play(Math.max(p.s, p.e - 4)))), h("div", {}, field("End", eB), here("e", "End here"))),
    vol, h("p", { class: "dim small" }, "This only changes how Patchbay plays the song. The file itself stays as it is."),
    h("div", { class: "row" }, btn("Save", "check", save, "main"), resetB));
  d.classList.add("qed2");
  d.addEventListener("keydown", (e) => { if (e.key === " " && !e.target.matches("button,input[type=text]")) { e.preventDefault(); pp.click(); } if (e.key !== "Escape") e.stopPropagation(); });
  const ro = new ResizeObserver(draw); ro.observe(cv);
  d.addEventListener("close", () => { shut = true; cancelAnimationFrame(raf); ro.disconnect(); T.end(); if (going && !music.playing) music.play(); });
  sync(); tick(); pp.focus({ preventScroll: true });
  api("libwave", { id: x.id }).then((r) => { wave = r.wave; draw(); }).catch(() => {});
}
