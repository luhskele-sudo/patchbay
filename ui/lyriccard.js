// Lyric cards: picked lines of a song over its cover or your own picture, saved as a PNG.
import { S, api, attempt, btn, check, clamp, h, icon, modal, pick, segmented, slider, toast, upload, url } from "./core.js";
import { art, artist, title } from "./music.js";
import { rgb } from "./themes.js";

const SHAPE = { square: [1080, 1080, 72, 76, 76], story: [1080, 1920, 80, 72, 230], wide: [1920, 1080, 84, 100, 90] };   // width, height, largest text, margins at the sides and at the top and bottom
const FACE = 'UI, "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif', SMALLEST = 26, MOST = 12, SHARP = 1.5;
const START = { shape: "square", style: "boxes", color: "#ffffff", place: "bottom", dark: .25, names: true, whole: false };
const under = (o, names) => (names ? (o.shape === "wide" ? 165 : 130) : 0);                                               // room for the song and artist
const hex = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
const light = (c) => { const [r, g, b] = rgb(c).map((v) => ((v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b; };
const inkOn = (c) => (light(c) > .2 ? "#0c0d10" : "#ffffff");

// ---------------------------------------------------------------- setting the text
const ruler = document.createElement("canvas").getContext("2d");
/** Break one line of the song into rows no wider than max, as even in length as they can be. Sizes are for 100 px text. */
function wrap(text, max) {
  const wide = (t) => ruler.measureText(t).width, parts = [];
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (wide(w) <= max) { parts.push([w, " "]); continue; }
    let run = "";                                                        // a long word, or a language that doesn't put spaces between words
    for (const { segment: c } of new Intl.Segmenter().segment(w)) { if (run && wide(run + c) > max && !/^[\p{Pe}\p{Pf}\p{Po}ーぁぃぅぇぉっゃゅょァィゥェォッャュョ]/u.test(c)) { parts.push([run, ""]); run = c; } else run += c; }
    parts.push([run, " "]);
  }
  const fill = (m) => { const out = []; let cur = "", gap = ""; for (const [w, g] of parts) { if (cur && wide(cur + gap + w) > m) { out.push(cur); cur = w; } else cur += (cur && gap) + w; gap = g; } out.push(cur); return out; };
  const rows = fill(max); if (rows.length < 2) return rows;
  let lo = max / 2, hi = max;
  for (let i = 0; i < 9; i++) { const m = (lo + hi) / 2; fill(m).length > rows.length || fill(m).some((r) => wide(r) > max) ? (lo = m) : (hi = m); }
  return fill(hi);
}
/** The largest text that fits, as rows with their widths. */
function setText(lines, o) {
  const [W, H, big, mx, my] = SHAPE[o.shape], boxes = o.style === "boxes", room = (o.shape === "wide" ? W * .62 : W - mx * 2), tall = H - my * 2 - under(o, o.names), most = o.shape === "square" ? tall * .86 : o.shape === "story" ? tall * .7 : tall;
  ruler.font = `${boxes ? 700 : 760} 100px ${FACE}`;
  for (let px = big; ; px -= 2) {
    const pad = boxes ? px * .28 : 0, lh = px * (boxes ? 1.36 : 1.17), gap = px * (boxes ? .1 : 0), part = px * (boxes ? .1 : .36);
    const rows = []; let y = 0;
    lines.forEach((l, i) => wrap(l, ((room - pad * 2) / px) * 100).forEach((t, k) => { if (rows.length) y += k ? gap : i ? part : 0; rows.push({ t, y, w: (ruler.measureText(t).width * px) / 100 + pad * 2 }); y += lh; }));
    if (y <= most || px <= SMALLEST) return { px, pad, lh, rows, h: y };
  }
}

// ---------------------------------------------------------------- drawing the card
function frame(o, im) {                                                  // where the picture goes, as left, top, width, height
  const [W, H] = SHAPE[o.shape], a = W / im.width, b = H / im.height, s = (o.whole ? Math.min(a, b) : Math.max(a, b)) * o.zoom, w = im.width * s, t = im.height * s;
  return [(W - w) * o.x, (H - t) * o.y, w, t];
}
function paint(c, k, o, im, soft, set, names) {
  const [W, H, , mx, my] = SHAPE[o.shape], g = c.getContext("2d");
  c.width = Math.round(W * k); c.height = Math.round(H * k); g.scale(k, k); g.imageSmoothingQuality = "high";
  if (im) {
    if (soft) { const s = Math.max(W / soft.width, H / soft.height) * 1.12; g.fillStyle = "#111"; g.fillRect(0, 0, W, H); g.drawImage(soft, (W - soft.width * s) / 2, (H - soft.height * s) / 2, soft.width * s, soft.height * s); g.fillStyle = "rgb(0 0 0/.28)"; g.fillRect(0, 0, W, H); } else { g.fillStyle = "#111"; g.fillRect(0, 0, W, H); }
    g.drawImage(im, ...frame(o, im));
  } else { const f = g.createLinearGradient(0, 0, W, H); f.addColorStop(0, "#3b3f58"); f.addColorStop(1, "#14151b"); g.fillStyle = f; g.fillRect(0, 0, W, H); }
  const boxes = o.style === "boxes", ink = boxes ? "#ffffff" : o.color, shade = light(ink) > .2 ? "0 0 0" : "255 255 255";     // dark words need a lighter picture
  g.fillStyle = `rgb(${shade}/${o.dark})`; g.fillRect(0, 0, W, H);
  const cap = under(o, names), all = set.h + cap, top = o.place === "top" ? my : o.place === "middle" ? (H - all) / 2 : H - my - all;
  // a soft shade right behind the words, so they read on any picture
  if (!boxes || names) { const a = boxes ? top + set.h - 60 : top - 220, b = top + all + 60, f = g.createLinearGradient(0, a, 0, b), v = boxes ? .5 : .55, end = o.place === "bottom" ? v : 0; f.addColorStop(0, `rgb(${shade}/0)`); f.addColorStop(.45, `rgb(${shade}/${v * .8})`); f.addColorStop(.75, `rgb(${shade}/${v})`); f.addColorStop(1, `rgb(${shade}/${end})`); g.fillStyle = f; g.fillRect(0, a, W, (o.place === "bottom" ? H : b) - a); }
  g.textBaseline = "alphabetic"; g.font = `${boxes ? 700 : 760} ${set.px}px ${FACE}`;
  for (const r of set.rows) {
    if (boxes) { g.fillStyle = o.color; g.beginPath(); g.roundRect(mx, top + r.y, r.w, set.lh, set.px * .12); g.fill(); g.fillStyle = inkOn(o.color); } else g.fillStyle = ink;
    g.fillText(r.t, mx + set.pad, top + r.y + set.lh / 2 + set.px * .345);
  }
  if (!names) return;
  const cut = (t) => { if (g.measureText(t).width <= W - mx * 2) return t; let s = [...t]; while (s.length && g.measureText(s.join("") + "…").width > W - mx * 2) s.pop(); return s.join("").trimEnd() + "…"; };
  g.fillStyle = ink; const z = cap / 130; g.font = `700 ${36 * z}px ${FACE}`; g.fillText(cut(names[0]), mx, top + set.h + 78 * z);
  g.globalAlpha = .82; g.font = `560 ${31 * z}px ${FACE}`; g.fillText(cut(names[1]), mx, top + set.h + 122 * z); g.globalAlpha = 1;
}
/** Two lively colours out of the picture, for the words or their boxes. */
function colours(im) {
  const c = document.createElement("canvas"); c.width = c.height = 24; const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(im, 0, 0, 24, 24);
  const d = g.getImageData(0, 0, 24, 24).data, l = [];
  for (let i = 0; i < d.length; i += 4) { const p = [d[i], d[i + 1], d[i + 2]], hi = Math.max(...p), s = hi - Math.min(...p); if (s > 40) l.push([s * (.35 + hi / 255), p]); }
  l.sort((a, b) => b[0] - a[0]);
  const vivid = (p) => { const m = 235 / Math.max(...p); return hex(p.map((v) => Math.min(255, v * m))); }, far = (a, b) => { const n = (p) => { const m = Math.max(...p); return p.map((v) => v / m); }, [x, y] = [n(a), n(b)]; return Math.hypot(...x.map((v, i) => v - y[i])) > .5; };
  const a = l[0]?.[1], b = a && l.find((x) => far(x[1], a))?.[1];
  return [a, b].filter(Boolean).map(vivid);
}
const load = async (src) => { const i = new Image(); i.src = src; await i.decode(); return i; };

// ---------------------------------------------------------------- the window
/** song: a library row. lines: its lyrics. at: the line to start with. */
export function openLyricCard(song, lines, at) {
  const rows = lines.map((l) => l.text).filter(Boolean), before = lines.slice(0, Math.max(0, at) + 1).filter((l) => l.text).length, first = clamp(before - 1, 0, rows.length - 1);
  const o = { ...START, ...S.settings.ui?.stage?.card, zoom: 1, x: .5, y: .5 }, on = new Set([first]), cover = art(song, 1200), names = [title(song), song.a || song.aa ? artist(song) : ""];
  if (!SHAPE[o.shape]) o.shape = "square";
  let im = null, soft = null, own = false, set = null, last = first, turn = 0, tm, raf;
  const keep = () => { clearTimeout(tm); tm = setTimeout(() => { const { shape, style, color, place, dark, names, whole } = o; S.settings.ui = { ...S.settings.ui, stage: { ...S.settings.ui?.stage, card: { shape, style, color, place, dark, names, whole } } }; api("settings", { ui: S.settings.ui }).catch(() => {}); }, 300); };
  const c = h("canvas", { role: "img" }), stage = h("div", { class: "lcs" }, c);
  const words = () => [...on].sort((a, b) => a - b).map((i) => rows[i]);
  const draw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { const w = c.clientWidth * Math.min(2, devicePixelRatio); if (w) paint(c, w / SHAPE[o.shape][0], o, im, o.whole ? soft : null, set, o.names && names); }); };
  const again = () => { set = setText(words(), o); c.setAttribute("aria-label", `Lyric card: ${words().join(" / ")}`); draw(); };
  const change = (x) => { Object.assign(o, x); stage.dataset.shape = o.shape; again(); keep(); };

  // ---- the lines
  const list = h("div", { class: "lcl", role: "group", "aria-label": "Lines" }, rows.map((t, i) => h("button", { type: "button", "aria-pressed": on.has(i), onclick: (e) => choose(i, e.shiftKey) }, t)));
  const mark = () => { [...list.children].forEach((b, i) => b.setAttribute("aria-pressed", on.has(i))); again(); };
  const choose = (i, range) => {
    const next = new Set(on);
    if (range) for (let k = Math.min(i, last); k <= Math.max(i, last); k++) next.add(k); else next.has(i) ? next.delete(i) : next.add(i);
    if (next.size > MOST) return toast(`A card holds up to ${MOST} lines`, true);
    if (!next.size) return;                                              // a card always has at least one line
    on.clear(); next.forEach((k) => on.add(k)); last = i; mark();
  };

  // ---- the picture
  const use = async (src, mine) => {
    const my = ++turn, i = await load(src).catch(() => { throw new Error("That picture couldn't be opened"); }); if (my !== turn) return;
    const s = document.createElement("canvas"), k = 160 / Math.max(i.width, i.height); s.width = Math.max(1, Math.round(i.width * k)); s.height = Math.max(1, Math.round(i.height * k)); const g = s.getContext("2d"); g.filter = "blur(7px)"; g.drawImage(i, -8, -8, s.width + 16, s.height + 16);
    im = i; soft = s; own = mine; Object.assign(o, { zoom: 1, x: .5, y: .5 }); zoom.sync(); source(); swatches(); draw();
  };
  const mine = attempt(async (files) => { const [f] = files; if (!f) return; if (f.kind !== "image" && f.kind !== "gif") throw new Error("That isn't a picture"); await use(url(`/media/${f.id}`), true); });
  const coverB = btn("Album cover", "disc-album", attempt(() => use(cover, false)), "", { disabled: !cover }), ownB = btn("Your photo", "image", attempt(async () => mine(await pick(["image"], "Choose a picture"))));
  const source = () => { coverB.setAttribute("aria-pressed", !!im && !own); ownB.setAttribute("aria-pressed", own); };
  const move = (dx, dy) => { const [, , w, t] = frame(o, im), [W, H] = SHAPE[o.shape], go = (v, room, d) => (Math.abs(room) < 1 ? v : clamp(v + d / room, 0, 1)); o.x = go(o.x, W - w, dx); o.y = go(o.y, H - t, dy); draw(); };
  c.addEventListener("pointerdown", (e) => { if (!im || e.button) return; c.setPointerCapture(e.pointerId); let [px, py] = [e.clientX, e.clientY]; const k = SHAPE[o.shape][0] / c.clientWidth; c.onpointermove = (m) => { move((m.clientX - px) * k, (m.clientY - py) * k); [px, py] = [m.clientX, m.clientY]; }; c.onpointerup = c.onpointercancel = () => { c.onpointermove = null; }; });
  c.addEventListener("wheel", (e) => { if (!im) return; e.preventDefault(); o.zoom = clamp(o.zoom * (e.deltaY < 0 ? 1.06 : 1 / 1.06), 1, 4); zoom.sync(); draw(); }, { passive: false });
  const zoom = slider({ label: "Zoom", min: 1, max: 4, step: .01, def: 1, unit: "%", scale: 100, digits: 0, get: () => o.zoom, set: (v) => { o.zoom = v; draw(); } });
  const dark = slider({ label: "Shade", min: 0, max: .8, step: .01, def: START.dark, unit: "%", scale: 100, digits: 0, get: () => o.dark, set: (v) => { o.dark = v; draw(); keep(); } });

  // ---- how it looks
  const sws = h("div", { class: "lcc", role: "group", "aria-label": "Colour" }), any = h("input", { type: "color", title: "Any colour", "aria-label": "Any colour", oninput: () => { change({ color: any.value }); lit(); } });
  const lit = () => { sws.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.c === o.color)); any.value = o.color; };
  const swatches = () => { sws.replaceChildren(...["#ffffff", "#0c0d10", "#ffe34d", ...(im ? colours(im) : [])].map((v, i) => h("button", { type: "button", "data-c": v, title: ["White", "Black", "Yellow"][i] || "From the picture", "aria-label": ["White", "Black", "Yellow"][i] || "From the picture", style: { "--c": v }, onclick: () => { change({ color: v }); lit(); } })), any); lit(); };

  // ---- taking it with you
  const png = async () => { const out = document.createElement("canvas"); paint(out, SHARP, o, im, o.whole ? soft : null, set, o.names && names); const b = await new Promise((ok) => out.toBlob(ok, "image/png")); if (!b) throw new Error("The card couldn't be made"); return b; };
  const save = attempt(async () => {
    saveB.disabled = true;
    try {
      const b = await png(), data = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); });
      const r = await api("savepicture", { name: `${[names[1], names[0]].filter(Boolean).join(" - ")} lyrics`, data });
      toast(`Saved ${r.name}`, false, { label: "Open folder", run: attempt(() => api("reveal")) });
    } finally { saveB.disabled = false; }
  });
  const copy = attempt(async () => { try { await navigator.clipboard.write([new ClipboardItem({ "image/png": png() })]); } catch { throw new Error("The card couldn't be copied. Save it instead"); } toast("Copied. Paste it anywhere with Ctrl+V"); });
  const saveB = btn("Save picture", "save", save, "main");

  const d = modal("Lyric card", h("div", { class: "lcg" },
    h("div", { class: "lcw" }, h("p", { class: "dim small" }, "Click the lines you want. Click one again to take it off."), list),
    stage,
    h("div", { class: "lco" },
      h("div", { class: "lcb" }, coverB, ownB),
      segmented(o.shape, [["square", "Square"], ["story", "Story"], ["wide", "Wide"]], (v) => change({ shape: v, x: .5, y: .5 }), "Shape"),
      segmented(o.whole ? "whole" : "fill", [["fill", "Fill the card"], ["whole", "Whole picture"]], (v) => change({ whole: v === "whole", x: .5, y: .5 }), "Picture"),
      segmented(o.style, [["boxes", "In boxes"], ["plain", "Just words"]], (v) => change({ style: v }), "Lyrics"),
      segmented(o.place, [["top", "Top"], ["middle", "Middle"], ["bottom", "Bottom"]], (v) => change({ place: v }), "Where the lyrics go"),
      sws, dark, zoom, check("Song and artist", o.names, (v) => change({ names: v })),
      h("div", { class: "lcb end" }, btn("Copy", "copy", copy), saveB))));
  d.classList.add("lcard");
  // a picture dropped or pasted here becomes the background
  const take = attempt(async (l) => mine(await upload(l.slice(0, 1))));
  d.addEventListener("paste", (e) => { const f = [...(e.clipboardData?.files || [])]; e.stopPropagation(); if (f.length) { e.preventDefault(); take(f); } });
  d.addEventListener("drop", (e) => { const f = [...e.dataTransfer.files]; e.stopPropagation(); if (f.length) { e.preventDefault(); take(f); } });
  const ro = new ResizeObserver(draw); ro.observe(c); d.addEventListener("close", () => { ro.disconnect(); turn++; });
  stage.dataset.shape = o.shape; source(); swatches(); again();
  // the letters may still be loading the first time
  Promise.all([700, 760, 560].map((w) => document.fonts.load(`${w} 40px UI`, rows.join("") + names.join("")))).then(again, () => {});
  const b = list.children[first]; list.scrollTop = b.offsetTop - list.clientHeight / 2 + b.offsetHeight / 2; b.focus({ preventScroll: true });
  if (cover) attempt(() => use(cover, false))();
}
