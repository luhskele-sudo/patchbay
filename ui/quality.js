// What a cut-off frequency says about a file. MP3 steps were measured with LAME.
export const GUIDES = {
  mp3: [[0, 11.5, "64"], [11.5, 15.5, "96–112"], [15.5, 17, "128–160"], [17, 18, "160"], [18, 19.1, "192"], [19.1, 19.8, "256"], [19.8, 20.7, "320"], [20.7, 99, "Full"]],
  aac: [[0, 13, "64"], [13, 16.5, "96–128"], [16.5, 18.5, "128–160"], [18.5, 20.3, "192"], [20.3, 21.5, "256+"], [21.5, 99, "Full"]],
  vorbis: [[0, 15.7, "64–80"], [15.7, 17.5, "96–112"], [17.5, 19.6, "128"], [19.6, 21, "160"], [21, 99, "Full"]],
  opus: [[0, 12.5, "Under 32"], [12.5, 20.4, "48 and up"], [20.4, 99, "Never"]],
};
export const GUIDE_NAME = { mp3: "MP3", aac: "AAC, M4A", vorbis: "OGG Vorbis", opus: "Opus" };
const LOSSLESS = /^(flac|alac|ape|wavpack|tta|truehd|mlp|wmalossless|pcm_.*|dsd.*)$/;
export const isLossless = (f) => LOSSLESS.test(f.acodec || "");
export const guideFor = (f, opus) => (opus ? "opus" : f.acodec === "aac" ? "aac" : f.acodec === "opus" ? "opus" : f.acodec === "vorbis" ? "vorbis" : "mp3");
export const claimed = (f) => f.abitrate || (f.kind === "audio" ? f.bitrate : 0) || 0;
const band = (g, khz) => GUIDES[g].find(([a, b]) => khz >= a && khz < b);

// Finds where the music stops abruptly (cut), and any much fainter second edge above
// it left by a later encoder (trace). Same steps as quality.py.
export function edges(db, rate) {
  const bin = rate / 2 / (db.length - 1), cum = new Float64Array(db.length + 1), none = { cut: null, trace: null };
  for (let i = 0; i < db.length; i++) cum[i + 1] = cum[i] + Math.max(db[i], -125);
  const mean = (a, b) => { const i = Math.max(0, Math.trunc(a / bin)), j = Math.min(db.length, Math.trunc(b / bin) + 1); return j - i > 1 ? (cum[j] - cum[i]) / (j - i) : null; };
  const wide = Math.max(1, Math.round(43 / bin)), found = [];
  const settle = (f) => { const level = mean(f - 2300, f - 1200); let k = Math.trunc(f / bin); while (k > wide * 2 && (cum[k + wide + 1] - cum[k - wide]) / (2 * wide + 1) < level - 12) k--; return Math.round(k * bin); };
  for (let f = 4000; f < rate / 2 - 350; f += Math.max(bin, 20)) {
    const lo = mean(f - 800, f - 100), hi = mean(f + 100, Math.min(f + 800, rate / 2 - 50));
    if (lo == null || hi == null || lo <= -112 || lo - hi <= 13 || lo - mean(f + 100, rate / 2 - 50) <= 13) continue;
    const last = found.at(-1);
    if (last && f - last[0] <= 700) { if (lo - hi > last[1]) found[found.length - 1] = [f, lo - hi]; } else found.push([f, lo - hi]);
  }
  if (!found.length) return none;
  // real encoders lose under 3 dB at 16 kHz and keep going; a cliff of 15 dB or more is where the music ends
  const main = found.find((x) => x[1] >= 15 && x[0] >= 10000) || found.at(-1), cut = settle(main[0]);
  return cut >= 20600 ? none : { cut, trace: found.at(-1)[0] - main[0] > 700 ? settle(found.at(-1)[0]) : null };
}
// Opus codes everything from 15.6 to 20 kHz as one band, and at YouTube's bitrates mostly guesses what is in it.
// That leaves a small sudden step in level at 15.6 kHz, which stays when the file is converted again.
// db: each frequency's level in dB, averaged over the song. Gives 15600 if the step is there and nothing near it looks the same.
export const OPUS_LINE = 15600;
export function opusLine(db, rate) {
  const bin = rate / 2 / (db.length - 1), cum = new Float64Array(db.length + 1), gap = Math.max(25, bin * 1.3);
  if (rate < 40000) return null;
  for (let i = 0; i < db.length; i++) cum[i + 1] = cum[i] + Math.max(db[i], -120);
  const mean = (a, b) => { const i = Math.ceil(a / bin), j = Math.floor(b / bin) + 1; return (cum[j] - cum[i]) / (j - i); };
  if (mean(OPUS_LINE + 100, OPUS_LINE + 700) < -108) return null;
  const mid = (v) => { v = [...v].sort((a, b) => a - b); const h = v.length >> 1; return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2; };
  const drop = (w) => {                           // the step at the line, and what counts as normal around it
    let at = -99; const near = [];
    for (let d = -900; d <= 900; d += 20) { const f = OPUS_LINE + d, v = mean(f - w, f - gap) - mean(f + gap, f + w); if (Math.abs(d) <= 40) at = Math.max(at, v); else if (Math.abs(d) >= 140) near.push(v); }
    const m = mid(near); return { step: at - m, noise: Math.max(.05, mid(near.map((v) => Math.abs(v - m))) * 1.48), top: at >= Math.max(...near) };
  };
  const a = drop(200), b = drop(600);
  return a.top && a.step >= 2 && a.step >= a.noise * 2.5 && b.step >= 1.5 ? OPUS_LINE : null;
}
// The average level in dB of each frequency, from the worker's counts.
export function usual(m) {
  const out = new Float32Array(m.bins).fill(-140);
  if (m.heard) for (let k = 0; k < m.bins; k++) { let s = 0; for (let l = 0; l < 141; l++) s += m.hist[k * 141 + l] * (l - 140); out[k] = s / m.heard; }
  return out;
}
// The level each frequency holds for a given share of the song, from the worker's counts.
export function held(m, share) {
  const out = new Float32Array(m.bins), need = m.heard * (share / 100);
  for (let k = 0; k < m.bins; k++) { let c = 0, l = 140; for (; l > 0; l--) { c += m.hist[k * 141 + l]; if (c >= need && c) break; } out[k] = l - 140; }
  return out;
}
export const KHZ = (hz) => `${(hz / 1000).toFixed(1)} kHz`;
// where the sound is last heard, for files with no sharp edge
export function reach(db, rate) {
  const bin = rate / 2 / (db.length - 1);
  for (let i = db.length - 1; i > 0; i--) if (db[i] > -100) return i * bin;
  return 0;
}
const KH = (hz) => `${(hz / 1000).toFixed(1)} kHz`;

export function verdict(f, cut, top, trace, strict, opus) {
  if (opus) return viaOpus(f, cut, top, trace);
  // strict: { solid, full }. Bursts above the solid part are described, not hidden.
  const v = judge(f, cut, top, trace), s = strict;
  if (!s?.solid) return v;
  const high = s.full || top, burst = high - s.solid > 900;
  if (!burst) return v;
  if (!s.on) return { ...v, note: `Most of the song is only solid up to ${KHZ(s.solid)}. Higher sounds are only there some of the time, which can be normal for an MP3, or mean parts come from different sources.` };
  const as = band("mp3", s.solid / 1000)[2], rest = `Higher sounds, up to ${KHZ(high)}, are only there some of the time.`;
  if (v.mood === "bad") return { mood: "bad", title: `Solid quality of about ${as} kbps`, text: `${isLossless(f) ? `This is a ${f.ext.toUpperCase()}` : `It says ${claimed(f)} kbps`}, but most of the song stops at ${KHZ(s.solid)}. ${rest} That can mean it was converted up, or that the music or the encoder rarely uses the top.` };
  return { ...v, text: `Most of the song stops at ${KHZ(s.solid)}. ${rest}` };
}
function viaOpus(f, cut, top, trace) {
  const at = KHZ(OPUS_LINE), br = claimed(f), why = `There is a faint line at ${at}, where Opus begins its highest band. The highs above it are mostly approximated.`;
  if (f.acodec === "opus") { const v = judge(f, cut, top, trace); return { ...v, text: `${v.text} ${why}` }; }
  const from = "YouTube serves most of its music as Opus, usually at 130 to 160 kbps.", over = isLossless(f) || br > 200;
  return { mood: over ? "bad" : "ok", title: over ? "Converted up from Opus" : "Converted from Opus", text: `${isLossless(f) ? `This is a ${f.ext.toUpperCase()}` : br ? `It says ${br} kbps` : "It has been encoded again"}, but the sound was Opus before. ${why} ${from}${over ? " The extra size adds no quality." : ""}`, note: "The line shows the sound went through Opus. It can't show how good the song was before that." };
}
function judge(f, cut, top, trace) {
  const br = claimed(f), name = { mp3: "MP3", aac: "AAC", opus: "Opus", vorbis: "OGG" }[f.acodec] || f.ext.toUpperCase(), khz = (cut || 0) / 1000;
  const as = cut ? band("mp3", khz)[2] : "";
  if (isLossless(f)) {
    if (!cut) return top > 19500 || top > f.rate / 2 - 1500 ? { mood: "good", title: "Looks truly lossless", text: "The sound carries on to the top of the range with no encoder edge." } : { mood: "ok", title: "Nothing suspicious", text: `There is no encoder edge. The recording simply fades out near ${KH(top)}, so a lossy source can't be ruled out.` };
    if (cut >= 19800) return { mood: "ok", title: "Lossless, or a very good MP3 inside", text: `The sound stops at ${KH(cut)}. Some studios filter there, and so do 320 kbps MP3s.` };
    return { mood: "bad", title: "Probably not real lossless", text: `The sound stops sharply at ${KH(cut)}, which points to an MP3 of about ${as} kbps saved as ${f.ext.toUpperCase()}.` };
  }
  if (!cut) return { mood: "ok", title: "No clear edge", text: top > 20300 ? `The highs reach ${KH(top)}, so nothing points to an earlier low-quality copy.` : `The highs fade out gently near ${KH(top)}. That is how the music was made, so the cut-off can't tell you the quality.` };
  if (f.acodec === "opus") return cut > 19000 ? { mood: "good", title: "Normal for Opus", text: "Opus always stops at 20 kHz, whatever the bitrate." } : { mood: "bad", title: "Made from a lower-quality file", text: `Opus normally reaches 20 kHz, but this stops at ${KH(cut)}. The source was probably an MP3 of about ${as} kbps, or similar.` };
  const cap = khz < 11.5 ? 64 : khz < 15.5 ? 112 : khz < 18 ? 160 : khz < 19.1 ? 192 : khz < 19.8 ? 256 : 320, equal = br / (["aac", "vorbis"].includes(f.acodec) ? .8 : 1);
  const extra = trace ? ` The faint specks up to ${KH(trace)} are leftovers from encoding it again, not music.` : "";
  if (equal > cap * (cap <= 160 && (f.acodec === "mp3" || trace) ? 1.15 : 1.45)) return { mood: "bad", title: "Probably converted up", text: `It says ${br} kbps, but the sound stops at ${KH(cut)}, as it would in an MP3 of about ${as} kbps. The extra bitrate adds size, not quality.${extra}` };
  if (equal > cap * 1.1) return { mood: "ok", title: "A little lower than usual", text: `A ${br} kbps ${name} usually reaches higher than ${KH(cut)}. Some encoders and older settings stop here too.` };
  return { mood: "good", title: `Fits a real ${br} kbps ${name}`, text: `The sound stops at ${KH(cut)}, about where that bitrate should.` + (f.acodec === "mp3" && br === 160 && khz < 17 ? " LAME usually reaches 17.3 kHz at 160, while other encoders and 128 kbps sources stop near 16." : "") };
}
