// Colour themes. Each one is a handful of numbers; every colour in the window is worked out from them.
import { S, api } from "./core.js";

// how far each page's light sits from the theme's own hue
const STEP = { convert: -2, audio: -24, video: 5, gif: 22, image: 42, join: -14, player: 30, grab: -36, tags: 56, spectrum: -45, details: 2 };
const D = (id, name, o) => ({ id, name, mode: "dark", room: [.285, .2], c: .012, tone: [.82, .1], act: [.585, .49, .118], ...o });
const L = (id, name, o) => ({ id, name, mode: "light", room: [.965, .905], c: .012, tone: [.47, .13], act: [.55, .47, .15], ...o });
/* h: hue of the walls, c: how coloured they are, room: lightness top and bottom, th: hue of the lights, span: how much pages differ, tone: lightness and strength of the lights, far: a second light, act: main buttons */
export const THEMES = [
  D("graphite", "Graphite", { h: 270, th: 250, span: 1, far: 295, note: "Cool grey with icy light" }),
  D("ink", "Ink", { h: 260, c: .002, room: [.215, .135], th: 260, span: 0, tone: [.93, .003], far: 260, act: [.97, .86, .002], ink: 1, note: "Black, white and nothing else" }),
  D("midnight", "Midnight", { h: 268, c: .045, room: [.255, .165], th: 262, span: .7, tone: [.8, .115], far: 300, act: [.57, .46, .19], note: "Deep navy, electric blue" }),
  D("abyss", "Abyss", { h: 205, c: .034, room: [.27, .17], th: 190, span: .55, tone: [.84, .1], far: 235, act: [.56, .46, .095], ah: 195, note: "Teal from a long way down" }),
  D("velvet", "Velvet", { h: 10, c: .038, room: [.265, .165], th: 8, span: .45, tone: [.8, .115], far: 330, act: [.54, .43, .17], ah: 14, note: "Dark wine and rose" }),
  D("ember", "Ember", { h: 40, c: .022, room: [.265, .17], th: 48, span: .55, tone: [.82, .125], far: 18, act: [.6, .49, .16], ah: 42, note: "Coals after the flames" }),
  D("tape", "Tape Deck", { h: 65, c: .024, room: [.285, .195], th: 80, span: .3, tone: [.86, .095], far: 40, act: [.84, .73, .12], ah: 82, ink: 1, note: "Walnut, cream and amber" }),
  D("moss", "Moss", { h: 145, c: .024, room: [.27, .18], th: 140, span: .55, tone: [.84, .11], far: 105, act: [.53, .43, .115], ah: 148, note: "Forest floor, late afternoon" }),
  D("ultraviolet", "Ultraviolet", { h: 300, c: .05, room: [.265, .165], th: 312, span: .65, tone: [.8, .13], far: 350, act: [.55, .44, .22], ah: 302, note: "Purple turned right up" }),
  D("hazard", "Hazard", { h: 100, c: .004, room: [.225, .145], th: 104, span: 0, tone: [.9, .18], far: 104, act: [.9, .8, .18], ah: 104, ink: 1, note: "Black and warning yellow" }),
  D("neon", "Neon", { h: 285, c: .035, room: [.225, .14], th: 200, span: 2.1, tone: [.84, .145], far: 345, act: [.56, .46, .22], ah: 335, note: "Pink and cyan at 2 am" }),
  D("glacier", "Glacier", { h: 235, c: .026, room: [.345, .255], th: 225, span: .5, tone: [.88, .065], far: 270, act: [.6, .5, .09], ah: 232, note: "Slate and pale ice" }),
  D("blackout", "Blackout", { h: 270, c: .004, room: [.12, 0], th: 250, span: 1, tone: [.82, .1], far: 295, note: "True black for OLED screens" }),
  L("daylight", "Daylight", { h: 270, th: 255, span: 1, far: 300, act: [.585, .49, .118], note: "The light version of Graphite" }),
  L("paper", "Paper", { h: 85, c: .018, room: [.965, .915], th: 45, span: .5, far: 85, tone: [.47, .115], act: [.52, .44, .125], ah: 40, note: "Warm white, rust ink" }),
  L("blossom", "Blossom", { h: 355, c: .022, room: [.965, .905], th: 0, span: .5, far: 320, tone: [.5, .16], act: [.56, .48, .18], ah: 5, note: "Pale pink, deep rose" }),
  L("mint", "Mint", { h: 165, c: .022, room: [.96, .905], th: 175, span: .5, far: 210, tone: [.45, .095], act: [.5, .42, .095], ah: 172, note: "Cool and clean" }),
];

const GLOW = ["--glow1", "--glow2", "--glow3"];              // the still background, when a theme brings its own colours
const ok = (l, c, h, a) => `oklch(${+l.toFixed(4)} ${+c.toFixed(4)} ${+(((h % 360) + 360) % 360).toFixed(1)}${a == null ? "" : ` / ${a}`})`;
const cv = document.createElement("canvas"); cv.width = cv.height = 1;
const cx = cv.getContext("2d", { willReadFrequently: true });
export function rgb(colour) { cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = colour; cx.fillRect(0, 0, 1, 1); return [...cx.getImageData(0, 0, 1, 1).data].slice(0, 3); }
export const hex = (colour) => "#" + rgb(colour).map((x) => x.toString(16).padStart(2, "0")).join("");
const lum = (p) => { const [r, g, b] = p.map((v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
export const contrast = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))]; return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
export const toLch = (colour) => lch(...rgb(colour));
function lch(...p) {
  const [r, g, b] = p.map((v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b), m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b), s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, B = .0259040371 * l + .7827717662 * m - .808675766 * s;
  return [.2104542553 * l + .793617785 * m - .0040720468 * s, Math.hypot(A, B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360];
}

/** A theme made from the colours the person picked: walls, light, and up to three for the moving background. */
export function own(o) {
  const [bl, bc, bh] = toLch(o.wall), [al, ac, ah] = toLch(o.light), dark = bl < .62, l = dark ? Math.min(.3, Math.max(.02, bl)) : Math.max(.88, bl);
  const grey = ac < .03, bright = dark && (al > .76 || (ah > 85 && ah < 135 && al > .62)), t = { id: o.id, name: o.name, mine: true, h: bc < .004 ? ah : bh, c: Math.min(dark ? .06 : .035, bc), th: ah, span: grey ? 0 : o.span ?? .4, far: ah + 45, ah };
  if (o.back?.length === 3) Object.assign(t, { back: o.back, art: !!o.art });
  return dark ? D(o.id, o.name, { ...t, room: [l + .06, l], tone: [Math.max(.8, Math.min(.93, al)), Math.min(.18, ac)], act: bright || grey ? [Math.max(.84, al), Math.max(.84, al) - .1, ac] : [Math.min(.6, Math.max(.5, al)), Math.min(.6, Math.max(.5, al)) - .1, ac], ink: bright || grey ? 1 : 0 })
    : L(o.id, o.name, { ...t, room: [Math.min(.985, l + .03), l], tone: [Math.min(.5, al), ac], act: [Math.min(.55, al), Math.min(.55, al) - .08, ac] });
}
export const mine = () => S.settings.ui?.look?.mine || [];
/** What a theme of the person's own was made from. The newest surprise is kept apart until they save it. */
export const recipe = (id) => (id === LUCKY ? S.settings.ui?.look?.lucky : mine().find((t) => t.id === id));
export const find = (id) => { const t = THEMES.find((x) => x.id === id), o = t || recipe(id); return t || (o ? own(o) : THEMES[0]); };
export const current = () => find(S.settings.ui?.look?.theme || (S.settings.theme === "light" ? "daylight" : "graphite"));

export const LUCKY = "surprise";
/** Colours nobody chose: every hue is drawn on its own. Only lightness has limits, so the window stays readable. */
export function lucky(mode, last) {
  const any = (a, b) => a + Math.random() * (b - a), apart = (a, b) => Math.abs(((a - b + 540) % 360) - 180), dark = mode === "dark", hues = [], was = last && toLch(last.light)[2];
  while (hues.length < 3) { const x = any(0, 360); if (hues.every((y) => apart(x, y) > 35)) hues.push(x); }        // three that can be told apart
  let th; do th = any(0, 360); while (was != null && apart(th, was) < 50);                                         // and never the same light twice running
  return { id: LUCKY, name: "Surprise", span: +any(0, 1.5).toFixed(2), wall: hex(dark ? ok(any(.13, .27), any(.01, .06), any(0, 360)) : ok(any(.89, .94), any(.008, .035), any(0, 360))),
    light: hex(dark ? ok(any(.55, .9), any(.09, .2), th) : ok(any(.42, .56), any(.09, .19), th)), back: hues.map((x) => hex(dark ? ok(any(.4, .75), any(.09, .22), x) : ok(any(.68, .88), any(.07, .16), x))) };
}

/** The two colours a picture is remembered by, as hues with their strength. Nothing for black and white. `p` is its pixels. */
export function standout(p) {
  const bins = Array.from({ length: 24 }, () => [0, 0, 0]); let all = 0;
  for (let i = 0; i < p.length; i += 4) {
    const [l, c, h] = lch(p[i], p[i + 1], p[i + 2]); all++; if (c < .035 || l < .16) continue;
    const w = c * c * 60 + c, r = h * Math.PI / 180, b = bins[Math.floor(h / 15) % 24]; b[0] += w; b[1] += w * c * Math.cos(r); b[2] += w * c * Math.sin(r);
  }
  const l = bins.map((b, i) => { const n = bins[(i + 1) % 24], w = b[0] + n[0], x = b[1] + n[1], y = b[2] + n[2]; return { w, c: w && Math.hypot(x, y) / w, h: (Math.atan2(y, x) * 180 / Math.PI + 360) % 360 }; }).sort((a, b) => b.w - a.w);      // two neighbours at a time, so a colour on the border counts whole
  if (l[0].w < all * .0045) return [];
  const far = l.find((x) => x.w > l[0].w * .12 && Math.abs(((x.h - l[0].h + 540) % 360) - 180) > 40);
  return far ? [l[0], far] : [l[0]];
}
/** A theme made from a picture. It's as dark or as light as the theme the person chose, so black stays black. */
export function fromArt(p, base = worn()) {
  const dark = base.mode === "dark", [a, b] = standout(p), wl = base.room[1], c = a ? Math.min(.17, Math.max(.085, a.c)) : 0, h = a?.h ?? 0;
  const t = own({ id: base.id, name: base.name, span: 0, wall: ok(wl, a ? (dark ? .04 : .026) : 0, h), light: ok(dark ? .8 : .47, c, h) });
  Object.assign(t, { h, c: a ? (dark ? .04 : .026) : 0, room: base.room, far: b?.h ?? h + 30 });
  t.back = (a ? [ok(dark ? .5 : .78, Math.min(.16, c), h), ok(dark ? .42 : .82, Math.min(.14, b ? b.c : c * .7), b?.h ?? h + 30), ok(dark ? .36 : .86, c * .7, h)] : [ok(dark ? .42 : .86, 0, 0), ok(dark ? .34 : .9, 0, 0), ok(dark ? .3 : .92, 0, 0)]);
  return t;
}

/** Every colour of a theme, as CSS variables. */
export function paint(t) {
  const [r1, r2] = t.room, dark = t.mode === "dark", o = {}, c = t.c, h = t.h, tc = Math.min(c, .014);
  const wall = (dl, k = 1, a) => ok(Math.max(0, Math.min(1, dl)), c * k, h, a);
  Object.assign(o, { "--room1": wall(r1), "--room2": wall(r2), "--bg": wall(r2), "--far": dark ? ok(.77, .13 * Math.min(1, t.tone[1] / .09), t.far) : ok(.48, .16, t.far) });
  if (dark) {
    const up = r1 + (t.id === "blackout" ? .03 : 0);
    Object.assign(o, {
      "--solid": wall(r2 + .005), "--panel": wall(up + .12, 1.1, .5), "--glass": wall(up + .05, 1.1, .74), "--glass2": wall(up + .035, 1.1, .88), "--glass3": wall(up + .1, 1.15, .86), "--glass4": wall(up + .12, 1.15, .92), "--veil": wall(r2 + .02, 1, .6),
      "--text": ok(.962, tc * .4, h), "--dim": ok(Math.max(.755, Math.min(.8, .755 + (r1 - .285) * .7)), tc * 1.3 + .003, h), "--ink": ok(.18, tc, h),
    });
  } else Object.assign(o, {
    "--solid": "#fff", "--panel": ok(.992, c * .3, h, .62), "--glass": ok(.985, c * .3, h, .82), "--glass2": ok(.982, c * .3, h, .92), "--glass3": ok(.995, c * .2, h, .94), "--glass4": ok(.995, c * .2, h, .96), "--veil": wall(r2 + .01, 1, .66),
    "--text": ok(.225, tc * 1.2, h), "--dim": ok(.435, tc * 1.4, h), "--ink": "#fff",
  });
  for (const [k, d] of Object.entries(STEP)) { o[`--${k}`] = ok(...t.tone, t.th + d * t.span); o[`--h-${k}`] = (t.ah ?? t.th) + d * t.span * (t.ah == null ? 1 : .35); }
  t.back?.forEach((x, i) => { const [l, k, a] = toLch(x); o[GLOW[i]] = dark ? ok(Math.min(.4, l), Math.min(.14, k), a, .75) : ok(Math.max(.86, l), Math.min(.09, k), a, .8); });
  const [a1, a2, ac] = t.act;
  Object.assign(o, { "--act1": `oklch(${a1} ${ac} var(--hue))`, "--act2": `oklch(${a2} ${ac} var(--hue))`, "--onact": t.ink ? ok(.17, .01, h) : "#fff", "--knob": t.ink ? ok(.2, .01, h) : "linear-gradient(180deg,#fff,#e9ebf0)" });
  return o;
}
/** Four colours for the moving background: the wall, a lifted wall, the light and the second light. */
export function washes(t) {
  const dark = t.mode === "dark", [r1, r2] = t.room, [, tc] = t.tone, k = Math.max(tc, .002);
  if (t.back) return [ok(Math.max(0, r2 - .05), dark ? t.c : t.c * 1.8, t.h), ...t.back].map(rgb);
  return dark ? [ok(Math.max(0, r2 - .05), t.c, t.h), ok(r1 + .1, t.c * 1.6, t.h), ok(r1 + .24, Math.min(.16, k * 1.15), t.th), ok(r1 + .15, Math.min(.15, k), t.far)].map(rgb)
    : [ok(r2 - .05, t.c * 1.8, t.h), ok(.985, t.c * .4, t.h), ok(.87, Math.min(.09, k * .7), t.th), ok(.9, Math.min(.08, k * .6), t.far)].map(rgb);
}

let on = null, lent = null;
/** The theme on the window now, which while making one is not the saved one yet. */
export const worn = () => on || current();
/** May artwork colour the background? A theme with its own background colours answers for itself. */
export const artOn = () => (worn().back ? worn().art : look("art", true) !== false);
export function setArt(v) {
  const t = worn(), o = t.back && recipe(t.id);
  if (!o) return keep({ art: v });
  keep(t.id === LUCKY ? { lucky: { ...o, art: v } } : { mine: mine().map((x) => (x === o ? { ...o, art: v } : x)) });
  on = own(recipe(t.id));
}
/** Colours the window borrows for a while, such as those of an open album. They're never saved, and the theme underneath stays the person's own. */
export function lend(t) { if (lent === t) return; lent = t; put(t || worn()); }
/** Put a theme on the window. */
export function wear(t, save = true) {
  on = t; lent = null; put(t);
  if (save) keep({ theme: t.id, bar: bar(t).slice(1) }, { theme: t.mode });
}
/** The colour of the window's title bar. */
const bar = (t) => hex(ok(t.room[0] - (t.mode === "dark" ? .055 : .03), t.c, t.h));
function put(t) {
  const root = document.documentElement, st = root.style, v = paint(t);
  for (const [k, x] of Object.entries(v)) st.setProperty(k === "--dim" ? "--dim0" : k, x);
  for (const k of GLOW) if (!v[k]) st.removeProperty(k);
  root.dataset.theme = t.mode; root.dataset.skin = t.id;
  document.querySelector("meta[name=theme-color]").content = bar(t);
  if (S.native) api("window", { op: "theme", dark: t.mode === "dark", colour: bar(t).slice(1) }).catch(() => {});
}
let tm;
/** Remember how the window looks, along with the other settings. */
export function keep(x, more = {}) {
  S.settings.ui = { ...S.settings.ui, look: { ...S.settings.ui?.look, ...x } };
  Object.assign(S.settings, more);
  clearTimeout(tm); tm = setTimeout(() => api("settings", { ui: S.settings.ui, theme: S.settings.theme }).catch(() => {}), 250);
}
export const look = (k, d) => S.settings.ui?.look?.[k] ?? d;
