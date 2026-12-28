// The patch cable that writes Patchbay's name, and how a cable is drawn. Used by the launch screen and the update screen.

// The name as one line: x to the right, y down, the baseline at 0 and small letters 100 tall. The curve passes through every point
const NAME = [
  // p
  [-78, -30], [-40, -50], [-6, -92], [4, -60], [2, 30], [-2, 84], [-20, 98], [-28, 78], [-6, 40], [14, -20], [30, -78], [66, -98], [96, -70], [94, -24], [66, 0], [40, -14], [52, -34], [92, -26],
  // a
  [140, -58], [196, -92], [168, -101], [136, -76], [130, -34], [152, -2], [186, -24], [204, -84], [205, -40], [222, -4],
  // t
  [256, -34], [282, -110], [286, -158], [276, -120], [272, -40], [292, -3],
  // c
  [316, -36], [330, -82], [354, -103], [376, -96], [371, -83], [350, -86], [322, -62], [318, -32], [338, -3], [372, -8],
  // h
  [404, -62], [430, -138], [424, -182], [404, -168], [396, -100], [394, -10], [400, -20], [412, -72], [440, -100], [462, -78], [462, -26], [482, -2],
  // b
  [520, -52], [554, -134], [548, -182], [527, -168], [518, -100], [518, -36], [540, -2], [578, -18], [588, -64], [570, -94], [556, -76], [586, -66],
  // a
  [632, -76], [676, -92], [648, -101], [616, -76], [610, -34], [632, -2], [666, -24], [684, -84], [685, -40], [704, -5],
  // y
  [728, -44], [742, -94], [750, -60], [764, -14], [796, -12], [820, -56], [828, -96], [828, -40], [824, 30], [818, 74]];
export const BOX = { x: -112, y: -204, w: 976, h: 318 };
const BAR = [[250, -106], [280, -101], [318, -107]];         // the stroke through the t, a short lead of its own

/** Even steps along a smooth curve through the points: [x, y, length so far]. */
export function trail(pts, step = 4) {
  const o = [], P = [pts[0], ...pts, pts.at(-1)];
  let last = null, far = 0;
  for (let i = 1; i < P.length - 2; i++) {
    const [a, b, c, d] = [P[i - 1], P[i], P[i + 1], P[i + 2]], gap = (p, q) => Math.max(1e-4, Math.hypot(p[0] - q[0], p[1] - q[1]) ** .5);
    const t0 = 0, t1 = t0 + gap(a, b), t2 = t1 + gap(b, c), t3 = t2 + gap(c, d), n = 40;
    for (let k = i > 1 ? 1 : 0; k <= n; k++) {
      const t = t1 + (t2 - t1) * k / n, mix = (p, q, u, v) => [0, 1].map((j) => ((v - t) * p[j] + (t - u) * q[j]) / (v - u));
      const A1 = mix(a, b, t0, t1), A2 = mix(b, c, t1, t2), A3 = mix(c, d, t2, t3), B1 = mix(A1, A2, t0, t2), B2 = mix(A2, A3, t1, t3), p = mix(B1, B2, t1, t2);
      if (!last) { o.push([...p, 0]); last = p; continue; }
      let s = Math.hypot(p[0] - last[0], p[1] - last[1]);
      while (s >= step) { const u = step / s; last = [last[0] + (p[0] - last[0]) * u, last[1] + (p[1] - last[1]) * u]; far += step; o.push([...last, far]); s = Math.hypot(p[0] - last[0], p[1] - last[1]); }
    }
  }
  return o;
}
export const name = trail(NAME), bar = trail(BAR);

const mixed = (stops, t) => { const n = stops.length - 1, x = Math.min(.9999, Math.max(0, t)) * n, i = Math.floor(x), u = x - i; return stops[i].map((v, k) => v + (stops[i + 1][k] - v) * u); };
const css = (c, a = 1) => `rgb(${c.map((v) => Math.round(v)).join(" ")}/${a})`;
/**
 * Draw a cable along a trail. It goes down piece by piece, so where it crosses itself the newer part lies on top.
 * look: { stops: colours along it, wide, dark: how strong its shadow is, heat(d): 0 to 1, how bright it glows at that length, on: it carries on from a cable that is already there }
 */
export function lay(g, line, look, upto = Infinity, whole = line.at(-1)[2] || 1) {
  const { stops, wide, dark = .5, heat = () => 0, on = false } = look, n = 4;
  let end = line.length;
  while (end > 1 && line[end - 1][2] > upto) end--;
  if (end < 2) return line[0];
  const run = (a, b, colour, w, dx = 0, dy = 0) => { g.strokeStyle = colour; g.lineWidth = w; g.lineCap = (a || on) && b < line.length - 1 ? "butt" : "round"; g.beginPath(); g.moveTo(line[a][0] + dx, line[a][1] + dy); for (let i = a + 1; i <= b; i++) g.lineTo(line[i][0] + dx, line[i][1] + dy); g.stroke(); };
  g.lineJoin = "round";
  // four layers follow each other along the line: shadow, edge, body, shine. The lower ones run ahead, so no joint ever shows
  const layer = (k, a) => {
    if (a < 0 || a >= end - 1) return;
    const b = Math.min(end - 1, a + n), a0 = Math.max(0, a - 2), d = line[a][2], c = mixed(stops, d / whole), hot = heat(d), body = c.map((v) => v + (255 - v) * hot * .85);
    if (k === 0 && !(on && a < n * 3)) run(a, b, `rgb(0 0 0/${dark * .5})`, wide * 1.5, 0, wide * .14);
    if (k === 1) run(a0, b, css(body.map((v) => v * (.46 + .54 * hot))), wide);
    if (k === 2) run(a0, b, css(body), wide * .7, -wide * .05, -wide * .08);
    if (k === 3) run(a0, b, css(body.map((v) => v + (255 - v) * .5)), wide * .16, -wide * .17, -wide * .2);
  };
  for (let a = -6 * n; a < end - 1; a += n) { layer(0, a + 6 * n); layer(1, a + 4 * n); layer(2, a + 2 * n); layer(3, a); }
  return line[end - 1];
}
/** The metal plug on a cable's end, pointing along `angle`. */
export function plug(g, x, y, angle, wide, colour, dark = .5) {
  g.save(); g.translate(x, y); g.rotate(angle); g.scale(wide / 22, wide / 22);
  const steel = (h) => { const m = g.createLinearGradient(0, -h, 0, h); m.addColorStop(0, "#fbfcfe"); m.addColorStop(.35, "#c3c8d2"); m.addColorStop(.62, "#7c828f"); m.addColorStop(1, "#4b505b"); return m; };
  const box = (x0, w, hh, r, f) => { g.beginPath(); g.roundRect(x0, -hh, w, hh * 2, r); g.fillStyle = f; g.fill(); };
  g.shadowColor = `rgb(0 0 0/${dark})`; g.shadowBlur = 14; g.shadowOffsetY = 5;
  box(-6, 46, 17, 7, css(colour.map((v) => v * .5)));
  g.shadowColor = "transparent";
  box(-6, 46, 13, 6, css(colour)); g.fillStyle = "rgb(255 255 255/.4)"; g.beginPath(); g.roundRect(0, -10, 34, 4, 2); g.fill();
  for (const x0 of [8, 16, 24]) { g.fillStyle = "rgb(0 0 0/.22)"; g.fillRect(x0, -15, 3, 30); }
  box(40, 7, 13, 2, steel(13)); box(47, 26, 7, 1.5, steel(7)); g.fillStyle = "rgb(0 0 0/.7)"; g.fillRect(58, -7, 2.5, 14); g.fillRect(70, -7, 2.5, 14);
  g.beginPath(); g.moveTo(72.5, -6); g.quadraticCurveTo(84, -7, 87, 0); g.quadraticCurveTo(84, 7, 72.5, 6); g.fillStyle = steel(7); g.fill();
  g.restore();
}
