// Shared pieces: talking to the engine, building elements, the export tray.
import { ICONS } from "./icons.js";
import { aimLens, move, rowMenu, settle, showLight, snap, still, thumb } from "./motion.js";

export const KEY = new URLSearchParams(location.search).get("k") || "";
export const url = (p) => `${p}?k=${encodeURIComponent(KEY)}`;
export const S = { settings: {}, images: [], av1: false, irScale: 1, tab: "convert", pages: {}, hush: [] };
export const KIND_ICON = { zip: "archive", audio: "audio-lines", video: "clapperboard", image: "image", gif: "film" };

export async function api(name, body = {}) {
  let r;
  try {
    r = await fetch(`/api/${name}`, { method: "POST", headers: { "X-Key": KEY }, body: JSON.stringify(body) });
  } catch {
    throw new Error("Patchbay's engine has stopped. Close this window and start Patchbay again");
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Something went wrong");
  return j;
}

export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (/^aria-(pressed|expanded|selected|checked)$/.test(k) && v != null) { e.setAttribute(k, String(v)); continue; }
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "title") { e.dataset.tip = v; if (tag !== "img") e.setAttribute("aria-description", v); }   // shown by the app's own tips
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "style" && typeof v === "object") for (const [a, b] of Object.entries(v)) e.style.setProperty(a, b);
    else if (k in e && !["list", "form", "type"].includes(k) && !k.startsWith("aria")) e[k] = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  e.append(...kids.flat(9).filter((k) => k != null && k !== false));
  return e;
}
export function icon(name) {
  const t = document.createElement("template");
  t.innerHTML = `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ""}</svg>`;
  return t.content.firstChild;
}
export const btn = (label, ic, onclick, cls = "", props = {}) =>
  h("button", { class: `btn ${cls}`, type: "button", onclick, ...props }, ic && icon(ic), label && h("span", { class: "l" }, label));
export const iconBtn = (title, ic, onclick, cls = "ghost", props = {}) =>
  h("button", { class: `btn icon ${cls}`, type: "button", "data-tip": title, "aria-label": title, "data-ic": ic, onclick, ...props }, icon(ic));
export const attempt = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); } };

export function toast(text, bad = false, action) {
  const box = document.querySelector(".toasts"), away = () => { if (!t.isConnected) return; const a = move(t, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(8px) scale(.97)" }], { duration: 180, fill: "forwards" }); a ? (a.onfinish = () => t.remove()) : t.remove(); };
  const t = h("div", { class: "toast" + (bad ? " err" : "") }, icon(bad ? "triangle-alert" : "check"), h("span", {}, text),
    action && h("button", { onclick: () => { action.run(); t.remove(); } }, action.label));
  if (!bad) box.querySelectorAll(".toast:not(.err)").forEach((x) => x.remove());
  box.append(t);
  while (box.children.length > 4) box.firstChild.remove();
  raise(box);
  move(t, [{ opacity: 0, transform: "translateY(14px) scale(.96)" }, { opacity: 1, transform: "none" }], { duration: 300 });
  setTimeout(away, bad ? 8000 : 5000);
}
// keeps messages above any open dialog
function raise(box) { if (box.matches(":popover-open")) box.hidePopover(); box.showPopover(); }

// ---- formatting
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export function clock(s, d = 2) {
  s = Math.max(0, s);
  const f = 10 ** d;
  s = Math.round(s * f) / f;
  const hh = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  const sec = (s % 60).toFixed(d).padStart(d ? 3 + d : 2, "0");
  return hh ? `${hh}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
export function parseClock(t) {
  const p = String(t).trim().replace(",", ".").split(":").map(Number);
  return p.some((x) => !isFinite(x)) || !p.length ? null : p.reduce((a, b) => a * 60 + b, 0);
}
export function bytes(n) {
  if (n < 1024) return `${n} B`;
  const u = ["KB", "MB", "GB"];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1000 && i < 2);
  return `${n >= 100 ? Math.round(n) : n.toFixed(n < 10 ? 2 : 1)} ${u[i]}`;
}
const CODEC = { h264: "H.264", hevc: "H.265", av1: "AV1", vp9: "VP9", vp8: "VP8", mpeg4: "MPEG-4" };
export function describe(f) {
  const a = [f.ext.toUpperCase()];
  if (f.w) a.push(`${f.w} × ${f.h}`);
  if (f.duration) a.push(clock(f.duration, 0));
  if (f.kind === "video" && CODEC[f.vcodec]) a.push(CODEC[f.vcodec]);
  if (f.kind === "audio") {
    if (f.abitrate && !f.deep && f.ext !== "wav") a.push(`${f.abitrate} kbps`);
    a.push(`${f.rate / 1000} kHz`);
  }
  a.push(bytes(f.size));
  return a.join(", ");
}

// ---- controls
export function select(value, opts, onchange, props = {}) {
  const s = h("select", { onchange: () => onchange(s.value), ...props },
    opts.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return h("option", { value: v }, l); }));
  s.value = value;
  return s;
}
export const field = (label, el) => h("label", { class: "field" }, h("span", {}, label), el);
export function check(label, value, onchange, note) {
  const i = h("input", { type: "checkbox", checked: !!value, onchange: () => onchange(i.checked) });
  const w = h("label", { class: "check" }, h("span", {}, label, note && h("small", {}, note)), i);
  w.input = i;
  return w;
}
export function segmented(value, opts, onchange, label) {
  const w = h("div", { class: "seg", role: "group", "aria-label": label });
  let place;
  w.set = (v) => { [...w.querySelectorAll("button")].forEach((b) => b.setAttribute("aria-pressed", b.dataset.v === String(v))); place?.(); };
  w.append(...opts.map(([v, l]) => h("button", { type: "button", "data-v": v, onclick: () => { w.set(v); onchange(v); } }, l)));
  place = thumb(w);
  w.set(value);
  return w;
}
// A slider with a typed value beside it. Double-click the slider to reset it.
export function slider({ label, min, max, step, def, unit = "", get, set, digits, scale = 1, log = false }) {
  const d = digits ?? (step < .1 ? 2 : step < 1 ? 1 : 0);
  const to = (v) => (log ? Math.log2(v) : v), from = (v) => (log ? 2 ** v : v);
  const r = h("input", { type: "range", min: to(min), max: to(max), step: log ? .01 : step, "aria-label": label });
  const n = h("input", { type: "text", inputMode: "decimal", "aria-label": `${label}, value` });
  const w = h("div", { class: "sl" }, h("span", { class: "lab" }, label), h("span", { class: "num" }, n, unit), r);
  w.sync = () => {
    const v = get();
    r.value = to(v);
    r.style.setProperty("--f", `${((to(v) - to(min)) / (to(max) - to(min))) * 100}%`);
    if (document.activeElement !== n) n.value = (v * scale).toFixed(d);
  };
  const put = (v) => { set(clamp(v, min, max)); w.sync(); };
  r.oninput = () => { const v = from(+r.value); put(log ? (Math.abs(v - def) < .025 ? def : Math.round(v / step) * step) : v); };
  r.ondblclick = () => put(def);
  n.onchange = () => { const v = parseFloat(n.value.replace(",", ".")); put(isFinite(v) ? v / scale : get()); n.value = (get() * scale).toFixed(d); };
  n.onkeydown = (e) => { if (e.key === "Enter") n.blur(); };
  w.sync();
  return w;
}
export function panel(title, open, ...kids) {
  const dot = h("i", { class: "dot" });
  const d = h("details", { open }, h("summary", {}, title, dot, icon("chevron-down")), h("div", { class: "pin" }, kids));
  d.mark = (on) => dot.classList.toggle("on", !!on);
  return d;
}
export function modal(title, ...kids) {
  const d = h("dialog", { "aria-label": title },
    h("div", { class: "dh" }, h("h2", {}, title), iconBtn("Close", "x", () => d.close())), h("div", { class: "db" }, kids));
  d.className = "glass";
  d.addEventListener("close", () => (still() ? d.remove() : setTimeout(() => d.remove(), 240)));   // let it fade first
  d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
  document.body.append(d);
  d.showModal();
  return d;
}

// ---- the picture on an empty page: patch cables joining what goes in to what comes out
let serial = 0;
export function emptyState({ title, text, tone, left, right, buttons }) {
  const n = Math.max(left.length, right.length), G = 42, H = n * G + 26, W = 560, JW = 112, IN = 10, id = `cb${++serial}`;
  const y = (i, k) => 20 + i * G + ((n - k) * G) / 2, all = right.map((_, i) => i), order = [...all.filter((i) => i % 2), ...all.filter((i) => !(i % 2))];
  let c = "", p = "", j = "", s = "", o = "";
  // as many lines as the longer side has tags, so no tag is left without one
  for (let i = 0; i < n; i++) {
    const t = order[i % order.length], y0 = y(i % left.length, left.length), y1 = y(t, right.length), sag = 26 + 7 * ((i * 2) % 3);
    const d = `M${JW - IN} ${y0}C${JW + 120} ${y0 + sag} ${W - JW - 120} ${y1 + sag} ${W - JW + IN} ${y1}`;
    s += `<path class="shade" d="${d}"/>`;
    c += `<path class="cable" d="${d}" pathLength="1" stroke="url(#${id})" style="--i:${i}"/><path class="gloss" d="${d}" pathLength="1" style="--i:${i}"/>`;
    p += `<path class="pulse" d="${d}" pathLength="1" style="--i:${i}"/>`;
  }
  // every line starts and ends on a dot inside its tag, so the dots and lines lie over the tags
  const dot = (x, yy) => `<circle class="dot" cx="${x}" cy="${yy}" r="5"/>`;
  const jack = (x, yy, t, mid) => `<g><rect class="jack" x="${x}" y="${yy - 15}" width="${JW}" height="30" rx="10"/><text x="${mid}" y="${yy + 4.5}" text-anchor="middle">${t}</text></g>`;
  left.forEach((t, i) => { j += jack(0, y(i, left.length), t, JW / 2 - 3); o += dot(JW - IN, y(i, left.length)); });
  right.forEach((t, i) => { j += jack(W - JW, y(i, right.length), t, W - JW / 2 + 3); o += dot(W - JW + IN, y(i, right.length)); });
  const t = document.createElement("template");
  t.innerHTML = `<svg class="cords" viewBox="-2 0 ${W + 4} ${H}" aria-hidden="true"><defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${JW}" x2="${W - JW}"><stop stop-color="var(--${tone || "audio"})"/><stop offset="1" stop-color="var(--${tone ? "far" : "image"})"/></linearGradient></defs>${s}${j}${c}${p}${o}</svg>`;
  return h("div", { class: "empty" }, t.content.firstChild, h("h2", {}, title), h("p", {}, text), h("div", { class: "row wrap" }, buttons));
}

// ---- adding files
export const pick = async (kinds, title) => keep((await api("pick", { kinds, title })).files);
export const pickFolder = async () => keep((await api("pickfolder", { add: true, title: "Add everything in a folder" })).files);
function keep(files) {
  const bad = files.filter((f) => f.error);
  if (bad.length) toast(bad.length === 1 ? `${bad[0].name}: ${bad[0].error}` : `${bad.length} files couldn't be read, starting with ${bad[0].name}`, true);
  return files.filter((f) => !f.error);
}
export async function upload(list, tags = false) {
  const out = [];
  let note = null;
  const t0 = performance.now();
  for (const f of list) {
    out.push(await new Promise((ok) => {
      const x = new XMLHttpRequest();
      x.open("POST", "/upload");
      x.setRequestHeader("X-Key", KEY);
      if (tags) x.setRequestHeader("X-Tags", "1");
      x.setRequestHeader("X-Name", encodeURIComponent(f.name || "pasted.png"));
      x.upload.onprogress = (e) => {
        if (performance.now() - t0 > 700) {
          note ??= document.querySelector(".toasts").appendChild(h("div", { class: "toast" }));
          note.textContent = `Adding ${f.name}, ${Math.round((e.loaded / e.total) * 100)}%`;
        }
      };
      x.onload = () => { try { ok(JSON.parse(x.responseText)); } catch { ok({ name: f.name, error: "Couldn't be added" }); } };
      x.onerror = () => ok({ name: f.name, error: "Couldn't be added" });
      x.send(f);
    }));
  }
  note?.remove();
  return keep(out);
}
export async function droppedFiles(dt) {
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.some((e) => e.isDirectory)) return [...dt.files];
  const out = [];
  const walk = async (e) => {
    if (e.isFile) out.push(await new Promise((a, b) => e.file(a, b)));
    else {
      const r = e.createReader();
      for (;;) {
        const part = await new Promise((a, b) => r.readEntries(a, b));
        if (!part.length) break;
        for (const x of part) await walk(x);
      }
    }
  };
  for (const e of entries) await walk(e);
  return out.filter((f) => !f.name.startsWith("."));
}

/** In Patchbay's own window, dropped files are used where they are and nothing is copied. Null means copy them instead. */
const drops = new Map();
export const byPath = (dt, tags = false) => new Promise((ok) => {
  const w = S.native && globalThis.chrome?.webview;
  if (!w?.postMessageWithAdditionalObjects || !dt.files.length) return ok(null);
  const id = Math.random().toString(36).slice(2), end = (v) => { drops.delete(id); ok(v); };
  drops.set(id, { end, wait: setTimeout(end, 1200, null) });
  try { w.postMessageWithAdditionalObjects({ drop: id, tags }, dt.files); } catch { end(null); }
});
export { keep };

// ---- exports
export const jobs = new Map();
const listeners = new Set();
export const onJob = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const waiting = new Map();
export const whenDone = (job) => new Promise((ok) => {
  const j = jobs.get(job.id) || job;
  ["done", "failed", "cancelled"].includes(j.state) ? ok(j) : waiting.set(job.id, ok);
});
const preps = new Map();
export const onPrep = (id, fn) => { fn ? preps.set(id, fn) : preps.delete(id); };

function gotJob(j) {
  const old = jobs.get(j.id);
  if (old && ["done", "failed", "cancelled"].includes(old.state) && !(j.turn > old.turn)) return;   // a later turn is a second try
  jobs.set(j.id, j);
  if (["done", "failed", "cancelled"].includes(j.state)) {
    waiting.get(j.id)?.(j);
    waiting.delete(j.id);
    if (!j.preview && j.state === "failed" && !S.queue?.on) toast(`${j.title}: ${j.error}`, true);
    if (!j.preview && j.state === "done" && !busy()) {
      if (!trayOpen && !S.queue?.on) toast(`Saved ${j.name}`, false, { label: "Show in folder", run: attempt(() => api("reveal", { job: j.id, folder: true })) });
      if (S.settings.sound) chime();
    }
  }
  listeners.forEach((f) => f(j));
  if (!j.preview) drawTray(j);
}
export const busy = () => [...jobs.values()].some((j) => !j.preview && ["waiting", "running"].includes(j.state));
function chime() {
  const c = new AudioContext(), g = c.createGain();
  g.connect(c.destination); g.gain.setValueAtTime(.12, c.currentTime); g.gain.exponentialRampToValueAtTime(.001, c.currentTime + .7);
  [660, 990].forEach((f, i) => { const o = c.createOscillator(); o.frequency.value = f; o.connect(g); o.start(c.currentTime + i * .11); o.stop(c.currentTime + .7); });
  setTimeout(() => c.close(), 1000);
}
const news = new Map();
/** Hear about other things the engine reports, such as a library scan. */
export const onNews = (type, fn) => { news.set(type, [...(news.get(type) || []), fn]); };
export function listen() {
  const es = new EventSource(url("/events"));
  let lost = false;
  es.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === "job") gotJob(m.job);
    if (m.type === "drop") { const d = drops.get(m.id); if (d) { clearTimeout(d.wait); if (m.got) d.end(m.got); } }
    news.get(m.type)?.forEach((f) => f(m));
    if (m.type === "prep") preps.get(m.id)?.(m.p);
  };
  es.onerror = () => { lost = true; };
  es.onopen = async () => {                        // catch up on anything missed
    if (lost) { lost = false; (await api("state")).jobs.forEach(gotJob); }
  };
}

const rows = new Map();
let trayOpen = false, T;
export function initTray(list) {
  const el = document.querySelector(".tray");
  T = {
    el, text: h("span", { class: "tx" }), bar: h("span", { class: "bar" }, h("i")), chev: h("span", { class: "chev" }, icon("chevron-up")), list: h("div"), mark: h("span", { class: "mark" }, icon("layers")),
    cancel: btn("Stop all", null, attempt(() => api("cancel"))),
  };
  T.box = h("div", { class: "jobs" }, T.list);
  T.tools = h("div", { class: "tools" }, h("b", {}, "Exports"), T.cancel,
    btn("Clear finished", null, attempt(clearJobs)), btn("Open output folder", "folder-open", attempt(() => api("reveal"))), iconBtn("Show all the details", "maximize-2", () => S.queue.open()));
  T.sent = null;
  T.sheet = h("div", { class: "sheet", inert: true }, h("div", {}, T.tools, T.box));
  T.top = h("button", { class: "top", type: "button", "aria-expanded": "false", onclick: () => openTray(!trayOpen) }, T.mark, T.text, T.bar, T.chev);
  T.grow = iconBtn("Show all the details", "maximize-2", () => S.queue.open(), "ghost grow");
  el.append(T.sheet, T.top, T.grow);
  new ResizeObserver(() => document.body.style.setProperty("--tray-h", `${el.offsetHeight}px`)).observe(el);
  // it floats over the page, so a click elsewhere puts it away
  addEventListener("pointerdown", (e) => { if (trayOpen && !el.contains(e.target) && !e.target.closest("dialog,.toasts,.menu")) openTray(false); });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && trayOpen && !document.querySelector("dialog[open]")) openTray(false); });
  list.forEach((j) => { jobs.set(j.id, j); drawTray(j); });
  drawTop();
}
export async function clearJobs() {
  await api("clear");
  const was = snap(T.list);
  for (const [id, j] of jobs) if (!["waiting", "running"].includes(j.state)) { jobs.delete(id); rows.get(id)?.el.remove(); rows.delete(id); }
  settle(was, T.list);
  drawTop();
  S.queue?.cleared();
}
export function openTray(on) {
  trayOpen = on;
  T.sheet.inert = !on;
  T.el.classList.toggle("open", on);
  T.top.setAttribute("aria-expanded", on);
  drawTop();
}
function drawTop() {
  const all = [...jobs.values()].filter((j) => !j.preview), run = all.filter((j) => ["waiting", "running"].includes(j.state));
  T.el.classList.toggle("run", !!run.length); T.el.classList.toggle("any", !!all.length);
  T.list.classList.toggle("none", !all.length);
  T.bar.hidden = !run.length;
  T.cancel.hidden = !run.length;
  const done = all.filter((j) => j.state === "done").length, bad = all.filter((j) => j.state === "failed").length, mk = run.length ? "layers" : bad ? "triangle-alert" : done ? "check" : "layers";
  if (T.mk !== mk) { T.mk = mk; T.mark.replaceChildren(icon(mk)); T.mark.className = `mark ${mk}`; }
  if (run.length) {
    const cur = run.find((j) => j.state === "running") || run[0];
    T.text.textContent = `${cur.step ? "Saving" : "Exporting"} ${cur.title}` + (run.length > 1 ? ` and ${run.length - 1} more` : "");
    const last = all.filter((j) => j.id >= run[0].id);
    T.bar.firstChild.style.width = `${(last.reduce((a, j) => a + (["waiting", "running"].includes(j.state) ? j.progress : 1), 0) / last.length) * 100}%`;
  } else {
    T.text.textContent = all.length ? `${done} ${done === 1 ? "file" : "files"} saved` + (bad ? `, ${bad} failed` : "") : "No exports yet";
  }
  document.title = run.length ? "Exporting, Patchbay" : "Patchbay";
  if (!S.native) return;                           // the same progress on the taskbar
  const p = run.length ? parseInt(T.bar.firstChild.style.width) : null;
  if (p !== T.sent) { if (p === null) api("window", { op: "done" }).catch(() => {}); T.sent = p; api("window", { op: "progress", p: p === null ? null : p / 100 }).catch(() => {}); }
}
function drawTray(j) {
  let r = rows.get(j.id);
  if (!r) {
    r = { n: h("div", { class: "n" }), m: h("div", { class: "small dim" }), bar: h("div", { class: "bar" }, h("i")), acts: h("div", { class: "row" }) };
    r.el = h("div", { class: "jb", style: { "--k": `var(--${j.kind === "zip" ? "grab" : j.kind})` } }, r.k = h("i", { class: "k" }, icon(KIND_ICON[j.kind] || "layers")), h("div", { style: { "min-width": 0 } }, r.n, r.m, r.bar), r.acts);
    r.el.dataset.id = j.id; r.el.oncontextmenu = rowMenu(r.el);
    rows.set(j.id, r);
    const was = trayOpen && snap(T.list);
    T.list.prepend(r.el);
    if (was) settle(was, T.list);
  }
  r.n.textContent = j.name || j.title;
  r.bar.hidden = j.state !== "running";
  r.bar.firstChild.style.width = `${j.progress * 100}%`;
  r.m.className = "small " + (j.state === "failed" ? "bad" : "dim");
  const left = j.progress > .04 && j.took > 2 ? `, about ${clock((j.took / j.progress) * (1 - j.progress), 0)} left` : "";
  r.m.textContent = {
    waiting: "Waiting", running: j.step ? `${j.step}, ${Math.round(j.progress * 100)}%` : `${Math.round(j.progress * 100)}% of ${j.fmt.toUpperCase()}${left}`, failed: j.error, cancelled: "Stopped",
    done: bytes(j.size) + (j.from && j.size < j.from * .97 && !j.note ? `, ${Math.round((1 - j.size / j.from) * 100)}% smaller than the original` : "") + (j.note ? `. ${j.note}` : ""),
  }[j.state];
  if (r.state !== j.state) {
    if (r.state && j.state === "done") r.k.classList.add("ok");
    r.state = j.state; r.el.dataset.state = j.state;
    r.acts.replaceChildren(...jobActs(j, () => openTray(false)).map(([label, ic, run]) => iconBtn(label, ic, attempt(run))));
  }
  drawTop();
}
/** What can be done with an export right now: [name, icon, action]. `shut` puts the list away before another page opens. */
export function jobActs(j, shut) {
  const use = async () => { const f = await api("useresult", { job: j.id }); if (f.error) throw new Error(f.error); return f; };
  if (["waiting", "running"].includes(j.state)) return [["Stop", "x", () => api("cancel", { job: j.id })]];
  if (j.state !== "done") return [["Try again", "refresh-cw", () => api("jobagain", { job: j.id })]];
  return [
    ["Open", "external-link", () => api("reveal", { job: j.id })],
    ["Show in folder", "folder", () => api("reveal", { job: j.id, folder: true })],
    j.redo && [`Save the missing ${j.bad === 1 ? "one" : j.bad}`, "refresh-cw", () => api("jobagain", { job: j.id })],
    j.kind === "audio" && j.from > 0 && ["Compare with the original", "chart-spline", async () => { const { files: [a, b] } = await api("jobpair", { job: j.id }); shut(); go("spectrum"); await S.pages.spectrum.pair(a, b); }],
    j.kind === "audio" && j.fmt !== "aac" && ["Edit tags", "tag", async () => { const f = await use(); shut(); await S.pages.tags.use([f.id]); }],
    !["pdf", "zip"].includes(j.fmt) && ["Edit this file", "pencil", async () => { const f = await use(); editFile(f); shut(); }],
  ].filter(Boolean);
}
export function editFile(f) {
  const t = f.kind;
  go(t);
  S.pages[t].load(f);
}
export function go(tab) {
  const list = Object.keys(S.pages), from = list.indexOf(S.tab), to = list.indexOf(tab), page = S.pages[tab]?.el;
  S.pages[S.tab]?.leave?.();
  S.tab = tab;
  const root = document.documentElement;
  root.style.setProperty("--tone", `var(--${tab})`); root.style.setProperty("--hue", `var(--h-${tab})`);
  document.body.dataset.tab = tab;
  page?.style.setProperty("--dir", Math.sign(to - from));
  document.querySelectorAll(".page").forEach((p) => p.classList.toggle("on", p.dataset.tab === tab));
  let now = null;
  document.querySelectorAll(".rail button[data-tab]").forEach((b) => (b.dataset.tab === tab ? (now = b).setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  now?.scrollIntoView({ block: "nearest", inline: "nearest" });   // a short window can't show every page's button
  aimLens(now);
  showLight(tab);
  S.pages[tab]?.enter?.();
}
