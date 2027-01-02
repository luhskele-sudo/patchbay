// What is playing, on the person's Discord profile: tells the engine about it, and the settings with a picture of how it looks.
import { S, api, attempt, btn, check, clock, h, icon, onNews, segmented, select } from "./core.js";
import { art, lib, music, onMusic, title } from "./music.js";

const opts = () => S.settings.discord;
const put = attempt(async (x) => { S.settings.discord = { ...opts(), ...x }; S.settings = await api("settings", { discord: opts() }); });

// ---------------------------------------------------------------- telling the engine
let last = {};
/** The song as Discord needs it: when it began and how long it takes, both at the speed it plays. */
function now() {
  const x = music.song; if (!x) return { id: "", playing: false };
  const from = Date.now() / 1000 - (music.t - music.from) / music.speed;
  return { id: x.id, title: title(x), artist: x.a || x.aa || "", album: x.al || "", band: x.aa || "", pic: x.pic || "", web: x.web || "", from, len: (music.till - music.from) / music.speed, playing: music.playing };
}
function tell(again) {
  if (!opts()?.on) { last = {}; return; }
  const n = now(), same = ["id", "title", "artist", "album", "band", "playing"].every((k) => n[k] === last[k]);
  // the clock runs on by itself, so it is only corrected after a jump or a wait
  if (!again && same && (!n.playing || (Math.abs(n.from - last.from) < 1.5 && Math.abs(n.len - last.len) < 1.5))) return;
  last = n; api("discordnow", n).catch(() => { last = {}; });
}
let tm;
const soon = () => { clearTimeout(tm); tm = setTimeout(tell, 60); };           // a new song sends a handful of signals at once
onMusic((w) => { if (["state", "song", "sound", "library"].includes(w)) soon(); });
setInterval(() => music.playing && tell(), 2000);

// ---------------------------------------------------------------- how it looks
const SAMPLE = { id: "", t: "Song title", a: "Artist", al: "Album", l: 208 };
function preview() {
  const el = h("div", { class: "dcard", role: "img" }), row = h("div", { class: "dlist" }), w = h("div", { class: "dlook" }, h("small", {}, "On your profile"), el, h("small", {}, "In the list of friends"), row);
  let got = null, of = "", ask = 0;
  const draw = () => {
    const o = opts(), x = music.song || SAMPLE, who = x.a || x.aa || "", len = (music.song ? music.till - music.from : x.l) / music.speed, at = music.song ? (music.t - music.from) / music.speed : 10;
    const own = art(x, 480), online = o.cover === "online", src = !online ? null : o.on && x.id ? got : own;
    const said = { song: title(x), artist: who || "Patchbay" }[o.name] || "Patchbay", logo = () => h("img", { src: "/ui/icon.svg", alt: "" });
    const pic = src ? h("img", { src, alt: "", referrerPolicy: "no-referrer", onerror: (e) => e.target.replaceWith(logo()) }) : x === SAMPLE && online ? icon("music-4") : logo();
    const button = { song: x.web ? "Listen on YouTube Music" : "Find this song", app: "Get Patchbay" }[o.button];
    el.setAttribute("aria-label", `Listening to Patchbay: ${[title(x), who, o.album && x.al].filter(Boolean).join(", ")}`);
    el.replaceChildren(h("b", { class: "dtop" }, "Listening to Patchbay"), h("div", { class: "dbody" },
      h("div", { class: "dpic" }, pic, o.badge && (src || (x === SAMPLE && online)) && h("span", { class: "dbadge" }, logo())),
      h("div", { class: "dtext" }, h("b", {}, title(x)), who && h("span", {}, who), o.album && x.al && h("span", {}, x.al), o.bar && len > 0 && h("div", { class: "dbar" }, h("span", {}, clock(Math.min(at, len), 0)), h("i", {}, h("i", { style: { width: `${Math.min(100, at / len * 100)}%` } })), h("span", {}, clock(len, 0))))),
      ...(button ? [h("div", { class: "dbtn" }, button)] : []));
    row.replaceChildren(h("span", { class: "dface" }, icon("music")), h("span", {}, h("b", {}, S.discordName || "You"), h("small", {}, `Listening to ${said}`)));
  };
  /** Ask which cover Discord gets, which for songs on this computer may take a moment. */
  const find = async () => {
    const o = opts(), x = music.song, k = `${o.on}|${o.cover}|${x?.id}`; if (k === of) return; of = k; got = null; const my = ++ask;
    if (!o.on || o.cover !== "online" || !x) return;
    for (let i = 0; i < 40 && my === ask && w.isConnected; i++) {
      const r = await api("discordcover", now()).catch(() => ({})); if (my !== ask) return;
      if (!r.busy) { got = r.art || null; draw(); return; }
      await new Promise((ok) => setTimeout(ok, 500));
    }
  };
  w.draw = () => { find(); draw(); };
  setTimeout(w.draw);
  let on = false; const tick = setInterval(() => { if (w.isConnected) { on = true; if (music.playing || of !== `${opts().on}|${opts().cover}|${music.song?.id}`) w.draw(); } else if (on) clearInterval(tick); }, 1000);
  setTimeout(() => { if (!w.isConnected) clearInterval(tick); }, 5000);
  return w;
}

/** The Discord part of Settings. */
export function discordSettings(line) {
  const o = opts(), pic = preview(), say = h("small", { role: "status" });
  const set = (x) => { const p = put(x); pic.draw(); return p; };
  const how = (d) => {
    S.discordName = d.who || "";
    say.textContent = !opts().on ? "Your friends see the song, the artist and how far along it is. Anyone who can see your Discord profile can see it." : d.trouble ? `Discord didn't accept it: ${d.trouble}` : d.state === "on" ? `Connected to Discord${d.who ? ` as ${d.who}` : ""}` : "Waiting for Discord. Open the Discord app on this computer";
    pic.draw();
  };
  const main = check("Show what I'm playing on Discord", o.on, async (v) => { await set({ on: v }); rest.forEach((e) => e.toggleAttribute("inert", !v)); tell(true); how(await api("discord").catch(() => ({}))); });
  main.querySelector("span").append(say);
  const pick = (k, list, label) => select(opts()[k], list, (v) => set({ [k]: v }), { "aria-label": label });
  const rest = [
    line("Under your name", "What your friends see without opening your profile", segmented(o.name, [["app", "Patchbay"], ["song", "Song"], ["artist", "Artist"]], (v) => set({ name: v }), "Under your name")),
    line("Cover", "Discord can't show a cover from your files, so Patchbay looks for the song and then its album at Apple and Deezer. If neither is there, the logo is shown", pick("cover", [["online", "The song's cover"], ["logo", "Patchbay logo"]], "Cover")),
    check("Patchbay logo on the cover", o.badge, (v) => set({ badge: v })), check("Album", o.album, (v) => set({ album: v })), check("Time and progress", o.bar, (v) => set({ bar: v })),
    line("When you pause", null, pick("paused", [["hide", "Take it off my profile"], ["show", "Keep showing the song"]], "When you pause")),
    line("Button", "Only other people see it. Discord hides your own buttons from you", pick("button", [["none", "No button"], ["song", "Find this song"], ["app", "Get Patchbay"]], "Button")),
    line("Nothing on your profile?", "In Discord's own settings, look under Activity Privacy and turn on sharing your activity. It can take Discord a few seconds to catch up")];
  rest.forEach((e) => { e.classList.add("dopt"); e.toggleAttribute("inert", !o.on); });
  news = how; api("discord").then(how, () => {});
  return [main, pic, ...rest];
}
let news = null;
onNews("discord", (d) => news?.(d));
