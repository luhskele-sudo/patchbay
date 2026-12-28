// Keeping Patchbay current: a look when it opens, the screen that offers a new version, and the rundown after the restart.
import { S, api, attempt, btn, go, h, icon, modal, onNews, toast } from "./core.js";
import { lay, plug, trail } from "./cable.js";
import { tone } from "./launch.js";
import { still } from "./motion.js";
import { TABS, drawNav } from "./nav.js";

let found = null, box = null, getting = false, part = 0, paint = null;
onNews("update", (m) => { if (getting) { part = m.p; paint?.(); } });

// ---------------------------------------------------------------- CHANGES.md, taken apart
const num = (v) => v.split(".").map(Number), after = (a, b) => { const [x, y] = [num(a), num(b)]; for (let i = 0; i < 4; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
const plain = (t) => t.replace(/\*\*(.+?)\*\*/g, "$1").replace(/`(.+?)`/g, "$1").trim();
const big = (t) => t.charAt(0).toUpperCase() + t.slice(1);
/** Every version with its points: [{ v, items: [{ kind, where, text }] }], newest first. */
export function versions(text) {
  return text.split(/^## /m).slice(1).map((t) => {
    const lines = t.split(/\r?\n/), items = [];
    let kind = "";
    for (const l of lines.slice(1)) {
      if (l.startsWith("### ")) kind = l.slice(4).trim();
      else if (l.startsWith("- ")) { const m = l.slice(2).match(/^\*\*(.+?):\*\*\s*(.*)$/); items.push(m ? { kind, where: m[1], text: big(plain(m[2])) } : { kind, where: "", text: plain(l.slice(2)) }); }
      else if (l.trim() && items.length) items.at(-1).text += ` ${plain(l)}`;
    }
    return { v: lines[0].trim(), items };
  }).filter((x) => /^\d+(\.\d+)+$/.test(x.v) && x.items.length);
}
const HOME = { Studio: "audio", Library: "player", Artists: "player", Trackers: "grab", "Song to video": "video" };
const pageOf = (where) => { const w = where.split(/,| and /)[0].trim(); return TABS.find((t) => t[1] === w) || TABS.find((t) => t[0] === HOME[w]); };
const ICON = { Settings: "settings", Updates: "arrow-down-to-line", "Launch screen": "sparkles", Appearance: "palette" };
/** Points about the same page, one after the other, share its name. */
const together = (items) => items.reduce((o, n) => { if (n.where && o.at(-1)?.where === n.where) o.at(-1).texts.push(n.text); else o.push({ where: n.where, texts: [n.text] }); return o; }, []);
const notes = (list, show) => h("div", { class: "news" }, list.map((x, i) => h("section", {}, list.length > 1 && h("h3", {}, `Patchbay ${x.v}`),
  [...new Set(x.items.map((n) => n.kind))].map((kind) => h("div", { class: "ngrp" }, kind && h("h4", {}, kind), h("ul", {}, together(x.items.filter((n) => n.kind === kind)).map((n) => {
    const p = pageOf(n.where);
    return h("li", { style: p && { "--t": `var(--${p[0]})` } }, h("i", {}, icon(p?.[2] || ICON[n.where] || "sparkles")), h("div", {}, n.where && h("b", {}, n.where), n.texts.map((t) => h("p", {}, t))), show && p && i === 0 && btn("Open", null, () => show(p[0]), "", { "aria-label": `Open ${p[1]}` }));
  })))))));

// ---------------------------------------------------------------- looking
async function look() {
  const r = await api("update", { op: "check" });
  if (r.newest || r.ready) found = r;
  S.update = found?.old || found?.ready ? found : null;
  drawNav();
  return r;
}
/** When Patchbay opens. `clear` is kept once the launch screen and the rundown are out of the way, and says false when files were opened.
 * Once the person has begun with something, a new version is mentioned but doesn't take the window. Being offline is no reason to bother anyone. */
export function startUpdates(clear) {
  if (!S.settings.updates) return clear;
  const asked = look();
  let began = false;
  const watch = clear.then((free) => { began = !free; for (const k of ["pointerdown", "keydown"]) addEventListener(k, () => { began = true; }, { capture: true, once: true }); });
  return Promise.all([asked, watch]).then(() => {
    if (!S.update) return;
    const put = S.settings.ui?.later, waited = put?.v === found.newest && Date.now() - put.at < 864e5;      // "Not now" holds for a day
    if (waited || began || document.querySelector("dialog[open]")) toast(`Patchbay ${found.newest} is out`, false, { label: "See what's new", run: openUpdate });
    else openUpdate();
  }).catch(() => {});
}
export const lookNow = attempt(async () => {
  await look();
  if (S.update) return openUpdate();
  toast(`Patchbay ${S.version} is the newest version`);
});

// ---------------------------------------------------------------- the update screen
/** Two sockets, this version and the next. The cable between them is the progress bar. */
function wire() {
  const cv = h("canvas", { "aria-hidden": "true" }), g = cv.getContext("2d"), dark = document.documentElement.dataset.theme !== "light" ? .5 : .15, stops = ["--audio", "--video", "--image"].map(tone);
  let at = 0, raf = 0, flash = 0;
  const draw = () => {
    raf = 0;
    const goal = found?.ready ? 1 : getting ? .06 + part * .86 : 0;
    at = still() ? goal : Math.abs(goal - at) < .002 ? goal : at + (goal - at) * .12;
    const d = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight, y = H / 2;
    if (!W) return;
    if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H);
    const hole = (x) => { g.beginPath(); g.arc(x, y, 19, 0, 7); g.fillStyle = "#8b909c"; g.fill(); g.beginPath(); g.arc(x, y, 15.5, 0, 7); g.fillStyle = "#4a4e58"; g.fill(); g.beginPath(); g.arc(x, y, 10, 0, 7); g.fillStyle = "#08090b"; g.fill(); };
    hole(22); hole(W - 22);
    const wide = 11, len = 87 * wide / 22, x0 = 24, x1 = W - 22 - len * .55, end = x0 + 34 + (x1 - x0 - 34) * at, sag = 26 * Math.sin(Math.PI * Math.min(1, (end - x0) / (x1 - x0)));
    const pts = []; for (let i = 0; i <= 16; i++) { const u = i / 16; pts.push([x0 + (end - x0) * u, y + sag * Math.sin(Math.PI * u)]); }
    const line = trail(pts, 3);
    g.save(); g.beginPath(); g.rect(x0 - 2, 0, W - 22 - x0 + 4, H); g.clip();
    const beam = flash ? (performance.now() - flash) / 420 : 2;
    lay(g, line, { stops, wide, dark, heat: (x) => Math.max(0, 1 - Math.abs(x / line.at(-1)[2] - beam * 1.3) / .22) }, Infinity, x1 - x0);
    plug(g, end, y, 0, wide, stops[at > .5 ? 2 : 1], dark);
    g.restore();
    if (at !== goal || beam < 1.2) raf = requestAnimationFrame(draw); else if (goal === 1 && !flash) { flash = still() ? -1e6 : performance.now(); raf = requestAnimationFrame(draw); }
  };
  const again = () => { raf ||= requestAnimationFrame(draw); };
  new ResizeObserver(again).observe(cv);
  return { cv, again };
}
export function openUpdate() {
  if (box?.isConnected || !found) return;
  const w = wire(), said = h("p", { class: "ust", role: "status" }), acts = h("div", { class: "row" }), list = h("div", { class: "ulist" }, h("p", { class: "dim" }, "Getting the list of what's new"));
  const next = found.newest || S.version;
  const later = () => { S.settings.ui = { ...S.settings.ui, later: { v: next, at: Date.now() } }; api("settings", { ui: S.settings.ui }).catch(() => {}); box.close(); };
  let was = "";
  paint = () => {
    if (!box?.isConnected) return;
    const state = found.ready ? "ready" : getting ? "getting" : "offer";
    w.again();
    if (state === "getting") said.textContent = `Downloading, ${Math.round(part * 100)}%. You can close this and keep working.`;
    if (state === was) return;
    was = state; box.querySelector("h2").textContent = state === "ready" ? "Your update is ready" : "A new Patchbay is out";
    if (state === "offer") said.textContent = "Your settings, library, presets and trackers stay as they are.";
    if (state === "ready") said.textContent = S.native ? "It's in place. Restart to use it, or carry on and it will be there next time." : "It's in place. Close Patchbay and open it again to use it.";
    acts.replaceChildren(...(state === "offer" ? [btn("Not now", null, later, "ghost"), btn(`Update to ${next}`, "arrow-down-to-line", get, "main")]
      : state === "getting" ? [btn("Close", null, () => box.close(), "ghost")] : [btn("Later", null, () => box.close(), "ghost"), S.native && btn("Restart now", "refresh-cw", () => { box.close(); closing(true); }, "main")].filter(Boolean)));
    acts.querySelector(".main")?.focus({ preventScroll: true });
  };
  const get = attempt(async () => {
    if (getting) return;
    getting = true; part = 0; paint();
    try {
      await api("update", { op: "get" }); found.ready = true; drawNav();
      if (!box?.isConnected) toast("The update is ready", false, { label: "Restart", run: openUpdate });
    } finally { getting = false; paint(); }
  });
  box = modal("A new Patchbay is out", h("div", { class: "uto" }, h("b", { class: "old" }, S.version), w.cv, h("b", {}, next)), list, h("div", { class: "ufoot" }, said, acts));
  box.classList.add("upnew");
  paint();
  const more = () => h("button", { class: "link", type: "button", onclick: () => open(found.news, "_blank", "noopener") }, "Read it on GitHub");
  api("update", { op: "notes" }).then(({ text }) => { const v = versions(text).filter((x) => after(x.v, S.version) && !after(x.v, next)); if (!v.length) throw 0; list.replaceChildren(notes(v)); })
    .catch(() => list.replaceChildren(h("p", { class: "dim" }, "The list of what's new couldn't be loaded here. ", more())));
}

// ---------------------------------------------------------------- the rundown after an update
/** What this version brought. `from` is the version used before; empty shows only this one's own list. Kept once it's closed. */
export async function rundown(from = "", updated = false) {
  const all = versions(await (await fetch("/ui/changes.md")).text()), list = all.filter((x) => (from ? after(x.v, from) && !after(x.v, S.version) : x.v === S.version));
  if (!list.length) return;
  return new Promise((ok) => {
    const show = (tab) => { d.close(); go(tab); }, shut = btn("Close", null, () => d.close(), "main");
    const d = modal(updated ? `You're now on Patchbay ${S.version}` : `What's new in Patchbay ${S.version}`, h("div", { class: "ulist" }, notes(list, show)), h("div", { class: "ufoot" }, h("p", { class: "ust" }, updated ? "You can read this again under Settings, Updates." : ""), shut));
    d.classList.add("upnew");
    shut.focus({ preventScroll: true });
    d.addEventListener("close", ok);
  });
}
/** Told once: the version is noted as soon as the person closes the list, so a crash before that doesn't lose it. */
export async function startRundown(from) {
  if (from != null) await rundown(from, true).catch(() => {});
  if (S.settings.seen !== S.version) { S.settings.seen = S.version; api("settings", { seen: S.version }).catch(() => {}); }
}
