// Settings: one subject at a time, and a search that looks through all of them.
import { DYES, dye, setDye, strictSwitch } from "./artists.js";
import { S, api, attempt, btn, check, h, icon, modal, segmented, select, toast } from "./core.js";
import { discordSettings } from "./discord.js";
import { launch } from "./launch.js";
import { use } from "./looks.js";
import { strictBox } from "./spectrum.js";
import { current, find, keep as keepLook, look } from "./themes.js";
import { lookNow, rundown } from "./update.js";

const KEYS = {
  Everywhere: [["Ctrl + 1 to 9", "Switch page"], ["Ctrl + B", "Fold or show the sidebar"], ["Ctrl + ,", "Appearance"], ["Ctrl + Z, Ctrl + Y", "Undo, redo"], ["Ctrl + E", "Export"], ["Right-click", "What you can do with a file"]],
  "Audio and Video": [["Space", "Play or pause"], ["I, O", "Start or end at the playhead"], ["Left, Right", "Move one second"], ["Shift + Left, Right", "Move one frame"], ["Shift + drag", "Select on the timeline"], ["Scroll", "Zoom where the mouse is"], ["Middle button + drag", "Move the timeline around"]],
  Studio: [["C, V", "Slice tool, back to moving"], ["S", "Split at the playhead"], ["Alt + scroll", "Taller or shorter tracks"], ["+ and -", "Zoom where the mouse is"], ["Shift while dragging a clip", "Keep its time, change its track"], ["Del", "Delete the chosen clips"], ["Ctrl + C, V, D", "Copy, paste, repeat"], ["Shift + drag on the ruler", "Choose a part to repeat"], ["L, K, N, F", "Repeat, metronome, snap, show all"]],
  Image: [["V, B, E, T, C", "Move, brush, eraser, text, crop"], ["[ and ]", "Smaller or larger brush"], ["Space + drag", "Move around"], ["Ctrl + J, G, T", "Duplicate, group, transform"], ["Alt + click", "Pick a colour while painting"]],
  Player: [["F", "Full screen"], ["W", "Small player that stays on top"], ["L, Q, E, V", "Lyrics, queue, sound, visualiser"], ["Delete", "Take a song out of the playlist or library"], ["Alt + Up, Down", "Move a song in a playlist"]],
  Tags: [["Ctrl + S", "Save tags"], ["F2", "Edit the tag cell"], ["P", "Tag presets"]],
  Spectrum: [["X, D", "Switch A and B, mark differences"]] };
const NET = [["Looking for a new version", "GitHub, when Patchbay opens, unless you turn it off under Updates"], ["Find online", "Apple, Deezer and MusicBrainz"], ["Grab, and moving covers from a link", "The site you save from, GitHub for yt-dlp itself, Apple for tags, and SponsorBlock if you cut talking"], ["Artists", "YouTube Music"], ["Trackers", "Google Sheets, and Deezer for artist pictures"], ["Find lyrics", "LRCLIB"], ["Showing what you play on Discord", "The Discord app on this computer, and Apple and Deezer for covers"]];

const put = attempt(async (x) => { S.settings = await api("settings", x); });
/** One setting: its name and what it does on the left, the control on the right. */
const line = (label, note, ...kids) => h("div", { class: "sline" }, h("div", {}, h("b", {}, label), note && h("small", {}, note)), h("div", { class: "row" }, kids));
const wideLine = (...kids) => h("div", { class: "sline tall" }, kids);

/** Every subject: key, name, icon, and what makes its settings. `d` is the dialog, for things that open elsewhere. */
const SUBJECTS = [
  ["files", "Finished files", "folder", (d) => {
    const s = S.settings, path = h("input", { type: "text", value: s.outDir, readOnly: true, "aria-label": "Output folder" });
    return [line("Save them in", "Existing files are never replaced. A number is added to the name.", segmented(s.outMode, [["folder", "One folder"], ["source", "Next to the original"]], (v) => put({ outMode: v }), "Save finished files in")),
      wideLine(h("b", {}, "The folder"), h("div", { class: "row" }, path, btn("Change", null, attempt(async () => { const r = await api("pickfolder", { title: "Save finished files in" }); if (r.path) { await put({ outDir: r.path }); path.value = r.path; } })), btn("Open", "folder-open", attempt(() => api("reveal")))),
        h("small", {}, `${S.native ? "Files you paste in" : "Files you drag in"} always go here.`))];
  }],
  ["export", "Exporting", "zap", () => {
    const s = S.settings, hw = check("Use the graphics card for video", s.hw, attempt(async (v) => {
      if (v) {
        hw.input.disabled = true;
        const r = await api("hwtest").finally(() => { hw.input.disabled = false; });
        if (!r.hw) { hw.input.checked = false; toast("No supported graphics card was found, so the processor will keep doing the work", true); return; }
        toast(`Video exports will use ${{ nvenc: "NVIDIA", qsv: "Intel", amf: "AMD" }[r.hw]} encoding`);
      }
      await put({ hw: v });
    }), "Much faster, with slightly larger files");
    return [line("Exports at the same time", "More finish sooner on a fast computer", select(s.parallel, [1, 2, 3, 4, 6, 8], (v) => put({ parallel: +v }), { "aria-label": "Exports at the same time" })), hw, check("Play a sound when exports finish", s.sound, (v) => put({ sound: v }))];
  }],
  ["quality", "Judging quality", "gauge", () => [wideLine(h("b", {}, "How strict to be"), h("small", {}, "Used by Spectrum and by Match original."), strictBox())]],
  ["look", "Appearance", "palette", (d) => {
    const s = S.settings, to = (part) => () => { d.close(); S.openLooks(part); };
    return [line("Light or dark", "Switches between the last theme you used of each", segmented(s.theme, [["dark", "Dark"], ["light", "Light"]], (v) => { if (current().mode === v) return; const was = current().id; use(find(look(v, v === "light" ? "daylight" : "graphite"))); keepLook({ [v === "light" ? "dark" : "light"]: was }); }, "Light or dark")),
      line("Theme", `Now ${current().name}`, btn("Choose a theme", "swatch-book", to("theme"))), line("Background", "The moving light behind the page", btn("Choose a background", "waves", to("back"))),
      line("Sidebar", "Its shape, and which pages it shows", btn("Arrange the sidebar", "panel-left", to("nav"))), line("Player", "Which buttons and parts are shown", btn("Arrange the Player", "disc-3", to("bits"))),
      line("Playback buttons", "Drawings, colours and your own pictures", btn("Choose buttons", "play", to("btns"))), line("Lyrics", "Typefaces, words that fill in, and effects", btn("Choose a lyric style", "mic-vocal", to("words")))];
  }],
  ["artists", "Artist pages", "disc-3", () => [
    line("Album colours", "An album you open shares the colours of its cover with the page or the whole window", segmented(dye(), DYES, setDye, "Album colours")), strictSwitch()]],
  ["discord", "Discord", "headphones", () => discordSettings(line)],
  ["open", "Opening Patchbay", "power", (d) => [
    line("Launch screen", "Once a session means the first time after you sign in to Windows", select(S.settings.intro, [["session", "Once a session"], ["always", "Every time"], ["never", "Never"]], (v) => put({ intro: v }), { "aria-label": "Launch screen" }), btn("Show it", null, () => { d.close(); launch(); })),
    S.menu && check("Show Patchbay when you right-click a file", S.settings.menu, (v) => put({ menu: v }), "Opens music, video and pictures straight on the page you pick. On Windows 11 it's under Show more options, or hold Shift while you right-click")].filter(Boolean)],
  ["updates", "Updates", "arrow-down-to-line", (d) => [
    line(`Patchbay ${S.version}`, S.update ? `${S.update.newest || "A newer version"} is ready for you` : "The version you have", btn("What's new", null, () => { d.close(); rundown(); }), btn("Check now", "refresh-cw", () => { d.close(); lookNow(); })),
    check("Look for a new version when Patchbay opens", S.settings.updates, (v) => put({ updates: v }), "Asks GitHub for the newest version and sends nothing about you")]],
  ["keys", "Keyboard shortcuts", "keyboard", () => Object.entries(KEYS).map(([where, list]) => h("div", { class: "skeys" }, h("b", {}, where), list.map(([a, b]) => h("div", { class: "kr" }, h("span", {}, b), h("kbd", {}, a)))))],
  ["net", "Privacy", "globe", () => [wideLine(h("b", {}, "Everything runs on this computer"), h("small", {}, "Only these use the internet. All but the first happen only when you ask for them.")), ...NET.map(([a, b]) => line(a, b))]],
  ["about", "Licences", "info", () => {
    const pre = h("pre", { class: "dim small" });
    fetch("/ui/licences.txt").then((r) => r.text()).then((t) => { pre.textContent = t; }).catch(() => {});
    return [wideLine(h("b", {}, "Free software"), h("small", {}, "Patchbay is free under the GNU General Public License, version 3 or later. It uses the work of many others, listed here."), pre)];
  }]];

let last = "files";
S.openSettings = (at) => {
  if (at) last = at;
  const nav = h("nav", { "aria-label": "Subjects" }), pane = h("div", { class: "spane" }), q = h("input", { type: "text", placeholder: "Find a setting", "aria-label": "Find a setting", oninput: () => draw() });
  const d = modal("Settings", h("div", { class: "sgrid" }, h("div", { class: "sleft" }, h("div", { class: "seekbox" }, icon("search"), q), nav), pane));
  d.classList.add("prefs");
  const show = (k) => { last = k; q.value = ""; draw(); };
  nav.append(...SUBJECTS.map(([k, n, ic]) => h("button", { type: "button", "data-k": k, onclick: () => show(k) }, icon(ic), h("span", {}, n))));
  const mark = (k) => nav.querySelectorAll("button").forEach((b) => (b.dataset.k === k ? b.setAttribute("aria-current", "true") : b.removeAttribute("aria-current")));
  const has = (el, words) => { const t = `${el.textContent} ${[...el.querySelectorAll("[aria-label]")].map((x) => x.getAttribute("aria-label")).join(" ")}`.toLowerCase(); return words.every((w) => t.includes(w)); };
  const draw = () => {
    const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    pane.scrollTop = 0;
    if (!words.length) { const [, n, , make] = SUBJECTS.find((x) => x[0] === last); mark(last); pane.replaceChildren(h("h3", {}, n), ...make(d)); return; }
    mark(null);
    const hits = SUBJECTS.filter((x) => x[0] !== "about").map(([k, n, , make]) => {
      const named = words.every((w) => n.toLowerCase().includes(w));
      let items = make(d).filter((i) => named || has(i, words));
      if (k === "keys" && !named) items = items.map((g) => { g.querySelectorAll(".kr").forEach((r) => { r.hidden = !has(r, words); }); return g; }).filter((g) => g.querySelector(".kr:not([hidden])"));
      return items.length ? [h("h3", {}, h("button", { type: "button", onclick: () => show(k) }, n)), ...items] : [];
    }).flat();
    pane.replaceChildren(...(hits.length ? hits : [h("div", { class: "snone" }, h("b", {}, "No setting matches that"), h("p", { class: "dim" }, "Try another word, such as folder, theme or update."))]));
  };
  nav.addEventListener("keydown", (e) => { const b = [...nav.children], i = b.indexOf(document.activeElement), s = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!s) return; e.preventDefault(); const n = b[(i + s + b.length) % b.length]; n.focus(); show(n.dataset.k); });
  q.addEventListener("keydown", (e) => { if (e.key === "Escape" && q.value) { e.preventDefault(); e.stopPropagation(); q.value = ""; draw(); } });
  draw();
  (nav.querySelector("[aria-current]") || q).focus({ preventScroll: true });
};
