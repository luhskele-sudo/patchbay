//! The Player's library: which folders to look in, what was found there, and the marks people leave on songs.
use crate::{env::*, finder, images, jobs::hub, media::re, say, server as sv, tags, util::*};
use serde_json::{json, Map, Value};
use sha1::Digest;
use std::{collections::{HashMap, HashSet}, fs, path::{Path, PathBuf}, sync::{atomic::{AtomicBool, Ordering::SeqCst}, Mutex, OnceLock, RwLock}, time::{Duration, Instant, UNIX_EPOCH}};

#[derive(Default)]
struct Lib { folders: Vec<String>, extra: Vec<String>, skip: Vec<String>, songs: HashMap<String, Song>, marks: Value }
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
        RwLock::new(Lib { folders: list("folders"), extra: list("extra"), skip: list("skip"), songs, marks: if marks.is_object() { marks } else { json!({}) } })
    })
}
fn same(p: &str) -> String { if cfg!(windows) { p.replace('/', "\\").to_lowercase() } else { s(p) } }
fn key(p: &str) -> String { sha1::Sha1::digest(same(p).as_bytes()).iter().take(8).map(|x| format!("{x:02x}")).collect() }
fn put(f: &str, v: &Value) { let (a, b) = (data().join(f), data().join(format!("{f}.new"))); if fs::write(&b, v.to_string()).is_ok() { let _ = fs::rename(b, a); } }
fn save() {
    let l = lib().read().unwrap();
    let songs: Vec<Value> = l.songs.values().filter(|x| !x.loose).map(|x| json!({"path": x.path, "mt": x.mt, "size": x.size, "added": x.added, "row": x.row})).collect();
    put("library.json", &json!({"folders": l.folders, "extra": l.extra, "skip": l.skip, "songs": songs}));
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
        o["mv"] = json!(r.get("moving").map_or(s(""), |m| text(m, "key").replace('-', "x")));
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
    o.insert(s("mt"), json!(x.mt as u64));
    if x.loose { o.insert(s("loose"), json!(true)); }
    if on(at(marks, "likes"), id) { o.insert(s("k"), json!(true)); }
    for (a, b) in [("plays", "p"), ("last", "lp"), ("nudge", "nu")] { if let Some(v) = float(at(at(marks, a), id)) { o.insert(s(b), json!(v)); } }
    let e = at(at(marks, "edits"), id);
    if e.is_object() { o.insert(s("ed"), e.clone()); }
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
static LOUD: AtomicBool = AtomicBool::new(false);
/// Look through the folders for anything new, changed or gone. Unchanged files are not opened again.
pub fn scan() { LOUD.store(true, SeqCst); quiet_scan() }
/// The same, but the window only hears about it when something was different.
fn quiet_scan() {
    if RUN.swap(true, SeqCst) { MORE.store(true, SeqCst); return }
    std::thread::spawn(|| {
        let mut news = false;
        loop {
            MORE.store(false, SeqCst);
            news |= std::panic::catch_unwind(look).unwrap_or(true);
            if !MORE.load(SeqCst) { break }
        }
        RUN.store(false, SeqCst);
        if LOUD.swap(false, SeqCst) || news { hub().send(json!({"type": "library", "ready": true})) }
    });
}
/// Notice files that come, go or change in the library's folders while Patchbay is open.
fn watch() {
    use notify::{EventKind, RecursiveMode, Watcher};
    static EYES: Mutex<Option<notify::RecommendedWatcher>> = Mutex::new(None);
    let folders = lib().read().unwrap().folders.clone();
    let (tx, rx) = std::sync::mpsc::channel();
    let Ok(mut w) = notify::recommended_watcher(move |e: notify::Result<notify::Event>| { if e.map_or(true, |e| !matches!(e.kind, EventKind::Access(_))) { let _ = tx.send(()); } }) else { return };
    for f in folders { let _ = w.watch(Path::new(&f), RecursiveMode::Recursive); }
    *EYES.lock().unwrap() = Some(w);                 // the one before stops here, and its thread with it
    std::thread::spawn(move || while rx.recv().is_ok() {
        // files usually arrive in bunches, and a big one takes a while to copy
        let from = Instant::now();
        while from.elapsed() < Duration::from_secs(12) && rx.recv_timeout(Duration::from_millis(1500)).is_ok() {}
        while rx.try_recv().is_ok() {}
        quiet_scan();
    });
}
/// Songs that go by another id now, because their file was renamed or moved: their marks and playlists come along.
fn rename_ids(l: &mut Lib, moved: &HashMap<String, String>) {
    for k in ["likes", "plays", "last", "nudge", "loud", "judged", "edits"] {
        let Some(m) = l.marks.get_mut(k).and_then(|m| m.as_object_mut()) else { continue };
        let held: Vec<_> = moved.iter().filter_map(|(a, b)| m.remove(a).map(|v| (b.clone(), v))).collect();
        for (b, v) in held { m.insert(b, v); }
    }
    for p in l.marks.get_mut("lists").and_then(|x| x.as_array_mut()).into_iter().flatten() {
        let Some(ids) = p.get_mut("songs").and_then(|x| x.as_array_mut()) else { continue };
        let mut seen = HashSet::new();
        *ids = std::mem::take(ids).into_iter().map(|i| moved.get(i.as_str().unwrap_or("")).map_or(i, |n| json!(n))).filter(|i| seen.insert(plain(i))).collect();
    }
    put("library-marks.json", &l.marks);
}
fn tell_moved(moved: &HashMap<String, String>) { if !moved.is_empty() { hub().send(json!({"type": "moved", "ids": moved})) } }
/// True when something was different.
fn look() -> bool {
    let (folders, extra, skip) = { let l = lib().read().unwrap(); (l.folders.clone(), l.extra.clone(), l.skip.iter().map(|p| same(p)).collect::<HashSet<_>>()) };
    let mut found = vec![];
    let there: Vec<String> = folders.iter().filter(|f| Path::new(f).is_dir()).cloned().collect();
    for f in &there { walk(Path::new(f), &mut found, 0) }
    found.extend(extra.iter().filter(|p| Path::new(p).is_file()).cloned());
    found.retain(|p| !skip.contains(&same(p)));
    let mut seen = HashSet::new();
    let mut todo = vec![];
    {
        let l = lib().read().unwrap();
        for p in found {
            let id = key(&p);
            if !seen.insert(id.clone()) { continue }
            let Some((mt, size)) = stamp(&p) else { continue };
            match l.songs.get(&id) { // covers seen before Patchbay knew about moving ones get another look
                Some(o) if (o.mt - mt).abs() < 0.01 && o.size == size && !o.loose && !(on(&o.row, "cv") && at(&o.row, "mv").is_null()) => {} o => todo.push((id, p, mt, size, o.map_or(0.0, |o| o.added))) }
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
    let gone: Vec<String> = l.songs.iter().filter(|(id, x)| !(x.loose || seen.contains(*id) || away.iter().any(|a| Path::new(&same(&x.path)).starts_with(a)))).map(|(id, _)| id.clone()).collect();
    // a file with the same size and time somewhere else is the same song, moved
    let mut moved = HashMap::new();
    if !gone.is_empty() {
        let mut spot: HashMap<(u64, i64), Vec<(String, String)>> = HashMap::new();
        for (id, x) in l.songs.iter().filter(|(id, x)| seen.contains(*id) && !x.loose) { spot.entry((x.size, x.mt as i64)).or_default().push((id.clone(), name_of(&x.path).to_lowercase())) }
        for g in &gone {
            let x = l.songs[g].clone();
            let Some(near) = spot.get(&(x.size, x.mt as i64)) else { continue };
            let name = name_of(&x.path).to_lowercase();
            let to = near.iter().find(|n| n.1 == name).or(if near.len() == 1 { near.first() } else { None });
            if let Some(t) = to { if let Some(y) = l.songs.get_mut(&t.0) { y.added = y.added.min(x.added) } moved.insert(g.clone(), t.0.clone()); }
        }
        for g in &gone { l.songs.remove(g); }
        if !moved.is_empty() { rename_ids(&mut l, &moved) }
    }
    let changed = total > 0 || l.songs.len() != n;
    drop(l);
    tell_moved(&moved);
    if changed { save() }
    changed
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
    let mut moved = HashMap::new();
    let hit = {
        let mut l = lib().write().unwrap();
        // all are taken out first, because two songs may be trading names
        let held: Vec<_> = pairs.iter().filter_map(|(a, b)| l.songs.remove(&key(a)).map(|g| (a, b, g))).collect();
        for (a, b, mut g) in held {
            g.path = b.clone(); l.songs.insert(key(b), g); moved.insert(key(a), key(b));
            if let Some(e) = l.extra.iter_mut().find(|e| same(e) == same(a)) { *e = b.clone() }
        }
        if !moved.is_empty() { rename_ids(&mut l, &moved) }
        !moved.is_empty()
    };
    tell_moved(&moved);
    if hit { save(); hub().send(json!({"type": "library", "ready": true})) }
}
/// Add one finished file, such as a grabbed song.
pub fn add_file(p: &str) -> Option<String> {
    let (mt, size) = stamp(p)?;
    let id = key(p);
    {
        let mut l = lib().write().unwrap();
        let inside = l.folders.iter().any(|f| Path::new(&same(p)).starts_with(same(f)));
        l.skip.retain(|e| same(e) != same(p));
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
    json!({"folders": l.folders.iter().map(|f| json!({"path": f, "ok": Path::new(f).is_dir()})).collect::<Vec<_>>(), "songs": v.into_iter().map(|(k, x)| view(k, x, &l.marks)).collect::<Vec<_>>(), "lists": at(&l.marks, "lists"), "skipped": l.skip.len(), "busy": RUN.load(SeqCst)})
}
/// Listening between two moments: per song, per day and per hour of the day. `zone` is seconds east of UTC.
fn recap(from: f64, to: f64, zone: f64) -> Value {
    let kept = fs::read_to_string(data().join("listened.jsonl")).unwrap_or_default();
    let (mut songs, mut days, mut hours, mut first): (HashMap<String, Value>, HashMap<i64, u64>, [u64; 24], f64) = (HashMap::new(), HashMap::new(), [0; 24], 0.0);
    for l in kept.lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()) {
        let (t, n) = (l[0].as_f64().unwrap_or(0.0), |k: usize| l[k].as_u64().unwrap_or(0));
        if first == 0.0 { first = t }
        if t < from || t >= to { continue }
        let (id, a) = (l[1].as_str().unwrap_or(""), l[3].as_str().unwrap_or(""));
        let name = l[2].as_str().filter(|t| !t.is_empty()).or(l[6].as_str()).unwrap_or("");
        // by name, since a file that was moved goes by another id
        let e = songs.entry(format!("{}|{}", name.to_lowercase(), a.to_lowercase())).or_insert_with(|| json!({"t": name, "a": a, "plays": 0, "secs": 0}));
        e["id"] = json!(id); e["plays"] = json!(num(e, "plays", 0.0) as u64 + n(5)); e["secs"] = json!(num(e, "secs", 0.0) as u64 + n(4));
        let here = t + zone;
        *days.entry((here / 86400.0).floor() as i64).or_default() += n(4);
        hours[((here / 3600.0).floor() as i64).rem_euclid(24) as usize] += n(4);
    }
    json!({"songs": songs.into_values().collect::<Vec<_>>(), "days": days.into_iter().map(|(k, v)| (k.to_string(), json!(v))).collect::<Map<_, _>>(), "hours": hours, "first": first})
}
/// Move a file to the Recycle Bin.
#[cfg(windows)]
fn bin(p: &str) -> Res<()> {
    use windows::{core::PCWSTR, Win32::UI::Shell::{SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FOF_WANTNUKEWARNING, FO_DELETE, SHFILEOPSTRUCTW}};
    let from: Vec<u16> = p.replace('/', "\\").encode_utf16().chain([0, 0]).collect();
    // on drives without a bin Windows asks before it deletes for good
    let mut o = SHFILEOPSTRUCTW { wFunc: FO_DELETE, pFrom: PCWSTR(from.as_ptr()), fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT | FOF_WANTNUKEWARNING).0 as u16, ..Default::default() };
    match unsafe { SHFileOperationW(&mut o) } { 0 => Ok(()), n => say!("Windows said {n} for {p}") }
}
#[cfg(not(windows))]
fn bin(p: &str) -> Res<()> { let d = data().join("bin"); fs::create_dir_all(&d)?; fs::rename(p, d.join(name_of(p)))?; Ok(()) }
pub fn handle(name: &str, b: &Value) -> Res<Value> {
    let id = text(b, "id");
    let ids: Vec<String> = at(b, "ids").as_array().map_or(vec![], |a| a.iter().map(plain).collect());
    let mark = |k: &str, id: &str, v: Value| { let mut l = lib().write().unwrap(); if !at(&l.marks, k).is_object() { l.marks[k] = json!({}) } if v.is_null() { l.marks[k].as_object_mut().unwrap().remove(id); } else { l.marks[k][id] = v } put("library-marks.json", &l.marks) };
    Ok(match name {
        "library" => { static ONCE: AtomicBool = AtomicBool::new(false); if !ONCE.swap(true, SeqCst) && !(lib().read().unwrap().folders.is_empty() && lib().read().unwrap().extra.is_empty()) { scan(); std::thread::spawn(watch); } everything() }
        "libadd" => {
            let got = if on(b, "path") { vec![s(text(b, "path"))] } else { sv::dialog("folder", "Add a folder to your library", &[], None)? };
            { let mut l = lib().write().unwrap(); for p in got { if Path::new(&p).is_dir() && !l.folders.iter().any(|f| Path::new(&same(&p)).starts_with(same(f))) { l.folders.retain(|f| !Path::new(&same(f)).starts_with(same(&p))); l.folders.push(p) } } }
            save(); scan(); std::thread::spawn(watch); everything()
        }
        "libdrop" => { { let mut l = lib().write().unwrap(); let p = text(b, "path"); l.folders.retain(|f| f != p); let keep = l.folders.clone(); let extra: Vec<String> = l.extra.iter().map(|e| same(e)).collect(); l.songs.retain(|_, x| x.loose || extra.contains(&same(&x.path)) || keep.iter().any(|f| Path::new(&same(&x.path)).starts_with(same(f)))); } save(); std::thread::spawn(watch); everything() }
        "libscan" => { scan(); json!({}) }
        // taken off the list and left out of later scans; likes and playlists wait in case it comes back
        "libforget" => { { let mut l = lib().write().unwrap(); for i in ids { if let Some(x) = l.songs.remove(&i) { l.extra.retain(|e| same(e) != same(&x.path)); if !x.loose { l.skip.push(x.path) } } } } save(); hub().send(json!({"type": "library", "ready": true})); json!({}) }
        "libreturn" => {                               // some songs by where they were, or all of them
            let back: Vec<String> = { let mut l = lib().write().unwrap(); let want: HashSet<String> = ids.into_iter().collect(); let (b, k): (Vec<_>, Vec<_>) = std::mem::take(&mut l.skip).into_iter().partition(|p| want.is_empty() || want.contains(&key(p))); l.skip = k;
                for p in &b { if !l.folders.iter().any(|f| Path::new(&same(p)).starts_with(same(f))) { l.extra.push(p.clone()) } } b };
            save(); scan(); json!({"count": back.len()})
        }
        "libimport" => {
            let got = if on(b, "path") { vec![s(text(b, "path"))] } else { sv::dialog("files", "Open a playlist file", &["playlist"], None)? };
            let Some(f) = got.first() else { return Ok(json!({"name": ""})) };
            let (d, home) = (fs::read(f)?, Path::new(f).parent().map_or(PathBuf::new(), |p| p.to_path_buf()));
            let (mut out, mut lost, mut fresh, mut seen) = (vec![], vec![], false, HashSet::new());
            let names: HashMap<String, Vec<String>> = { let l = lib().read().unwrap(); let mut m: HashMap<String, Vec<String>> = HashMap::new(); for (i, x) in l.songs.iter().filter(|x| !x.1.loose) { m.entry(name_of(&x.path).to_lowercase()).or_default().push(i.clone()) } m };
            for line in words_of(&d).lines() {
                let t = line.trim();
                let t = if ext_of(f) == "pls" { match t.split_once('=') { Some((k, v)) if k.to_lowercase().starts_with("file") => v.trim(), _ => continue } } else { t };
                if t.is_empty() || t.starts_with('#') || re!(r"(?i)^(https?|rtsp|mms):").is_match(t) { continue }
                let t = match t.strip_prefix("file:///") { Some(u) => { let u = finder::unquote(u); if cfg!(windows) { u } else { format!("/{u}") } } None => s(t) };
                let t = if cfg!(windows) { t.replace('/', "\\") } else { t.replace('\\', "/") };
                let p = std::path::absolute(home.join(&t)).unwrap_or_default().components().fold(PathBuf::new(), |mut p, c| { if c == std::path::Component::ParentDir { p.pop(); } else { p.push(c) } p }).to_string_lossy().into_owned();
                let id = key(&p);
                let has = lib().read().unwrap().songs.get(&id).map_or(false, |x| !x.loose);
                let id = if has { Some(id) } else if plays(&p) && Path::new(&p).is_file() {
                    let (mt, size) = stamp(&p).unwrap_or_default();
                    let row = read(&p);
                    let mut l = lib().write().unwrap();
                    l.skip.retain(|e| same(e) != same(&p));
                    if !l.folders.iter().any(|f| Path::new(&same(&p)).starts_with(same(f))) { l.extra.push(p.clone()) }
                    l.songs.insert(id.clone(), Song { path: p.clone(), mt, size, added: now(), row, loose: false }); fresh = true;
                    Some(id)
                } else { names.get(&name_of(&p).to_lowercase()).filter(|v| v.len() == 1).map(|v| v[0].clone()) };      // moved since the list was made
                match id { Some(i) => if seen.insert(i.clone()) { out.push(i) }, None => lost.push(name_of(&p)) }
            }
            if fresh { save(); hub().send(json!({"type": "library", "ready": true})) }
            json!({"name": stem_of(f), "ids": out, "lost": lost})
        }
        "liblike" => { mark("likes", id, if on(b, "on") { json!(true) } else { Value::Null }); json!({}) }
        "libplayed" => { let n = float(at(at(&lib().read().unwrap().marks, "plays"), id)).unwrap_or(0.0); mark("plays", id, json!(n as u64 + 1)); mark("last", id, json!(now() as u64)); json!({}) }
        "libloud" => {                                 // how loud a song is overall, measured once and remembered
            let had = at(at(&lib().read().unwrap().marks, "loud"), id).clone();
            if let Some(a) = had.as_array() { return Ok(json!({"lufs": a.first(), "peak": a.get(1)})) }
            let x = song(id)?;
            let said = crate::jobs::run_ff(&["-i", &x.path, "-map", "0:a:0", "-vn", "-af", "ebur128=peak=sample:framelog=quiet", "-f", "null", "-"], num(&x.row, "l", 0.0), &|_| {}, None)?;
            let last = |r: &regex::Regex| r.captures_iter(&said).last().and_then(|m| m[1].parse::<f64>().ok());
            let (lufs, peak) = (last(re!(r"I:\s*(-?[\d.]+) LUFS")).filter(|v| *v > -70.0), last(re!(r"Peak:\s*(-?[\d.]+) dBFS")));
            mark("loud", id, json!([lufs, peak]));
            json!({"lufs": lufs, "peak": peak})
        }
        "libheard" => {                                // one line for each time a song was listened to, for the recap
            let x = song(id)?;
            let line = json!([now() as u64, id, text(&x.row, "t").to_string().chars().take(200).collect::<String>(), text(&x.row, "a"), num(b, "s", 0.0).clamp(0.0, 86400.0) as u64, num(b, "p", 0.0) as u64, stem_of(&x.path)]);
            let mut f = fs::OpenOptions::new().create(true).append(true).open(data().join("listened.jsonl"))?;
            std::io::Write::write_all(&mut f, format!("{line}\n").as_bytes())?;
            json!({})
        }
        "librecap" => recap(num(b, "from", 0.0), num(b, "to", f64::MAX), num(b, "zone", 0.0) * 60.0),
        "libtwins" => {                                // files that are the same to the last byte, whatever they are called
            let mut by: HashMap<u64, Vec<(String, String)>> = HashMap::new();
            for (i, x) in &lib().read().unwrap().songs { if !x.loose && x.size > 0 { by.entry(x.size).or_default().push((i.clone(), x.path.clone())) } }
            let hash = |p: &str| -> Res<String> { let mut h = sha1::Sha1::new(); std::io::copy(&mut fs::File::open(p)?, &mut h)?; Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect()) };
            let done = sv::spread(by.into_values().filter(|g| g.len() > 1).collect(), |g| {
                let mut same: HashMap<String, Vec<String>> = HashMap::new();
                for (i, p) in g { if let Ok(h) = hash(&p) { same.entry(h).or_default().push(i) } }
                same.into_values().filter(|g| g.len() > 1).collect::<Vec<_>>()
            });
            json!({"groups": done.into_iter().flatten().collect::<Vec<_>>()})
        }
        "libjudge" => {                                // how good a file really is, for choosing between copies
            let x = song(id)?;
            let mark_of = json!([x.mt as u64, x.size]);
            let had = at(at(&lib().read().unwrap().marks, "judged"), id).clone();
            if at(&had, "of") == &mark_of { return Ok(had) }
            let i = crate::media::probe(&x.path)?;
            let mut r = crate::quality::rate(&i)?;
            r["of"] = mark_of;
            mark("judged", id, r.clone());
            r
        }
        "libbin" => {
            let list: Vec<String> = { let l = lib().read().unwrap(); ids.iter().filter_map(|i| l.songs.get(i).map(|x| x.path.clone())).collect() };
            for p in &list { if let Err(e) = bin(p) { crate::note(&format!("recycle bin: {e}")) } }
            let kept = list.iter().filter(|p| Path::new(p).exists()).count();
            { let mut l = lib().write().unwrap(); l.songs.retain(|_, x| !list.contains(&x.path) || Path::new(&x.path).exists()); l.extra.retain(|e| !list.contains(e) || Path::new(e).exists()); }
            save();
            json!({"kept": kept})
        }
        "libnudge" => { let v = num(b, "by", 0.0); mark("nudge", id, if v == 0.0 { Value::Null } else { json!(v) }); json!({}) }
        "libedit" => {                                 // where a song starts and stops in the Player, and how loud it is there. The file isn't touched
            let (s0, e, g) = (num(b, "s", 0.0).max(0.0), num(b, "e", 0.0).max(0.0), num(b, "g", 0.0).clamp(-12.0, 12.0));
            if e > 0.0 && e < s0 + 1.0 { return say!("The end has to come after the start") }
            let mut o = Map::new();
            for (k, v) in [("s", s0), ("e", e), ("g", g)] { if v != 0.0 { o.insert(s(k), json!(v)); } }
            let ed = if o.is_empty() { Value::Null } else { Value::Object(o) };
            mark("edits", id, ed.clone());
            json!({"ed": ed})
        }
        "libwave" => {                                 // a small waveform: the lowest and highest of each of 600 parts
            let x = song(id)?;
            let (p, _) = crate::media::peaks(&x.path, num(&x.row, "l", 0.0))?;
            let n = p.len() / 2;
            let w: Vec<u8> = (0..n.min(600)).flat_map(|i| { let c = &p[i * n / n.min(600) * 2..(i + 1) * n / n.min(600) * 2]; [*c.iter().step_by(2).min().unwrap(), *c.iter().skip(1).step_by(2).max().unwrap()] }).collect();
            json!({"wave": w})
        }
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
        "libmoving" => {                               // give songs a moving cover, or take it away
            let film = crate::moving::wanted(text(b, "film"))?;
            let still = if on(b, "still") { Some(std::sync::Arc::new(tags::cover_bytes(&sv::get(text(b, "still"))?.get().path, 0)?)) } else { None };
            let list = ids.iter().map(|i| song(i)).collect::<Res<Vec<_>>>()?;
            let went = sv::spread(list, |x| {
                let bare = text(&x.row, "cv").is_empty();
                let cover = match &still { Some(d) if bare || on(b, "over") => tags::Cover::Put(d.clone()), _ => tags::Cover::Keep };
                if !plays(&x.path) { return Err(format!("{} can't hold a cover", name_of(&x.path))) }
                tags::write_all(&x.path, &Value::Null, &cover, &film, 0, false, false).map(|_| x.path.clone()).map_err(|e| format!("{}: {}", name_of(&x.path), match e { Fail::Denied => s("the file is open in another program or is read-only"), e => e.to_string() }))
            });
            let (ok, bad): (Vec<_>, Vec<_>) = went.into_iter().partition(|r| r.is_ok());
            let ok: Vec<String> = ok.into_iter().flatten().collect();
            changed(&ok);
            json!({"count": ok.len(), "bad": bad.into_iter().filter_map(|e| e.err()).collect::<Vec<_>>()})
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
/// The moving cover of a song.
pub fn film(id: &str) -> Res<PathBuf> { crate::moving::film(&song(id)?.path) }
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
