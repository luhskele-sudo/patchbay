// The launch screen: one patch cable writes the name, and its loose end plugs into the page you pick.
import { S, api, btn, go, h, icon } from "./core.js";
import { BOX, bar, lay, name, plug, trail } from "./cable.js";
import { move, still } from "./motion.js";
import { tabs } from "./nav.js";
import { rgb } from "./themes.js";

const WRITE = 1500, CROSS = 170, COOL = 900;               // milliseconds: writing the name, crossing the t, losing its glow
const FULL = name.at(-1)[2], TAIL = name.at(-1), DOWN = Math.PI / 2;
const mix = (a, b, t) => a + (b - a) * t, ease = (t) => (t < .5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);
export const tone = (v) => rgb(getComputedStyle(document.documentElement).getPropertyValue(v).trim());
let leave = null;
/** Put the launch screen away at once, because something else needs the window. */
export const endLaunch = () => leave?.(true);

/** Show it. The promise is kept once it has gone. */
export function launch() {
  if (leave) return Promise.resolve();
  let done;
  const gone = new Promise((ok) => { done = ok; }), pages = tabs().filter((t) => !t.off), quiet = still(), dark = document.documentElement.dataset.theme !== "light" ? .62 : .15;
  const app = [...document.querySelectorAll(".rail,main,.tray,.edge")], cv = h("canvas", { "aria-hidden": "true" }), g = cv.getContext("2d");
  const jacks = pages.map((p, i) => h("button", { type: "button", class: "lj", style: { "--t": `var(--${p.k})`, "--i": i }, onclick: () => choose(i), onpointerenter: () => aim(i), onfocus: () => aim(i), onpointerleave: () => aim(-1), onblur: () => aim(-1) }, h("i"), icon(p.ic), h("span", {}, p.name)));
  const el = h("section", { class: "launch", "aria-label": "Patchbay" }, h("h1", { class: "sr" }, "Patchbay"), h("div", { class: "jacks", role: "group", "aria-label": "Pick a page to start with" }, jacks), h("div", { class: "lskip" }, btn("Skip", null, () => close(), "ghost"), h("kbd", {}, "Esc")), cv);
  const stops = ["--audio", "--video", "--image"].map(tone), tones = pages.map((p) => tone(`--${p.k}`));

  // ---- where everything is, in window pixels
  let W, H, k, ox, oy, holes, kept = null;
  const at = (p) => [ox + p[0] * k, oy + p[1] * k];
  const measure = () => {
    const d = devicePixelRatio || 1;
    W = el.clientWidth; H = el.clientHeight; cv.width = Math.round(W * d); cv.height = Math.round(H * d);
    k = Math.min(W * .78 / BOX.w, H * .4 / BOX.h, 1.35);
    ox = W / 2 - (BOX.x + BOX.w / 2) * k; oy = H * .37 - (BOX.y + BOX.h / 2) * k;
    holes = jacks.map((j) => { const r = j.firstChild.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    kept = null;
  };

  // ---- the loose end hangs from the last letter and is pulled by springs
  const p = { x: 0, y: 0, vx: 0, vy: 0 };
  let over = -1, picked = -1, loose = 0, raf = 0, t = -1, last = 0, seen = 0, pulse = -1, out = false, col = stops.at(-1);
  const wide = 17, reach = 87;                              // the cable's width, and the plug's length from its back to its tip
  const aim = (i) => { if (picked < 0 && (i >= 0 || !jacks.includes(document.activeElement))) { over = i; wake(); } else if (picked < 0) { over = jacks.indexOf(document.activeElement); wake(); } };
  const goal = () => {
    const i = picked >= 0 ? picked : over, len = reach * k * wide / 22;
    if (i < 0) { const [x, y] = at(TAIL); return [x, y + 26 * k]; }
    return [holes[i][0], holes[i][1] - len + (picked >= 0 ? len * .5 : -9)];
  };
  const wake = () => { if (!raf && !out) { last = 0; raf = requestAnimationFrame(frame); } };

  function word(c, upto, heat, crossed) {
    lay(c, name, { stops, wide, dark, heat }, upto === Infinity ? FULL - 40 : upto, FULL);
    const m = bar[Math.floor(bar.length / 2)][0] / 830, b = stops[0].map((v, i) => mix(v, stops[1][i], m * 2));
    if (crossed > 0) lay(c, bar, { stops: [b, b], wide: wide * .72, dark, heat: () => heat(FULL) }, bar.at(-1)[2] * crossed);
    const s = name[0], n = name[7];
    if (upto > 0) plug(c, s[0], s[1], Math.atan2(s[1] - n[1], s[0] - n[0]), wide * .9, stops[0], dark);
  }
  function frame(now) {
    raf = 0;
    if (out) return;
    // a slow frame, as when the page is still starting, holds the writing up instead of skipping letters
    t = t < 0 ? 0 : t + Math.min(40, now - seen); seen = now;
    const d = devicePixelRatio || 1, dt = Math.min(.034, last ? (now - last) / 1000 : .016);
    last = now;
    const w = quiet ? 1 : Math.min(1, t / WRITE), upto = FULL * ease(w), after = quiet ? 1e4 : Math.max(0, t - WRITE), crossed = Math.min(1, after / CROSS);
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height);
    const letters = (c) => c.setTransform(k * d, 0, 0, k * d, ox * d, oy * d);
    const sent = pulse < 0 ? -1 : (now - pulse) / 260 * (FULL + 500), beam = (x) => (sent < 0 ? 0 : Math.max(0, 1 - Math.abs(x - sent) / 260));
    const glow = (x) => Math.max(beam(x), Math.max(0, 1 - (upto + after / COOL * FULL - x) / 620));
    // once nothing glows any more, the finished name is kept as a picture
    if (after > COOL * 1.4 && sent < 0) {
      if (!kept) { kept = new OffscreenCanvas(cv.width, cv.height); const c = kept.getContext("2d"); letters(c); word(c, Infinity, () => 0, 1); }
      g.drawImage(kept, 0, 0);
    } else { letters(g); word(g, w < 1 ? upto : Infinity, glow, crossed); }

    // the plug leads while the name is written, then drops and hangs
    let busy = after < COOL * 1.4 + 60 || sent >= 0;
    if (w < 1) {
      let i = Math.min(name.length - 1, Math.floor(upto / 4)), b = name[Math.max(0, i - 9)], e = name[i];
      letters(g); if (i > 2) plug(g, e[0], e[1], Math.atan2(e[1] - b[1], e[0] - b[0]), wide, stops.at(-1), dark);
      [p.x, p.y] = at(TAIL);
    } else {
      const [gx, gy] = goal(), hard = picked >= 0 ? 620 : 210, drag = picked >= 0 ? 46 : 19;
      if (quiet) { p.x = gx; p.y = gy; p.vx = p.vy = 0; } else for (let n = 0; n < 2; n++) { const s = dt / 2; p.vx += ((gx - p.x) * hard - p.vx * drag) * s; p.vy += ((gy - p.y) * hard - p.vy * drag) * s; p.x += p.vx * s; p.y += p.vy * s; }
      loose = Math.min(1, loose + dt * 5);
      const want = (picked >= 0 ? picked : over) < 0 ? stops.at(-1) : tones[picked >= 0 ? picked : over];
      col = col.map((v, i) => mix(v, want[i], quiet ? 1 : .16));
      const [tx, ty] = at(TAIL), far = Math.hypot(p.x - tx, p.y - ty), bow = Math.min(H * .34, far * .55);
      const x0 = tx - (name.at(-1)[0] - name.at(-3)[0]);
      // a hanging curve: straight down out of the letter, and down again into the plug
      const c1 = [tx + (tx - x0), ty + bow], c2 = [p.x - p.vx * .012, p.y - bow];
      const pts = []; for (let i = 0; i <= 14; i++) { const u = i / 14, v = 1 - u; pts.push([0, 1].map((j) => v ** 3 * [tx, ty][j] + 3 * v * v * u * c1[j] + 3 * v * u * u * c2[j] + u ** 3 * [p.x, p.y][j])); }
      const line = trail([...name.slice(-17, -1).filter((_, i) => i % 5 === 0).map(at), ...pts], 4);        // it takes over a little before the letter ends, so there is no joint
      g.setTransform(d, 0, 0, d, 0, 0);
      if (picked >= 0) { g.save(); g.beginPath(); g.rect(0, 0, W, holes[picked][1] + 2); g.clip(); }       // what is in the socket can't be seen
      if (line.length > 2) lay(g, line, { stops: [stops.at(-1), col], wide: wide * k, dark, on: true, heat: (x) => Math.max(beam(FULL + x / k), after < COOL ? glow(FULL) : 0) });
      plug(g, p.x, p.y, DOWN + Math.max(-.6, Math.min(.6, -p.vx * .0009)), wide * k, col, dark);
      if (picked >= 0) g.restore();
      if (Math.hypot(p.vx, p.vy) > 3 || Math.hypot(gx - p.x, gy - p.y) > .4 || Math.abs(col[0] - want[0]) + Math.abs(col[2] - want[2]) > 2) busy = true;
    }
    if (busy) raf = requestAnimationFrame(frame);
  }

  function choose(i) {
    if (picked >= 0 || out) return;
    picked = i; go(pages[i].k);
    if (quiet || t < WRITE) return close();            // still writing: don't hold anyone up
    wake();
    setTimeout(() => { jacks[i].classList.add("in"); pulse = performance.now(); wake(); }, 170);
    setTimeout(close, 400);
  }
  function close(now = false) {
    if (out) return;
    leave = null;
    const j = holes?.[Math.max(0, picked)];
    if (picked >= 0 && j) el.style.transformOrigin = `${j[0]}px ${j[1]}px`;
    removeEventListener("resize", again); removeEventListener("keydown", keys, true);
    app.forEach((e) => { e.inert = false; });
    document.body.classList.remove("launching"); document.body.classList.add("boot"); setTimeout(() => document.body.classList.remove("boot"), 1700);
    const end = () => { out = true; cancelAnimationFrame(raf); el.remove(); };
    const a = now === true ? null : move(el, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: picked >= 0 ? "scale(1.12)" : "scale(1.02)" }], { duration: 300, fill: "forwards" });
    el.style.pointerEvents = "none"; el.inert = true;
    a ? (a.onfinish = end) : end();
    done();
  }
  const keys = (e) => {
    const i = jacks.indexOf(document.activeElement), step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (e.key === "Tab" || ((e.key === "Enter" || e.key === " ") && el.contains(document.activeElement))) return e.stopImmediatePropagation();
    e.stopImmediatePropagation();
    if (e.altKey || e.key === "F4") return;
    e.preventDefault();
    if (step) jacks[(i + step + jacks.length) % jacks.length].focus();
    else if (e.key === "Home") jacks[0].focus(); else if (e.key === "End") jacks.at(-1).focus();
    else if (e.key === "Escape") close(); else if (e.key === "Enter") choose(0);
  };
  const again = () => { measure(); wake(); };

  leave = close;
  app.forEach((e) => { e.inert = true; });
  document.body.classList.add("launching"); document.body.append(el);
  measure(); addEventListener("resize", again); addEventListener("keydown", keys, true);
  document.fonts?.ready?.then(() => { if (!out) again(); });
  wake();
  api("greeted").catch(() => {});
  return gone;
}
