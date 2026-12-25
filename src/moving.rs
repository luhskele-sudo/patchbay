//! Moving covers: a short silent loop that lives inside the song, beside its ordinary cover.
//! Other players don't look for it and keep showing the ordinary one.
use crate::{env::*, grab, images, jobs::{hub, run_ff}, media::{self, Info}, say, server as sv, tags, util::*};
use serde_json::{json, Value};
use std::{fs, path::{Path, PathBuf}, sync::{atomic::{AtomicBool, Ordering::SeqCst}, Arc, Mutex}};

const LONGEST: f64 = 30.0;
const SIDE: i64 = 1080;
/// FLAC has room for 16 MB in one piece, and a library of songs shouldn't double in size.
const WEIGHT: f64 = 10_000_000.0;

fn is_mp4(d: &[u8]) -> bool { d.get(4..8) == Some(b"ftyp") }
/// The ending for data that really moves, or None for a still picture.
pub fn kind(d: &[u8]) -> Option<&'static str> {
    if is_mp4(d) { return Some("mp4") }
    if d.starts_with(b"\x1a\x45\xdf\xa3") { return Some("webm") }
    if d.starts_with(b"GIF8") {
        let mut g = gif::DecodeOptions::new().read_info(d).ok()?;
        return (g.next_frame_info().ok()?.is_some() && g.next_frame_info().ok()?.is_some()).then_some("gif");
    }
    if d.starts_with(b"RIFF") && d.get(8..16) == Some(b"WEBPVP8X") && d.get(20).map_or(false, |f| f & 2 != 0) { return Some("webp") }
    if d.starts_with(b"\x89PNG") && d[..d.len().min(4096)].windows(4).any(|w| w == b"acTL") { return Some("apng") }
    None
}

/// Make the loop: square from the middle, silent, and small enough to keep in a song.
fn make(i: &Info, from: f64, len: f64, out: &Path, on: &dyn Fn(f64)) -> Res<()> {
    if i.kind == "audio" || (i.kind == "image" && i.frames.unwrap_or(1) < 2) { say!("That picture doesn't move. Choose a GIF, an animated picture or a video") }
    let dir = tmpdir().join(format!("loop{}", hex(5)));
    let r = (|| {
        let (mut a, mut total) = (vec![], i.duration);
        let picture = i.kind == "image";
        if picture { fs::create_dir_all(&dir)?; total = images::unroll(&i.path, &dir)?; }                      // FFmpeg can't open every animated picture itself
        let from = from.clamp(0.0, (total - 0.1).max(0.0));
        let len = if len > 0.0 { len } else { LONGEST }.min(total - from).clamp(0.05, LONGEST);
        // a loop that is over in a blink is written out a few times, because starting again takes the window a moment
        let whole = from < 0.01 && len > total - 0.05;
        let times = if whole && len < 6.0 { (6.0 / len).ceil() } else { 1.0 };
        let all = if whole { total } else { len } * times;
        if times > 1.0 { if i.ext == "gif" { a.extend(["-ignore_loop", "0"].map(s)) } else { a.extend(["-stream_loop", "-1"].map(s)) } }
        if from > 0.0 { a.extend([s("-ss"), format!("{from:.3}")]) }
        let list = dir.join("list.txt").to_string_lossy().into_owned();
        a.extend(if picture { vec![s("-f"), s("concat"), s("-safe"), s("0"), s("-i"), list] } else { vec![s("-i"), i.path.clone()] });
        let side = i.w.min(i.h).min(SIDE).max(16) / 2 * 2;
        // these pictures time their frames in hundredths of a second, and repeated frames cost nothing
        let fps = if picture || i.animated { 50.0 } else { i.fps.clamp(1.0, 60.0) };
        let mut vf = if picture { vec![] } else { media::color_prep(i) };
        if i.sar { vf.push(s("scale=trunc(iw*sar/2)*2:ih")) }
        vf.extend([s("crop=w='min(iw,ih)':h='min(iw,ih)'"), format!("scale={side}:{side}:flags=lanczos:out_color_matrix=bt709:out_range=tv"), s("setsar=1"), format!("fps={fps:.4}"), s("format=yuv420p"), s("setparams=range=tv:colorspace=bt709:color_trc=bt709:color_primaries=bt709")]);
        let rate = (WEIGHT * 8.0 / all / 1000.0 * 0.92).min(9000.0) as i64;
        a.extend([s("-t"), format!("{all:.3}"), s("-map"), s("0:v:0"), s("-an"), s("-sn"), s("-dn"), s("-map_metadata"), s("-1"), s("-vf"), vf.join(","), s("-c:v"), s("libx264"), s("-preset"), s("faster"), s("-crf"), s("19"), s("-maxrate"), format!("{rate}k"), s("-bufsize"), format!("{rate}k"), s("-movflags"), s("+faststart"), s("-f"), s("mp4"), out.to_string_lossy().into_owned()]);
        run_ff(&a, all, on, None).map(|_| ())
    })();
    let _ = fs::remove_dir_all(&dir);
    r
}
/// The loop's first frame, for songs that have no cover yet.
fn still(film: &Path, out: &Path) -> Res<()> { run_ff(&["-i", &film.to_string_lossy(), "-map", "0:v:0", "-frames:v", "1", "-update", "1", "-q:v", "2", &out.to_string_lossy()], 0.0, &|_| {}, None).map(|_| ()) }

/// A file the window can play for the moving cover inside a song.
pub fn film(song: &str) -> Res<PathBuf> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let d = tags::moving(&tags::open(song)?).ok_or(Fail::Msg(s("No moving cover")))?;
    let (name, k) = (tags::mark(&d).replace('-', "x"), kind(&d).unwrap_or("mp4"));
    let dir = tmpdir().join("moving");
    fs::create_dir_all(&dir)?;
    if k == "mp4" {
        let f = dir.join(format!("{name}.mp4"));
        if !f.is_file() {
            let part = dir.join(format!("{}.part", hex(4)));
            fs::write(&part, d)?;
            fs::rename(&part, &f)?;
            // only the last few are worth keeping
            let mut old: Vec<_> = fs::read_dir(&dir)?.flatten().filter_map(|f| Some((f.metadata().ok()?.modified().ok()?, f.path()))).collect();
            old.sort();
            while old.len() > 8 { let _ = fs::remove_file(old.remove(0).1); }
        }
        return Ok(f);
    }
    // a GIF used as the cover: made playable once and remembered
    let f = data().join("thumbs").join(format!("{name}.mp4"));
    if f.is_file() { return Ok(f) }
    fs::create_dir_all(data().join("thumbs"))?;
    let (raw, part) = (dir.join(format!("{}.{k}", hex(4))), data().join("thumbs").join(format!("{}.part", hex(4))));
    fs::write(&raw, d)?;
    let r = media::probe(&raw.to_string_lossy()).and_then(|i| make(&i, 0.0, 0.0, &part, &|_| {}));
    let _ = fs::remove_file(&raw);
    if r.is_err() { let _ = fs::remove_file(&part); }
    r?;
    fs::rename(&part, &f)?;
    Ok(f)
}

static GET: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);
pub fn handle(name: &str, b: &Value) -> Res<Value> {
    Ok(match name {
        "movingmake" => {
            let i = sv::get(text(b, "id"))?.get();
            let (f, p) = (tmpdir().join(format!("loop{}.mp4", hex(5))), tmpdir().join(format!("loop{}.jpg", hex(5))));
            make(&i, num(b, "from", 0.0), num(b, "len", 0.0), &f, &|p| hub().send(json!({"type": "moving", "p": p})))?;
            still(&f, &p)?;
            let size = fs::metadata(&f)?.len();
            if size > 15_000_000 { say!("That turned out too large to keep in a song. Choose a shorter part") }
            json!({"film": sv::register(&f.to_string_lossy(), true)?, "still": sv::register(&p.to_string_lossy(), true)?, "size": size})
        }
        "movingget" => {                               // the picture of a video on the web, without its sound
            let u = text(b, "url").trim();
            if !grab::link(u) { say!("That isn't a web link") }
            let mine = Arc::new(AtomicBool::new(false));
            if let Some(o) = GET.lock().unwrap().replace(mine.clone()) { o.store(true, SeqCst) }
            let dir = tmpdir().join(format!("loop{}", hex(5)));
            fs::create_dir_all(&dir)?;
            let f = grab::silent(u, &dir, &|| mine.load(SeqCst), &|p| hub().send(json!({"type": "moving", "p": p})))?;
            sv::register(&f, true)?
        }
        "movingstop" => { if let Some(o) = GET.lock().unwrap().take() { o.store(true, SeqCst) } json!({}) }
        _ => return Err(Fail::Other(format!("Unknown request {name}"))),
    })
}
/// What to put in a song: nothing new, none at all, or a loop made by "movingmake".
pub fn wanted(id: &str) -> Res<tags::Cover> {
    Ok(match id {
        "" => tags::Cover::Keep, "none" => tags::Cover::Remove,
        id => { let d = fs::read(sv::get(id)?.get().path)?; if !is_mp4(&d) { say!("That isn't a moving cover") } tags::Cover::Put(Arc::new(d)) }
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn kinds() {
        let g = |n: usize| { let mut o = vec![]; { let mut e = gif::Encoder::new(&mut o, 2, 2, &[0, 0, 0, 255, 255, 255]).unwrap(); for _ in 0..n { e.write_frame(&gif::Frame::from_indexed_pixels(2, 2, vec![0, 1, 0, 1], None)).unwrap() } } o };
        assert_eq!((super::kind(&g(1)), super::kind(&g(2))), (None, Some("gif")));
        assert_eq!(super::kind(b"\0\0\0\x20ftypisom"), Some("mp4"));
        assert_eq!(super::kind(b"\xff\xd8\xff\xe0 a photo"), None);
        assert_eq!(super::kind(b""), None);
    }
}
