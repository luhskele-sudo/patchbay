//! Music videos behind the music. Finds a song's official video, then compares the sound of the two, because videos often have an intro, a scene in the middle or another ending.
//! The window plays the picture silently and uses the answer to know which moment belongs to which.
use crate::{artists, env::*, library, quality::{Fft, N}, say, stream, util::*};
use serde_json::{json, Value};
use sha1::Digest;
use std::{fs, io::Read, path::{Path, PathBuf}, process::Stdio, sync::{atomic::{AtomicU64, Ordering::SeqCst}, Mutex}};

const RATE: usize = 8000;
const HOP: usize = 160;                                  // 50 moments a second
const FPS: f64 = (RATE / HOP) as f64;
/// How far a video may be behind or ahead of its song, in moments. The search only lets in videos up to ten minutes longer.
const EARLY: usize = 60 * 50;
const LATE: usize = 480 * 50;
const BLOCK: usize = 25;
/// Longer than this isn't a song with a video.
const LONGEST: f64 = 900.0;

// ---------------------------------------------------------------- what a moment sounds like
/// Every moment as 32 yes-or-no answers about how its tones are changing, which survive another codec or loudness. None where it's silent.
fn prints(f: &Path) -> Res<Vec<Option<u32>>> {
    let (rate, most) = (RATE.to_string(), (LONGEST + 600.0).to_string());
    let mut p = ff_cmd(&["-v", "error", "-i", &f.to_string_lossy(), "-map", "0:a:0", "-t", &most, "-ac", "1", "-ar", &rate, "-f", "f32le", "-"])?.stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
    let mut b = vec![]; let r = p.stdout.take().unwrap().read_to_end(&mut b); let _ = p.wait(); r?;
    let x: Vec<f32> = b.chunks_exact(4).map(|c| f32::from_le_bytes(c.try_into().unwrap())).collect();
    Ok(read(&x))
}
fn read(x: &[f32]) -> Vec<Option<u32>> {
    let fft = Fft::new();
    let edge: Vec<usize> = (0..=33).map(|i| (250.0 * (3000.0f64 / 250.0).powf(i as f64 / 33.0) / RATE as f64 * N as f64).round() as usize).collect();
    // two moments at a time: one as the real part and one as the imaginary
    let n = if x.len() < N { 0 } else { (x.len() - N) / HOP + 1 };
    let (mut e, mut loud) = (vec![[0f64; 33]; n], vec![false; n]);
    for i in (0..n).step_by(2) {
        let (a, c) = (i * HOP, if i + 1 < n { (i + 1) * HOP } else { i * HOP });
        let z = fft.run(&(0..N).map(|k| (x[a + k] as f64 * fft.win[k], x[c + k] as f64 * fft.win[k])).collect::<Vec<_>>());
        for (j, at) in [(0, i), (1, i + 1)] {
            if at >= n { break }
            loud[at] = x[at * HOP..at * HOP + N].iter().map(|v| (v * v) as f64).sum::<f64>() / N as f64 > 1e-6;          // -60 dB
            for b in 0..33 {
                e[at][b] = (edge[b]..edge[b + 1].max(edge[b] + 1)).map(|k| { let ((r, i), (s, t)) = (z[k], z[N - k]); if j == 0 { (r + s).powi(2) + (i - t).powi(2) } else { (i + t).powi(2) + (s - r).powi(2) } }).sum::<f64>().max(1e-12).ln();
            }
        }
    }
    (0..n).map(|t| (t >= 2 && loud[t]).then(|| (0..32).fold(0u32, |w, b| w << 1 | ((e[t][b] - e[t][b + 1]) - (e[t - 2][b] - e[t - 2][b + 1]) > 0.0) as u32))).collect()
}

// ---------------------------------------------------------------- lining them up
/// Which stretch of the song belongs where in the video, as (from, to, how much later the video has it) in seconds, and how much of the song was found there.
fn align(song: &[Option<u32>], film: &[Option<u32>]) -> (Vec<(f64, f64, f64)>, f64) {
    const NONE: f32 = 0.115;                               // what "not in the video" is worth; chance alone stays below it
    const JUMP: f32 = 1.6;                                 // and what a cut has to be worth, so that a repeated beat doesn't count as one
    const LEAVE: f32 = 0.6;
    let (blocks, lags) = (song.len() / BLOCK, EARLY + film.len().min(LATE));
    if blocks < 8 || film.len() < BLOCK * 8 { return (vec![], 0.0) }
    let nowhere = lags;
    let mut best = vec![0f32; lags + 1];
    let mut from: Vec<u32> = Vec::with_capacity(blocks);     // the best place to come from, for those who jumped
    let mut moved = vec![0u8; blocks * (lags + 1)];
    let mut heard = vec![false; blocks];
    for b in 0..blocks {
        let (top, at) = best[..lags].iter().enumerate().fold((f32::MIN, 0), |m, (i, v)| if *v > m.0 { (*v, i) } else { m });
        let here = &song[b * BLOCK..(b + 1) * BLOCK];
        heard[b] = here.iter().flatten().count() * 2 > BLOCK;
        from.push(at as u32);
        let (out, row) = (best[nowhere], &mut moved[b * (lags + 1)..(b + 1) * (lags + 1)]);
        for l in 0..lags {
            let s = if !heard[b] { 0.0 } else {
                let (mut same, mut n) = (0u32, 0u32);
                for (k, w) in here.iter().enumerate() { let t = (b * BLOCK + k + l).wrapping_sub(EARLY); if let (Some(w), Some(Some(v))) = (w, film.get(t)) { same += 32 - (w ^ v).count_ones(); n += 32 } }
                if n as usize >= BLOCK * 16 { same as f32 / n as f32 - 0.5 } else { 0.0 }
            };
            let (stay, jump, back) = (best[l], top - JUMP, out - LEAVE);
            row[l] = if stay >= jump && stay >= back { 0 } else if jump >= back { 1 } else { 2 };
            best[l] = stay.max(jump).max(back) + s;
        }
        row[nowhere] = (top - LEAVE > out) as u8;
        best[nowhere] = out.max(top - LEAVE) + if heard[b] { NONE } else { 0.0 };
    }
    let mut l = (0..=lags).fold(0, |m, i| if best[i] > best[m] { i } else { m });
    let mut way = vec![0; blocks];
    for b in (0..blocks).rev() {
        way[b] = l;
        l = match moved[b * (lags + 1) + l] { 0 => l, 2 => nowhere, _ => from[b] as usize };
    }
    let all = heard.iter().filter(|h| **h).count().max(1);
    let found = way.iter().zip(&heard).filter(|(w, h)| **h && **w != nowhere).count();
    let mut o: Vec<(f64, f64, f64)> = vec![];
    for (b, w) in way.iter().enumerate().filter(|(_, w)| **w != nowhere) {
        let (a, z, off) = ((b * BLOCK) as f64 / FPS, ((b + 1) * BLOCK) as f64 / FPS, (*w as f64 - EARLY as f64) / FPS);
        match o.last_mut() { Some(x) if (x.2 - off).abs() < 0.001 => x.1 = z, _ => o.push((a, z, off)) }
    }
    // a moment or two of drift is the grid, not a cut
    let mut i = 1;
    while i < o.len() { if (o[i].2 - o[i - 1].2).abs() < 0.07 { if o[i].1 - o[i].0 > o[i - 1].1 - o[i - 1].0 { o[i - 1].2 = o[i].2 } o[i - 1].1 = o[i].1; o.remove(i); } else { i += 1 } }
    (o, found as f64 / all as f64)
}

#[cfg(feature = "testing")]
pub fn fit(a: &str, b: &str) -> Res<Value> { let (m, share) = align(&prints(Path::new(a))?, &prints(Path::new(b))?); Ok(json!({"map": m, "share": share})) }

// ---------------------------------------------------------------- finding the video
struct Song { title: String, by: String, secs: f64, web: String, file: String }
fn song(b: &Value) -> Res<Song> {
    let (web, id) = (s(text(b, "web")), text(b, "id"));
    let file = if web.is_empty() { library::file(id)? } else { s("") };
    Ok(Song { title: s(text(b, "title")), by: s(text(b, "by")), secs: num(b, "secs", 0.0), web, file })
}
fn kept(x: &Song) -> PathBuf {
    let k = if x.web.is_empty() { format!("{}|{}|{}", x.title.to_lowercase(), x.by.to_lowercase(), x.secs.round()) } else { x.web.clone() };
    data().join("clips").join(format!("{}.json", sha1::Sha1::digest(k.as_bytes()).iter().take(10).map(|b| format!("{b:02x}")).collect::<String>()))
}
/// Does this video have the song in it? Then how the two fit together.
fn compare(x: &Song, sound: &[Option<u32>], v: &str) -> Res<Option<Value>> {
    if x.web == v { return Ok(Some(json!([[0.0, x.secs.max(1.0), 0.0]]))) }
    let f = tmp("clip", "");
    let r = stream::sound(v, &f).and_then(|_| prints(&f));
    let _ = fs::remove_file(&f);
    let (map, share) = align(sound, &r?);
    #[cfg(feature = "testing")]
    eprintln!("clip {v}: {share:.2} {map:?}");
    Ok((share >= 0.5).then(|| json!(map)))
}
fn find(x: &Song) -> Res<Value> {
    let l = artists::films(&x.title, &x.by, x.secs)?;
    if l.is_empty() { return Ok(json!({"v": ""})) }
    let sound = if x.web.is_empty() { prints(Path::new(&x.file))? } else {
        let f = tmp("clip", ""); let r = stream::sound(&x.web, &f).and_then(|_| prints(&f)); let _ = fs::remove_file(&f); r?
    };
    let mut bad = None;
    for v in l.iter().take(2) {
        match compare(x, &sound, text(v, "v")) { Ok(Some(m)) => return Ok(json!({"v": v["v"], "t": v["t"], "map": m})), Ok(None) => {} Err(e) => bad = Some(e) }
    }
    bad.map_or(Ok(json!({"v": ""})), Err)
}

pub fn handle(name: &str, b: &Value) -> Res<Value> {
    // one at a time, and only for the song that's playing by then
    static ONE: Mutex<()> = Mutex::new(());
    static LAST: AtomicU64 = AtomicU64::new(0);
    Ok(match name {
        "clipfind" => {
            let x = song(b)?;
            if x.title.trim().is_empty() || x.by.trim().is_empty() || x.secs > LONGEST { return Ok(json!({"v": ""})) }
            let f = kept(&x);
            // videos come out later than their songs, so "none" is asked again after a week
            let old = || fs::read(&f).ok().and_then(|d| serde_json::from_slice::<Value>(&d).ok()).filter(|o| on(o, "v") || now() - num(o, "at", 0.0) < 7.0 * 86400.0);
            if let Some(o) = old() { return Ok(o) }
            let mine = LAST.fetch_add(1, SeqCst) + 1;
            let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(o) = old() { return Ok(o) }
            if LAST.load(SeqCst) != mine { return Err(Fail::Cancelled) }
            let o = with(&find(&x)?, &[("at", json!(now()))]);
            let _ = fs::create_dir_all(data().join("clips"));
            let part = f.with_extension(hex(3)); if fs::write(&part, o.to_string()).is_ok() && fs::rename(&part, &f).is_err() { let _ = fs::remove_file(part); }
            o
        }
        _ => return Err(Fail::Other(format!("Unknown request {name}"))),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Notes that never repeat, over a beat that always does.
    fn tune(secs: usize, seed: u32) -> Vec<f32> {
        let mut r = seed; let mut next = move || { r ^= r << 13; r ^= r >> 17; r ^= r << 5; r };
        let mut o = vec![0f32; secs * RATE];
        for n in 0..secs * 4 {
            let (f, g) = (260.0 * 2f32.powf((next() % 30) as f32 / 12.0), 260.0 * 2f32.powf((next() % 30) as f32 / 12.0));
            for k in 0..RATE / 4 { let t = k as f32 / RATE as f32; o[n * RATE / 4 + k] = (1.0 - t * 3.0) * 0.2 * ((f * t * 6.2832).sin() + (g * t * 6.2832).sin()) + 0.3 * (-t * 30.0).exp() * ((900.0 - (n % 4) as f32 * 150.0) * t * 6.2832).sin() }
        }
        o
    }
    #[test]
    fn lines_up() {
        let a = tune(60, 7);
        let mut film = tune(12, 99); film.extend(&a[..30 * RATE]); film.extend(tune(9, 5)); film.extend(&a[30 * RATE..]);      // an intro, and a scene in the middle
        film.iter_mut().for_each(|v| *v *= 0.4);
        let (m, share) = align(&read(&a), &read(&film));
        assert!(share > 0.9, "{share} {m:?}"); assert_eq!(m.len(), 2, "{m:?}");
        assert!((m[0].2 - 12.0).abs() < 0.05 && (m[1].2 - 21.0).abs() < 0.05 && (m[1].0 - 30.0).abs() < 1.1, "{m:?}");
        let (m, share) = align(&read(&a), &read(&tune(70, 1234)));
        assert!(share < 0.3, "{share} {m:?}");
        assert!(read(&[0.0; 20000]).iter().all(|x| x.is_none()));
    }
}
