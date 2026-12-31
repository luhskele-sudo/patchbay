// The big window for downloads and exports: everything the small bar knows, spread out. It grows out of the bar and goes back into it.
import { KIND_ICON, S, api, attempt, btn, bytes, clearJobs, clock, h, icon, iconBtn, jobActs, jobs, onJob, onNews, openTray, segmented } from "./core.js";
import { move } from "./motion.js";

const live = (j) => j.state === "waiting" || j.state === "running";
const pct = (p) => `${Math.floor(p * 100 + 1e-6)}%`;
const say = (el, t) => { if (el.textContent !== t) el.textContent = t; };
const N = 120;                                      // samples in the speed line, two a second
let batch = new Set(), active = 0, paused = false, pace = [], last = new Map(), tick = 0, tickAt = 0;
let W = null, sel = null, auto = true, dirty = false, tm = 0;
const lists = new Map();                            // the pieces of each zip that has been looked at

// ---------------------------------------------------------------- what is going on as a whole
function sum() {
  let all = 0, done = 0, bad = 0, p = 0, got = 0, run = false;
  for (const id of batch) {
    const j = jobs.get(id); if (!j) continue;
    const n = j.all || 1, over = !live(j);
    all += n; got += j.got || 0; run ||= !over;
    p += n * (over ? 1 : j.progress);
    if (j.all) { done += j.ok; bad += j.state === "failed" ? n - j.ok : j.bad; } else { done += j.state === "done"; bad += j.state === "failed"; }
  }
  return { all, done, bad, got, run, p: all ? p / all : 0, speed: pace.length ? pace.at(-1) : 0 };
}
/** Speed is measured here, from how much has arrived since the last look. */
function sample() {
  const t = performance.now(), dt = (t - tickAt) / 1000; if (dt < .3) return;
  tickAt = t;
  let n = 0, run = false;
  for (const id of batch) { const j = jobs.get(id); if (!j) continue; run ||= live(j); n += Math.max(0, (j.got || 0) - (last.get(id) ?? j.got ?? 0)); last.set(id, j.got || 0); }
  if (!run) { clearInterval(tick); tick = 0; later(); return; }
  if (!paused) active += dt;
  sample.raw = [...(sample.raw || []), n / dt].slice(-4);                                   // the last two seconds, so it doesn't jump about
  pace.push(sample.raw.reduce((a, b) => a + b, 0) / sample.raw.length);
  if (pace.length > N) pace.shift();
  later();
}
function heard(j) {
  if (j.preview) return;
  if (live(j) && !batch.has(j.id)) {
    if (![...batch].some((id) => jobs.get(id) && live(jobs.get(id)))) { batch = new Set(); active = 0; pace = []; last = new Map(); sample.raw = []; }
    batch.add(j.id); last.set(j.id, j.got || 0);
  }
  if (live(j) && !tick) { tickAt = performance.now(); tick = setInterval(sample, 500); }
  const l = lists.get(j.id); if (l && l.turn !== j.turn) { lists.delete(j.id); if (W && sel === j.id) W.shown = null; }
  later();
}
function later() { if (!W || dirty) return; dirty = true; tm = setTimeout(() => { dirty = false; if (W) draw(); }, 110); }

export function startQueue(st) {
  paused = st.paused;
  st.jobs.forEach((j) => { if (live(j)) { jobs.set(j.id, j); heard(j); active = Math.max(active, j.took); } });
  onJob(heard);
  onNews("paused", (m) => { paused = m.on; later(); });
  onNews("piece", (m) => { const l = lists.get(m.job); if (!l) return; if (l.late) l.late.push(m); else { l.v[m.i] = m.v; l.fresh.add(m.i); later(); } });
}
S.queue = { get on() { return !!W; }, open, cleared: () => { for (const id of [...batch]) if (!jobs.has(id)) batch.delete(id); for (const id of [...lists.keys()]) if (!jobs.has(id)) lists.delete(id); if (sel && !jobs.has(sel)) { sel = null; auto = true; } later(); } };

// ---------------------------------------------------------------- the window
const inset = (d) => { const a = document.querySelector(".tray").getBoundingClientRect(), b = d.getBoundingClientRect(), n = (v) => `${Math.max(0, v)}px`; return `inset(${n(a.top - b.top)} ${n(b.right - a.right)} ${n(b.bottom - a.bottom)} ${n(a.left - b.left)} round 21px)`; };
function open() {
  if (W) return;
  openTray(false);
  const w = W = { rows: new Map(), shown: null };
  w.pause = btn("Pause", "pause", attempt(() => api("pause", { on: !paused })), "", { title: "What's already going finishes first" });
  w.stop = btn("Stop all", "x", attempt(() => api("cancel")));
  w.clear = btn("Clear finished", null, attempt(clearJobs));
  const stat = (k, label) => { w[k] = h("b", {}); return (w[`${k}B`] = h("div", { class: "jws" }, h("span", {}, label), w[k])); };
  w.head = h("h3", {}); w.bar = h("div", { class: "bar" }, h("i"));
  w.graph = graph();
  w.list = h("div", { class: "jwl", role: "listbox", "aria-label": "All downloads and exports" });
  w.side = h("section", { class: "jwd" });
  w.el = h("dialog", { class: "glass jww", "aria-label": "Downloads and exports" },
    h("div", { class: "dh" }, h("h2", {}, "Downloads and exports"), h("div", { class: "row" }, w.pause, w.stop, w.clear, btn("Open output folder", "folder-open", attempt(() => api("reveal"))), iconBtn("Back to the small bar", "minimize-2", () => shut()))),
    w.top = h("div", { class: "jwt" }, h("div", { class: "jwh" }, w.head, w.bar, h("div", { class: "jwn" }, stat("fin", "Finished"), stat("left", "Time left"), stat("got", "Downloaded"), stat("speed", "Speed"))), w.graph.el),
    w.body = h("div", { class: "jwb" }, w.list, w.side),
    w.none = h("p", { class: "jwe dim" }, "Songs you download and files you export show up here."));
  w.el.addEventListener("cancel", (e) => { e.preventDefault(); shut(); });
  w.el.addEventListener("click", (e) => { if (e.target === w.el) shut(); });
  w.el.addEventListener("close", () => { if (W === w) W = null; clearTimeout(tm); dirty = false; w.el.remove(); document.querySelector(".tray .top")?.focus({ preventScroll: true }); });
  w.list.addEventListener("keydown", (e) => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key], l = [...w.list.querySelectorAll("button")]; if (!d) return; e.preventDefault(); const b = l[l.indexOf(document.activeElement) + d]; if (b) { b.focus(); b.click(); } });
  sel = null; auto = true;
  document.body.append(w.el); w.el.showModal(); draw();
  w.list.querySelector("[aria-selected=true]")?.focus({ preventScroll: true });
  move(w.el, [{ clipPath: inset(w.el) }, { clipPath: "inset(0 round 22px)" }], { duration: 420 });
}
function shut(then) {
  const w = W; if (!w || w.going) return;
  w.going = true;
  const end = () => { w.el.close(); then?.(); }, a = move(w.el, [{ clipPath: "inset(0 round 22px)", opacity: 1 }, { clipPath: inset(w.el), opacity: 1, offset: .85 }, { clipPath: inset(w.el), opacity: 0 }], { duration: 300, fill: "forwards" });
  if (a) a.onfinish = end; else end();
}

function draw() {
  const t = sum(), all = [...jobs.values()].filter((j) => !j.preview), run = t.run;
  W.el.classList.toggle("empty0", !all.length);
  // a job is waiting while others go first; the ones asked to go first come before older ones
  const rank = (j) => (j.state === "running" ? 0 : j.state === "waiting" ? 1 : 2);
  all.sort((a, b) => rank(a) - rank(b) || (rank(a) === 2 ? b.id - a.id : (rank(a) === 1 ? (b.first || 0) - (a.first || 0) : 0) || a.id - b.id));
  if (auto || !jobs.has(sel)) { const now = jobs.get(sel); if (!now || (!live(now) && run)) sel = all[0]?.id ?? null; }
  // the whole
  say(W.head, run ? (paused ? "Paused" : t.all > 1 ? `Saving ${Math.min(t.all, t.done + t.bad + 1)} of ${t.all}` : `Saving ${all[0]?.title ?? ""}`) : all.length ? (t.all ? `${t.done} ${t.done === 1 ? "file" : "files"} saved${t.bad ? `, ${t.bad} failed` : ""}` : "Nothing is running") : "");
  W.bar.hidden = !run; W.bar.firstChild.style.width = `${t.p * 100}%`;
  say(W.fin, `${t.done} of ${t.all}`); W.finB.hidden = !run;
  W.leftB.hidden = !run; say(W.left, paused ? "Paused" : t.p > .03 && active > 2 ? clock(active / t.p * (1 - t.p), 0) : "Working it out");
  W.gotB.hidden = !t.got; say(W.got, bytes(t.got));
  W.speedB.hidden = !t.got || !run; say(W.speed, `${bytes(Math.round(t.speed))}/s`);
  W.graph.el.hidden = !t.got || pace.length < 2; if (!W.graph.el.hidden) W.graph.draw();
  W.pause.hidden = W.stop.hidden = !run;
  if (W.was !== paused) { W.was = paused; W.pause.replaceChildren(icon(paused ? "play" : "pause"), h("span", { class: "l" }, paused ? "Resume" : "Pause")); }
  W.clear.hidden = !all.some((j) => !live(j));
  drawList(all, rank); drawSide(jobs.get(sel));
}

// ---------------------------------------------------------------- left: every job
function pic(art, ic, cls) {
  const e = h("i", { class: cls }, icon(ic));
  if (/^(https:|\/artist\/)/.test(art || "")) { const m = h("img", { alt: "", loading: "lazy", decoding: "async", draggable: false, referrerPolicy: "no-referrer", onerror: () => m.remove() }); m.src = art; e.append(m); }
  return e;
}
const tone = (j) => `var(--${j.kind === "zip" ? "grab" : j.kind})`;
function drawList(all, rank) {
  const order = [], names = ["Now", "Waiting", "Finished"], n = [0, 0, 0];
  all.forEach((j) => n[rank(j)]++);
  let at = -1;
  for (const j of all) {
    const k = rank(j);
    if (k !== at) { at = k; const g = (W[`g${k}`] ||= h("div", { class: "jwg", role: "presentation" })); say(g, k === 1 && n[1] > 1 ? `Waiting, ${n[1]}` : names[k]); order.push(g); }
    let r = W.rows.get(j.id);
    if (!r) {
      r = { n: h("span", { class: "n" }), m: h("small", {}), bar: h("span", { class: "bar" }, h("i")) };
      r.el = h("button", { type: "button", role: "option", class: "jwr", style: { "--k": tone(j) }, onclick: () => { sel = j.id; auto = false; draw(); } }, pic(j.art, KIND_ICON[j.kind] || "layers", "k"), h("span", { class: "jwx" }, r.n, r.m, r.bar));
      W.rows.set(j.id, r);
    }
    say(r.n, j.name || j.title); r.el.dataset.state = j.state; r.el.setAttribute("aria-selected", String(j.id === sel));
    say(r.m, { waiting: j.all ? `${j.all} files` : "Waiting", running: `${j.all ? `${j.ok + j.bad} of ${j.all}, ` : ""}${pct(j.progress)}`, done: `${bytes(j.size)}${j.bad ? `, ${j.bad} missing` : ""}`, failed: "Failed", cancelled: "Stopped" }[j.state]);
    r.bar.hidden = j.state !== "running"; r.bar.firstChild.style.width = `${j.progress * 100}%`;
    order.push(r.el);
  }
  const now = [...W.list.children];
  if (now.length !== order.length || order.some((e, i) => e !== now[i])) { const had = W.list.contains(document.activeElement) && document.activeElement, y = W.list.scrollTop; W.list.replaceChildren(...order); W.list.scrollTop = y; had && had.isConnected && had.focus({ preventScroll: true }); }
  for (const id of [...W.rows.keys()]) if (!jobs.has(id)) W.rows.delete(id);
}

// ---------------------------------------------------------------- right: one job in full
function drawSide(j) {
  if (!j) { W.shown = null; W.side.replaceChildren(); return; }
  let d = W.d;
  if (W.shown !== j.id) {
    W.shown = j.id;
    d = W.d = { n: h("h3", {}), m: h("p", { class: "small dim" }), bar: h("div", { class: "bar" }, h("i")), acts: h("div", { class: "row wrap" }), facts: h("dl", { class: "jwf" }), note: h("p", { class: "jwm" }), rows: [], f: "all" };
    W.side.style.setProperty("--k", tone(j));
    W.side.replaceChildren(h("header", {}, pic(j.art, KIND_ICON[j.kind] || "layers", "k"), h("div", {}, d.n, d.m)), d.bar, d.acts, d.facts, d.note);
    if (j.all || lists.has(j.id)) pieces(j, d);
  }
  say(d.n, j.name || j.title);
  const left = j.progress > .04 && j.took > 2 && !paused ? `, about ${clock(j.took / j.progress * (1 - j.progress), 0)} left` : "";
  say(d.m, { waiting: paused ? "Waiting while the list is paused" : "Waiting for its turn", running: `${j.step || "Exporting"}, ${pct(j.progress)}${left}`, done: `Saved, ${bytes(j.size)}`, failed: "Failed", cancelled: "Stopped" }[j.state]);
  d.bar.hidden = j.state !== "running"; d.bar.firstChild.style.width = `${j.progress * 100}%`;
  const key = `${j.state}|${j.redo}|${j.bad}`;
  if (d.key !== key) {
    d.key = key;
    const a = jobActs(j, () => shut()); if (j.state === "waiting") a.unshift(["Do this next", "arrow-up-right", () => api("jobfirst", { job: j.id })]);
    d.acts.replaceChildren(...a.map(([l, ic, run]) => btn(l, ic, attempt(run))));
  }
  const hide = S.settings.ui?.details?.hideFolder, f = [["Format", j.fmt === "original" ? "As it came" : j.fmt.toUpperCase()],
    j.gotOf > 0 && !j.all && ["Downloaded", `${bytes(j.gotCur)} of ${bytes(j.gotOf)}`], j.all > 0 && j.got > 0 && ["Downloaded", bytes(j.got)],
    j.state === "running" && j.pace > 0 && ["Converting at", `${j.pace < 10 ? j.pace.toFixed(1) : Math.round(j.pace)}× playing speed`],
    j.state === "running" && j.wrote > 0 && ["Written so far", bytes(j.wrote)],
    j.from > 0 && ["Original", bytes(j.from)], j.state === "done" && ["Size", bytes(j.size) + (j.from && j.size < j.from * .97 ? `, ${Math.round((1 - j.size / j.from) * 100)}% smaller` : "")],
    j.took > 0 && [live(j) ? "Running for" : "Took", clock(j.took, 0)], j.dir && ["Folder", hide ? "Hidden" : j.dir]].filter(Boolean);
  const names = f.map((x) => x[0]).join();
  if (d.names !== names) { d.names = names; d.vals = f.map(() => h("dd", {})); d.facts.replaceChildren(...f.map(([k], i) => h("div", {}, h("dt", {}, k), d.vals[i]))); }
  f.forEach(([, v], i) => { say(d.vals[i], v); d.vals[i].dataset.tip = v; });
  const n = j.state === "failed" ? j.error : j.note || ""; say(d.note, n); d.note.hidden = !n; d.note.classList.toggle("bad", j.state === "failed");
  if (d.list) drawPieces(j, d);
}
const TODO = ["waiting", "running"], LOST = ["failed", "skipped", "stopped"];
const fits = (f, s) => f === "all" || (f === "todo" ? TODO.includes(s) : f === "done" ? s === "done" : LOST.includes(s));
async function pieces(j, d) {
  d.seg = segmented("all", [["all", "All"], ["todo", "To do"], ["done", "Saved"], ["lost", "Not saved"]], (v) => { d.f = v; d.list.scrollTop = 0; draw(); }, "Show");
  d.list = h("div", { class: "jwp", role: "list", onwheel: () => { d.held = performance.now(); }, onpointerdown: () => { d.held = performance.now(); } });
  d.none = h("p", { class: "jwe dim", hidden: true }, "Nothing here.");
  W.side.append(d.seg, d.none, d.list);
  let l = lists.get(j.id);
  if (!l || l.late) {
    l = { turn: j.turn, v: [], fresh: new Set(), late: [] }; lists.set(j.id, l);
    try { l.v = (await api("jobpieces", { job: j.id })).pieces; } catch { lists.delete(j.id); return; }
    l.late.forEach((m) => { l.v[m.i] = m.v; }); l.late = null;
  }
  if (W?.d === d) draw();
}
function drawPieces(j, d) {
  const l = lists.get(j.id); if (!l || l.late) return;
  if (!d.rows.length && l.v.length) {
    let dir = null; const all = [];
    l.v.forEach((p, i) => {
      if (p.dir && p.dir !== dir) all.push(h("div", { class: "jwg", role: "presentation" }, p.dir));
      dir = p.dir;
      const r = { m: h("small", {}), bar: h("span", { class: "bar", hidden: true }, h("i")), st: h("span", { class: "row" }) };
      r.el = h("div", { class: "jwi", role: "listitem" }, h("span", { class: "no" }, String(i + 1)), pic(p.art, j.fmt === "zip" && !p.art ? "music" : KIND_ICON[j.kind], "k"), h("span", { class: "jwx" }, h("span", { class: "n" }, p.title, p.by && h("em", {}, p.by)), r.m, r.bar), r.st);
      d.rows.push(r); all.push(r.el); l.fresh.add(i);
    });
    d.list.replaceChildren(...all); l.fresh = new Set(l.v.keys());
  }
  if (Number.isInteger(j.cur)) l.fresh.add(j.cur);
  for (const i of l.fresh) {
    const p = l.v[i], r = d.rows[i], on = p.state === "running"; if (!r) continue;
    r.el.dataset.state = p.state;
    const size = on && p.step === "Downloading" && j.gotOf > 0 ? `, ${bytes(j.gotCur)} of ${bytes(j.gotOf)}` : "";
    say(r.m, { waiting: "Waiting", running: `${p.step || "Starting"}${size}`, done: [bytes(p.size), p.note].filter(Boolean).join(". "), failed: p.note, skipped: "Skipped", stopped: "Stopped before its turn" }[p.state]);
    r.bar.hidden = !on; if (on && j.cur === i) r.bar.firstChild.style.width = `${j.p * 100}%`;
    const key = `${p.state}|${live(j)}`;
    if (r.key !== key) {
      r.key = key; const skip = (label, ic, on) => iconBtn(label, ic, attempt(() => api("jobskip", { job: j.id, i, on })));
      r.st.replaceChildren(...(p.state === "done" ? [h("span", { class: "ok" }, icon("check"))] : p.state === "failed" ? [h("span", { class: "bad" }, icon("triangle-alert"))] : !live(j) ? [] : p.state === "skipped" ? [!p.took && !(i < j.cur) && skip("Include it again", "rotate-ccw", false)].filter(Boolean) : TODO.includes(p.state) ? [skip("Skip this one", "x", true)] : []));
    }
  }
  l.fresh.clear();
  const n = { all: l.v.length, todo: 0, done: 0, lost: 0 }; l.v.forEach((p) => { n[TODO.includes(p.state) ? "todo" : p.state === "done" ? "done" : "lost"]++; });
  const names = { all: "All", todo: "To do", done: "Saved", lost: "Not saved" }, k = JSON.stringify(n) + d.f;
  if (d.count !== k) {
    d.count = k; d.seg.querySelectorAll("button").forEach((b) => say(b, `${names[b.dataset.v]} ${n[b.dataset.v]}`)); d.seg.set(d.f);
    l.v.forEach((p, i) => { d.rows[i].el.hidden = !fits(d.f, p.state); });
    d.list.classList.toggle("some", d.f !== "all"); d.none.hidden = n[d.f] > 0; d.list.hidden = !n[d.f];
  }
  // stay with the one that is going, unless someone is looking around
  if (d.at !== j.cur && Number.isInteger(j.cur)) { d.at = j.cur; if (!(performance.now() - d.held < 8000)) { const e = d.rows[j.cur]?.el; if (e && !e.hidden) { const y = e.offsetTop - d.list.offsetTop - d.list.clientHeight * .3; d.list.scrollTo({ top: Math.max(0, y), behavior: "smooth" }); } } }
}

// ---------------------------------------------------------------- the last minute of downloading, as a line
function graph() {
  const t = document.createElement("template"), VW = 320, VH = 76;
  t.innerHTML = `<svg viewBox="0 0 ${VW} ${VH}" preserveAspectRatio="none" aria-hidden="true"><path class="jwa"/><path class="jwl2"/><path class="jwc"/></svg>`;
  const svg = t.content.firstChild, [a, l, x] = svg.children, cap = h("small", {}), dot = h("i", { class: "jwo" }), el = h("div", { class: "jwv", role: "img", "aria-label": "Download speed over the last minute" }, h("div", { class: "jwk" }, svg, dot), cap);
  let at = null;
  const draw = () => {
    const top = Math.max(...pace, 1), wide = Math.max(30, pace.length), X = (i) => VW - (pace.length - 1 - i) * (VW / (wide - 1)), Y = (v) => VH - 2 - (v / top) * (VH - 8);
    const d = pace.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join("");
    l.setAttribute("d", d); a.setAttribute("d", `${d}L${VW} ${VH}L${X(0).toFixed(1)} ${VH}Z`);
    const i = at === null ? pace.length - 1 : Math.max(0, Math.min(pace.length - 1, Math.round(pace.length - 1 - (1 - at) * (wide - 1)))), ago = Math.round((pace.length - 1 - i) / 2);
    x.setAttribute("d", at === null ? "" : `M${X(i)} 0V${VH}`);
    dot.style.left = `${X(i) / VW * 100}%`; dot.style.top = `${Y(pace[i]) / VH * 100}%`;
    say(cap, at === null ? `Speed, up to ${bytes(Math.round(top))}/s` : `${bytes(Math.round(pace[i]))}/s, ${ago ? `${ago} ${ago === 1 ? "second" : "seconds"} ago` : "now"}`);
  };
  el.firstChild.addEventListener("pointermove", (e) => { const r = svg.getBoundingClientRect(); at = (e.clientX - r.left) / r.width; draw(); });
  el.firstChild.addEventListener("pointerleave", () => { at = null; draw(); });
  return { el, draw };
}
