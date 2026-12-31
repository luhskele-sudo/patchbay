//! Working out how good a file really is, and what to encode it at.
//! The window uses the same rules in quality.js; change both together.
use crate::{env::{ff_cmd, setting}, media::Info, util::*};
use serde_json::{json, Value};
use std::{io::Read, process::Stdio, sync::Mutex};

pub const N: usize = 2048;
const STEPS: [i64; 11] = [48, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
// Where MP3 encoders stop, in kHz, and the bitrate that points to (measured with LAME).
const CAPS: [(f64, i64); 7] = [(11.5, 64), (15.5, 112), (17.0, 160), (18.0, 160), (19.1, 192), (19.8, 256), (99.0, 320)];

/// Roughly how many bits each codec needs for the same result, with MP3 as 1.
fn need(c: &str) -> f64 { match c { "mp2" => 1.4, "aac" | "vorbis" => 0.8, "opus" => 0.65, "wmav1" => 1.1, "ac3" => 1.2, _ => 1.0 } }
pub fn codec(fmt: &str) -> Option<&'static str> { Some(match fmt { "mp3" => "mp3", "m4a" | "aac" => "aac", "opus" => "opus", "ogg" => "vorbis", "wma" => "wmav2", _ => return None }) }

pub struct Fft { tw: Vec<(f64, f64)>, rev: Vec<usize>, pub win: Vec<f64> }
impl Fft {
    pub fn new() -> Self {
        let pi2 = 2.0 * std::f64::consts::PI;
        Fft { tw: (0..N / 2).map(|k| { let a = -pi2 * k as f64 / N as f64; (a.cos(), a.sin()) }).collect(),
              rev: (0..N).map(|i| (i as u32).reverse_bits() as usize >> (32 - N.trailing_zeros())).collect(), win: (0..N).map(|i| 0.5 - 0.5 * (pi2 * i as f64 / N as f64).cos()).collect() }
    }
    pub fn run(&self, x: &[(f64, f64)]) -> Vec<(f64, f64)> {
        let mut a: Vec<_> = self.rev.iter().map(|i| x[*i]).collect();
        let mut size = 2;
        while size <= N {
            let (half, step) = (size / 2, N / size);
            for c in a.chunks_exact_mut(size) {
                let (lo, hi) = c.split_at_mut(half);
                for k in 0..half {
                    let ((wr, wi), (br, bi), u) = (self.tw[k * step], hi[k], lo[k]);
                    let t = (br * wr - bi * wi, br * wi + bi * wr);
                    lo[k] = (u.0 + t.0, u.1 + t.1);
                    hi[k] = (u.0 - t.0, u.1 - t.1);
                }
            }
            size *= 2;
        }
        a
    }
}

pub fn is_lossless(i: &Info) -> bool {
    let c = i.acodec.as_deref().unwrap_or("");
    ["flac", "alac", "ape", "wavpack", "tta", "truehd", "mlp", "wmalossless"].contains(&c) || c.starts_with("pcm_") || c.starts_with("dsd")
}

/// Levels in dB for each of 1025 steps, from moments across the file:
/// the average, the level held for the chosen share of the song, and the average of the
/// levels themselves from four times as many moments, which is what shows Opus's line.
fn spectrum(i: &Info, share: f64) -> Res<Option<(Vec<f64>, Vec<f64>, Vec<f64>)>> {
    let d = i.duration.max(0.1);
    let mut p = ff_cmd(&["-v", "error", "-i", &i.path, "-map", "0:a:0", "-ac", "2", "-f", "f32le", "-"])?.stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
    let mut o = std::io::BufReader::with_capacity(1 << 18, p.stdout.take().unwrap());
    let (gap, mut at_n) = ((d * i.rate as f64 / 96.0) as usize, 0usize);
    let (every, main) = if gap >= 4 * N { (gap / 4 * 8, 4) } else { (N.max(gap) * 8, 1) };
    let fft = Fft::new();
    let half = N / 2 + 1;
    let (mut total, mut each): (Vec<f64>, Vec<Vec<f32>>) = (vec![0.0; half], vec![]);
    let (mut usual, mut heard) = (vec![0.0; half], 0usize);
    let mut buf = vec![0u8; N * 8];
    while o.read_exact(&mut buf).is_ok() {
        let x: Vec<f32> = buf.chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect();
        if x.iter().fold(0f32, |m, v| m.max(v.abs())) > 0.004 {             // leave out near silence
            let z = fft.run(&(0..N).map(|k| (x[2 * k] as f64 * fft.win[k], x[2 * k + 1] as f64 * fft.win[k])).collect::<Vec<_>>());
            let e: Vec<f64> = (0..half).map(|k| { let (a, b) = (z[k], z[(N - k) % N]); a.0 * a.0 + a.1 * a.1 + b.0 * b.0 + b.1 * b.1 }).collect();       // left and right together
            usual.iter_mut().zip(&e).for_each(|(t, v)| *t += (10.0 * (v / ((N * N) as f64 / 4.0) + 1e-15).log10()).max(-120.0));
            heard += 1;
            if at_n % main == 0 {
                total.iter_mut().zip(&e).for_each(|(t, v)| *t += v);
                each.push(e.into_iter().map(|v| v as f32).collect());
            }
        }
        at_n += 1;
        let skip = (every - N * 8) as u64;
        if std::io::copy(&mut (&mut o).take(skip), &mut std::io::sink())? < skip { break }
    }
    let _ = p.kill();
    let _ = p.wait();
    let used = each.len();
    if used < 3 { return Ok(None) }
    let at = (used - 1).min((used as f64 * (1.0 - share / 100.0)) as usize);
    let full = (N * N) as f64 / 4.0;
    let held = (0..half).map(|k| { let mut v: Vec<f32> = each.iter().map(|e| e[k]).collect(); v.sort_by(f32::total_cmp); 10.0 * (v[at] as f64 / full + 1e-15).log10() }).collect();
    Ok(Some((total.iter().map(|t| 10.0 * (t / used as f64 / full + 1e-15).log10()).collect(), held, usual.iter().map(|t| t / heard as f64).collect())))
}

/// True if left and right play the same sound, however many channels the file has. What a codec adds to a mono song stays about 60 dB below it; real stereo is rarely 30 below.
pub fn mono(i: &Info) -> Res<bool> {
    let mut p = ff_cmd(&["-v", "error", "-i", &i.path, "-map", "0:a:0", "-ac", "2", "-f", "f32le", "-"])?.stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
    let mut o = p.stdout.take().unwrap();
    let (mut b, mut mid, mut side, mut n) = (vec![0u8; 1 << 18], 0f64, 0f64, 0u64);
    loop {
        let mut k = 0;
        while k < b.len() { match o.read(&mut b[k..]) { Ok(0) | Err(_) => break, Ok(x) => k += x } }
        for f in b[..k].chunks_exact(8) { let (l, r) = (f32::from_le_bytes(f[..4].try_into().unwrap()) as f64, f32::from_le_bytes(f[4..].try_into().unwrap()) as f64); mid += (l + r) * (l + r); side += (l - r) * (l - r); n += 1 }
        if k < b.len() { break }
    }
    let _ = p.wait();
    Ok(n > 0 && mid / n as f64 > 1e-7 && side < mid * 1e-4)                                                        // 40 dB, and not near silence
}

/// (cut, trace) in Hz. cut is where the music stops abruptly. trace is a second,
/// much fainter edge above it: leftovers a later encoder added, not music.
pub fn edges(db: &[f64], rate: f64) -> (Option<f64>, Option<f64>) {
    let bin = rate / 2.0 / (db.len() - 1) as f64;
    let mut cum = vec![0.0];
    for v in db { cum.push(cum[cum.len() - 1] + v.max(-125.0)) }
    let mean = |f0: f64, f1: f64| { let (a, b) = ((f0 / bin).max(0.0) as usize, ((f1 / bin) as usize + 1).min(db.len())); (b > a + 1).then(|| (cum[b] - cum[a]) / (b - a) as f64) };
    // step back down the slope to where it leaves the level of the music
    let settle = |f: f64| { let (level, mut k) = (mean(f - 2300.0, f - 1200.0).unwrap_or(0.0), (f / bin) as usize); while k > 2 && (cum[k + 2] - cum[k - 1]) / 3.0 < level - 12.0 { k -= 1 } round(k as f64 * bin) };
    let mut found: Vec<(f64, f64)> = vec![];
    let mut f = 4000.0;
    while f < rate / 2.0 - 350.0 {
        if let (Some(lo), Some(hi)) = (mean(f - 800.0, f - 100.0), mean(f + 100.0, (f + 800.0).min(rate / 2.0 - 50.0))) {
            if lo > -112.0 && lo - hi > 13.0 && mean(f + 100.0, rate / 2.0 - 50.0).map_or(false, |m| lo - m > 13.0) {
                match found.last_mut() { Some(l) if f - l.0 <= 700.0 => if lo - hi > l.1 { *l = (f, lo - hi) }, _ => found.push((f, lo - hi)) }
            }
        }
        f += bin;
    }
    let Some(last) = found.last().copied() else { return (None, None) };
    // Real encoders lose under 3 dB at 16 kHz and keep going. A cliff of 15 dB or more is where the music ends.
    let main = found.iter().find(|x| x.1 >= 15.0 && x.0 >= 10000.0).copied().unwrap_or(last);
    let cut = settle(main.0);
    if cut >= 20600.0 { return (None, None) }
    (Some(cut), (last.0 - main.0 > 700.0).then(|| settle(last.0)))
}

/// Opus codes 15.6 to 20 kHz as one band and mostly guesses what is in it, which leaves a small step
/// at 15.6 kHz that stays when the file is converted again. Same steps as opusLine in quality.js.
pub fn opus_line(db: &[f64], rate: f64) -> Option<f64> {
    const LINE: f64 = 15600.0;
    if rate < 40000.0 { return None }
    let bin = rate / 2.0 / (db.len() - 1) as f64;
    let gap = (bin * 1.3).max(25.0);
    let mean = |a: f64, b: f64| { let v = &db[(a / bin).ceil() as usize..=(b / bin) as usize]; v.iter().map(|x| x.max(-120.0)).sum::<f64>() / v.len() as f64 };
    if mean(LINE + 100.0, LINE + 700.0) < -108.0 { return None }
    let mid = |mut v: Vec<f64>| { v.sort_by(f64::total_cmp); let h = v.len() / 2; if v.len() % 2 == 1 { v[h] } else { (v[h - 1] + v[h]) / 2.0 } };
    let drop = |w: f64| {
        let (mut at, mut near) = (-99f64, vec![]);
        for d in (-900..=900i32).step_by(20) {
            let f = LINE + d as f64;
            let v = mean(f - w, f - gap) - mean(f + gap, f + w);
            if d.abs() <= 40 { at = at.max(v) } else if d.abs() >= 140 { near.push(v) }
        }
        let (m, top) = (mid(near.clone()), near.iter().all(|v| at >= *v));
        (at - m, (mid(near.iter().map(|v| (v - m).abs()).collect()) * 1.48).max(0.05), top)
    };
    let (a, b) = (drop(200.0), drop(600.0));
    (a.2 && a.0 >= 2.0 && a.0 >= a.1 * 2.5 && b.0 >= 1.5).then_some(LINE)
}

#[derive(Default, Clone, Debug)]
pub struct Judged { share: f64, pub full: Option<f64>, pub solid: Option<f64>, pub trace: Option<f64>, pub top: f64, pub opus: Option<f64> }
/// What was found out about a file, kept until the settings ask for something else.
pub fn measure(i: &Info, kept: &Mutex<Option<Judged>>) -> Res<Judged> {
    let share = num(&json!({"s": setting("share")}), "s", 50.0);
    let mut k = kept.lock().unwrap();
    if let Some(j) = k.as_ref().filter(|j| j.share == share) { return Ok(j.clone()) }
    let mut j = Judged { share, ..Default::default() };
    if let Some((avg, held, usual)) = spectrum(i, share)? {
        j.opus = opus_line(&usual, i.rate as f64);
        (j.full, j.trace) = edges(&avg, i.rate as f64);
        j.solid = match (edges(&held, i.rate as f64).0, j.full) { (Some(s), Some(f)) => Some(s.min(f)), (Some(s), None) => Some(s), (None, f) => f };
        j.top = (1..avg.len()).rev().find(|n| avg[*n] > -100.0).unwrap_or(0) as f64 * i.rate as f64 / N as f64;
    }
    *k = Some(j.clone());
    Ok(j)
}
impl Judged { fn cutoff(&self) -> Option<f64> { if truthy(&setting("strict")) { self.solid } else { self.full } } }

fn cap(hz: Option<f64>) -> i64 { hz.map_or(320, |h| CAPS.iter().find(|c| h / 1000.0 < c.0).map_or(320, |c| c.1)) }
pub fn source_rate(i: &Info) -> f64 { if i.abitrate > 0 { i.abitrate as f64 } else if i.kind == "audio" && i.bitrate > 0 { i.bitrate as f64 } else { 160.0 } }
/// True if the file claims clearly more than its sound supports.
fn inflated(i: &Info, j: &Judged) -> bool {
    let src = i.acodec.as_deref().unwrap_or("");
    let Some(hz) = j.cutoff() else { return false };
    if src == "opus" { return false }
    if is_lossless(i) { return hz < 19800.0 }
    let (limit, equal) = (cap(Some(hz)) as f64, source_rate(i) / need(src));
    equal > limit * if limit <= 160.0 && (src == "mp3" || j.trace.is_some()) { 1.15 } else { 1.45 }
}

/// One number for choosing between copies of a song, higher is better, and what was heard.
pub fn rate(i: &Info) -> Res<Value> {
    let j = measure(i, &Mutex::new(None))?;
    let (hz, fooled) = (j.cutoff(), inflated(i, &j));
    let real = cap(hz) as f64;
    let score = if is_lossless(i) { if fooled { real } else { 1000.0 + (i.rate as f64 / 1000.0).min(192.0) } } else { (source_rate(i) / need(i.acodec.as_deref().unwrap_or(""))).min(if i.acodec.as_deref() == Some("opus") { 400.0 } else { real * 1.3 }) };
    Ok(json!({"score": round(score), "cut": hz, "fooled": fooled}))
}

pub struct Plan { pub kbps: i64, pub cutoff: Option<f64>, pub copy: bool, pub fooled: bool }
/// What 'Match original' means for this file and format.
pub fn plan(i: &Info, kept: &Mutex<Option<Judged>>, fmt: &str) -> Res<Option<Plan>> {
    let (Some(codec), Some(src)) = (codec(fmt), i.acodec.as_deref()) else { return Ok(None) };
    let (loss, j) = (is_lossless(i), measure(i, kept)?);
    let hz = j.cutoff();
    let limit = if src != "opus" { cap(hz) } else { 320 } as f64;
    let mut want = if loss { limit } else { (source_rate(i) / need(src)).min(limit.max(64.0)) } * need(codec);
    if !loss && codec != src { want *= 1.15 }                    // a little room, since squeezing twice always costs something
    let top = if fmt == "opus" || fmt == "wma" { 256 } else { 320 };
    if src == codec && !loss { want = want.min(source_rate(i)) }
    let kbps = STEPS.iter().copied().find(|s| *s as f64 >= want * 0.97).unwrap_or(320).min(top);
    Ok(Some(Plan { kbps, cutoff: hz, copy: src == codec, fooled: inflated(i, &j) }))
}
impl Plan { pub fn json(p: Option<Plan>) -> Value { p.map_or(json!({"kbps": 0, "why": ""}), |p| json!({"kbps": p.kbps, "cutoff": p.cutoff, "copy": p.copy, "fooled": p.fooled})) } }
