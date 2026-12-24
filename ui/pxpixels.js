// Work on raw pixels: adjustments, filters, picking by colour and filling from the surroundings.
// The page uses the adjustments directly. Everything slow runs in a worker made from this same file.
const cl = (v) => (v < 0 ? 0 : v > 255 ? 255 : v), lerp = (a, b, t) => a + (b - a) * t;
export const hexRGB = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
export const rgbHex = (r, g, b) => `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
export function rgbHsv(r, g, b) { const M = Math.max(r, g, b), d = M - Math.min(r, g, b); let h = 0; if (d) { h = M === r ? ((g - b) / d) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; if (h < 0) h += 360; } return [h, M ? d / M : 0, M / 255]; }
export function hsvRgb(h, s, v) { const f = (n) => { const k = (n + h / 60) % 6; return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))); }; return [f(5), f(3), f(1)]; }

// ---------------------------------------------------------------- adjustments
/** A smooth line through the points that never overshoots them, as 256 values. */
export function curveLUT(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0]), n = p.length, out = new Uint8ClampedArray(256);
  if (n < 2) { for (let i = 0; i < 256; i++) out[i] = i; return out; }
  const d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / Math.max(1e-6, p[i + 1][0] - p[i][0]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]);
  for (let x = 0, k = 0; x < 256; x++) {
    if (x <= p[0][0]) { out[x] = p[0][1]; continue; }
    if (x >= p[n - 1][0]) { out[x] = p[n - 1][1]; continue; }
    while (x > p[k + 1][0]) k++;
    const w = p[k + 1][0] - p[k][0], t = (x - p[k][0]) / w, a = t * t * t, b = t * t;
    out[x] = (2 * a - 3 * b + 1) * p[k][1] + (a - 2 * b + t) * w * m[k] + (3 * b - 2 * a) * p[k + 1][1] + (a - b) * w * m[k + 1];
  }
  return out;
}
const lut = (f) => { const t = new Uint8ClampedArray(256); for (let i = 0; i < 256; i++) t[i] = f(i); return t; };
const viaLUT = (d, r, g = r, b = r) => { for (let i = 0; i < d.length; i += 4) { d[i] = r[d[i]]; d[i + 1] = g[d[i + 1]]; d[i + 2] = b[d[i + 2]]; } };
const each = (d, f) => { const o = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) { if (!d[i + 3]) continue; f(d[i], d[i + 1], d[i + 2], o); d[i] = o[0]; d[i + 1] = o[1]; d[i + 2] = o[2]; } };
const lum = (r, g, b) => .299 * r + .587 * g + .114 * b;
const id = [[0, 0], [255, 255]];
/** kind: name, icon, starting values, sliders [key, label, low, high, step, unit] and the work itself */
export const ADJUST = {
  bright: { name: "Brightness and contrast", icon: "sun", v: { b: 0, c: 0 }, s: [["b", "Brightness", -100, 100], ["c", "Contrast", -100, 100]],
    run: (d, v) => { const k = v.c >= 0 ? 1 + v.c / 50 : 1 + v.c / 100, g = 2 ** (-v.b / 70); viaLUT(d, lut((i) => (255 * (i / 255) ** g - 127.5) * k + 127.5)); } },
  levels: { name: "Levels", icon: "chart-no-axes-column", v: { lo: 0, mid: 1, hi: 255, o0: 0, o1: 255 }, s: [["lo", "Blacks", 0, 254], ["mid", "Midtones", .1, 5, .01], ["hi", "Whites", 1, 255], ["o0", "Darkest output", 0, 255], ["o1", "Lightest output", 0, 255]],
    run: (d, v) => viaLUT(d, lut((i) => v.o0 + (v.o1 - v.o0) * Math.min(1, Math.max(0, (i - v.lo) / Math.max(1, v.hi - v.lo))) ** (1 / v.mid))) },
  curves: { name: "Curves", icon: "spline", v: { rgb: id, r: id, g: id, b: id }, s: [],
    run: (d, v) => { const a = curveLUT(v.rgb), of = (k) => { const c = curveLUT(v[k]); return lut((i) => a[c[i]]); }; viaLUT(d, of("r"), of("g"), of("b")); } },
  exposure: { name: "Exposure", icon: "camera", v: { e: 0, o: 0, g: 1 }, s: [["e", "Exposure", -5, 5, .05, "stops"], ["o", "Offset", -.3, .3, .005], ["g", "Gamma", .2, 3, .01]],
    run: (d, v) => viaLUT(d, lut((i) => 255 * Math.max(0, (i / 255) ** 2.2 * 2 ** v.e + v.o) ** (1 / 2.2 / v.g))) },
  hue: { name: "Hue and saturation", icon: "palette", v: { h: 0, s: 0, l: 0, tint: false }, s: [["h", "Hue", -180, 180, 1, "°"], ["s", "Saturation", -100, 100], ["l", "Lightness", -100, 100]], checks: [["tint", "Tint everything one colour"]],
    run: (d, v) => {
      const L = v.l / 100, S = v.s >= 0 ? 1 + v.s / 50 : 1 + v.s / 100;
      each(d, (r, g, b, o) => {
        let M = Math.max(r, g, b), m = Math.min(r, g, b), l = (M + m) / 510, D = (M - m) / 255, h = 0, s = 0;
        if (D) { s = D / (1 - Math.abs(2 * l - 1)); h = M === r ? ((g - b) / 255 / D + 6) % 6 : M === g ? (b - r) / 255 / D + 2 : (r - g) / 255 / D + 4; }
        if (v.tint) { h = (v.h + 360) % 360 / 60; s = .5 + v.s / 200; } else { h = (h + v.h / 60 + 6) % 6; s = Math.min(1, s * S); }
        l = L >= 0 ? l + (1 - l) * L : l * (1 + L);
        const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h % 2) - 1)), n = l - c / 2, k = h | 0;
        o[0] = (n + (k === 0 || k === 5 ? c : k === 1 || k === 4 ? x : 0)) * 255; o[1] = (n + (k === 1 || k === 2 ? c : k === 0 || k === 3 ? x : 0)) * 255; o[2] = (n + (k === 3 || k === 4 ? c : k === 2 || k === 5 ? x : 0)) * 255;
      });
    } },
  vibrance: { name: "Vibrance", icon: "droplets", v: { v: 0, s: 0 }, s: [["v", "Vibrance", -100, 100], ["s", "Saturation", -100, 100]],
    run: (d, v) => each(d, (r, g, b, o) => { const M = Math.max(r, g, b), m = Math.min(r, g, b), y = lum(r, g, b), s = M ? (M - m) / M : 0, k = (1 + (v.v / 100) * (v.v > 0 ? 1.4 * (1 - s) : 1 - s * .4)) * (v.s >= 0 ? 1 + v.s / 60 : 1 + v.s / 100); o[0] = y + (r - y) * k; o[1] = y + (g - y) * k; o[2] = y + (b - y) * k; }) },
  warmth: { name: "Temperature", icon: "sunset", v: { t: 0, g: 0 }, s: [["t", "Cool to warm", -100, 100], ["g", "Green to pink", -100, 100]],
    run: (d, v) => { const t = v.t / 100, g = v.g / 100; viaLUT(d, lut((i) => i * (1 + .28 * t + .08 * g)), lut((i) => i * (1 + .04 * t - .2 * g)), lut((i) => i * (1 - .34 * t + .08 * g))); } },
  tones: { name: "Shadows and highlights", icon: "contrast", v: { s: 0, h: 0, k: 0, w: 0 }, s: [["s", "Shadows", -100, 100], ["h", "Highlights", -100, 100], ["k", "Blacks", -100, 100], ["w", "Whites", -100, 100]],
    run: (d, v) => each(d, (r, g, b, o) => { const y = lum(r, g, b) / 255, a = (1 - y) ** 2 * y * 4, h = y * y * (1 - y) * 4, t = y + (v.s / 100) * a * .42 + (v.h / 100) * h * .42 + (v.k / 100) * (1 - y) ** 4 * .3 + (v.w / 100) * y ** 4 * .3, k = y > .004 ? Math.max(0, t) / y : 1, e = y > .004 ? 0 : t * 255; o[0] = r * k + e; o[1] = g * k + e; o[2] = b * k + e; }) },
  balance: { name: "Colour balance", icon: "sliders-horizontal", v: { r0: 0, g0: 0, b0: 0, r1: 0, g1: 0, b1: 0, r2: 0, g2: 0, b2: 0 }, s: [["r1", "Midtones, red", -100, 100], ["g1", "Midtones, green", -100, 100], ["b1", "Midtones, blue", -100, 100], ["r0", "Shadows, red", -100, 100], ["g0", "Shadows, green", -100, 100], ["b0", "Shadows, blue", -100, 100], ["r2", "Highlights, red", -100, 100], ["g2", "Highlights, green", -100, 100], ["b2", "Highlights, blue", -100, 100]],
    run: (d, v) => { const f = (k) => lut((i) => { const x = i / 255; return i + .7 * (v[k + 0] * (1 - x) ** 3 + v[k + 1] * 4 * x * (1 - x) * .7 + v[k + 2] * x ** 3); }); viaLUT(d, f("r"), f("g"), f("b")); } },
  mono: { name: "Black and white", icon: "circle", v: { r: 40, g: 40, b: 20 }, s: [["r", "Reds", -100, 200, 1, "%"], ["g", "Greens", -100, 200, 1, "%"], ["b", "Blues", -100, 200, 1, "%"]],
    run: (d, v) => { const a = v.r / 100, b = v.g / 100, c = v.b / 100; for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = d[i] * a + d[i + 1] * b + d[i + 2] * c; } },
  filter: { name: "Photo filter", icon: "blend", v: { color: "#ec8a00", k: 25 }, s: [["k", "Strength", 0, 100, 1, "%"]], colors: [["color", "Filter colour"]],
    run: (d, v) => { const c = hexRGB(v.color), k = v.k / 100; each(d, (r, g, b, o) => { const y = lum(r, g, b), R = lerp(r, (r * c[0]) / 255, k), G = lerp(g, (g * c[1]) / 255, k), B = lerp(b, (b * c[2]) / 255, k), t = y / Math.max(1, lum(R, G, B)); o[0] = R * t; o[1] = G * t; o[2] = B * t; }); } },
  map: { name: "Gradient map", icon: "swatch-book", v: { a: "#1b1440", m: "#d0486a", z: "#ffe9a8" }, s: [], colors: [["a", "Shadows"], ["m", "Midtones"], ["z", "Highlights"]],
    run: (d, v) => { const [a, m, z] = [v.a, v.m, v.z].map(hexRGB), t = [0, 1, 2].map((k) => lut((i) => (i < 128 ? lerp(a[k], m[k], i / 127.5) : lerp(m[k], z[k], i / 127.5 - 1)))); for (let i = 0; i < d.length; i += 4) { const y = lum(d[i], d[i + 1], d[i + 2]) | 0; d[i] = t[0][y]; d[i + 1] = t[1][y]; d[i + 2] = t[2][y]; } } },
  invert: { name: "Invert", icon: "circle-off", v: {}, s: [], run: (d) => { for (let i = 0; i < d.length; i += 4) { d[i] = 255 - d[i]; d[i + 1] = 255 - d[i + 1]; d[i + 2] = 255 - d[i + 2]; } } },
  posterize: { name: "Posterize", icon: "layers", v: { n: 5 }, s: [["n", "Steps", 2, 32]], run: (d, v) => viaLUT(d, lut((i) => (Math.min(v.n - 1, Math.floor((i / 256) * v.n)) * 255) / (v.n - 1))) },
  threshold: { name: "Threshold", icon: "square", v: { t: 128 }, s: [["t", "Cut-off", 1, 255]], run: (d, v) => { for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = lum(d[i], d[i + 1], d[i + 2]) >= v.t ? 255 : 0; } },
};

// ---------------------------------------------------------------- filters. Each gets {data,width,height}, values and a scale for smaller previews
const premul = (d) => { for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; if (a === 255) continue; d[i] = (d[i] * a) / 255; d[i + 1] = (d[i + 1] * a) / 255; d[i + 2] = (d[i + 2] * a) / 255; } };
const unmul = (d) => { for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; if (a === 255 || !a) continue; d[i] = (d[i] * 255) / a; d[i + 1] = (d[i + 1] * 255) / a; d[i + 2] = (d[i + 2] * 255) / a; } };
function boxPass(s, o, w, h, r) {                                     // blurs along x and turns the picture, so two passes do both ways
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) for (let c = 0; c < 4; c++) {
    const at = y * w * 4 + c; let sum = s[at] * r;
    for (let x = 0; x <= r; x++) sum += s[at + Math.min(w - 1, x) * 4];
    for (let x = 0; x < w; x++) { o[(x * h + y) * 4 + c] = sum / n; sum += s[at + Math.min(w - 1, x + r + 1) * 4] - s[at + Math.max(0, x - r) * 4]; }
  }
}
/** Close to a true Gaussian, at a cost that doesn't depend on the radius. */
export function blur(im, sigma) {
  if (sigma < .2) return im;
  const { data: d, width: w, height: h } = im, n = 3, wl = Math.floor(Math.sqrt((12 * sigma * sigma) / n + 1)), lo = wl % 2 ? wl : wl - 1, m = Math.round((12 * sigma * sigma - n * lo * lo - 4 * n * lo - 3 * n) / (-4 * lo - 4));
  premul(d); let a = d, b = new Uint8ClampedArray(d.length);
  for (let i = 0; i < 3; i++) { const r = ((i < m ? lo : lo + 2) - 1) / 2; if (r < 1) continue; boxPass(a, b, w, h, r); boxPass(b, a, h, w, r); }
  unmul(d); return im;
}
const copyOf = (im) => ({ data: new Uint8ClampedArray(im.data), width: im.width, height: im.height });
/** Reads a pixel between pixels, blending the four around it. */
function sampler(im) {
  const { data: s, width: w, height: h } = im;
  return (x, y, o, k) => {
    x = x < 0 ? 0 : x > w - 1 ? w - 1 : x; y = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, a = (y0 * w + x0) * 4, b = x0 < w - 1 ? a + 4 : a, c = y0 < h - 1 ? a + w * 4 : a, e = c + b - a;
    for (let i = 0; i < 4; i++) o[k + i] = (s[a + i] * (1 - fx) + s[b + i] * fx) * (1 - fy) + (s[c + i] * (1 - fx) + s[e + i] * fx) * fy;
  };
}
const remap = (im, f) => { const at = sampler(copyOf(im)), { data: d, width: w, height: h } = im, p = [0, 0]; for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k += 4) { f(x, y, p); at(p[0], p[1], d, k); } return im; };
const noiseAt = (x, y) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
const px = (k, l, a, b, s, u = "px") => [k, l, a, b, s, u, true];      // true: measured in pixels, so previews shrink it
export const FILTERS = {
  gauss: { name: "Gaussian blur", group: "Blur", v: { r: 8 }, s: [px("r", "Radius", .2, 200, .1)], run: (im, v) => blur(im, v.r) },
  motion: { name: "Motion blur", group: "Blur", v: { a: 0, n: 40 }, s: [["a", "Angle", -90, 90, 1, "°"], px("n", "Distance", 1, 400, 1)],
    run: (im, v) => { const at = sampler((premul(im.data), copyOf(im))), { data: d, width: w, height: h } = im, c = Math.cos((v.a * Math.PI) / 180), s = Math.sin((v.a * Math.PI) / 180), n = Math.min(64, Math.max(2, Math.ceil(v.n))), o = [0, 0, 0, 0]; for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k += 4) { let r = 0, g = 0, b = 0, a = 0; for (let i = 0; i < n; i++) { const t = (i / (n - 1) - .5) * v.n; at(x + c * t, y + s * t, o, 0); r += o[0]; g += o[1]; b += o[2]; a += o[3]; } d[k] = r / n; d[k + 1] = g / n; d[k + 2] = b / n; d[k + 3] = a / n; } unmul(d); return im; } },
  zoom: { name: "Zoom blur", group: "Blur", v: { n: 25, x: 50, y: 50 }, s: [["n", "Strength", 1, 100, 1, "%"], ["x", "Centre, across", 0, 100, 1, "%"], ["y", "Centre, down", 0, 100, 1, "%"]],
    run: (im, v) => { const at = sampler((premul(im.data), copyOf(im))), { data: d, width: w, height: h } = im, X = (w * v.x) / 100, Y = (h * v.y) / 100, n = 32, o = [0, 0, 0, 0]; for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k += 4) { let r = 0, g = 0, b = 0, a = 0; for (let i = 0; i < n; i++) { const t = 1 - (i / n) * (v.n / 200); at(X + (x - X) * t, Y + (y - Y) * t, o, 0); r += o[0]; g += o[1]; b += o[2]; a += o[3]; } d[k] = r / n; d[k + 1] = g / n; d[k + 2] = b / n; d[k + 3] = a / n; } unmul(d); return im; } },
  tilt: { name: "Tilt-shift", group: "Blur", v: { r: 12, y: 55, n: 25 }, s: [px("r", "Blur", 1, 100, .5), ["y", "Sharp band, down", 0, 100, 1, "%"], ["n", "Band height", 2, 90, 1, "%"]],
    run: (im, v) => { const b = blur(copyOf(im), v.r).data, d = im.data, w = im.width, h = im.height; for (let y = 0; y < h; y++) { const e = Math.abs((y / h) * 100 - v.y) - v.n / 2, t = Math.min(1, Math.max(0, e / Math.max(8, v.n))); if (t) for (let k = y * w * 4, z = k + w * 4; k < z; k++) d[k] = lerp(d[k], b[k], t); } return im; } },
  sharpen: { name: "Sharpen", group: "Sharpen and clean", v: { k: 80, r: 1.5, t: 2 }, s: [["k", "Amount", 0, 400, 1, "%"], px("r", "Radius", .3, 30, .1), ["t", "Leave smooth areas", 0, 40]],
    run: (im, v) => { const b = blur(copyOf(im), v.r).data, d = im.data; for (let i = 0; i < d.length; i++) { if ((i & 3) === 3) continue; const e = d[i] - b[i]; if (Math.abs(e) >= v.t) d[i] = d[i] + (e * v.k) / 100; } return im; } },
  clarity: { name: "Clarity", group: "Sharpen and clean", v: { k: 40 }, s: [["k", "Amount", -100, 100, 1, "%"]], run: (im, v) => { const r = Math.max(im.width, im.height) / 60, b = blur(copyOf(im), r).data, d = im.data; for (let i = 0; i < d.length; i += 4) { const y = lum(d[i], d[i + 1], d[i + 2]), e = ((y - lum(b[i], b[i + 1], b[i + 2])) * v.k) / 100 * (1 - Math.abs(y / 127.5 - 1) ** 2); d[i] += e; d[i + 1] += e; d[i + 2] += e; } return im; } },
  denoise: { name: "Reduce noise", group: "Sharpen and clean", v: { k: 35, r: 3 }, s: [["k", "Strength", 1, 100], ["r", "Reach", 1, 6, 1, "px"]],
    run: (im, v) => { const s = copyOf(im).data, { data: d, width: w, height: h } = im, r = v.r, T = v.k * 1.6, W = lut((i) => 255 * Math.exp(-(i * i) / (T * T / 4 + 1))); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = (y * w + x) * 4; let R = 0, G = 0, B = 0, n = 0; for (let j = Math.max(0, y - r); j <= Math.min(h - 1, y + r); j++) for (let i = Math.max(0, x - r); i <= Math.min(w - 1, x + r); i++) { const q = (j * w + i) * 4, e = W[Math.min(255, (Math.abs(s[q] - s[k]) + Math.abs(s[q + 1] - s[k + 1]) + Math.abs(s[q + 2] - s[k + 2])) / 2 | 0)]; R += s[q] * e; G += s[q + 1] * e; B += s[q + 2] * e; n += e; } if (n) { d[k] = R / n; d[k + 1] = G / n; d[k + 2] = B / n; } } return im; } },
  median: { name: "Dust and scratches", group: "Sharpen and clean", v: { r: 2 }, s: [["r", "Radius", 1, 5, 1, "px"]],
    run: (im, v) => { const s = copyOf(im).data, { data: d, width: w, height: h } = im, r = v.r, H = new Uint16Array(256), half = ((2 * r + 1) ** 2) >> 1; for (let c = 0; c < 3; c++) for (let y = 0; y < h; y++) { H.fill(0); const add = (x, n) => { x = Math.min(w - 1, Math.max(0, x)); for (let j = -r; j <= r; j++) H[s[(Math.min(h - 1, Math.max(0, y + j)) * w + x) * 4 + c]] += n; }; for (let x = -r; x <= r; x++) add(x, 1); for (let x = 0; x < w; x++) { let n = 0, i = 0; while ((n += H[i]) <= half) i++; d[(y * w + x) * 4 + c] = i; add(x - r, -1); add(x + r + 1, 1); } } return im; } },
  pixelate: { name: "Pixelate", group: "Style", v: { n: 16 }, s: [px("n", "Block size", 2, 200, 1)],
    run: (im, v) => { const { data: d, width: w, height: h } = im, n = Math.max(1, Math.round(v.n)); premul(d); for (let Y = 0; Y < h; Y += n) for (let X = 0; X < w; X += n) { const s = [0, 0, 0, 0]; let c = 0; for (let y = Y; y < Math.min(h, Y + n); y++) for (let x = X; x < Math.min(w, X + n); x++) { const k = (y * w + x) * 4; for (let i = 0; i < 4; i++) s[i] += d[k + i]; c++; } for (let y = Y; y < Math.min(h, Y + n); y++) for (let x = X; x < Math.min(w, X + n); x++) { const k = (y * w + x) * 4; for (let i = 0; i < 4; i++) d[k + i] = s[i] / c; } } unmul(d); return im; } },
  halftone: { name: "Halftone dots", group: "Style", v: { n: 10, a: 30, col: true }, s: [px("n", "Dot size", 3, 80, .5), ["a", "Angle", 0, 90, 1, "°"]], checks: [["col", "Keep the colours"]],
    run: (im, v) => { const b = blur(copyOf(im), v.n / 3).data, { data: d, width: w, height: h } = im, c = Math.cos((v.a * Math.PI) / 180), s = Math.sin((v.a * Math.PI) / 180); for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k += 4) { const u = (x * c + y * s) / v.n, t = (y * c - x * s) / v.n, q = Math.hypot(u - Math.round(u), t - Math.round(t)), l = lum(b[k], b[k + 1], b[k + 2]) / 255, r = Math.sqrt(1 - l) * .72, m = Math.min(1, Math.max(0, (q - r) * v.n + .5)); for (let i = 0; i < 3; i++) d[k + i] = lerp(v.col ? b[k + i] * .75 : 20, 250, m); } return im; } },
  grain: { name: "Film grain", group: "Style", v: { k: 25, n: 1, mono: true }, s: [["k", "Amount", 1, 100], px("n", "Grain size", 1, 8, .5)], checks: [["mono", "One colour"]],
    run: (im, v) => { const { data: d, width: w, height: h } = im, z = Math.max(1, v.n); for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k += 4) { const X = (x / z) | 0, Y = (y / z) | 0, g = (i) => (noiseAt(X + i * 7919, Y) + noiseAt(X, Y + 5000 + i * 101) - 1) * v.k * 1.3, a = g(0); d[k] += a; d[k + 1] += v.mono ? a : g(1); d[k + 2] += v.mono ? a : g(2); } return im; } },
  vignette: { name: "Vignette", group: "Style", v: { k: 55, n: 50 }, s: [["k", "Darkness", -100, 100], ["n", "Size", 0, 100]],
    run: (im, v) => { const { data: d, width: w, height: h } = im, a = .25 + v.n / 130; for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k += 4) { const r = Math.hypot(x / w - .5, y / h - .5) * 1.414, t = Math.min(1, Math.max(0, (r - a) / (1.05 - a + .15))), e = t * t * (3 - 2 * t) * v.k / 100; for (let i = 0; i < 3; i++) d[k + i] = e >= 0 ? d[k + i] * (1 - e) : d[k + i] - (255 - d[k + i]) * e; } return im; } },
  glow: { name: "Soft glow", group: "Style", v: { r: 18, k: 50, t: 110 }, s: [px("r", "Spread", 1, 150, .5), ["k", "Strength", 0, 150, 1, "%"], ["t", "From brightness", 0, 250]],
    run: (im, v) => { const b = copyOf(im), q = b.data, d = im.data; for (let i = 0; i < q.length; i += 4) { const e = Math.max(0, lum(q[i], q[i + 1], q[i + 2]) - v.t) / (255 - v.t); q[i] *= e; q[i + 1] *= e; q[i + 2] *= e; } blur(b, v.r); for (let i = 0; i < d.length; i++) if ((i & 3) !== 3) d[i] = 255 - ((255 - d[i]) * (255 - Math.min(255, (q[i] * v.k) / 50))) / 255; return im; } },
  split: { name: "Colour split", group: "Style", v: { n: 8, a: 0 }, s: [px("n", "Distance", 0, 100, .5), ["a", "Angle", -180, 180, 1, "°"]],
    run: (im, v) => { const s = copyOf(im), at = sampler(s), { data: d, width: w, height: h } = im, X = Math.cos((v.a * Math.PI) / 180) * v.n, Y = Math.sin((v.a * Math.PI) / 180) * v.n, o = [0, 0, 0, 0]; for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k += 4) { at(x - X, y - Y, o, 0); d[k] = o[0]; const A = o[3]; at(x + X, y + Y, o, 0); d[k + 2] = o[2]; d[k + 3] = Math.max(d[k + 3], A, o[3]); } return im; } },
  glitch: { name: "Glitch", group: "Style", v: { n: 30, c: 12, seed: 1 }, s: [px("n", "Shift", 0, 200, 1), ["c", "Bands", 2, 60], ["seed", "Variation", 1, 50]],
    run: (im, v) => { const s = copyOf(im).data, { data: d, width: w, height: h } = im; let y = 0, j = 0; while (y < h) { const n = Math.max(1, Math.round((h / v.c) * (.2 + 1.6 * noiseAt(j, v.seed)))), on = noiseAt(j, v.seed + 77) > .45, dx = on ? Math.round((noiseAt(j, v.seed + 9) - .5) * 2 * v.n) : 0, c = on ? Math.round(v.n / 5) : 0; for (let e = Math.min(h, y + n); y < e; y++) for (let x = 0; x < w; x++) { const k = (y * w + x) * 4, a = (y * w + ((x + dx + w * 9) % w)) * 4, b = (y * w + ((x + dx + c + w * 9) % w)) * 4; d[k] = s[b]; d[k + 1] = s[a + 1]; d[k + 2] = s[a + 2]; d[k + 3] = s[a + 3]; } j++; } return im; } },
  scan: { name: "Old TV lines", group: "Style", v: { n: 4, k: 35 }, s: [px("n", "Spacing", 2, 40, 1), ["k", "Darkness", 0, 100, 1, "%"]], run: (im, v) => { const { data: d, width: w, height: h } = im; for (let y = 0; y < h; y++) { const m = 1 - (v.k / 100) * (.5 + .5 * Math.cos((y / Math.max(2, v.n)) * 2 * Math.PI)); for (let k = y * w * 4, z = k + w * 4; k < z; k += 4) { d[k] *= m; d[k + 1] *= m; d[k + 2] *= m; } } return im; } },
  oil: { name: "Oil paint", group: "Style", v: { r: 4 }, s: [["r", "Brush size", 1, 8, 1, "px"]],
    run: (im, v) => { const s = copyOf(im).data, { data: d, width: w, height: h } = im, r = v.r, N = 20, n = new Int32Array(N), R = new Int32Array(N), G = new Int32Array(N), B = new Int32Array(N); for (let y = 0; y < h; y++) { n.fill(0); R.fill(0); G.fill(0); B.fill(0); const add = (x, e) => { x = Math.min(w - 1, Math.max(0, x)); for (let j = -r; j <= r; j++) { const k = (Math.min(h - 1, Math.max(0, y + j)) * w + x) * 4, q = (lum(s[k], s[k + 1], s[k + 2]) * N) >> 8; n[q] += e; R[q] += e * s[k]; G[q] += e * s[k + 1]; B[q] += e * s[k + 2]; } }; for (let x = -r; x <= r; x++) add(x, 1); for (let x = 0; x < w; x++) { let m = 0; for (let i = 1; i < N; i++) if (n[i] > n[m]) m = i; const k = (y * w + x) * 4; d[k] = R[m] / n[m]; d[k + 1] = G[m] / n[m]; d[k + 2] = B[m] / n[m]; add(x - r, -1); add(x + r + 1, 1); } } return im; } },
  edges: { name: "Pencil sketch", group: "Style", v: { k: 60, col: false }, s: [["k", "Strength", 5, 200, 1, "%"]], checks: [["col", "Keep the colours"]],
    run: (im, v) => { const { data: d, width: w, height: h } = im, g = new Float32Array(w * h); for (let i = 0; i < g.length; i++) g[i] = lum(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]); const p = (x, y) => g[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))]; for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k += 4) { const a = p(x - 1, y - 1), b = p(x + 1, y - 1), c = p(x - 1, y + 1), e = p(x + 1, y + 1), X = b + e + 2 * p(x + 1, y) - a - c - 2 * p(x - 1, y), Y = c + e + 2 * p(x, y + 1) - a - b - 2 * p(x, y - 1), t = Math.max(0, 1 - (Math.hypot(X, Y) / 255) * (v.k / 60)); for (let i = 0; i < 3; i++) d[k + i] = (v.col ? 128 + d[k + i] / 2 : 255) * t; } return im; } },
  emboss: { name: "Emboss", group: "Style", v: { a: 135, k: 100 }, s: [["a", "Light from", -180, 180, 1, "°"], ["k", "Depth", 10, 400, 1, "%"]],
    run: (im, v) => { const s = copyOf(im).data, { data: d, width: w, height: h } = im, X = Math.round(Math.cos((v.a * Math.PI) / 180) * 1.4), Y = Math.round(-Math.sin((v.a * Math.PI) / 180) * 1.4), L = (x, y) => { const k = (Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) * 4; return lum(s[k], s[k + 1], s[k + 2]); }; for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k += 4) d[k] = d[k + 1] = d[k + 2] = 128 + ((L(x - X, y - Y) - L(x + X, y + Y)) * v.k) / 100; return im; } },
  swirl: { name: "Swirl", group: "Bend", v: { a: 180, n: 80 }, s: [["a", "Twist", -720, 720, 1, "°"], ["n", "Size", 5, 150, 1, "%"]],
    run: (im, v) => { const X = im.width / 2, Y = im.height / 2, R = (Math.min(X, Y) * v.n) / 100, A = (v.a * Math.PI) / 180; return remap(im, (x, y, p) => { const dx = x - X, dy = y - Y, r = Math.hypot(dx, dy); if (r >= R) { p[0] = x; p[1] = y; return; } const t = A * (1 - r / R) ** 2, c = Math.cos(t), s = Math.sin(t); p[0] = X + dx * c - dy * s; p[1] = Y + dx * s + dy * c; }); } },
  bulge: { name: "Bulge and pinch", group: "Bend", v: { k: 50, n: 90 }, s: [["k", "Pinch to bulge", -100, 100], ["n", "Size", 5, 150, 1, "%"]],
    run: (im, v) => { const X = im.width / 2, Y = im.height / 2, R = (Math.min(X, Y) * v.n) / 100, K = v.k >= 0 ? 1 + v.k / 80 : 1 / (1 - v.k / 80); return remap(im, (x, y, p) => { const dx = x - X, dy = y - Y, r = Math.hypot(dx, dy) / R; if (r >= 1 || !r) { p[0] = x; p[1] = y; return; } const t = r ** (K - 1); p[0] = X + dx * t; p[1] = Y + dy * t; }); } },
  ripple: { name: "Waves", group: "Bend", v: { n: 12, l: 90 }, s: [px("n", "Height", 0, 150, .5), px("l", "Length", 8, 600, 1)], run: (im, v) => remap(im, (x, y, p) => { p[0] = x + Math.sin((y / v.l) * 2 * Math.PI) * v.n; p[1] = y + Math.sin((x / v.l) * 2 * Math.PI) * v.n; }) },
};
/** The filter's values for a copy that is `k` times the size. */
export const scaled = (id, v, k) => { const o = { ...v }; for (const s of FILTERS[id].s) if (s[6]) o[s[0]] = v[s[0]] * k; return o; };

// ---------------------------------------------------------------- picking by colour
/** 0 to 255 for each pixel: how much it belongs with the one at x, y. */
export function flood(im, x, y, tol, near) {
  const { data: d, width: w, height: h } = im, out = new Uint8Array(w * h), k0 = (y * w + x) * 4, [r, g, b, a] = d.subarray(k0, k0 + 4), T = tol * 1.0;
  const like = (i) => { const k = i * 4; if (a < 8) return d[k + 3] < 8 + T; return Math.max(Math.abs(d[k] - r), Math.abs(d[k + 1] - g), Math.abs(d[k + 2] - b), Math.abs(d[k + 3] - a)) <= T; };
  if (!near) { for (let i = 0; i < out.length; i++) if (like(i)) out[i] = 255; return out; }
  const st = [x, y];
  while (st.length) {
    const Y = st.pop(); let X = st.pop(), i = Y * w + X;
    if (out[i] || !like(i)) continue;
    while (X > 0 && !out[i - 1] && like(i - 1)) { X--; i--; }
    let up = false, dn = false;
    for (; X < w && !out[i] && like(i); X++, i++) {
      out[i] = 255;
      if (Y > 0) { const q = !out[i - w] && like(i - w); if (q && !up) st.push(X, Y - 1); up = q; }
      if (Y < h - 1) { const q = !out[i + w] && like(i + w); if (q && !dn) st.push(X, Y + 1); dn = q; }
    }
  }
  return out;
}
/** Everything connected to the picture's edges in roughly the edge's colour, for lifting things off a plain background. */
export function backdropOf(im, tol) {
  const { data: d, width: w, height: h } = im, out = new Uint8Array(w * h), q = [], T = tol * tol * 3;
  const go = (i, r, g, b) => { if (out[i]) return; const k = i * 4, e = (d[k] - r) ** 2 + (d[k + 1] - g) ** 2 + (d[k + 2] - b) ** 2; if (d[k + 3] < 8 || e <= T) { out[i] = 255; q.push(i, r, g, b); } };
  const seen = []; const push = (i) => seen.push([d[i * 4], d[i * 4 + 1], d[i * 4 + 2]]);
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); } for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  const med = [0, 1, 2].map((c) => seen.map((s) => s[c]).sort((a, b) => a - b)[seen.length >> 1]);
  for (let x = 0; x < w; x++) { go(x, ...med); go((h - 1) * w + x, ...med); } for (let y = 0; y < h; y++) { go(y * w, ...med); go(y * w + w - 1, ...med); }
  while (q.length) {                                                 // the reference colour drifts slowly, which follows soft gradients
    const b = q.pop(), g = q.pop(), r = q.pop(), i = q.pop(), x = i % w, k = i * 4, R = r * .94 + d[k] * .06, G = g * .94 + d[k + 1] * .06, B = b * .94 + d[k + 2] * .06;
    if (x) go(i - 1, R, G, B); if (x < w - 1) go(i + 1, R, G, B); if (i >= w) go(i - w, R, G, B); if (i < w * (h - 1)) go(i + w, R, G, B);
  }
  return out;
}

// ---------------------------------------------------------------- filling from the surroundings
/** Fills where mask is set with patches found in the rest of the picture (PatchMatch, coarse to fine). Changes im. */
export function fillIn(im, mask) {
  const lv = [{ d: Float32Array.from(im.data), m: Uint8Array.from(mask, (v) => (v > 12 ? 1 : 0)), w: im.width, h: im.height }], R = 3;
  for (let i = 0; i < lv[0].m.length; i++) if (im.data[i * 4 + 3] < 128) lv[0].m[i] |= 2;     // see-through pixels are no source
  while (Math.min(lv.at(-1).w, lv.at(-1).h) > 28 && lv.length < 8) {
    const a = lv.at(-1), w = a.w >> 1, h = a.h >> 1, d = new Float32Array(w * h * 4), m = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = y * w + x; let n = 0, f = 0;
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const q = (y * 2 + j) * a.w + x * 2 + i; f |= a.m[q]; if (!a.m[q]) { n++; for (let c = 0; c < 3; c++) d[o * 4 + c] += a.d[q * 4 + c]; } }
      if (n) for (let c = 0; c < 3; c++) d[o * 4 + c] /= n;
      m[o] = n ? f && n < 4 ? f : 0 : f;
    }
    lv.push({ d, m, w, h });
  }
  let nn = null, prev = null, seed = 7; const rnd = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * n); };
  for (let L = lv.length - 1; L >= 0; L--) {
    const { d, m, w, h } = lv[L], good = [], src = new Uint8Array(w * h), hole = [];
    // a patch can be copied from anywhere it lies fully outside the hole
    const bad = new Int32Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) bad[(y + 1) * (w + 1) + x + 1] = (m[y * w + x] ? 1 : 0) + bad[y * (w + 1) + x + 1] + bad[(y + 1) * (w + 1) + x] - bad[y * (w + 1) + x];
    const sum = (x0, y0, x1, y1) => bad[y1 * (w + 1) + x1] - bad[y0 * (w + 1) + x1] - bad[y1 * (w + 1) + x0] + bad[y0 * (w + 1) + x0];
    for (let y = R; y < h - R; y++) for (let x = R; x < w - R; x++) if (!sum(x - R, y - R, x + R + 1, y + R + 1)) { src[y * w + x] = 1; good.push(y * w + x); }
    if (!good.length) { if (L) { nn = null; continue; } return false; }
    for (let i = 0; i < w * h; i++) if (m[i] & 1) hole.push(i);
    if (!hole.length) continue;
    const N = new Int32Array(w * h).fill(-1);
    // start from the smaller level's answer
    for (const i of hole) {
      const x = i % w, y = (i / w) | 0; let s = -1;
      if (nn) { const X = Math.min(prev.w - 1, x >> 1), Y = Math.min(prev.h - 1, y >> 1), q = nn[Y * prev.w + X]; if (q >= 0) { const sx = (q % prev.w) * 2 + (x & 1), sy = ((q / prev.w) | 0) * 2 + (y & 1); if (sx < w && sy < h && src[sy * w + sx]) s = sy * w + sx; } }
      N[i] = s >= 0 ? s : good[rnd(good.length)];
    }
    if (!nn) {                                                       // first guess: grow the edge inwards
      const done = Uint8Array.from(m, (v) => (v ? 0 : 1)); let ring = hole;
      while (ring.length) { const next = [], now = []; for (const i of ring) { const x = i % w, y = (i / w) | 0; let n = 0, r = 0, g = 0, b = 0; for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) { const X = x + k, Y = y + j; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const q = Y * w + X; if (done[q]) { n++; r += d[q * 4]; g += d[q * 4 + 1]; b += d[q * 4 + 2]; } } if (n) { d[i * 4] = r / n; d[i * 4 + 1] = g / n; d[i * 4 + 2] = b / n; now.push(i); } else next.push(i); } if (!now.length) break; for (const i of now) done[i] = 1; ring = next; }
    } else for (const i of hole) for (let c = 0; c < 3; c++) d[i * 4 + c] = d[N[i] * 4 + c];
    const cost = (i, s, best) => {
      const x = i % w, y = (i / w) | 0, sx = s % w, sy = (s / w) | 0; let e = 0;
      for (let j = -R; j <= R; j++) { const Y = y + j; if (Y < 0 || Y >= h) continue; for (let k = -R; k <= R; k++) { const X = x + k; if (X < 0 || X >= w) continue; const p = (Y * w + X) * 4, q = ((sy + j) * w + sx + k) * 4, a = d[p] - d[q], b = d[p + 1] - d[q + 1], c = d[p + 2] - d[q + 2], t = a * a + b * b + c * c; e += m[p >> 2] ? t : t * 2.2; } if (e > best) return e; }
      return e;
    };
    const C = new Float64Array(w * h), rounds = L > 2 ? 8 : L === 2 ? 5 : L === 1 ? 3 : 2;
    for (let it = 0; it < rounds; it++) {
      for (const i of hole) C[i] = cost(i, N[i], Infinity);
      for (let pass = 0; pass < (L > 1 ? 4 : 2); pass++) {
        const f = pass % 2 === 0, D = f ? -1 : 1;
        for (let z = 0; z < hole.length; z++) {
          const i = hole[f ? z : hole.length - 1 - z], x = i % w, y = (i / w) | 0;
          const t = (s) => { if (s >= 0 && s < w * h && src[s] && s !== N[i]) { const c = cost(i, s, C[i]); if (c < C[i]) { C[i] = c; N[i] = s; } } };
          if (x + D >= 0 && x + D < w && N[i + D] >= 0) t(N[i + D] - D);
          if (y + D >= 0 && y + D < h && N[i + D * w] >= 0) t(N[i + D * w] - D * w);
          for (let r = Math.max(w, h); r >= 1; r >>= 1) { const X = (N[i] % w) + rnd(2 * r + 1) - r, Y = ((N[i] / w) | 0) + rnd(2 * r + 1) - r; if (X >= 0 && Y >= 0 && X < w && Y < h) t(Y * w + X); }
        }
      }
      // every patch that covers a pixel has a say in its colour, the closest matches most
      const out = new Float32Array(hole.length * 3), sharp = L === 0 && it === rounds - 1;
      hole.forEach((i, z) => {
        const x = i % w, y = (i / w) | 0; let W = 0, r = 0, g = 0, b = 0; const q = sharp ? 1 : R;
        for (let j = -q; j <= q; j++) for (let k = -q; k <= q; k++) { const X = x + k, Y = y + j; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const p = Y * w + X; if (N[p] < 0) continue; const s = (N[p] - j * w - k) * 4, e = Math.exp(-C[p] / 18000) + 1e-6; W += e; r += d[s] * e; g += d[s + 1] * e; b += d[s + 2] * e; }
        out[z * 3] = r / W; out[z * 3 + 1] = g / W; out[z * 3 + 2] = b / W;
      });
      hole.forEach((i, z) => { d[i * 4] = out[z * 3]; d[i * 4 + 1] = out[z * 3 + 1]; d[i * 4 + 2] = out[z * 3 + 2]; });
    }
    nn = N; prev = { w, h };
  }
  const d = lv[0].d; for (let i = 0; i < mask.length; i++) if (lv[0].m[i] & 1) { im.data[i * 4] = d[i * 4]; im.data[i * 4 + 1] = d[i * 4 + 1]; im.data[i * 4 + 2] = d[i * 4 + 2]; im.data[i * 4 + 3] = 255; }
  return true;
}

// ---------------------------------------------------------------- the worker
if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  onmessage = ({ data: m }) => {
    const im = { data: new Uint8ClampedArray(m.buf), width: m.w, height: m.h };
    try {
      if (m.op === "filter") { const r = FILTERS[m.id].run(im, m.v); postMessage({ n: m.n, buf: r.data.buffer }, [r.data.buffer]); }
      else if (m.op === "adjust") { ADJUST[m.id].run(im.data, m.v); postMessage({ n: m.n, buf: m.buf }, [m.buf]); }
      else if (m.op === "fill") { const ok = fillIn(im, new Uint8Array(m.mask)); postMessage({ n: m.n, buf: im.data.buffer, ok }, [im.data.buffer]); }
      else { const r = m.op === "flood" ? flood(im, m.x, m.y, m.tol, m.near) : backdropOf(im, m.tol); postMessage({ n: m.n, buf: r.buffer }, [r.buffer]); }
    } catch (e) { postMessage({ n: m.n, error: String(e.message || e) }); }
  };
}
