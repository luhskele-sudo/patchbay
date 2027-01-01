// Two parts of the Appearance panel: the playback buttons and the look of the lyrics.
import { S, attempt, btn, check, h, icon, iconBtn, pick, segmented, slider, toast, url } from "./core.js";
import { lyricLook, setLyricLook } from "./listen.js";
import { FALLS, FILLS, FONTS, Falling, LYRICS, STYLES, dressLyrics, hush, singTo, words } from "./lyrfx.js";
import { still } from "./motion.js";
import { KNOBS, PLAYS, SETS, SKIPS, buttons, dressButtons, playFace, progress, shrink, skipFace, stab } from "./skins.js";
import { keep, look } from "./themes.js";

const part = (t, ...k) => h("section", { class: "ls" }, t && h("h3", {}, t), ...k);
const COLS = [["text", "Text"], ["theme", "Theme"], ["art", "Artwork"], ["own", "Your own"]];
/** Where the colour comes from, with a picker for one's own. */
function colours(get, set) {
  const c = h("input", { type: "color", value: get().own, "aria-label": "Your colour", oninput: () => { set({ own: c.value, col: "own" }); seg.set("own"); row.hidden = false; } }), row = h("div", { class: "row" }, c, h("span", { class: "dim small" }, "Your colour"));
  const seg = segmented(get().col, COLS, (v) => { set({ col: v }); row.hidden = v !== "own"; }, "Colour");
  row.hidden = get().col !== "own";
  return { el: [seg, row], sync() { seg.set(get().col); c.value = get().own; row.hidden = get().col !== "own"; } };
}
const press = (box, on) => box.querySelectorAll("[data-id]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.id === on));

// ---- playback buttons
export function buttonsPage() {
  let going = true, at = .35;
  const pp = h("button", { type: "button", class: "pp", "aria-label": "Try it", onclick: () => { going = !going; draw(); } }), pv = h("span", { class: "sk", onclick: () => stab(-1, seen) }), nx = h("span", { class: "sk", onclick: () => stab(1, seen) });
  const line = h("input", { type: "range", class: "ln", min: 0, max: 100, value: 35, "aria-label": "Try the line", oninput: () => { at = line.value / 100; draw(); } });
  const seen = h("div", { class: "trybar" }, h("div", { class: "trs" }, pv, pp, nx), line);
  const draw = () => { playFace(pp, going); skipFace(pv, -1); skipFace(nx, 1); progress(pp, at); line.style.setProperty("--f", `${at * 100}%`); };
  const set = (x) => { keep({ btns: { ...buttons(), ...x } }); dressButtons(); S.pages.player.refit(); draw(); const o = buttons(); press(plays, o.play); press(skips, o.skip); press(knobs, o.knob); sets.querySelectorAll("[data-n]").forEach((b, i) => b.setAttribute("aria-pressed", isSet(SETS[i][2]))); };
  const isSet = (s) => { const o = buttons(); return Object.keys(s).every((k) => o[k] === s[k]); };
  const own = (k) => attempt(async () => {
    const [f] = await pick(["image"], "Choose a picture"); if (!f) return;
    const src = await shrink(url(`/media/${f.id}`)).catch(() => { throw new Error("That picture couldn't be opened"); });
    keep({ btnPics: { ...look("btnPics", {}), [k]: src } }); set({ [k]: "own" }); redo();
  });
  const tile = (kind, id, o) => {
    const face = h("i", { class: `pic ${kind === "play" ? "pp" : "sks"}` }), mine = id === "own", has = look("btnPics", {})[kind];
    if (mine && !has) face.append(icon("image")); else if (kind === "play") playFace(face, false, { play: id, fin: "flat" }); else { const a = h("span", { class: "sk" }), b = h("span", { class: "sk" }); skipFace(a, -1, { skip: id, fin: "flat" }); skipFace(b, 1, { skip: id, fin: "flat" }); face.append(a, b); }
    const t = h("button", { type: "button", class: "bt", "data-id": id, title: o.note, "aria-pressed": buttons()[kind] === id, onclick: () => (mine && !has ? own(kind)() : (set({ [kind]: id }), kind === "skip" && (stab(-1, seen), stab(1, seen)))) }, face, h("span", {}, o.name));
    return mine && has ? h("div", { class: "swm" }, t, iconBtn("Choose another picture", "pencil", own(kind))) : t;
  };
  const plays = h("div", { class: "bts" }), skips = h("div", { class: "bts" }), knobs = h("div", { class: "bts kn" }, Object.entries(KNOBS).map(([k, [n, c]]) => h("button", { type: "button", class: "bt", "data-id": k, "aria-pressed": buttons().knob === k, onclick: () => set({ knob: k }) }, h("i", { class: "pic" }, h("i", { class: "kb1", style: c ? { "clip-path": c, width: k === "sword" ? "40px" : "" } : { "border-radius": "50%", width: "13px", height: "13px" } })), h("span", {}, n))));
  const redo = () => { plays.replaceChildren(...Object.entries(PLAYS).map(([k, o]) => tile("play", k, o))); skips.replaceChildren(...Object.entries(SKIPS).map(([k, o]) => tile("skip", k, o))); };
  const sets = h("div", { class: "bsets" }, SETS.map(([n, by, o]) => {
    const p = h("i", { class: "pp" }), a = h("i", { class: "sk" }), b = h("i", { class: "sk" }); playFace(p, false, { ...o, fin: "flat" }); skipFace(a, -1, { ...o, fin: "flat" }); skipFace(b, 1, { ...o, fin: "flat" });
    return h("button", { type: "button", class: "bset", "data-n": n, "data-c": o.col, "aria-pressed": isSet(o), style: { "--own1": o.own || "" }, onclick: () => { set(o); col.sync(); fin.set(buttons().fin); } }, h("span", { class: "row" }, a, p, b), h("b", {}, n), h("small", {}, by ? `After ${by}` : "\u00a0"));
  }));
  const col = colours(buttons, set), fin = segmented(buttons().fin, [["flat", "Flat"], ["chrome", "Chrome"], ["glow", "Glow"]], (v) => set({ fin: v }), "Finish");
  redo(); draw();
  return [seen, part("Sets", h("p", { class: "dim small" }, "Drawings made for Patchbay, with ideas from artists and their albums. Mix them however you like below."), sets), part("Play button", plays), part("Skip buttons", skips), part("Knob on the line", knobs),
    part("Colour", ...col.el), part("Finish", fin, slider({ label: "Size", min: .8, max: 1.2, step: .05, def: 1, scale: 100, digits: 0, unit: "%", get: () => buttons().size, set: (v) => set({ size: v }) }), check("Move while music plays", buttons().move, (v) => set({ move: v }), "Turning, swinging and beating along")),
    h("div", { class: "row" }, btn("Put it back", "undo-2", () => { const was = look("btns", {}); set({ ...SETS[0][2], size: 1, move: true }); S.openLooks("again"); toast("Back to the classic buttons", false, { label: "Undo", run: () => { set(was); S.openLooks("again"); } }); }, "ghost"))];
}

// ---- lyrics
const SAMPLE = ["City lights are calling", "Turn it up (turn it up)", "Let the whole night play"];
export function wordsPage() {
  const lines = h("div", { class: "lines" }), box = h("div", { class: "lyr timed" }, lines), seen = h("div", { class: "tryly", "aria-hidden": "true" }, box), falls = new Falling(seen);
  let l = [], built = "";
  const build = () => { const o = lyricLook(); dressLyrics(box, o); falls.clear(); if (built === `${o.fill}${o.back}`) return; built = `${o.fill}${o.back}`; l = SAMPLE.map((text, i) => ({ text, t: i * 2.6 })); lines.replaceChildren(...l.map((x, i) => { const w = words(x, (i + 1) * 2.6, o); return (x.el = h("p", {}, w)); })); };
  const t0 = performance.now(); let was = -1;
  const step = () => {
    if (!seen.isConnected && was !== -1) return;
    const t = still() ? 1.4 : ((performance.now() - t0) / 1000) % 7.8, k = Math.min(2, Math.floor(t / 2.6)), o = lyricLook();
    if (k !== was || !l[k].el.classList.contains("on")) { was = k; l.forEach((x, i) => { x.el.classList.toggle("on", i === k); x.el.style.setProperty("--d", Math.abs(i - k)); if (i !== k) hush(x); }); }
    const w = singTo(l[k], t, o.fill === "sweep"); if (o.beat) box.style.setProperty("--beat", Math.max(0, 1 - ((t * 2) % 1) * 2.4).toFixed(2)); else box.style.removeProperty("--beat");
    if (w || !l[k].toks || o.falls === "snow") falls.feed(o.falls, w, l[k].el, { c: getComputedStyle(l[k].el).color, plain: getComputedStyle(seen).color });
    if (!still()) requestAnimationFrame(step);
  };
  const set = (x) => { setLyricLook(x); build(); if (still()) step(); styles.querySelectorAll("button").forEach((b, i) => b.setAttribute("aria-pressed", same(STYLES[i][2]))); };
  const same = (s) => { const o = lyricLook(); return Object.keys(LYRICS).every((k) => o[k] === s[k] || (k === "own" && s.col !== "own")); };
  const styles = h("div", { class: "lys" }, STYLES.map(([n, note, o]) => { const b = h("button", { type: "button", class: "ly1", "aria-pressed": same(o), onclick: () => { const { own, ...rest } = o; set(o.col === "own" ? o : rest); sync(); } }, h("b", {}, n), note && h("small", {}, note)); dressLyrics(b, o); return b; }));
  const fonts = h("div", { class: "bts fn" }, FONTS.map(([k, n]) => h("button", { type: "button", class: "bt", "data-id": k, "aria-pressed": lyricLook().font === k, onclick: () => { set({ font: k }); press(fonts, k); } }, h("i", { class: "pic", "data-font": k }, "Aa"), h("span", {}, n))));
  const seg = (k, opts, label) => { const s = segmented(lyricLook()[k], opts, (v) => set({ [k]: v }), label); s.k = k; return s; }, on = (k, label, note) => { const c = check(label, lyricLook()[k], (v) => set({ [k]: v }), note); c.k = k; return c; };
  const col = colours(lyricLook, set), fill = seg("fill", FILLS, "How words light up"), align = seg("align", [["left", "Left"], ["center", "Middle"], ["right", "Right"]], "Side"), near = seg("near", [["all", "All"], ["few", "The next few"], ["one", "Only this one"]], "Lines in sight"), caps = seg("caps", [["as", "As written"], ["up", "CAPITALS"], ["low", "lowercase"]], "Capitals");
  const tog = [on("shimmer", "Shimmer", "A flash of light as each word is sung"), on("glow", "Glow"), on("beat", "Move with the beat"), on("back", "Smaller backing vocals", "Words in brackets go on a line of their own")];
  const fall = h("div", { class: "chips" }, FALLS.map(([k, n]) => h("button", { type: "button", class: "chip1", "data-id": k, "aria-pressed": lyricLook().falls === k, onclick: () => { set({ falls: k }); press(fall, k); } }, n)));
  const sync = () => { const o = lyricLook(); for (const s of [fill, align, near, caps]) s.set(o[s.k]); for (const c of tog) c.input.checked = o[c.k]; press(fonts, o.font); press(fall, o.falls); col.sync(); };
  build(); requestAnimationFrame(step);
  return [seen, part("Styles", styles), part("Typeface", fonts), part("As they're sung", fill, h("p", { class: "dim small" }, "Most lyrics only say when a line starts, so the time of each word is a guess. Lyrics with their own word times are followed exactly."), ...tog.slice(0, 3)),
    part("Colour", ...col.el), part("Falling from the words", fall), part("Lines", near, align, caps, tog[3]),
    h("div", { class: "row" }, btn("Put it back", "undo-2", () => { const was = lyricLook(); set(LYRICS); sync(); toast("Back to the classic lyrics", false, { label: "Undo", run: () => { set(was); sync(); } }); }, "ghost"))];
}
