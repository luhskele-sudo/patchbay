//! The Player's library: which folders to look in, what was found there, and the marks people leave on songs.
use crate::{env::*, finder, images, jobs::hub, say, server as sv, tags, util::*};
use serde_json::{json, Map, Value};
use sha1::Digest;
use std::{collections::{HashMap, HashSet}, fs, path::{Path, PathBuf}, sync::{atomic::{AtomicBool, Ordering::SeqCst}, Mutex, OnceLock, RwLock}, time::UNIX_EPOCH};

#[derive(Default)]
struct Lib { folders: Vec<String>, extra: Vec<String>, songs: HashMap<String, Song>, marks: Value }
#[derive(Clone, Default)]
struct Song { path: String, mt: f64, size: u64, added: f64, row: Value, loose: bool }

fn lib() -> &'static RwLock<Lib> {
    static L: OnceLock<RwLock<Lib>> = OnceLock::new();
    L.get_or_init(|| {
        let read = |f: &str| fs::read(data().join(f)).ok().and_then(|d| serde_json::from_slice::<Value>(&d).ok()).unwrap_or(json!({}));
        let (v, marks) = (read("library.json"), read("library-marks.json"));
        let list = |k: &str| at(&v, k).as_array().map_or(vec![], |a| a.iter().map(plain).collect());
        let mut songs = HashMap::new();
        for x in at(&v, "songs").as_array().map_or(&[][..], |a| a) { songs.insert(key(text(x, "path")), Song { path: s(text(x, "path")), mt: num(x, "mt", 0.0), size: num(x, "size", 0.0) as u64, added: num(x, "added", 0.0), row: at(x, "row").clone(), loose: false }); }
        RwLock::new(Lib { folders: list("folders"), extra: list("extra"), songs, marks: if marks.is_object() { marks } else { json!({}) } })
    })
}
fn same(p: &str) -> String { if cfg!(windows) { p.replace('/', "\\").to_lowercase() } else { s(p) } }
fn key(p: &str) -> String { sha1::Sha1::digest(same(p).as_bytes()).iter().take(8).map(|x| format!("{x:02x}")).collect() }
fn put(f: &str, v: &Value) { let (a, b) = (data().join(f), data().join(format!("{f}.new"))); if fs::write(&b, v.to_string()).is_ok() { let _ = fs::rename(b, a); } }
fn save() {
    let l = lib().read().unwrap();
    let songs: Vec<Value> = l.songs.values().filter(|x| !x.loose).map(|x| json!({"path": x.path, "mt": x.mt, "size": x.size, "added": x.added, "row": x.row})).collect();
    put("library.json", &json!({"folders": l.folders, "extra": l.extra, "songs": songs}));
}
fn stamp(p: &str) -> Option<(f64, u64)> { let m = fs::metadata(p).ok()?; m.is_file().then(|| (m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0.0, |d| d.as_secs_f64()), m.len())) }
/// Songs only: videos that happen to carry tags stay out.
fn plays(p: &str) -> bool { tags::can_tag(p) && !["mp4", "m4v", "mov", "wmv", "asf", "ogv"].contains(&ext_of(p).as_str()) }

/// The few things the Player shows about a song, under short names because there can be thousands.
fn read(p: &str) -> Value {
    let short = |r: &Map<String, Value>| {
        let f = |k: &str| r.get("f").map_or("", |f| text(f, k));
        let one = |k: &str| f(k).split("\\\\").collect::<Vec<_>>().join(", ");
        let lyr = ["lyrics", "syncedlyrics", "unsyncedlyrics"].iter().any(|k| !f(k).is_empty());
        let v = |k: &str| r.get(k).cloned().unwrap_or(Value::Null);
        let cover = r.get("cover").filter(|c| c.is_object());
        let mut o = json!({"t": one("title"), "a": one("artist"), "al": f("album"), "aa": one("albumartist"), "n": f("track"), "d": f("disc"), "y": cut(f("date"), 4), "g": one("genre"), "ex": f("advisory"), "bpm": f("bpm"), "key": f("initialkey"), "lab": f("publisher"), "com": one("composer"),
            "l": v("length"), "c": v("codec"), "b": v("bitrate"), "r": v("rate"), "ch": v("channels"), "bits": v("bits"), "cv": cover.map(|c| text(c, "key").replace('-', "x")), "cw": cover.map(|c| at(c, "w").clone()), "ly": lyr});
        o.as_object_mut().unwrap().retain(|_, v| !(v.is_null() || v == "" || v == &json!(false)));
        o
    };
    std::panic::catch_unwind(|| tags::row(p)).ok().and_then(|r| r.ok()).map_or(json!({}), |r| short(&r))
}
fn view(id: &str, x: &Song, marks: &Value) -> Value {
    let p = Path::new(&x.path);
    let mut o = x.row.as_object().cloned().unwrap_or_default();
    o.insert(s("id"), json!(id));
    o.insert(s("name"), json!(stem_of(&x.path)));
    o.insert(s("e"), json!(ext_of(&x.path)));
    o.insert(s("dir"), json!(p.parent().map_or(s(""), |d| d.to_string_lossy().into_owned())));
    o.insert(s("ad"), json!(x.added as u64));
    o.insert(s("sz"), json!(x.size));
    if x.loose { o.insert(s("loose"), json!(true)); }
    if on(at(marks, "likes"), id) { o.insert(s("k"), json!(true)); }
    for (a, b) in [("plays", "p"), ("last", "lp"), ("nudge", "nu")] { if let Some(v) = float(at(at(marks, a), id)) { o.insert(s(b), json!(v)); } }
    Value::Object(o)
}
fn walk(d: &Path, o: &mut Vec<String>, deep: usize) {
    for x in fs::read_dir(d).map_or(vec![], |r| r.flatten().collect()) {
        let Ok(t) = x.file_type() else { continue };
        let p = x.path();
        if t.is_dir() { if deep < 24 { walk(&p, o, deep + 1) } } else if plays(&p.to_string_lossy()) { o.push(p.to_string_lossy().into_owned()) }
    }
}
static RUN: AtomicBool = AtomicBool::new(false);
static MORE: AtomicBool = AtomicBool::new(false);
/// Look through the folders for anything new, changed or gone. Unchanged files are not opened again.
pub fn scan() {
    if RUN.swap(true, SeqCst) { MORE.store(true, SeqCst); return }
    std::thread::spawn(|| {
        loop {
            MORE.store(false, SeqCst);
            let _ = std::panic::catch_unwind(look);
            if !MORE.load(SeqCst) { break }
        }
        RUN.store(false, SeqCst);
        hub().send(json!({"type": "library", "ready": true}));
    });
}
fn look() {
    let (folders, extra) = { let l = lib().read().unwrap(); (l.folders.clone(), l.extra.clone()) };
    let mut found = vec![];
    let there: Vec<String> = folders.iter().filter(|f| Path::new(f).is_dir()).cloned().collect();
    for f in &there { walk(Path::new(f), &mut found, 0) }
    found.extend(extra.iter().filter(|p| Path::new(p).is_file()).cloned());
    let mut seen = HashSet::new();
    let mut todo = vec![];
    {
        let l = lib().read().unwrap();
        for p in found {
            let id = key(&p);
            if !seen.insert(id.clone()) { continue }
            let Some((mt, size)) = stamp(&p) else { continue };
            match l.songs.get(&id) { Some(o) if (o.mt - mt).abs() < 0.01 && o.size == size && !o.loose => {} o => todo.push((id, p, mt, size, o.map_or(0.0, |o| o.added))) }
        }
    }
    let (total, mut done, mut sent) = (todo.len(), 0, now());
    while !todo.is_empty() {
        let part: Vec<_> = todo.drain(..todo.len().min(64)).collect();
        done += part.len();
        let rows = sv::spread(part, |(id, p, mt, size, added)| (id, Song { row: read(&p), path: p, mt, size, added: if added > 0.0 { added } else { now() }, loose: false }));
        lib().write().unwrap().songs.extend(rows);
        if now() - sent > 0.25 { sent = now(); hub().send(json!({"type": "library", "done": done, "total": total})) }
    }
    // a folder that can't be reached, such as an unplugged drive, keeps its songs
    let away: Vec<String> = folders.iter().filter(|f| !there.contains(f)).map(|f| same(f)).collect();
    let mut l = lib().write().unwrap();
    let n = l.songs.len();
    l.songs.retain(|id, x| x.loose || seen.contains(id) || away.iter().any(|a| same(&x.path).starts_with(a.as_str())));
    let changed = total > 0 || l.songs.len() != n;
    drop(l);
    if changed { save() }
}
/// Songs changed by the Tags page are read again straight away.
pub fn changed(paths: &[String]) {
    let mut hit = false;
    for p in paths {
        let id = key(p);
        let old = lib().read().unwrap().songs.get(&id).cloned();
        if let (Some(o), Some((mt, size))) = (old, stamp(p)) { lib().write().unwrap().songs.insert(id, Song { row: read(p), mt, size, ..o }); hit = true }
    }
    if hit { save(); hub().send(json!({"type": "library", "ready": true})) }
}
pub fn renamed(pairs: &[(String, String)]) {
    let mut hit = false;
    {
        let mut l = lib().write().unwrap();
        for (a, b) in pairs {
            let (x, y) = (key(a), key(b));
            let Some(mut g) = l.songs.remove(&x) else { continue };
            g.path = b.clone(); l.songs.insert(y.clone(), g); hit = true;
            if let Some(e) = l.extra.iter_mut().find(|e| same(e) == same(a)) { *e = b.clone() }
            for k in ["likes", "plays", "last", "nudge"] { if let Some(m) = l.marks.get_mut(k).and_then(|m| m.as_object_mut()) { if let Some(v) = m.remove(&x) { m.insert(y.clone(), v); } } }
        }
        if hit { put("library-marks.json", &l.marks) }
    }
    if hit { save(); hub().send(json!({"type": "library", "ready": true})) }
}
/// Add one finished file, such as a grabbed song.
pub fn add_file(p: &str) -> Option<String> {
    let (mt, size) = stamp(p)?;
    let id = key(p);
    {
        let mut l = lib().write().unwrap();
        let inside = l.folders.iter().any(|f| Path::new(&same(p)).starts_with(same(f)));
        if !inside && !l.extra.iter().any(|e| same(e) == same(p)) { l.extra.push(s(p)) }
        l.songs.insert(id.clone(), Song { path: s(p), mt, size, added: now(), row: read(p), loose: false });
    }
    save();
    hub().send(json!({"type": "library", "ready": true}));
    Some(id)
}

fn song(id: &str) -> Res<Song> { let x = lib().read().unwrap().songs.get(id).cloned().ok_or(Fail::Msg(s("That song is no longer in the library")))?; if !Path::new(&x.path).exists() { return Err(Fail::Msg(format!("{} has moved or been deleted", name_of(&x.path)))) } Ok(x) }
fn everything() -> Value {
    let l = lib().read().unwrap();
    let mut v: Vec<(&String, &Song)> = l.songs.iter().collect();
    v.sort_by(|a, b| a.1.path.cmp(&b.1.path));
    json!({"folders": l.folders.iter().map(|f| json!({"path": f, "ok": Path::new(f).is_dir()})).collect::<Vec<_>>(), "songs": v.into_iter().map(|(k, x)| view(k, x, &l.marks)).collect::<Vec<_>>(), "lists": at(&l.marks, "lists"), "busy": RUN.load(SeqCst)})
}
pub fn handle(name: &str, b: &Value) -> Res<Value> {
    let id = text(b, "id");
    let mark = |k: &str, id: &str, v: Value| { let mut l = lib().write().unwrap(); if !at(&l.marks, k).is_object() { l.marks[k] = json!({}) } if v.is_null() { l.marks[k].as_object_mut().unwrap().remove(id); } else { l.marks[k][id] = v } put("library-marks.json", &l.marks) };
    Ok(match name {
        "library" => { static ONCE: AtomicBool = AtomicBool::new(false); if !ONCE.swap(true, SeqCst) && !(lib().read().unwrap().folders.is_empty() && lib().read().unwrap().extra.is_empty()) { scan() } everything() }
        "libadd" => {
            let got = if on(b, "path") { vec![s(text(b, "path"))] } else { sv::dialog("folder", "Add a folder to your library", &[], None)? };
            { let mut l = lib().write().unwrap(); for p in got { if Path::new(&p).is_dir() && !l.folders.iter().any(|f| Path::new(&same(&p)).starts_with(same(f))) { l.folders.retain(|f| !Path::new(&same(f)).starts_with(same(&p))); l.folders.push(p) } } }
            save(); scan(); everything()
        }
        "libdrop" => { { let mut l = lib().write().unwrap(); let p = text(b, "path"); l.folders.retain(|f| f != p); let keep = l.folders.clone(); let extra: Vec<String> = l.extra.iter().map(|e| same(e)).collect(); l.songs.retain(|_, x| x.loose || extra.contains(&same(&x.path)) || keep.iter().any(|f| Path::new(&same(&x.path)).starts_with(same(f)))); } save(); everything() }
        "libscan" => { scan(); json!({}) }
        "libforget" => { let p = lib().read().unwrap().songs.get(id).map(|x| x.path.clone()).unwrap_or_default(); { let mut l = lib().write().unwrap(); l.extra.retain(|e| same(e) != same(&p)); l.songs.remove(id); } save(); json!({}) }
        "liblike" => { mark("likes", id, if on(b, "on") { json!(true) } else { Value::Null }); json!({}) }
        "libplayed" => { let n = float(at(at(&lib().read().unwrap().marks, "plays"), id)).unwrap_or(0.0); mark("plays", id, json!(n as u64 + 1)); mark("last", id, json!(now() as u64)); json!({}) }
        "libnudge" => { let v = num(b, "by", 0.0); mark("nudge", id, if v == 0.0 { Value::Null } else { json!(v) }); json!({}) }
        "liblists" => { let mut l = lib().write().unwrap(); l.marks["lists"] = at(b, "lists").clone(); put("library-marks.json", &l.marks); json!({}) }
        "libfrom" => {                                 // files opened just to listen to
            let mut out = vec![];
            for x in at(b, "ids").as_array().map_or(&[][..], |a| a) {
                let i = sv::raw(x.as_str().unwrap_or(""))?.get();
                let id = key(&i.path);
                if !lib().read().unwrap().songs.contains_key(&id) {
                    let mut row = if plays(&i.path) { read(&i.path) } else { json!({"l": i.duration, "c": i.acodec, "b": i.abitrate, "r": i.rate, "ch": i.channels}) };
                    if num(&row, "l", 0.0) <= 0.0 { row["l"] = json!(i.duration) }
                    lib().write().unwrap().songs.insert(id.clone(), Song { path: i.path.clone(), mt: 0.0, size: i.size, added: now(), row, loose: true });
                }
                let l = lib().read().unwrap();
                out.push(view(&id, &l.songs[&id], &l.marks));
            }
            json!({"songs": out})
        }
        "libopen" => { let x = song(id)?; sv::register(&x.path, false)? }                        // hand a song to another page
        "libreveal" => { let x = song(id)?; sv::reveal(Path::new(&x.path), true)?; json!({}) }
        "liblyrics" => {
            let x = song(id)?;
            let side = |e: &str| fs::read(Path::new(&x.path).with_extension(e)).ok().filter(|d| d.len() < 2_000_000).map(|d| words_of(&d));
            if let Some(t) = side("lrc").filter(|t| !t.trim().is_empty()) { return Ok(json!({"text": t, "from": "file"})) }
            if plays(&x.path) { if let Ok(t) = tags::open(&x.path) { let f = tags::fields(&t); for k in ["syncedlyrics", "lyrics", "unsyncedlyrics"] { if let Some(t) = f.get(k).and_then(|v| v.as_str()).filter(|t| !t.trim().is_empty()) { return Ok(json!({"text": t, "from": "tag"})) } } } }
            json!({"text": side("txt").unwrap_or_default(), "from": "text"})
        }
        "libkeeplyrics" => {
            let x = song(id)?;
            if text(b, "how") == "file" || !plays(&x.path) { fs::write(Path::new(&x.path).with_extension("lrc"), text(b, "text"))? } else { tags::write(&x.path, &json!({"lyrics": text(b, "text")}), &tags::Cover::Keep, 0, false, false)?; }
            changed(&[x.path]);
            json!({})
        }
        "libfindlyrics" => json!({"found": finder::lyrics(text(b, "title"), text(b, "artist"), num(b, "length", 0.0))?}),
        "libplaylist" => {                             // a playlist file any player can open
            let mut t = s("#EXTM3U\r\n");
            for i in at(b, "ids").as_array().map_or(&[][..], |a| a) { if let Ok(x) = song(i.as_str().unwrap_or("")) { t += &format!("#EXTINF:{},{}\r\n{}\r\n", num(&x.row, "l", 0.0) as i64, [text(&x.row, "a"), text(&x.row, "t")].iter().filter(|x| !x.is_empty()).cloned().collect::<Vec<_>>().join(" - "), x.path) } }
            let dir = out_dir();
            fs::create_dir_all(&dir)?;
            let n = cut(safe_name(text(b, "name")).trim(), 120);
            let p = free(&dir, if n.is_empty() { "Playlist" } else { &n }, ".m3u8");
            fs::write(&p, t)?;
            json!({"name": name_of(&p.to_string_lossy())})
        }
        _ => return Err(Fail::Other(format!("Unknown request {name}"))),
    })
}
fn words_of(d: &[u8]) -> String {
    if d.starts_with(&[0xFF, 0xFE]) || d.starts_with(&[0xFE, 0xFF]) { let le = d[0] == 0xFF; return String::from_utf16_lossy(&d[2..].chunks_exact(2).map(|c| if le { u16::from_le_bytes([c[0], c[1]]) } else { u16::from_be_bytes([c[0], c[1]]) }).collect::<Vec<_>>()) }
    let d = d.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(d);
    String::from_utf8(d.to_vec()).unwrap_or_else(|_| d.iter().map(|c| *c as char).collect())
}

/// A cover at the size that is needed, made once and kept.
pub fn art(cv: &str, size: u32) -> Res<PathBuf> {
    let size = match size { 0..=160 => 160, 161..=480 => 480, _ => 1200 };
    let dir = data().join("thumbs");
    let f = dir.join(format!("{cv}_{size}.jpg"));
    if f.is_file() { return Ok(f) }
    let p = lib().read().unwrap().songs.values().find(|x| text(&x.row, "cv") == cv && Path::new(&x.path).exists()).map(|x| x.path.clone()).ok_or(Fail::Msg(s("No picture")))?;
    let (d, _) = tags::picture(&tags::open(&p)?).ok_or(Fail::Msg(s("No picture")))?;
    let j = images::shrink(&d, size, size < 1200, if size == 1200 { 92 } else { 86 })?;
    fs::create_dir_all(&dir)?;
    let part = dir.join(format!("{}.tmp", hex(5)));
    fs::write(&part, j)?;
    fs::rename(&part, &f)?;
    Ok(f)
}
/// The song itself where the window can play it, or a playable copy where it can't.
/// Where a song's file is, as long as it's still there.
pub fn file(id: &str) -> Res<String> { let p = song(id)?.path; if !Path::new(&p).is_file() { say!("That file has moved or been deleted") } Ok(p) }
pub fn playable(id: &str) -> Res<PathBuf> {
    let x = song(id)?;
    let (e, c) = (ext_of(&x.path), text(&x.row, "c").to_uppercase());
    let direct = match e.as_str() { "mp3" => c.is_empty() || c == "MP3", "flac" | "wav" | "opus" | "aac" => true, "ogg" | "oga" => ["VORBIS", "OPUS", "FLAC"].contains(&c.as_str()), "m4a" | "m4b" => c.starts_with("AAC") || c == "MP3", _ => false };
    if direct { return Ok(PathBuf::from(x.path)) }
    static MAKING: Mutex<()> = Mutex::new(());
    let _one = MAKING.lock().unwrap_or_else(|e| e.into_inner());
    let long = num(&x.row, "l", 0.0) > 1500.0;
    let out = tmpdir().join(format!("song{id}.{}", if long { "m4a" } else { "wav" }));
    if out.is_file() { return Ok(out) }
    let part = tmpdir().join(format!("{}.{}", hex(4), if long { "m4a" } else { "wav" }));
    let mut a = ["-i", &x.path, "-map", "0:a:0", "-vn", "-map_metadata", "-1", "-ac", "2"].map(s).to_vec();
    a.extend(if long { ["-c:a", "aac", "-b:a", "256k", "-ar", "48000"].map(s).to_vec() } else { let r = num(&x.row, "r", 44100.0) as i64; ["-c:a", "pcm_s16le", "-ar", &(if r > 48000 || r <= 0 { 48000 } else { r }).to_string()].map(s).to_vec() });
    a.push(part.to_string_lossy().into_owned());
    crate::jobs::run_ff(&a, 0.0, &|_| {}, None)?;
    fs::rename(&part, &out)?;
    // only the last few copies are worth keeping
    let mut old: Vec<_> = fs::read_dir(tmpdir()).map_or(vec![], |r| r.flatten().filter(|f| f.file_name().to_string_lossy().starts_with("song")).filter_map(|f| Some((f.metadata().ok()?.modified().ok()?, f.path()))).collect());
    old.sort();
    while old.len() > 8 { let _ = fs::remove_file(old.remove(0).1); }
    Ok(out)
}
