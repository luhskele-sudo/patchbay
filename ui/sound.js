// The Sound panel: everything that changes how the Player sounds, behind one button.
import { S, api, btn, check, clamp, field, h, icon, segmented, select, slider, toast } from "./core.js";
import { BANDS, CURVES, EFFECTS, PLAIN } from "./fx.js";
import { menu } from "./motion.js";
import { music, onMusic } from "./music.js";
import { quickEdit } from "./quickedit.js";

const MINE = ["eq", "night", "balance"];                        // choosing an effect leaves these the way they are
const EFFECT = Object.keys(PLAIN).filter((k) => k !== "on" && !MINE.includes(k));
const same = (a, b, keys) => keys.every((k) => String(a[k]) === String(b[k]));
const saved = () => S.settings.ui?.sounds || [];
function keepSaved(list) { S.settings.ui = { ...S.settings.ui, sounds: list }; api("settings", { ui: S.settings.ui }).catch((e) => toast(e.message, true)); }
const only = (o, keys) => Object.fromEntries(keys.map((k) => [k, Array.isArray(o[k]) ? [...o[k]] : o[k]]));

let page = "fx", open = null;
export function soundPanel(at) {
  if (open) return open.hidePopover();
  const syncs = [], p = open = h("div", { class: "pop glass snd", popover: "auto", "aria-label": "Sound" }), set = (o) => music.shape({ on: true, ...o });
  const sl = (label, k, min, max, step, o = {}) => { const s = slider({ label, min, max, step, def: PLAIN[k], get: () => music.sound[k], set: (v) => set({ [k]: v }), ...o }); syncs.push(s.sync); return s; };
  const pct = { scale: 100, digits: 0, unit: "%" };
  const ck = (label, get, put, note) => { const c = check(label, get(), put, note); syncs.push(() => { c.input.checked = !!get(); }); return c; };

  // ---- one tap
  const chips = h("div", { class: "fxs" });
  const drawChips = () => {
    const s = music.sound, on = s.on !== false;
    chips.replaceChildren(...EFFECTS.map(([n, ic, o]) => { const cur = on && same(s, o, EFFECT); return h("button", { type: "button", "aria-pressed": cur, onclick: () => set(only(cur ? PLAIN : o, EFFECT)) }, icon(ic), h("span", {}, n)); }),
      ...saved().map((x) => { const all = [...EFFECT, ...MINE], cur = on && same(s, { ...PLAIN, ...x.p }, all);
        const b = h("button", { type: "button", "aria-pressed": cur, title: "Right-click to remove", onclick: () => set(only(cur ? PLAIN : { ...PLAIN, ...x.p }, all)), oncontextmenu: (e) => { e.preventDefault(); menu(e.clientX, e.clientY, [{ label: `Remove ${x.name}`, icon: "trash-2", run: () => { keepSaved(saved().filter((y) => y !== x)); drawChips(); } }]); } }, icon("bookmark"), h("span", {}, x.name)); return b; }));
  };
  syncs.push(drawChips);
  const name = h("input", { type: "text", placeholder: "Name this sound", "aria-label": "Name this sound", maxLength: 40, onkeydown: (e) => { if (e.key === "Enter") keep(); else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); naming(false); } } });
  const keep = () => { const n = name.value.trim(); if (!n) return name.focus(); const { on, ...rest } = music.sound; keepSaved([...saved().filter((x) => x.name !== n), { name: n, p: rest }]); naming(false); drawChips(); };
  const nameRow = h("div", { class: "row", hidden: true }, name, btn("Save", null, () => keep(), "main sm")), naming = (on) => { nameRow.hidden = !on; saveB.hidden = on; if (on) { name.value = ""; name.focus(); } };
  const saveB = btn("Save this sound", "bookmark", () => naming(true), "ghost");

  // ---- the equaliser
  const cv = h("canvas"), bands = h("div", { class: "bands" }), curve = select("Flat", [...Object.keys(CURVES), ["", "Custom"]], (v) => { if (v) set({ eq: [...CURVES[v]] }); }, { "aria-label": "Equaliser preset" });
  const ins = BANDS.map((f, i) => {
    const put = (v) => { const eq = [...music.sound.eq]; eq[i] = Math.abs(v) < .6 ? 0 : v; set({ eq }); };
    const r = h("input", { type: "range", min: -15, max: 15, step: .5, "aria-label": `${f} hertz`, oninput: () => put(+r.value), ondblclick: () => put(0) });
    r.addEventListener("wheel", (e) => { e.preventDefault(); put(clamp(+r.value - Math.sign(e.deltaY), -15, 15)); }, { passive: false });
    bands.append(h("label", {}, r, h("span", {}, f >= 1000 ? `${f / 1000}k` : f)));
    return r;
  });
  syncs.push(() => {
    const eq = music.sound.eq;
    ins.forEach((r, i) => { r.value = eq[i]; r.title = `${eq[i] > 0 ? "+" : ""}${eq[i]} dB`; });
    curve.value = Object.entries(CURVES).find(([, v]) => v.every((x, i) => x === eq[i]))?.[0] ?? "";
    const W = cv.clientWidth, H = cv.clientHeight, dpr = devicePixelRatio || 1; if (!W) return;
    cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext("2d"), st = getComputedStyle(cv), n = 160, y = (db) => H / 2 - (clamp(db, -17, 17) / 15) * (H / 2 - 7.5), fr = Float32Array.from({ length: n }, (_, i) => 31.25 * 2 ** ((i / (n - 1)) * 10 - .5)), tot = new Float32Array(n), m = new Float32Array(n), ph = new Float32Array(n);
    const c = music.ctx || (soundPanel.c ??= new OfflineAudioContext(1, 1, 48000));
    BANDS.forEach((f, i) => { if (!eq[i]) return; new BiquadFilterNode(c, { type: "peaking", frequency: f, Q: 1.41, gain: eq[i] }).getFrequencyResponse(fr, m, ph); for (let k = 0; k < n; k++) if (isFinite(m[k])) tot[k] += 20 * Math.log10(m[k]); });
    g.scale(dpr, dpr); g.strokeStyle = st.getPropertyValue("--ctl2"); g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
    g.beginPath(); for (let i = 0; i < n; i++) g[i ? "lineTo" : "moveTo"]((i / (n - 1)) * W, y(tot[i]));
    g.strokeStyle = g.fillStyle = st.getPropertyValue("--tone"); g.lineWidth = 2; g.stroke(); g.lineTo(W, H / 2); g.lineTo(0, H / 2); g.globalAlpha = .16; g.fill();
  });

  const more = (t, ...kids) => h("details", { class: "fold2" }, h("summary", {}, t, icon("chevron-down")), h("div", {}, kids));
  const pages = {
    fx: h("div", { class: "sp" }, chips, h("div", { class: "row" }, saveB), nameRow,
      h("h3", {}, "Adjust"), sl("Speed", "speed", .5, 2, .01, { unit: "×", digits: 2, log: true }), ck("Pitch follows speed", () => music.sound.tape, (v) => set({ tape: v }), "Like slowing down a record"), sl("Reverb", "reverb", 0, 1, .01, pct), sl("Room size", "size", 0, 1, .05, pct),
      more("More effects", sl("Pitch", "pitch", -12, 12, .5, { unit: "semitones", digits: 1 }), sl("Echo", "echo", 0, 1, .01, pct), sl("Time between echoes", "gap", .05, 1.2, .01, { unit: "s", digits: 2 }), sl("Circling around you", "orbit", 0, 1, .01, pct), sl("Time per circle", "spin", 2, 30, 1, { unit: "s" }),
        sl("Muffled", "muffle", 0, 1, .01, pct), sl("Thin", "thin", 0, 1, .01, pct), sl("Warmth", "warm", 0, 1, .01, pct), sl("Tape wobble", "wobble", 0, 1, .01, pct), sl("Record crackle", "crackle", 0, 1, .01, pct), sl("Width", "width", 0, 2, .01, pct), sl("Take out vocals", "vocals", 0, 1, .01, pct))),
    eq: h("div", { class: "sp" }, field("Preset", curve), h("div", { class: "eq" }, cv, bands), sl("Left or right", "balance", -1, 1, .01, { scale: 100, digits: 0 })),
    play: h("div", { class: "sp" }, ck("Even volume", () => music.even, (v) => music.setEven(v), "Plays every song at about the same loudness"), sl("Night listening", "night", 0, 1, .01, pct), h("p", { class: "dim small" }, "Brings loud and quiet parts closer together."),
      (() => { const s = slider({ label: "Crossfade", min: 0, max: 12, step: 1, def: 0, unit: "s", get: () => music.fade, set: (v) => { music.fade = v; music.keep(); } }); syncs.push(s.sync); return s; })(),
      (() => { const b = btn("Quick edit this song", "scissors", () => { p.hidePopover(); quickEdit(music.song); }, "", { title: "Its own start, end and volume" }); syncs.push(() => { b.hidden = !music.song || !!music.song.web; }); return b; })()),
  };
  const body = h("div"), turn = (k) => { page = k; body.replaceChildren(pages[k]); sync(); place(); };
  const sw = ck("On", () => music.sound.on, (v) => music.shape({ on: v })); sw.title = "Switch off to hear the song as it is";
  const sync = () => { for (const f of syncs) f(); body.classList.toggle("dimmed", !music.sound.on); };
  const place = () => { p.style.left = `${clamp(at.right - p.offsetWidth + 40, 8, Math.max(8, innerWidth - p.offsetWidth - 8))}px`; p.style.bottom = `${innerHeight - document.querySelector(".deckbar").getBoundingClientRect().top + 10}px`; };
  p.append(h("div", { class: "row sh" }, h("h3", {}, "Sound"), h("div", { class: "spc" }), btn("Reset", "undo-2", () => music.shape({ ...PLAIN, eq: [...PLAIN.eq] }), "ghost"), sw), segmented(page, [["fx", "Effects"], ["eq", "Equaliser"], ["play", "Playback"]], turn, "Sound settings"), body);
  document.body.append(p);
  let raf; const off = onMusic((w) => { if (w === "sound") { cancelAnimationFrame(raf); raf = requestAnimationFrame(sync); } });
  p.addEventListener("toggle", (e) => { if (e.newState === "closed") { off(); open = null; setTimeout(() => p.remove(), 200); } });
  p.addEventListener("keydown", (e) => { if (e.key !== "Escape" && e.target.matches("input[type=text]")) e.stopPropagation(); });
  p.showPopover(); turn(page);
}
