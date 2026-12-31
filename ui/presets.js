// Tag presets: fill several tags with one click.
import { S, api, attempt, btn, field, h, icon, iconBtn, modal, pick, select, toast, url } from "./core.js";
import { format } from "./pattern.js";

const MAIN = ["artist", "albumartist", "album", "genre", "advisory", "date"];
const ADV = [["", "Leave alone"], ["1", "Explicit"], ["2", "Clean"], ["0", "None"]];

export function presetMenu(page, name, LABEL) {
  const u = page.u;
  u.presets ||= [];
  let q = "";
  const list = h("div", { class: "plist" }), find = h("input", { type: "text", placeholder: "Search presets", "aria-label": "Search presets", oninput: () => { q = find.value.toLowerCase(); draw(); }, onkeydown: (e) => { if (e.key === "Enter") list.querySelector(".pmain")?.click(); } });
  const n = page.picked().length;
  const line = (p) => [...Object.entries(p.tags).map(([k, v]) => (k === "advisory" ? { 1: "Explicit", 2: "Clean", 0: "No advisory" }[v] : k === "albumartist" && v === p.tags.artist ? "" : v)), p.cover ? "cover" : ""].filter(Boolean).join(", ");
  const draw = () => {
    const show = u.presets.filter((p) => !q || `${p.name} ${line(p)}`.toLowerCase().includes(q));
    find.hidden = u.presets.length < 7;
    list.replaceChildren(...(show.length ? show.map((p) => h("div", { class: "prow" }, h("button", { class: "pmain", type: "button", onclick: attempt(async () => { await apply(page, p); d.close(); }) }, h("div", { class: "im" }, p.cover ? h("img", { alt: "", src: url(`/presetcover/${p.cover.split(".")[0]}`) }) : icon("music")), h("div", { style: { "min-width": 0 } }, h("div", { class: "n" }, p.name), h("div", { class: "dim small" }, line(p) || "Nothing set yet"))),
      iconBtn(`Move ${p.name} up`, "chevron-up", () => { const i = u.presets.indexOf(p); if (i) { u.presets.splice(i, 1); u.presets.splice(i - 1, 0, p); page.remember(); draw(); } }), iconBtn(`Edit ${p.name}`, "pencil", () => { d.close(); edit(page, p, name, LABEL); }))) : [h("p", { class: "dim", style: { padding: "10px 0" } }, u.presets.length ? "No preset matches that." : "No presets yet. Make one for each artist you tag often, then fill in every song with one click.")]));
  };
  const song = page.rows.find((r) => r.id === page.cur && page.sel.has(r.id)) || page.picked()[0];
  const d = modal("Presets", h("p", { class: "dim small" }, n ? `Click a preset to fill in the ${n} selected ${n === 1 ? "song" : "songs"}. Only the tags in the preset change.` : "Select songs first, then click a preset to fill them in."), find, list,
    h("div", { class: "row wrap" }, btn("New preset", "plus", () => { d.close(); edit(page, null, name, LABEL); }, "main"), song && btn("New from this song", "copy", attempt(async () => {
      const t = Object.fromEntries(MAIN.map((k) => [k, page.get(song, k)]).filter(([, v]) => v)), p = { name: t.artist || "New preset", tags: t, keep: false };
      d.close(); edit(page, p, name, LABEL, true, song);
    }))));
  draw();
}

async function apply(page, p) {
  const rows = page.picked();
  if (!rows.length) throw new Error("Select some songs first");
  const cover = p.cover ? (await api("tagpresetuse", { file: p.cover })).id : null;
  const n = page.edit(rows, (r) => {
    const get = page.look(r), v = Object.fromEntries(Object.entries(p.tags).map(([k, x]) => [k, x.includes("%") ? format(x, get) : x]));
    for (const k in v) if (!p.keep || !page.get(r, k)) r.n[k] = v[k];
    if (cover && (!p.keep || !(r.cover || r.nc))) { r.nc = cover; r.max = 0; }
  });
  toast(n ? `Applied ${p.name} to ${n} ${n === 1 ? "song" : "songs"}. Save to keep it` : `Those songs already match ${p.name}`);
}

function edit(page, p, name, LABEL, fresh = !p, song) {
  const w = p ? structuredClone(p) : { name: "", tags: {}, keep: false }, box = h("div", { style: { display: "grid", gap: "11px" } }), cv = h("div", { class: "coverbox" });
  const nm = h("input", { type: "text", value: w.name, placeholder: "Such as an artist's name", oninput: () => { w.name = nm.value; } });
  const val = (k) => { const i = h("input", { type: "text", value: w.tags[k] || "", placeholder: "Leave alone", oninput: () => { i.value ? (w.tags[k] = i.value) : delete w.tags[k]; } }); return i; };
  let extra = Object.keys(w.tags).filter((k) => !MAIN.includes(k));
  const draw = () => {
    const same = h("input", { type: "text", value: w.tags.artist || "", placeholder: "Leave alone", oninput: () => { const o = w.tags.artist || ""; const a = same.value; if ((w.tags.albumartist || "") === o) { a ? (w.tags.albumartist = a) : delete w.tags.albumartist; aa.value = a; } a ? (w.tags.artist = a) : delete w.tags.artist; if (!w.name || w.name === o) { w.name = a; nm.value = a; } } }), aa = val("albumartist");
    const add = select("", [["", "Add another tag"], ...Object.keys(LABEL).filter((k) => !MAIN.includes(k) && !extra.includes(k) && k !== "encodersettings").map((k) => [k, name(k)])], (k) => { if (k) { extra.push(k); draw(); } });
    box.replaceChildren(h("div", { class: "two" }, field("Artist", same), field("Album artist", aa), field("Album", val("album")), field("Genre", val("genre")), field("Year", val("date")), field("iTunes advisory", select(w.tags.advisory ?? "", ADV, (v) => { v ? (w.tags.advisory = v) : delete w.tags.advisory; })),
      ...extra.map((k) => field(name(k), h("div", { class: "row" }, val(k), iconBtn(`Remove ${name(k)}`, "x", (e) => { e.preventDefault(); extra = extra.filter((x) => x !== k); delete w.tags[k]; draw(); }))))), add);
  };
  const cover = () => cv.replaceChildren(w.cover ? h("img", { alt: "Preset cover", src: url(`/presetcover/${w.cover.split(".")[0]}`) }) : h("div", { class: "no" }, icon("music")), h("div", { class: "row wrap" }, btn(w.cover ? "Change cover" : "Add a cover", null, attempt(async () => { const [f] = await pick(["image"], "Choose a cover"); if (f) { w.cover = (await api("tagpresetcover", { id: f.id })).file; cover(); } })),
    song?.cover && !w.cover && btn("Use this song's cover", null, attempt(async () => { w.cover = (await api("tagpresetcover", { id: song.id, song: true })).file; cover(); }), "ghost"), w.cover && btn("Remove", null, () => { delete w.cover; cover(); }, "ghost")));
  const keep = h("input", { type: "checkbox", checked: w.keep, onchange: () => { w.keep = keep.checked; } });
  const d = modal(fresh ? "New preset" : `Edit ${p.name}`, field("Preset name", nm), box, cv, h("label", { class: "check" }, h("span", {}, "Only fill empty tags", h("small", {}, "Leaves tags alone when a song already has them")), keep), h("p", { class: "dim small" }, "Values can use other tags, such as %title% (Remix)."),
    h("div", { class: "row" }, btn("Save preset", null, attempt(async () => {
      w.name = w.name.trim();
      if (!w.name) throw new Error("Give the preset a name");
      if (!Object.keys(w.tags).length && !w.cover) throw new Error("Fill in at least one tag");
      const L = page.u.presets, at = fresh ? -1 : L.indexOf(p);
      if (L.some((x, i) => i !== at && x.name.toLowerCase() === w.name.toLowerCase())) throw new Error(`There is already a preset called ${w.name}`);
      at < 0 ? L.push(w) : (L[at] = w);
      page.remember(); d.close(); presetMenu(page, name, LABEL);
    }), "main"), !fresh && btn("Duplicate", "copy", () => { const c = structuredClone(w); c.name += " copy"; page.u.presets.push(c); page.remember(); d.close(); presetMenu(page, name, LABEL); }), !fresh && btn("Delete", "trash-2", () => { page.u.presets.splice(page.u.presets.indexOf(p), 1); page.remember(); d.close(); presetMenu(page, name, LABEL); }, "ghost")));
  d.classList.add("big");
  draw(); cover();
}
