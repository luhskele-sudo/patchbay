//! What the Tags page asks for: open, save, rename, undo, export lists.
use crate::{env, finder, media::re, moving, say, server::{self as sv, dialog}, tags::{self, Cover}, util::*};
use serde_json::{json, Map, Value};
use sha1::Digest;
use std::{collections::HashMap, fs, path::{Path, PathBuf}, sync::{Arc, Mutex}};

#[derive(Default)]
struct Undo { batch: String, tags: Vec<(String, tags::Tag)>, names: Vec<(String, String)> }
static UNDO: Mutex<Option<Undo>> = Mutex::new(None);              // only the latest save can be taken back

fn view(id: &str) -> Res<Map<String, Value>> {
    let i = sv::raw(id)?.get();
    let mut o = json!({"id": id, "stem": stem_of(&i.path), "ext": ext_of(&i.path), "dir": if i.uploaded { s("") } else { parent(&i.path).to_string_lossy().into_owned() }, "copy": i.uploaded}).as_object().unwrap().clone();
    o.extend(tags::row(&i.path)?);
    Ok(o)
}
fn parent(p: &str) -> PathBuf { Path::new(p).parent().map_or(PathBuf::new(), |x| x.to_path_buf()) }
fn walk(d: &Path, o: &mut Vec<String>) {
    let mut e: Vec<_> = fs::read_dir(d).map_or(vec![], |r| r.flatten().collect());
    e.sort_by_key(|x| x.file_name().to_string_lossy().to_lowercase());
    for x in &e { if x.path().is_file() && tags::can_tag(&x.path().to_string_lossy()) { o.push(x.path().to_string_lossy().into_owned()) } }
    for x in e { if x.file_type().map_or(false, |t| t.is_dir()) { walk(&x.path(), o) } }
}
/// Open many files at once, sharing the work between processor cores, and keep their order.
pub fn open_paths(paths: Vec<String>) -> Value {
    let mut todo = vec![];
    for p in paths { if Path::new(&p).is_dir() { walk(Path::new(&p), &mut todo) } else { todo.push(p) } }
    let more = todo.len().saturating_sub(5000);
    todo.truncate(5000);
    let out = sv::spread(todo, |p| {
        let bad = |e: String| json!({"name": name_of(&p), "error": e});
        if !tags::can_tag(&p) { return bad(s("Patchbay can't tag this kind of file")) }
        let id = sv::keep_plain(&p, false);
        match view(&id) { Ok(v) => Value::Object(v), Err(e) => { sv::forget(&id); bad(e.to_string()) } }
    });
    json!({"files": out, "more": more})
}

/// Write a handful of files. The page calls this again until all are done.
fn save(b: &Value) -> Res<Value> {
    let batch = s(text(b, "batch"));
    { let mut u = UNDO.lock().unwrap(); if u.as_ref().map_or(true, |u| u.batch != batch) { *u = Some(Undo { batch, ..Default::default() }) } }
    let mut pics: HashMap<(String, u32), Arc<Vec<u8>>> = HashMap::new();
    let mut films: HashMap<String, Arc<Vec<u8>>> = HashMap::new();
    let mut todo = vec![];
    for r in at(b, "rows").as_array().map_or(&[][..], |a| a) {
        let limit = int_or(r, "coverMax", 0).max(0) as u32;
        let c = match text(r, "cover") {
            "" => Ok(Cover::Keep), "none" => Ok(Cover::Remove),
            c => { let k = (s(c), limit); match pics.get(&k) { Some(d) => Ok(Cover::Put(d.clone())), None => sv::get(c).and_then(|f| tags::cover_bytes(&f.get().path, limit)).map(|d| { let d = Arc::new(d); pics.insert(k, d.clone()); Cover::Put(d) }) } }
        };
        let m = match text(r, "moving") {
            k @ ("" | "none") => moving::wanted(k),
            k => match films.get(k) { Some(d) => Ok(Cover::Put(d.clone())), None => moving::wanted(k).map(|m| { if let Cover::Put(d) = &m { films.insert(s(k), d.clone()); } m }) },
        };
        todo.push((r.clone(), c, m, limit));
    }
    let keep = on(b, "keepTime");
    let touched = Mutex::new(vec![]);
    let out = sv::spread(todo, |(r, cover, film, limit)| {
        let id = text(&r, "id");
        let go = || -> Res<Value> {
            let (cover, film) = (cover?, film?);
            let f = sv::get(id)?;
            let i = f.get();
            if i.uploaded {                          // a dragged-in copy: tag it, then keep it in the output folder
                let dir = env::out_dir();
                fs::create_dir_all(&dir)?;
                let dst = free(&dir, &stem_of(&i.name), &dot(&i.name));
                fs::copy(&i.path, &dst)?;
                let mut w = f.info.write().unwrap();
                w.path = dst.to_string_lossy().into_owned();
                w.uploaded = false;
            }
            let path = f.get().path;
            let before = tags::write_all(&path, at(&r, "set"), &cover, &film, limit, on(&r, "clear"), keep)?;
            if let Some(u) = UNDO.lock().unwrap().as_mut() { u.tags.push((s(id), before)) }
            Ok(Value::Object(view(id)?))
        };
        let went = go();
        if went.is_ok() { if let Ok(f) = sv::raw(id) { touched.lock().unwrap().push(f.get().path) } }
        went.unwrap_or_else(|e| json!({"id": id, "error": match e { Fail::Denied => s("This file is open in another program or is read-only"), Fail::Io(t) => format!("This file couldn't be written ({t})"), e => e.to_string() }}))
    });
    crate::library::changed(&touched.into_inner().unwrap());
    Ok(json!({"rows": out}))
}
fn dot(n: &str) -> String { Path::new(n).extension().map_or(s(""), |e| format!(".{}", e.to_string_lossy())) }

fn same(p: &str) -> String { if cfg!(windows) { p.replace('/', "\\").to_lowercase() } else { s(p) } }
/// Rename many files at once, coping with swaps. plan: (id, new path).
fn shuffle(plan: Vec<(String, String)>) -> Res<(Vec<(String, String)>, HashMap<String, String>)> {
    let (mut errs, mut now): (HashMap<String, String>, HashMap<String, String>) = Default::default();
    for (id, _) in &plan { now.insert(id.clone(), sv::get(id)?.get().path); }
    let taken = |n: &str| format!("A file called {} already exists", name_of(n));
    let (mut seen, mut ok) = (std::collections::HashSet::new(), vec![]);
    for (id, new) in plan { if !seen.insert(same(&new)) { errs.insert(id, format!("Two files would both be called {}", name_of(&new))); } else { ok.push((id, new)) } }
    // a name is only free if its present owner really is moving away
    loop {
        let moving: std::collections::HashSet<String> = ok.iter().map(|x| same(&now[&x.0])).collect();
        let n = ok.len();
        ok.retain(|(id, new)| { let stuck = Path::new(new).exists() && !moving.contains(&same(new)); if stuck { errs.insert(id.clone(), taken(new)); } !stuck });
        if ok.len() == n { break }
    }
    // the same file may be open on other pages too; note them before anything moves
    let open = sv::all();
    let twins: HashMap<String, Vec<_>> = ok.iter().map(|(id, _)| (id.clone(), open.iter().filter(|f| same(&f.get().path) == same(&now[id])).cloned().collect())).collect();
    let (mut mid, mut done) = (vec![], vec![]);
    for (id, new) in ok {
        let old = now[&id].clone();
        let tmp = parent(&old).join(format!(".{}{}", hex(5), dot(&old)));
        if fs::rename(&old, &tmp).is_ok() { mid.push((id, old, tmp, new)) } else { errs.insert(id, s("This file is open in another program, so it wasn't renamed")); }
    }
    for (id, old, tmp, new) in mid {
        let mut at = new.clone();
        if !Path::new(&new).exists() && fs::rename(&tmp, &new).is_ok() { done.push((id.clone(), old)) } else {
            let back = if Path::new(&old).exists() { free(&parent(&old), &stem_of(&old), &dot(&old)) } else { PathBuf::from(&old) };
            let _ = fs::rename(&tmp, &back);
            errs.insert(id.clone(), s("Windows wouldn't allow that name"));
            at = back.to_string_lossy().into_owned();
        }
        for f in &twins[&id] { let mut w = f.info.write().unwrap(); w.name = name_of(&at); w.path = at.clone() }
    }
    Ok((done, errs))
}
/// The Player's library follows files to their new names.
fn in_library(done: &[(String, String)]) { crate::library::renamed(&done.iter().filter_map(|(id, old)| Some((old.clone(), sv::raw(id).ok()?.get().path))).collect::<Vec<_>>()) }
fn rename(b: &Value) -> Res<Value> {
    let (mut plan, mut errs) = (vec![], HashMap::new());
    let rows = at(b, "rows").as_array().cloned().unwrap_or_default();
    for r in &rows {
        let p = sv::get(text(r, "id"))?.get().path;
        let stem = cut(safe_name(text(r, "stem")).trim().trim_end_matches('.'), 200);
        if stem.is_empty() || re!(r"(?i)^(con|prn|aux|nul|com\d|lpt\d)$").is_match(&stem) { errs.insert(s(text(r, "id")), s("That isn't a name Windows allows")); }
        else { plan.push((s(text(r, "id")), parent(&p).join(format!("{stem}{}", dot(&p))).to_string_lossy().into_owned())) }
    }
    let (done, more) = shuffle(plan)?;
    in_library(&done);
    errs.extend(more);
    { let mut u = UNDO.lock().unwrap(); let b = s(text(b, "batch")); if u.as_ref().map_or(true, |u| u.batch != b) { *u = Some(Undo { batch: b, ..Default::default() }) } u.as_mut().unwrap().names.extend(done) }
    let mut out = vec![];
    for r in &rows { let id = text(r, "id"); let mut v = view(id)?; v.insert(s("problem"), json!(errs.get(id))); out.push(Value::Object(v)) }
    Ok(json!({"rows": out}))
}
fn undo(b: &Value) -> Res<Value> {
    let u = { let mut g = UNDO.lock().unwrap(); if g.as_ref().map_or(true, |u| u.batch != text(b, "batch")) { say!("There is no save to take back") } g.take().unwrap() };
    let (mut ids, mut bad): (Vec<String>, usize) = (vec![], 0);
    if !u.names.is_empty() { ids.extend(u.names.iter().map(|x| x.0.clone())); let (done, errs) = shuffle(u.names)?; bad += errs.len(); in_library(&done) }
    for (id, t) in u.tags { if sv::get(&id).and_then(|f| tags::save(&t, &f.get().path)).is_err() { bad += 1 } if !ids.contains(&id) { ids.push(id) } }
    crate::library::changed(&ids.iter().filter_map(|i| Some(sv::raw(i).ok()?.get().path)).collect::<Vec<_>>());
    Ok(json!({"rows": ids.iter().filter_map(|i| view(i).ok()).map(Value::Object).collect::<Vec<_>>(), "bad": bad}))
}
fn write_list(b: &Value) -> Res<Value> {
    let dir = env::out_dir();
    fs::create_dir_all(&dir)?;
    let p;
    if text(b, "type") == "m3u" {
        let mut t = s("#EXTM3U\r\n");
        for r in at(b, "rows").as_array().map_or(&[][..], |a| a) { t += &format!("#EXTINF:{},{}\r\n{}\r\n", round(num(r, "length", 0.0)), text(r, "label"), sv::get(text(r, "id"))?.get().path) }
        p = free(&dir, "Playlist", ".m3u8");
        fs::write(&p, t)?;
    } else {
        let cell = |c: &Value| {
            let mut c = plain(c);
            // a leading quote stops spreadsheets running a tag as a formula
            if c.starts_with(['=', '+', '-', '@']) && !re!(r"^-?[\d.]+$").is_match(&c) { c.insert(0, '\'') }
            if c.contains([',', '"', '\n', '\r']) { format!("\"{}\"", c.replace('"', "\"\"")) } else { c }
        };
        let t: String = at(b, "table").as_array().map_or(s(""), |a| a.iter().map(|r| r.as_array().map_or(s(""), |r| r.iter().map(cell).collect::<Vec<_>>().join(",")) + "\r\n").collect());
        p = free(&dir, "Song list", ".csv");
        fs::write(&p, format!("\u{feff}{t}"))?;
    }
    Ok(json!({"name": name_of(&p.to_string_lossy())}))
}

pub fn handle(name: &str, b: &Value) -> Res<Value> {
    Ok(match name {
        "tagopen" => open_paths(if on(b, "folder") { dialog("folder", "Add a folder of music", &[], None)? } else { dialog("files", "Add songs to tag", &["tags"], None)? }),
        "taguse" => {                                  // files already open elsewhere in the window
            let mut o = vec![];
            for id in at(b, "ids").as_array().map_or(&[][..], |a| a) {
                let i = sv::get(id.as_str().unwrap_or(""))?.get();
                let n = sv::keep_plain(&i.path, i.uploaded);
                o.push(view(&n).map(Value::Object).unwrap_or_else(|e| { sv::forget(&n); json!({"name": i.name, "error": e.to_string()}) }));
            }
            json!({"files": o})
        }
        "tagsave" => save(b)?,
        "tagrename" => rename(b)?,
        "tagundo" => undo(b)?,
        "taglist" => write_list(b)?,
        "tagplay" => { let i = sv::get(text(b, "id"))?.get(); sv::register(&i.path, i.uploaded)? }     // the same file, opened for playing or editing
        "tagsearch" => {
            let (src, term, what) = (if on(b, "source") { text(b, "source") } else { "apple" }, plain(at(b, "term")), text(b, "what"));
            let term = term.trim();
            if on(b, "album") { return Ok(json!({"songs": if src == "deezer" { finder::deezer_album(at(b, "album"))? } else { finder::apple_album(at(b, "album"), text(b, "country"))? }})) }
            if on(b, "song") { return Ok(json!({"tags": finder::deezer_song(at(b, "song"))?})) }
            if term.is_empty() { say!("Type a title, artist or album to search for") }
            json!({"found": match src { "link" => finder::link(term)?, "deezer" => finder::deezer(term, what)?, "musicbrainz" => if what == "album" { finder::musicbrainz(term)? } else { vec![] }, _ => finder::apple(term, what, text(b, "country"))? }})
        }
        "tagweb" => { sv::browse(&format!("https://www.google.com/search?udm=2&q={}", finder::quote(&(cut(&plain(at(b, "term")), 200) + " cover art")))); json!({}) }
        "tagart" => {
            let size = match num(b, "size", 1200.0) as u32 { n @ (600 | 1200 | 3000) => n, _ => 1200 };
            let f = finder::artwork(text(b, "url"), size, text(b, "source") == "link", on(b, "square"))?;
            if !on(b, "save") { return sv::register(&f, true) }
            let dir = env::out_dir();
            fs::create_dir_all(&dir)?;
            let n = cut(safe_name(text(b, "save")).trim_matches(|c| c == ' ' || c == '.'), 150);
            let p = free(&dir, &format!("{} cover", if n.is_empty() { "Cover" } else { &n }), &dot(&f));
            fs::copy(&f, &p)?;
            json!({"name": name_of(&p.to_string_lossy())})
        }
        "tagpresetcover" => {                          // keep a preset's cover with the settings
            let dir = env::data().join("covers");
            fs::create_dir_all(&dir)?;
            let d = if on(b, "song") { cover(text(b, "id"))?.0 } else { tags::cover_bytes(&sv::get(text(b, "id"))?.get().path, 1600)? };
            let h: String = sha1::Sha1::digest(&d).iter().take(8).map(|x| format!("{x:02x}")).collect();
            let f = format!("{h}{}", if d.starts_with(b"\x89PNG") { ".png" } else { ".jpg" });
            fs::write(dir.join(&f), d)?;
            json!({"file": f})
        }
        "tagpresetuse" => { let f = env::data().join("covers").join(name_of(text(b, "file"))); if !f.is_file() { say!("The preset's cover is missing. Edit the preset and pick it again") } sv::register(&f.to_string_lossy(), true)? }
        "tagcoverout" => {
            let mut n = 0;
            for id in at(b, "ids").as_array().map_or(&[][..], |a| a) {
                let i = sv::get(id.as_str().unwrap_or(""))?.get();
                if let Some((d, _)) = tags::picture(&tags::open(&i.path)?) { let dir = env::out_dir(); fs::create_dir_all(&dir)?; fs::write(free(&dir, &stem_of(&i.name), if d.starts_with(b"\x89PNG") { ".png" } else { ".jpg" }), d)?; n += 1 }
            }
            json!({"count": n})
        }
        _ => return Err(Fail::Other(format!("Unknown request {name}"))),
    })
}
pub fn cover(id: &str) -> Res<(Vec<u8>, String)> { tags::picture(&tags::open(&sv::get(id)?.get().path)?).ok_or(Fail::Msg(s("No picture"))) }
