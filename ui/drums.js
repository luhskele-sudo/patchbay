// Drum sounds, made from scratch, and patterns to start from.
export const ROWS = [["kick", "Kick"], ["snare", "Snare"], ["clap", "Clap"], ["hat", "Hi-hat"], ["open", "Open hat"], ["rim", "Rim"], ["perc", "Perc"], ["bass", "808"]];
export const KITS = [["trap", "Trap"], ["dusty", "Dusty"], ["club", "Club"]];
const KIT = {
  trap: { kick: [48, 150, .24, .06], snare: [190, .15, .55], hat: [.045, 8200], open: [.26, 7600], bass: [1.3, 2.4], grit: 0 },
  dusty: { kick: [55, 120, .2, .03], snare: [165, .2, .7], hat: [.06, 6200], open: [.22, 5600], bass: [.8, 1.2], grit: .5 },
  club: { kick: [50, 210, .34, .05], snare: [210, .13, .6], hat: [.035, 9000], open: [.17, 8200], bass: [.55, 1.6], grit: 0 },
};
const rnd = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
const made = new Map();

/** One hit, as samples. `note` moves the 808 up or down in semitones from C. */
export function hit(kit, row, rate, note = 0) {
  const id = [kit, row, rate, row === "bass" ? note : 0].join();
  if (!made.has(id)) made.set(id, make(KIT[kit] || KIT.trap, row, rate, note));
  return made.get(id);
}
function make(k, row, rate, note) {
  const r = rnd(row.length * 7919 + 13), TAU = 2 * Math.PI, tone = (len, f) => { const n = Math.round(len * rate), d = new Float32Array(n), end = .004 * rate; for (let i = 0; i < n; i++) d[i] = .72 * f(i / rate, i) * Math.min(1, (n - i) / end); return d; };
  const above = (hz) => { let x0 = 0, y = 0; const a = 1 / (1 + (TAU * hz) / rate); return (x) => { y = a * (y + x - x0); x0 = x; return y; }; };
  const grit = (x) => (k.grit ? Math.round(x * 24) / 24 * k.grit + x * (1 - k.grit) : x);
  switch (row) {
    case "kick": { const [lo, hi, dec, snap] = k.kick; let ph = 0; return tone(dec * 3.4, (t) => { ph += (lo + hi * Math.exp(-t / snap) + hi * 3 * Math.exp(-t / .004)) / rate; return grit(Math.tanh(1.7 * Math.sin(TAU * ph)) * Math.exp(-t / dec) * .95); }); }
    case "snare": { const [f, dec, noise] = k.snare, hp = above(1300); let ph = 0; return tone(.42, (t) => { ph += (f + 90 * Math.exp(-t / .012)) / rate; return grit(.5 * Math.sin(TAU * ph) * Math.exp(-t / .07) + noise * 1.25 * hp(r()) * Math.exp(-t / dec) * .7); }); }
    case "clap": { const hp = above(900), hp2 = above(900); return tone(.4, (t) => { const burst = t < .033 ? Math.exp(-(t % .011) / .004) : Math.exp(-(t - .033) / .085); return grit(hp2(hp(r())) * burst * .72); }); }
    case "hat": case "open": { const [dec, hz] = k[row], a = above(hz), b = above(hz), F = [2050, 3010, 4150, 5430, 6790, 8220]; return tone(dec * 5, (t) => { let x = 0; for (const f of F) x += Math.sin(TAU * f * 1.34 * t) > 0 ? 1 : -1; return grit(b(a(x * .13 + r() * .55)) * Math.exp(-t / dec) * .62); }); }
    case "rim": return tone(.09, (t) => (Math.sin(TAU * 1720 * t) * .55 + Math.sin(TAU * 810 * t) * .45) * Math.exp(-t / .014) * .75);
    case "perc": { let ph = 0; return tone(.3, (t) => { ph += (330 + 210 * Math.exp(-t / .03)) / rate; return grit(Math.sin(TAU * ph) * Math.exp(-t / .075) * .6); }); }
    default: { const [dec, drive] = k.bass, f0 = 32.703 * 2 ** (note / 12) * (note < -5 ? 2 : 1); let ph = 0; return tone(dec * 2.6, (t) => { ph += (f0 + 60 * Math.exp(-t / .018)) / rate; return Math.tanh(drive * Math.sin(TAU * ph) * Math.exp(-t / dec)) / Math.tanh(drive) * .72 * Math.min(1, t / .002); }); }
  }
}
const row = (t) => [...t.replace(/ /g, "")].map((c) => (c === "x" ? 1 : c === "o" ? .5 : 0));
/** Patterns to begin with: name, tempo that suits it, kit, rows. "o" is a softer hit. */
export const BEATS = [
  ["Trap", 140, "trap", { kick: "x... ..x. ..x. ....", clap: ".... .... x... ....", hat: "x.x. x.x. x.xx x.x.", open: ".... .... .... ..x.", bass: "x... ..x. ..x. ...." }],
  ["Rage", 150, "trap", { kick: "x..x ..x. ..x. ..x.", clap: ".... .... x... ....", hat: "x.xx x.x. xxx. x.xo", bass: "x..x ..x. ..x. ....", perc: ".... ..o. .... .o.." }],
  ["Drill", 142, "trap", { kick: "x... .... ..x. .x..", snare: ".... .... x... ..o.", hat: "x..x ..x. x..x ..x.", rim: "...o .... ...o ....", bass: "x... ...x ..x. .x.." }],
  ["Boom bap", 90, "dusty", { kick: "x... ...x ..x. ....", snare: ".... x... .... x...", hat: "x.o. x.o. x.o. x.oo" }],
  ["House", 124, "club", { kick: "x... x... x... x...", clap: ".... x... .... x...", open: "..x. ..x. ..x. ..x.", hat: "o.o. o.o. o.o. o.oo" }],
  ["Half time", 80, "trap", { kick: "x... .... .... ..x.", snare: ".... .... x... ....", hat: "x.x. x.x. x.x. xxxx", bass: "x... .... .... ..x." }],
].map(([name, bpm, kit, rows]) => ({ name, bpm, kit, rows: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, row(v)])) }));
