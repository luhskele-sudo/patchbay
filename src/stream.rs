//! Playing songs and music videos from artist pages without saving them. yt-dlp finds where the sound and picture are; this passes them on to the window a piece at a time.
use crate::{artists, grab, media::re, say, server::Out, util::*};
use serde_json::{json, Value};
use std::{collections::HashMap, io::Read, path::PathBuf, sync::{atomic::{AtomicBool, Ordering::SeqCst}, Arc, Mutex, OnceLock}, time::Duration};

/// One stream on YouTube's side.
struct Track { url: String, head: Vec<(String, String)>, mime: &'static str, height: i64 }
/// Everything known about one song or video. The links stop working after a few hours.
pub struct Film { sound: Option<Track>, light: Option<Track>, normal: Option<Track>, hd: Option<Track>, until: f64 }
impl Film { fn part(&self, q: &str) -> Option<&Track> { match q { "hd" => self.hd.as_ref().or(self.normal.as_ref()), "normal" => self.normal.as_ref(), "light" => self.light.as_ref().or(self.sound.as_ref()), _ => self.sound.as_ref() } } }

type Slot = Arc<Mutex<Option<(f64, Result<Arc<Film>, String>)>>>;
fn slots() -> &'static Mutex<HashMap<String, Slot>> { static M: OnceLock<Mutex<HashMap<String, Slot>>> = OnceLock::new(); M.get_or_init(Default::default) }
fn valid(v: &str) -> bool { v.len() == 11 && v.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') }

// ---------------------------------------------------------------- finding it
fn track(f: &Value) -> Track {
    let mime = match (text(f, "ext"), text(f, "vcodec")) { ("webm", "none") => "audio/webm", ("webm", _) => "video/webm", (_, "none") => "audio/mp4", _ => "video/mp4" };
    let head = at(f, "http_headers").as_object().into_iter().flatten().filter(|(k, _)| !["accept-encoding", "range", "host"].contains(&k.to_lowercase().as_str())).map(|(k, v)| (k.clone(), plain(v))).collect();
    Track { url: s(text(f, "url")), head, mime, height: num(f, "height", 0.0) as i64 }
}
/// Choose from what yt-dlp lists: the best sound, a light picture and a sharp one.
fn choose(v: &Value) -> Film {
    let none = |f: &Value, k: &str| ["none", ""].contains(&text(f, k));
    let l: Vec<&Value> = at(v, "formats").as_array().map_or(vec![], |a| a.iter().filter(|f| text(f, "protocol") == "https" && !on(f, "has_drm") && text(f, "url").starts_with("http")).collect());
    // dubbed sound says so with a lower language preference, and "drc" is squashed for quiet listening
    let sound = l.iter().filter(|f| none(f, "vcodec") && !none(f, "acodec")).max_by(|a, b| { let k = |f: &Value| (num(f, "language_preference", -1.0), if text(f, "format_id").contains("drc") { 0.0f64 } else { 1.0 }, num(f, "tbr", 0.0) * if text(f, "acodec") == "opus" { 1.2 } else { 1.0 }); let (a, b) = (k(a), k(b)); a.0.total_cmp(&b.0).then(a.1.total_cmp(&b.1)).then(a.2.total_cmp(&b.2)) })
        .or_else(|| l.iter().find(|f| !none(f, "acodec")));                               // a small video with its sound is better than nothing
    // the smallest copy of that same sound, for comparing instead of listening
    let light = sound.and_then(|b| l.iter().filter(|f| none(f, "vcodec") && !none(f, "acodec") && num(f, "tbr", 0.0) >= 40.0 && num(f, "language_preference", -1.0) == num(b, "language_preference", -1.0)).min_by(|a, b| num(a, "tbr", 0.0).total_cmp(&num(b, "tbr", 0.0))));
    let kind = |f: &Value| { let c = text(f, "vcodec"); if c.starts_with("avc1") { 3.0f64 } else if c.starts_with("vp") { 2.0 } else { 1.0 } };      // every graphics card plays the first without effort
    let pic = |most: f64| l.iter().filter(|f| !none(f, "vcodec") && (1.0..=most).contains(&num(f, "height", 0.0).min(num(f, "width", 1e9)))).max_by(|a, b| { let k = |f: &Value| (num(f, "height", 0.0), kind(f), if none(f, "acodec") { 1.0f64 } else { 0.0 }, num(f, "tbr", 0.0)); let (a, b) = (k(a), k(b)); a.0.total_cmp(&b.0).then(a.1.total_cmp(&b.1)).then(a.2.total_cmp(&b.2)).then(a.3.total_cmp(&b.3)) }).map(|f| track(f));
    let until = l.iter().filter_map(|f| re!(r"[?&]expire=(\d+)").captures(text(f, "url")).and_then(|m| m[1].parse::<f64>().ok())).fold(now() + 5.0 * 3600.0, f64::min) - 600.0;
    Film { sound: sound.map(|f| track(f)), light: light.map(|f| track(f)), normal: pic(360.0).or_else(|| pic(4320.0)), hd: pic(1080.0), until }
}

/// Someone skipping through a list shouldn't leave a crowd of searches behind: past three, the oldest one stops.
static BUSY: Mutex<Vec<Arc<AtomicBool>>> = Mutex::new(vec![]);
fn look(v: &str) -> Res<Film> {
    let mine = Arc::new(AtomicBool::new(false));
    { let mut b = BUSY.lock().unwrap(); b.push(mine.clone()); if b.len() > 3 { b.remove(0).store(true, SeqCst) } }
    let r = grab::page(&format!("https://www.youtube.com/watch?v={v}"), &|| mine.load(SeqCst));
    BUSY.lock().unwrap().retain(|x| !Arc::ptr_eq(x, &mine));
    let j = r.map_err(|e| match e { Fail::Msg(t) => Fail::Msg(t.replace("can't be saved", "can't be played")), e => e })?;
    if on(&j, "is_live") { say!("This is a live broadcast, which can't be played here") }
    let f = choose(&j);
    if f.sound.is_none() { say!("YouTube didn't offer a version Patchbay could play. Updating yt-dlp on the Grab page usually helps") }
    Ok(f)
}
/// Where a song or video is, asked once and remembered while the answer is good. `old` is one that turned out not to work any more.
fn film(v: &str, old: Option<&Arc<Film>>) -> Res<Arc<Film>> {
    if !valid(v) { say!("That isn't a YouTube video") }
    let slot = { let mut m = slots().lock().unwrap(); if m.len() > 400 { m.retain(|_, x| x.try_lock().map_or(true, |x| x.as_ref().map_or(false, |x| x.1.as_ref().map_or(false, |f| f.until > now())))) } m.entry(s(v)).or_default().clone() };
    let mut g = slot.lock().unwrap_or_else(|e| e.into_inner());
    match g.as_ref() {
        Some((_, Ok(f))) if f.until > now() && !old.map_or(false, |o| Arc::ptr_eq(o, f)) => return Ok(f.clone()),
        Some((t, Err(e))) if now() - t < 8.0 => return Err(Fail::Msg(e.clone())),            // the window asks why right after it fails
        _ => {}
    }
    match look(v) {
        Ok(f) => { let f = Arc::new(f); *g = Some((now(), Ok(f.clone()))); Ok(f) }
        Err(Fail::Msg(e)) => { *g = Some((now(), Err(e.clone()))); Err(Fail::Msg(e)) }
        Err(e) => { *g = None; Err(e) }
    }
}

// ---------------------------------------------------------------- passing it on
/// YouTube slows down anyone who asks for a whole file at once, so it is fetched in pieces.
const FIRST: u64 = 1 << 20;
const PIECE: u64 = 6 << 20;
enum Got { Part(Box<dyn Read>, u64, u64), Old, Away }
fn piece(t: &Track, a: u64, b: u64) -> Got {
    let mut q = grab::agent().get(&t.url).config().http_status_as_error(false).build().header("Range", format!("bytes={a}-{b}"));
    for (k, v) in &t.head { q = q.header(k.as_str(), v.as_str()) }
    let Ok(r) = q.call() else { return Got::Away };
    let code = r.status().as_u16();
    let n = |k: &str| r.headers().get(k).and_then(|v| v.to_str().ok()).map(s).unwrap_or_default();
    match code {
        206 => { let c = n("content-range"); let Some(m) = re!(r"bytes (\d+)-(\d+)/(\d+)").captures(&c) else { return Got::Away }; let (x, y, all): (u64, u64, u64) = (m[1].parse().unwrap_or(0), m[2].parse().unwrap_or(0), m[3].parse().unwrap_or(0)); if x != a || y < x { return Got::Away } Got::Part(Box::new(r.into_body().into_reader()), y - x + 1, all) }
        403 | 404 | 410 => Got::Old,
        416 => Got::Part(Box::new(std::io::empty()), 0, 0),
        _ => Got::Away,
    }
}
/// Answer the window's player. It asks from any point on, and is given everything after it. `Ok(false)` means the connection has to close.
pub fn serve(id: &str, q: &str, range: &str, o: &mut Out) -> Result<bool, Fail> {
    let v = unhex(id).filter(|v| valid(v)).ok_or(Fail::Msg(s("That isn't a YouTube video")))?;
    let (a, b) = range.strip_prefix("bytes=").and_then(|r| r.split_once('-')).map_or((0, None), |(x, y)| (x.parse::<u64>().unwrap_or(0), y.parse::<u64>().ok()));
    let mut f = film(&v, None)?;
    let (mut at, mut size, mut tries, mut fresh, mut step) = (a, 0u64, 0, false, FIRST);
    let mut end = b;
    loop {
        let Some(t) = f.part(q) else { say!("There's no picture for this one") };
        let last = (at + step - 1).min(end.unwrap_or(u64::MAX));
        let started = size > 0;
        match piece(t, at, last) {
            Got::Old if !fresh => { fresh = true; f = film(&v, Some(&f))?; continue }
            Got::Old => { if started { return Ok(false) } say!("YouTube refused to play this one. Updating yt-dlp on the Grab page usually helps") }
            Got::Away => { tries += 1; if tries > 3 { if started { return Ok(false) } say!("Couldn't reach YouTube. Check your internet connection") } std::thread::sleep(Duration::from_millis(400 * tries)); continue }
            Got::Part(_, 0, _) => { if !started { let _ = o.start(416, "text/plain", Some(0), ""); } return Ok(!started) }
            Got::Part(mut r, mut left, all) => {
                if !started {
                    size = all; let e = end.unwrap_or(all - 1).min(all - 1); end = Some(e);
                    if o.start(206, t.mime, Some(e - a + 1), &format!("Accept-Ranges: bytes\r\nContent-Range: bytes {a}-{e}/{all}\r\n")).is_err() { return Ok(false) }
                    if o.head_only { return Ok(true) }
                } else if all != size { return Ok(false) }                                // a different file than the one begun
                let mut buf = vec![0; 1 << 16];
                while left > 0 {
                    let n = match r.read(&mut buf[..left.min(1 << 16) as usize]) { Ok(0) | Err(_) => break, Ok(n) => n };
                    if o.put(&buf[..n]).is_err() { return Ok(false) }                             // the window has moved on
                    at += n as u64; left -= n as u64; tries = 0; fresh = false;
                }
                if at > end.unwrap_or(0) { return Ok(true) }
                if left > 0 { tries += 1; if tries > 3 { return Ok(false) } std::thread::sleep(Duration::from_millis(300)) } else { step = PIECE }
            }
        }
    }
}
/// The whole sound in a small copy, for comparing it with another.
pub fn sound(v: &str, to: &std::path::Path) -> Res<()> {
    let mut f = film(v, None)?;
    let (mut o, mut at, mut tries, mut fresh) = (std::fs::File::create(to)?, 0u64, 0, false);
    loop {
        let Some(t) = f.part("light") else { say!("There's no sound to compare") };
        match piece(t, at, at + PIECE - 1) {
            Got::Old if !fresh => { fresh = true; f = film(v, Some(&f))?; o = std::fs::File::create(to)?; at = 0 }
            Got::Part(r, n, all) => {
                let got = std::io::copy(&mut r.take(n), &mut o).unwrap_or(0);
                // what was written of a broken piece is written over
                std::io::Seek::seek(&mut o, std::io::SeekFrom::Start(at + got))?; at += got;
                if n == 0 || at >= all { return Ok(()) }
                if got < n { tries += 1; if tries > 3 { say!("Couldn't reach YouTube. Check your internet connection") } }
            }
            _ => { tries += 1; if tries > 3 { say!("Couldn't reach YouTube. Check your internet connection") } std::thread::sleep(Duration::from_millis(400 * tries)) }
        }
    }
}
fn unhex(h: &str) -> Option<String> { if h.len() % 2 > 0 || !h.is_ascii() { return None } String::from_utf8((0..h.len() / 2).map(|i| u8::from_str_radix(&h[i * 2..i * 2 + 2], 16)).collect::<Result<_, _>>().ok()?).ok() }
/// The cover of something that isn't in the library.
pub fn cover(id: &str) -> Res<PathBuf> { artists::web_photo(&unhex(id).unwrap_or_default()) }

pub fn handle(name: &str, b: &Value) -> Res<Value> {
    Ok(match name {
        "streamopen" => { let f = film(text(b, "v"), None)?; json!({"normal": f.normal.as_ref().map(|t| t.height), "hd": f.hd.as_ref().map(|t| t.height)}) }
        _ => return Err(Fail::Other(format!("Unknown request {name}"))),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn picks() {
        let f = |id: &str, ext: &str, v: &str, a: &str, h: f64, tbr: f64, lang: f64| json!({"format_id": id, "ext": ext, "vcodec": v, "acodec": a, "height": h, "width": h * 1.7, "tbr": tbr, "language_preference": lang, "protocol": "https", "url": format!("https://x/{id}?expire=99999999999")});
        let mut l = vec![f("140", "m4a", "none", "mp4a.40.2", 0.0, 129.5, -1.0), f("251", "webm", "none", "opus", 0.0, 128.9, -1.0), f("251-drc", "webm", "none", "opus", 0.0, 140.0, -1.0), f("251-1", "webm", "none", "opus", 0.0, 150.0, -10.0),
            f("18", "mp4", "avc1.42001E", "mp4a.40.2", 360.0, 444.0, -1.0), f("134", "mp4", "avc1.4D401E", "none", 360.0, 315.0, -1.0), f("243", "webm", "vp9", "none", 360.0, 225.0, -1.0), f("137", "mp4", "avc1.640028", "none", 1080.0, 3000.0, -1.0), f("399", "mp4", "av01.0", "none", 1080.0, 1100.0, -1.0), f("313", "webm", "vp9", "none", 2160.0, 13000.0, -1.0)];
        l.push(json!({"format_id": "96", "protocol": "m3u8_native", "vcodec": "avc1", "acodec": "mp4a", "height": 1080, "url": "https://x/96"}));
        let got = |l: &[Value]| { let c = choose(&json!({"formats": l})); let u = |t: Option<&Track>| t.map_or(s("-"), |t| s(t.url.split(['/', '?']).nth(3).unwrap())); (u(c.sound.as_ref()), u(c.normal.as_ref()), u(c.hd.as_ref())) };
        assert_eq!(got(&l), (s("251"), s("134"), s("137")));
        assert_eq!(got(&l[4..5]), (s("18"), s("18"), s("18")));                         // sometimes this is all there is
        assert_eq!(got(&[]), (s("-"), s("-"), s("-")));
        assert_eq!(unhex("6451").as_deref(), Some("dQ")); assert!(unhex("6g").is_none() && unhex("645").is_none());
        assert!(valid("dQw4w9WgXcQ") && !valid("../../etc/p") && !valid("short"));
    }
}
