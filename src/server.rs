//! Local web server behind the window. Listens on this computer only.
use crate::{details, env::*, finder::unquote, images, jobs::{self, hub, queue, Entry, File, Ready}, media::{self, Info}, quality, say, tagapi, tags, util::*};
use serde_json::{json, Value};
use std::{collections::HashMap, fs, io::{BufRead, BufReader, Read, Seek, SeekFrom, Write}, net::{TcpListener, TcpStream}, path::{Path, PathBuf}, process::Stdio, sync::{Arc, Mutex, OnceLock, RwLock}, time::Duration};

// ---------------------------------------------------------------- files the window has open
fn files() -> &'static RwLock<HashMap<String, File>> { static F: OnceLock<RwLock<HashMap<String, File>>> = OnceLock::new(); F.get_or_init(Default::default) }
pub fn raw(id: &str) -> Res<File> { files().read().unwrap().get(id).cloned().ok_or(Fail::Msg(s("That file is no longer open. Add it again"))) }
pub fn get(id: &str) -> Res<File> { let f = raw(id)?; let i = f.info.read().unwrap(); if !Path::new(&i.path).exists() { say!("{} has moved or been deleted", i.name) } drop(i); Ok(f) }
pub fn all() -> Vec<File> { files().read().unwrap().values().cloned().collect() }
pub fn forget(id: &str) { files().write().unwrap().remove(id); }
fn hold(i: Info) -> String { let id = hex(6); files().write().unwrap().insert(id.clone(), Entry::new(i)); id }
/// Keep a file without looking inside, which is all the Tags page needs.
pub fn keep_plain(path: &str, uploaded: bool) -> String { hold(Info { path: s(path), name: name_of(path), ext: ext_of(path), size: fs::metadata(path).map_or(0, |m| m.len()), uploaded, ..Default::default() }) }
pub fn register(path: &str, uploaded: bool) -> Res<Value> { let mut i = media::probe(path)?; i.uploaded = uploaded; let v = public(&i); Ok(with(&json!({"id": hold(i)}), &v.as_object().unwrap().iter().map(|(k, v)| (k.as_str(), v.clone())).collect::<Vec<_>>())) }
fn public(i: &Info) -> Value {
    let mut o = json!({"cover": i.cover.is_some(), "name": i.name, "ext": i.ext, "size": i.size, "kind": i.kind, "duration": i.duration, "uploaded": i.uploaded});
    if i.w > 0 { for (k, v) in [("w", json!(i.w)), ("h", json!(i.h)), ("vcodec", json!(i.vcodec))] { o[k] = v } }
    if i.kind == "video" { o["fps"] = json!(i.fps) }
    if i.sound() { for (k, v) in [("acodec", json!(i.acodec)), ("rate", json!(i.rate)), ("channels", json!(i.channels)), ("abitrate", json!(i.abitrate)), ("deep", json!(i.deep))] { o[k] = v } }
    if i.kind == "image" && i.frames.unwrap_or(1) > 1 && ["webp", "avif", "apng"].contains(&i.ext.as_str()) { o["animated"] = json!(true) }
    if i.kind != "image" { o["bitrate"] = json!(i.bitrate); o["animated"] = json!(i.animated) }
    if let Some(n) = i.frames { o["frames"] = json!(n) }
    o
}
/// Work through a list on several cores, keeping the order.
pub fn spread<T: Send, R: Send>(list: Vec<T>, f: impl Fn(T) -> R + Sync) -> Vec<R> {
    let n = list.len();
    let todo = Mutex::new(list.into_iter().enumerate());
    let out = Mutex::new((0..n).map(|_| None).collect::<Vec<Option<R>>>());
    let k = std::thread::available_parallelism().map_or(2, |c| c.get()).clamp(1, 8).min(n.max(1));
    std::thread::scope(|sc| for _ in 0..k { sc.spawn(|| loop { let Some((i, x)) = ({ let mut t = todo.lock().unwrap(); t.next() }) else { break }; let r = f(x); out.lock().unwrap()[i] = Some(r) }); });
    out.into_inner().unwrap().into_iter().flatten().collect()
}
fn walk(d: &Path, o: &mut Vec<String>) {
    let mut e: Vec<_> = fs::read_dir(d).map_or(vec![], |r| r.flatten().collect());
    e.sort_by_key(|x| x.file_name());
    let known = |p: &str| { let x = ext_of(p); [media::AUDIO_EXT, media::VIDEO_EXT, media::IMAGE_EXT].iter().any(|l| l.contains(&x.as_str())) };
    for x in &e { let p = x.path(); if p.is_file() && known(&p.to_string_lossy()) { o.push(p.to_string_lossy().into_owned()) } }
    for x in e { if x.file_type().map_or(false, |t| t.is_dir()) { walk(&x.path(), o) } }
}
pub fn add_paths(paths: Vec<String>, uploaded: bool) -> Vec<Value> {
    let mut todo = vec![];
    for p in paths { if Path::new(&p).is_dir() { walk(Path::new(&p), &mut todo) } else { todo.push(p) } }
    todo.truncate(2000);
    spread(todo, |p| register(&p, uploaded).unwrap_or_else(|e| json!({"name": name_of(&p), "error": match e { Fail::Msg(t) => t, Fail::Denied => s("Windows wouldn't let Patchbay open this file"), _ => s("Couldn't open this file") }})))
}

/// Files dropped on Patchbay's own window. The first message says they arrived, the second what they are.
#[cfg(any(windows, feature = "testing"))]
pub fn dropped(id: &str, paths: Vec<String>, tags: bool) {
    hub().send(json!({"type": "drop", "id": id}));
    let pic = |p: &String| media::IMAGE_EXT.contains(&ext_of(p).as_str());
    let got = std::panic::catch_unwind(|| if !tags { json!({"files": add_paths(paths.clone(), false)}) }
        else if paths.iter().all(pic) { json!({"cover": add_paths(paths[..1].to_vec(), false)}) }
        else { tagapi::open_paths(paths.iter().filter(|p| !pic(p)).cloned().collect()) }).unwrap_or(json!({"files": []}));
    hub().send(json!({"type": "drop", "id": id, "got": got}));
}

// ---------------------------------------------------------------- previews
/// Make sure the window has something it can play, plus a waveform.
fn prepare(id: &str) -> Res<Value> {
    let f = get(id)?;
    let mut r = f.ready.lock().unwrap();
    if let Some(r) = r.as_ref() { return Ok(r.json.clone()) }
    let i = f.get();
    let base = tmpdir().join(id).to_string_lossy().into_owned();
    let on = |p: f64| hub().send(json!({"type": "prep", "id": id, "p": p}));
    let a = |v: &[&str]| v.iter().map(|x| s(x)).collect::<Vec<_>>();
    let mut play = i.path.clone();
    let mut peaks = None;
    // the waveform is read alongside, so opening a file takes one wait and not two
    std::thread::scope(|sc| -> Res<()> {
        let pk = (i.sound() && i.kind != "image").then(|| sc.spawn(|| media::peaks(&i.path, i.duration)));
        match i.kind {
            "image" => play = images::proxy(&i.path, &base)?,
            "audio" => {
                let short = i.duration <= 1500.0;
                play = format!("{base}.{}", if short { "wav" } else { "m4a" });
                let mut c = a(&["-i", &i.path, "-map", "0:a:0", "-vn", "-ac", "2"]);
                c.extend(if short { a(&["-c:a", "pcm_s16le", "-ar", &i.rate.min(48000).to_string()]) } else { a(&["-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-movflags", "+faststart"]) });
                c.push(play.clone());
                jobs::run_ff(&c, i.duration, &on, None)?;
            }
            _ => {
                let (v, au) = (i.vcodec.as_deref().unwrap_or(""), i.acodec.as_deref());
                let ok_v = !i.hdr && (["vp9", "vp8", "av1"].contains(&v) || (v == "h264" && ["yuv420p", "yuvj420p"].contains(&i.pix.as_str())));
                let ok_a = au.map_or(true, |c| ["aac", "mp3", "opus", "vorbis"].contains(&c));
                if !(ok_v && ok_a && ["mp4", "m4v", "mov", "webm"].contains(&i.ext.as_str())) {
                    play = format!("{base}.mp4");
                    let (w, h) = media::fit_height(&i, 720);
                    let mut c = a(&["-i", &i.path, "-map", "0:v:0"]);
                    if ok_v && v == "h264" { c.extend(a(&["-c:v", "copy"])) } else {
                        let mut vf = media::color_prep(&i);
                        vf.extend([format!("scale={w}:{h}"), s("setsar=1")]);
                        c.extend(a(&["-vf", &vf.join(","), "-c:v", "libx264", "-preset", "ultrafast", "-crf", "21", "-g", "30", "-pix_fmt", "yuv420p"]));
                    }
                    c.extend(if i.sound() { a(&["-map", "0:a:0", "-c:a", "aac", "-b:a", "192k", "-ac", "2"]) } else { a(&["-an"]) });
                    c.extend(a(&["-movflags", "+faststart", &play]));
                    jobs::run_ff(&c, i.duration, &on, None)?;
                }
            }
        }
        if let Some(h) = pk { peaks = Some(h.join().map_err(|_| Fail::Other(s("The waveform couldn't be read")))??) }
        Ok(())
    })?;
    let mut j = json!({"pps": peaks.as_ref().map_or(0.0, |p| p.1)});
    if i.kind == "audio" { j["tags"] = tags::simple(&i.path) }
    *r = Some(Ready { play, peaks: Arc::new(peaks.map_or(vec![], |p| p.0)), json: j.clone() });
    Ok(j)
}
/// Make a small picture once and reuse it. Two requests at the same moment don't trip over each other.
fn once(name: String, make: impl FnOnce(&str) -> Res<()>) -> Res<PathBuf> {
    let f = tmpdir().join(name);
    if !f.exists() {
        let part = f.with_extension(format!("{}.jpg", hex(3)));
        make(&part.to_string_lossy())?;
        fs::rename(&part, &f)?;
    }
    Ok(f)
}
/// A row of small frames for the timeline.
fn strip(id: &str) -> Res<PathBuf> {
    let i = get(id)?.get();
    once(format!("{id}.strip.jpg"), |out| {
        let w = (round(56.0 * i.w as f64 / i.h as f64 / 2.0) as i64 * 2).max(2);
        let vf = format!("fps={:.6}:start_time=0:round=up,scale={w}:56,setsar=1,tpad=stop_mode=clone:stop=-1,tile=24x1", 24.0 / i.duration);
        let mut a = if i.duration > 90.0 { vec!["-skip_frame", "nokey"] } else { vec![] };
        a.extend(["-i", &i.path, "-map", "0:v:0", "-vf", &vf, "-frames:v", "1", "-update", "1", "-q:v", "4", out]);
        jobs::run_ff(&a, 0.0, &|_| {}, None).map(|_| ())
    })
}
fn thumb(id: &str) -> Res<PathBuf> {
    let i = get(id)?.get();
    once(format!("{id}.thumb.jpg"), |out| {
        let ff = |a: &[&str]| jobs::run_ff(a, 0.0, &|_| {}, None).map(|_| ());
        match (i.kind, i.cover) {
            ("image", _) => images::thumb(&i.path, out),
            ("video", _) => ff(&["-ss", &format!("{:.2}", (i.duration * 0.15).min(20.0)), "-i", &i.path, "-map", "0:v:0", "-vf", "scale=160:-2", "-frames:v", "1", "-update", "1", out]),
            (_, Some(c)) => ff(&["-i", &i.path, "-map", &format!("0:{c}"), "-vf", "scale=160:-2", "-frames:v", "1", "-update", "1", out]),
            _ => msg("No picture"),
        }
    })
}
fn sequence(b: &Value) -> Res<Value> {
    let infos = ids(b)?.iter().map(|f| f.get()).collect::<Vec<_>>();
    if infos.iter().any(|i| i.kind != "image") { say!("Only pictures can be turned into frames") }
    if infos.is_empty() { say!("Add some pictures first") }
    let secs = num_in(b, "secs", 0.5, 0.02, 20.0);
    let dir = tmpdir().join(format!("seq{}", hex(4)));
    fs::create_dir(&dir)?;
    images::frames_for_gif(&infos.iter().map(|i| i.path.clone()).collect::<Vec<_>>(), &dir, int_or(b, "width", 0), text(b, "fit"))?;
    let (rate, out) = (1.0 / secs, format!("{}.mp4", dir.to_string_lossy()));
    let r = jobs::run_ff(&["-framerate", &format!("{rate:.5}"), "-i", &dir.join("%05d.png").to_string_lossy(), "-r", &format!("{:.5}", rate.max(20.0)), "-c:v", "libx264", "-preset", "fast", "-crf", "8", "-g", "10", "-pix_fmt", "yuv420p", "-movflags", "+faststart", &out], infos.len() as f64 * secs, &|_| {}, None);
    let _ = fs::remove_dir_all(&dir);
    r?;
    let mut v = register(&out, true)?;
    let name = if infos.len() > 1 { format!("{} and more.mp4", stem_of(&infos[0].name)) } else { infos[0].name.clone() };
    raw(text(&v, "id"))?.info.write().unwrap().name = name.clone();
    v["name"] = json!(name);
    Ok(v)
}

// ---------------------------------------------------------------- the computer
#[cfg(all(feature = "testing", not(windows)))]
static TOLD: Mutex<Vec<Value>> = Mutex::new(vec![]);
#[cfg(feature = "testing")]
fn stand_in(what: &str) -> Option<Vec<String>> { let f = std::env::var("PATCHBAY_TEST_PICK").ok()?; let _ = what; if f.starts_with("http") { return ureq::get(&f).call().ok()?.into_body().read_to_string().ok().map(|t| t.lines().map(s).collect()) } Some(fs::read_to_string(f).unwrap_or_default().lines().filter(|l| !l.is_empty()).map(s).collect()) }
#[allow(unused_variables)]
pub fn dialog(what: &str, title: &str, kinds: &[&str], folder: Option<PathBuf>) -> Res<Vec<String>> {
    #[cfg(feature = "testing")]
    if let Some(p) = stand_in(what) { return Ok(p) }
    #[cfg(windows)]
    {
        let mut d = rfd::FileDialog::new().set_title(title);
        if let Some(w) = crate::window::owner() { d = d.set_parent(&w) }
        let got = if what == "folder" { if let Some(f) = folder { d = d.set_directory(f) } d.pick_folder().map(|p| vec![p]) } else {
            let set = |k: &str| -> (&str, Vec<&str>) { match k { "audio" => ("Audio", media::AUDIO_EXT.to_vec()), "video" => ("Video", [media::VIDEO_EXT, &["gif"]].concat()), "image" => ("Pictures", media::IMAGE_EXT.to_vec()), "playlist" => ("Playlists", vec!["m3u8", "m3u", "pls"]), _ => ("Songs", tags::EXTS.to_vec()) } };
            let t: Vec<_> = kinds.iter().map(|k| set(k)).collect();
            if t.len() > 1 { let mut a: Vec<&str> = t.iter().flat_map(|x| x.1.clone()).collect(); a.sort(); a.dedup(); d = d.add_filter("Media", &a) }
            for (n, e) in &t { d = d.add_filter(*n, e) }
            d.add_filter("All files", &["*"]).pick_files()
        };
        return Ok(got.unwrap_or_default().into_iter().map(|p| p.to_string_lossy().into_owned()).collect());
    }
    #[cfg(not(windows))]
    say!("The file picker couldn't open. Drag files into the window instead")
}
pub fn reveal(path: &Path, folder: bool) -> Res<()> {
    if !path.exists() { say!("That file has moved or been deleted") }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        if folder && path.is_file() { std::process::Command::new("explorer.exe").raw_arg(format!("/select,\"{}\"", path.display())).spawn()?; } else { browse(&path.to_string_lossy()) }
    }
    #[cfg(not(windows))]
    { let t = if folder && path.is_file() { path.parent().unwrap() } else { path }; let _ = std::process::Command::new("xdg-open").arg(t).stdout(Stdio::null()).stderr(Stdio::null()).spawn(); }
    Ok(())
}
/// Hand a file, folder or web address to whatever normally opens it.
pub fn browse(t: &str) {
    #[cfg(windows)]
    unsafe { use windows::{core::{w, HSTRING, PCWSTR}, Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL}}; ShellExecuteW(None, w!("open"), &HSTRING::from(t), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL); }
    #[cfg(not(windows))]
    { let _ = std::process::Command::new("xdg-open").arg(t).stdout(Stdio::null()).stderr(Stdio::null()).spawn(); }
}

// ---------------------------------------------------------------- api
fn ids(b: &Value) -> Res<Vec<File>> { at(b, "ids").as_array().map_or(&[][..], |a| a).iter().map(|x| get(x.as_str().unwrap_or(""))).collect() }
fn job_file(b: &Value) -> Res<Arc<jobs::Job>> { queue().get(num(b, "job", 0.0) as u64).filter(|j| j.out().is_some()).ok_or(Fail::Msg(s("That file isn't ready"))) }
fn song_order(b: &Value) -> Res<jobs::SongVideo> {
    let mut p = at(b, "params").clone();
    if on(&p, "still") { p["still"] = json!(get(text(&p, "still"))?.get().path) }
    jobs::SongVideo::new(get(text(b, "id"))?, get(text(b, "pic"))?.get(), p)
}
fn api(name: &str, b: &Value) -> Res<Value> {
    if name.starts_with("tag") { return tagapi::handle(name, b) }
    if name.starts_with("lib") { return crate::library::handle(name, b) }
    if name.starts_with("track") { return crate::track::handle(name, b) }
    if name.starts_with("artist") { return crate::artists::handle(name, b) }
    if name.starts_with("grab") { return crate::grab::handle(name, b) }
    if name.starts_with("canvas") { return crate::canvas::handle(name, b) }
    if name.starts_with("stream") { return crate::stream::handle(name, b) }
    if name.starts_with("moving") { return crate::moving::handle(name, b) }
    if name.starts_with("discord") { return crate::discord::handle(name, b) }
    if name.starts_with("mix") { return crate::studio::handle(name, b) }
    let one = || get(text(b, "id"));
    let q = queue();
    Ok(match name {
        "pick" => {
            let k: Vec<&str> = at(b, "kinds").as_array().map_or(vec!["audio", "video", "image"], |a| a.iter().filter_map(|x| x.as_str()).collect());
            json!({"files": add_paths(dialog("files", if on(b, "title") { text(b, "title") } else { "Add files" }, &k, None)?, false)})
        }
        "pickfolder" => { let g = dialog("folder", if on(b, "title") { text(b, "title") } else { "Choose a folder" }, &[], Some(out_dir()))?; if on(b, "add") { json!({"files": add_paths(g, false)}) } else { json!({"path": g.first()}) } }
        "prepare" => prepare(text(b, "id"))?,
        "sequence" => sequence(b)?,
        "convert" => {
            let mut made = vec![];
            for it in at(b, "items").as_array().map_or(&[][..], |a| a) {
                let (f, fmt) = (get(text(it, "id"))?, text(it, "format"));
                let i = f.get();
                let ok = match i.kind { "image" => images::OUTPUTS.contains(&fmt), "audio" => media::AUDIO_OUT.contains(&fmt), _ => media::VIDEO_OUT.contains(&fmt) || media::AUDIO_OUT.contains(&fmt) };
                if !ok { say!("{} can't become {fmt}", i.name) }
                let j = jobs::convert(&f, fmt, at(b, "options"));
                *j.refer.lock().unwrap() = Some(s(text(it, "id")));
                made.push(q.add(j));
            }
            json!({"jobs": made})
        }
        "export" => {
            let f = one()?;
            let mut p = at(b, "params").clone();
            if on(&p, "cover") && text(&p, "cover") != "none" { p["cover"] = json!(get(text(&p, "cover"))?.get().path) }
            let j = match text(b, "type") { "audio" => jobs::export_audio(&f, &p)?, "video" => jobs::export_video(&f, &p)?, "gif" => jobs::export_gif(&f, &p)?, "image" => jobs::export_image(&f, &p)?, _ => jobs::export_frame(&f, &p)? };
            *j.refer.lock().unwrap() = Some(s(text(b, "id")));
            json!({"job": q.add(j)})
        }
        "songcover" => {                              // the song's own cover, as a picture like any other
            let i = one()?.get();
            let out = tmp("cover", ".png");
            match tags::open(&i.path).ok().and_then(|t| tags::picture(&t)) {
                Some((d, m)) => { let out = out.with_extension(match m.as_str() { "image/png" => "png", "image/webp" => "webp", "image/gif" => "gif", _ => "jpg" }); fs::write(&out, d)?; register(&out.to_string_lossy(), true)? }
                None => { let Some(c) = i.cover else { say!("This song has no cover") }; let out = out.to_string_lossy(); jobs::run_ff(&["-i", &i.path, "-map", &format!("0:{c}"), "-frames:v", "1", "-update", "1", &out], 0.0, &|_| {}, None)?; register(&out, true)? }
            }
        }
        "songstill" => json!({"id": keep_plain(&media::save_png(text(b, "png"))?, true)}),
        "songvideo" => json!({"job": q.add(jobs::song_video(song_order(b)?)?)}),
        "songvideos" => {
            let l = at(b, "items").as_array().map_or(&[][..], |a| a).iter().map(song_order).collect::<Res<Vec<_>>>()?;
            json!({"job": q.add(jobs::song_videos(l, text(b, "name"))?)})
        }
        "join" => json!({"job": q.add(jobs::join(ids(b)?, at(b, "params"))?)}),
        "matchplan" => {                               // what 'Match original' would do, for the list
            let f = one()?; let i = f.get();
            let mut o = serde_json::Map::new();
            if i.sound() { for x in at(b, "formats").as_array().map_or(&[][..], |a| a).iter().filter_map(|x| x.as_str()) { o.insert(s(x), quality::Plan::json(quality::plan(&i, &f.judged, x)?)); } }
            json!({"plans": o})
        }
        "qualitycheck" => { let f = one()?; let j = quality::measure(&f.get(), &f.judged)?; json!({"full": j.full, "solid": j.solid, "trace": j.trace, "top": j.top, "opus": j.opus}) }
        "loudness" => { let i = one()?.get(); json!({"lufs": media::parse_loudness(&jobs::run_ff(&media::measure_cmd(&i, None)?, i.duration, &|_| {}, None)?)}) }
        "jobpair" => { let j = job_file(b)?; let i = j.src.as_ref().unwrap().get(); json!({"files": [register(&i.path, i.uploaded)?, register(&j.out().unwrap(), false)?]}) }      // a finished file next to what it was made from
        "details" => json!({"groups": details::read(&one()?.get().path)?, "exiftool": details::exiftool().is_some()}),
        "hashes" => { let i = one()?.get(); details::hashes(&i.path, i.sound())? }
        "cleancopy" => json!({"job": q.add(jobs::clean_copy(&one()?))}),
        "savetext" | "savepicture" => {
            let dir = out_dir();
            fs::create_dir_all(&dir)?;
            let n = cut(&safe_name(&plain(at(b, "name"))), 150);
            let n = n.trim_matches(|c| c == ' ' || c == '.');
            let (ext, d) = if name == "savepicture" { (".png", media::data_url(text(b, "data")).ok_or(Fail::Msg(s("The picture couldn't be saved")))?) } else { match text(b, "type") { "json" => (".json", text(b, "data").as_bytes().to_vec()), "csv" => (".csv", format!("\u{feff}{}", text(b, "data")).into_bytes()), _ => (".txt", text(b, "data").as_bytes().to_vec()) } };
            let p = free(&dir, if n.is_empty() { "file" } else { n }, ext);
            fs::write(&p, d)?;
            json!({"name": name_of(&p.to_string_lossy())})
        }
        "cancel" => { q.cancel(float(at(b, "job")).map(|x| x as u64)); json!({}) }
        "clear" => { q.clear(); json!({}) }
        "jobagain" => json!({"job": q.again(num(b, "job", 0.0) as u64)?}),
        "jobfirst" => { q.first(num(b, "job", 0.0) as u64); json!({}) }
        "jobpieces" => json!({"pieces": q.get(num(b, "job", 0.0) as u64).map_or(json!([]), |j| j.pieces())}),
        "jobskip" => { if let Some(j) = q.get(num(b, "job", 0.0) as u64) { j.leave_out(num(b, "i", 0.0) as usize, on(b, "on")) } json!({}) }
        "pause" => { q.pause(on(b, "on") && q.busy()); json!({"on": q.paused()}) }
        "reveal" => { if on(b, "job") { reveal(Path::new(&job_file(b)?.out().unwrap()), on(b, "folder"))? } else { fs::create_dir_all(out_dir())?; reveal(&out_dir(), false)? } json!({}) }
        "useresult" => add_paths(vec![job_file(b)?.out().unwrap()], false).remove(0),                  // carry a finished file on to another tool
        "settings" => {
            let v = save_settings(b)?;
            q.wake();
            if at(b, "discord").is_object() { crate::discord::wake() }
            #[cfg(windows)]
            if at(b, "menu").is_boolean() { if let Err(e) = crate::menu::sync() { say!("Windows wouldn't let Patchbay change the right-click menu ({e})") } }
            v
        }
        "hand" => crate::desk::hand(b)?,
        "opened" => crate::desk::take(),
        "update" => crate::update::handle(b)?,
        "greeted" => { crate::greet::intro_shown(); json!({}) }
        "hwtest" => json!({"hw": hw_encoder()}),
        "state" => json!({"settings": settings(), "version": VERSION, "images": images::OUTPUTS, "av1": caps().av1.is_some(), "irScale": media::ir_scale(), "jobs": q.views(), "paused": q.paused(), "waiting": crate::desk::waiting(), "menu": cfg!(windows), "intro": crate::greet::intro_due(), "from": crate::greet::updated_from(), "native": crate::NATIVE.load(std::sync::atomic::Ordering::Relaxed)}),
        #[cfg(windows)]
        "window" => { crate::window::tell(b); json!({}) }
        #[cfg(all(feature = "testing", not(windows)))]
        "window" => { TOLD.lock().unwrap().push(b.clone()); json!({}) }
        #[cfg(feature = "testing")]
        "testdrop" => { let (id, p, t) = (s(text(b, "id")), at(b, "paths").as_array().unwrap().iter().map(plain).collect(), on(b, "tags")); std::thread::spawn(move || dropped(&id, p, t)); json!({}) }
        #[cfg(all(feature = "testing", not(windows)))]
        "testtold" => json!(*TOLD.lock().unwrap()),
        #[cfg(feature = "testing")]
        "testjobs" => json!(q.views_all()),
        _ => return Err(Fail::Other(format!("Unknown request {name}"))),
    })
}

// ---------------------------------------------------------------- the interface itself, built in
macro_rules! ui { ($($n:literal),* $(,)?) => { &[$(($n, include_bytes!(concat!("../ui/", $n))),)* ("changes.md", include_bytes!("../CHANGES.md"))] } }
<<<<<<< HEAD
static UI: &[(&str, &[u8])] = ui!["index.html", "style.css", "icon.svg", "licences.txt", "artists.js", "backdrop.js", "convert.js", "core.js", "details.js", "discord.js", "dress.js", "editor.js", "find.js", "fx.js", "grab.js", "icons.js", "listen.js", "launch.js", "looks.js", "lyrfx.js", "main.js", "motion.js", "music.js", "nav.js", "pattern.js", "pitch.js", "player.js", "presets.js", "px.js", "pxdoc.js", "pxpaint.js", "pxpixels.js", "pxpsd.js", "pxtools.js", "quality.js", "settings.js", "skins.js", "small.js", "smart.js", "sound.js", "spectrum-worker.js", "spectrum.js", "stage.js", "studio.js", "mix.js", "moving.js", "songvideo.js", "drums.js", "film.js", "lyriccard.js", "tap.js", "tags.js", "themes.js", "timeline.js", "trackers.js", "update.js", "fonts/sg.woff2", "fonts/sg-ext.woff2", "fonts/sn.woff2", "fonts/sn-ext.woff2", "fonts/anton.woff2", "fonts/pirata.woff2", "fonts/marker.woff2", "fonts/serif.woff2", "fonts/vt.woff2"];
=======
static UI: &[(&str, &[u8])] = ui!["index.html", "style.css", "icon.svg", "licences.txt", "artists.js", "backdrop.js", "convert.js", "core.js", "details.js", "discord.js", "editor.js", "find.js", "fx.js", "grab.js", "icons.js", "listen.js", "launch.js", "looks.js", "main.js", "motion.js", "music.js", "nav.js", "pattern.js", "pitch.js", "player.js", "presets.js", "px.js", "pxdoc.js", "pxpaint.js", "pxpixels.js", "pxpsd.js", "pxtools.js", "quality.js", "queue.js", "settings.js", "small.js", "smart.js", "sound.js", "spectrum-worker.js", "spectrum.js", "stage.js", "studio.js", "mix.js", "moving.js", "songvideo.js", "drums.js", "film.js", "lyriccard.js", "tap.js", "tags.js", "themes.js", "timeline.js", "trackers.js", "update.js", "fonts/sg.woff2", "fonts/sg-ext.woff2", "fonts/sn.woff2", "fonts/sn-ext.woff2"];
>>>>>>> origin/download-window

fn mime(p: &str) -> &'static str {
    match ext_of(p).as_str() { "html" => "text/html; charset=utf-8", "css" => "text/css; charset=utf-8", "txt" | "md" => "text/plain; charset=utf-8", "js" => "text/javascript; charset=utf-8", "woff2" => "font/woff2", "svg" => "image/svg+xml", "png" => "image/png", "jpg" => "image/jpeg", "ico" => "image/x-icon", "gif" => "image/gif", "webp" => "image/webp", "apng" => "image/apng",
        "mp4" | "m4v" | "mov" => "video/mp4", "webm" => "video/webm", "mp3" => "audio/mpeg", "wav" => "audio/wav", "m4a" | "m4b" => "audio/mp4", "flac" => "audio/flac", "ogg" | "oga" | "opus" => "audio/ogg", "aac" => "audio/aac", _ => "application/octet-stream" }
}
fn key() -> &'static str { static K: OnceLock<String> = OnceLock::new(); K.get_or_init(|| hex(24)) }
fn matches(a: &str) -> bool { let (a, b) = (a.as_bytes(), key().as_bytes()); a.len() == b.len() && a.iter().zip(b).fold(0, |x, (p, q)| x | (p ^ q)) == 0 }

struct Req { method: String, path: String, query: HashMap<String, String>, head: HashMap<String, String> }
impl Req { fn h(&self, k: &str) -> &str { self.head.get(k).map_or("", |v| v) } }
/// Reads one request's first lines. None means the other side is finished.
fn request(r: &mut BufReader<TcpStream>) -> Option<Req> {
    let mut line = || -> Option<String> { let mut l = String::new(); let n = r.by_ref().take(65536).read_line(&mut l).ok()?; (n > 0).then(|| s(l.trim_end())) };
    let first = line()?;
    let mut w = first.split(' ');
    let (method, target) = (s(w.next()?), s(w.next()?));
    let mut head = HashMap::new();
    loop { let l = line()?; if l.is_empty() { break } if head.len() > 100 { return None } if let Some((k, v)) = l.split_once(':') { head.insert(k.trim().to_lowercase(), s(v.trim())); } }
    let (p, q) = target.split_once('?').unwrap_or((&target, ""));
    Some(Req { method, path: unquote(p), query: q.split('&').filter_map(|x| x.split_once('=')).map(|(k, v)| (unquote(k), unquote(&v.replace('+', " ")))).collect(), head })
}
pub struct Out<'a> { s: &'a mut TcpStream, pub head_only: bool, keep: bool }
impl Out<'_> {
    pub fn put(&mut self, b: &[u8]) -> std::io::Result<()> { self.s.write_all(b) }
    pub fn start(&mut self, code: u16, kind: &str, len: Option<u64>, extra: &str) -> std::io::Result<()> {
        let t = match code { 200 => "OK", 206 => "Partial Content", 400 => "Bad Request", 403 => "Forbidden", 404 => "Not Found", 416 => "Range Not Satisfiable", _ => "Error" };
        let len = len.map_or(s("Connection: close\r\n"), |n| format!("Content-Length: {n}\r\n"));
        self.s.write_all(format!("HTTP/1.1 {code} {t}\r\nContent-Type: {kind}\r\n{len}Cache-Control: {}\r\nX-Content-Type-Options: nosniff\r\n{extra}\r\n", if self.keep { "private, max-age=86400" } else { "no-store" }).as_bytes())
    }
    fn send(&mut self, code: u16, kind: &str, b: &[u8]) -> std::io::Result<()> { self.start(code, kind, Some(b.len() as u64), "")?; if !self.head_only { self.s.write_all(b)? } Ok(()) }
    fn json(&mut self, code: u16, v: &Value) -> std::io::Result<()> { self.send(code, "application/json", v.to_string().as_bytes()) }
    /// Serve a file, with the byte ranges that seeking needs.
    fn file(&mut self, p: &Path, range: &str) -> std::io::Result<()> {
        let mut f = fs::File::open(p)?;
        let size = f.metadata()?.len();
        let (mut a, mut b, mut code) = (0, size.saturating_sub(1), 200);
        if let Some((x, y)) = range.strip_prefix("bytes=").and_then(|r| r.split_once('-')) {
            match (x.parse::<u64>(), y.parse::<u64>()) { (Ok(p), q) => { a = p; b = q.unwrap_or(b).min(b); code = 206 } (Err(_), Ok(q)) => { a = size.saturating_sub(q); code = 206 } _ => {} }
            if a > b || a >= size { return self.start(416, "text/plain", Some(0), &format!("Content-Range: bytes */{size}\r\n")) }
        }
        let n = if size == 0 { 0 } else { b - a + 1 };
        self.start(code, mime(&p.to_string_lossy()), Some(n), &format!("Accept-Ranges: bytes\r\n{}", if code == 206 { format!("Content-Range: bytes {a}-{b}/{size}\r\n") } else { s("") }))?;
        if self.head_only { return Ok(()) }
        f.seek(SeekFrom::Start(a))?;
        let mut buf = vec![0; 1 << 18];
        let mut left = n;
        while left > 0 { let m = f.read(&mut buf[..(left.min(1 << 18)) as usize])?; if m == 0 { break } self.s.write_all(&buf[..m])?; left -= m as u64 }
        Ok(())
    }
}
/// What went wrong while answering: something to tell the window, or a closed connection.
enum Stop { Say(Fail), Gone }
impl From<Fail> for Stop { fn from(f: Fail) -> Self { Stop::Say(f) } }
impl From<std::io::Error> for Stop { fn from(_: std::io::Error) -> Self { Stop::Gone } }

/// Answers one GET. The result says whether the connection can be used again.
fn answer_get(r: &Req, o: &mut Out) -> Result<bool, Stop> {
    if let Some(p) = r.path.strip_prefix("/ui/") { match UI.iter().find(|x| x.0 == p) { Some((n, b)) => o.send(200, mime(n), b)?, None => o.send(404, "text/plain", b"")? } return Ok(true) }
    if !matches(r.query.get("k").map_or("", |k| k)) { o.send(403, "text/plain", b"Open Patchbay from its own icon.")?; return Ok(true) }
    if r.path == "/" { o.send(200, mime("a.html"), UI[0].1)?; return Ok(true) }
    if r.path == "/events" { events(o); return Ok(false) }
    let mut w = r.path[1..].splitn(2, '/');
    let (what, id) = (w.next().unwrap_or(""), w.next().unwrap_or(""));
    if !id.bytes().all(|c| c.is_ascii_alphanumeric()) { o.send(404, "text/plain", b"")?; return Ok(true) }
    o.keep = ["cover", "thumb", "presetcover", "art", "era", "artist", "webart"].contains(&what);
    let range = s(r.h("range"));
    match what {
        "media" => { prepare(id)?; let p = get(id)?.ready.lock().unwrap().as_ref().map(|r| r.play.clone()).unwrap_or_default(); o.file(Path::new(&p), &range)? }
        "peaks" => { let p = get(id)?.ready.lock().unwrap().as_ref().map(|r| r.peaks.clone()).unwrap_or_default(); o.send(200, "application/octet-stream", &p)? }
        "strip" => { let p = strip(id)?; o.file(&p, &range)? }
        "thumb" => { let p = thumb(id)?; o.file(&p, &range)? }
        "cover" => { let (d, m) = tagapi::cover(id)?; o.send(200, if ["image/png", "image/webp", "image/gif"].contains(&m.as_str()) { &m } else { "image/jpeg" }, &d)? }
        "art" => { let p = crate::library::art(id, r.query.get("s").and_then(|x| x.parse().ok()).unwrap_or(160))?; o.file(&p, &range)? }
        "moving" => { o.keep = true; let p = crate::library::film(id)?; o.file(&p, &range)? }
        "tagmoving" => { let p = crate::moving::film(&get(id)?.get().path)?; o.file(&p, &range)? }
        "era" => match crate::track::picture(id) { Ok(p) => o.file(&p, &range)?, Err(_) => o.send(404, "text/plain", b"")? },
        "artist" => match crate::artists::photo(id) { Ok(p) => o.file(&p, &range)?, Err(_) => o.send(404, "text/plain", b"")? },
        "canvassrc" => { let p = crate::canvas::source(id)?; o.file(&p, &range)? }
        "canvasopen" => { let p = crate::canvas::open(r.query.get("name").map_or("", |x| x))?; o.file(&p, &range)? }
        "webart" => match crate::stream::cover(id) { Ok(p) => o.file(&p, &range)?, Err(_) => { o.keep = false; o.send(404, "text/plain", b"")? } },
        "stream" => return Ok(crate::stream::serve(id, r.query.get("q").map_or("", |q| q), &range, o)?),
        "mixpeaks" => o.send(200, "application/octet-stream", crate::studio::stem(id)?.peaks())?,
        "mixpcm" => { let n = |k: &str| r.query.get(k).and_then(|v| v.parse::<u64>().ok()).unwrap_or(0); let b = crate::studio::stem(id)?.read(n("a"), n("n"))?; o.send(200, "application/octet-stream", &b)? }
        "song" => { let p = crate::library::playable(id)?; o.file(&p, &range)? }
        "room" => { let p = media::reverb_ir()?.0; o.file(p, &range)? }
        "presetcover" => match [".jpg", ".png"].iter().map(|e| data().join("covers").join(format!("{id}{e}"))).find(|p| p.is_file()) { Some(p) => o.file(&p, &range)?, None => o.send(404, "text/plain", b"")? },
        "result" => match queue().get(id.parse().unwrap_or(0)).and_then(|j| j.out()) { Some(p) => o.file(Path::new(&p), &range)?, None => o.send(404, "text/plain", b"")? },
        "pcm" => { pcm(&get(id)?.get(), r, o)?; return Ok(false) }
        _ => o.send(404, "text/plain", b"")?,
    }
    Ok(true)
}
/// Raw stereo samples at the file's own rate, for the spectrum page.
fn pcm(i: &Info, r: &Req, o: &mut Out) -> Result<(), Stop> {
    if !i.sound() { return Err(Fail::Msg(format!("{} has no sound", i.name)).into()) }
    let n = |k: &str| r.query.get(k).and_then(|v| v.parse::<f64>().ok()).filter(|x| x.is_finite()).unwrap_or(0.0).max(0.0);
    let (a, b) = (n("a"), n("b"));
    let mut c = vec![s("-v"), s("error")];
    if a > 0.0 { c.extend([s("-ss"), format!("{a:.4}")]) }
    if b > a { c.extend([s("-t"), format!("{:.4}", b - a)]) }
    c.extend(["-i", &i.path, "-map", "0:a:0", "-ac", "2", "-f", "f32le", "-"].map(s));
    let mut p = ff_cmd(&c)?.stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(Fail::from)?;
    let mut e = p.stdout.take().unwrap();
    // sent in marked pieces, so the window knows when it has everything without waiting for the connection to close
    let go = (|| -> std::io::Result<()> { o.start(200, "application/octet-stream", None, "Transfer-Encoding: chunked\r\n")?; let mut b = vec![0; 1 << 18]; loop { let n = e.read(&mut b)?; o.s.write_all(format!("{n:x}\r\n").as_bytes())?; o.s.write_all(&b[..n])?; o.s.write_all(b"\r\n")?; if n == 0 { return Ok(()) } } })();
    let _ = p.kill();
    let _ = p.wait();
    Ok(go?)
}
fn events(o: &mut Out) {
    let (id, rx) = hub().join();
    let mut go = || -> std::io::Result<()> {
        o.start(200, "text/event-stream", None, "")?;
        o.s.write_all(b": hello\n\n")?;
        loop { match rx.recv_timeout(Duration::from_secs(3)) { Ok(m) => o.s.write_all(format!("data: {m}\n\n").as_bytes())?, Err(_) => o.s.write_all(b": still here\n\n")? } }
    };
    let _ = go();
    hub().leave(id);
}
fn upload(r: &Req, rd: &mut BufReader<TcpStream>, n: u64) -> Res<Value> {
    let name = safe_name(unquote(r.h("x-name")).replace('\\', "/").rsplit('/').next().unwrap_or(""));
    let k = name.chars().count();
    let name: String = name.chars().skip(k.saturating_sub(150)).collect();
    let name = if name.is_empty() { s("file") } else { name };
    let dir = tmpdir().join(format!("in{}", hex(4)));
    fs::create_dir(&dir)?;
    let f = dir.join(&name);
    let mut w = fs::File::create(&f)?;
    std::io::copy(&mut rd.take(n), &mut w)?;
    drop(w);
    let p = f.to_string_lossy();
    if !r.h("x-tags").is_empty() { return Ok(json!({"id": keep_plain(&p, true), "name": name})) }      // the Tags page only needs the file kept
    register(&p, true).or_else(|e| { let _ = fs::remove_dir_all(&dir); Ok(json!({"name": name, "error": e.to_string()})) })
}

fn serve(s0: TcpStream) {
    let _ = s0.set_nodelay(true);
    let Ok(mut out) = s0.try_clone() else { return };
    let mut rd = BufReader::with_capacity(1 << 16, s0);
    while let Some(r) = request(&mut rd) {
        let mut o = Out { s: &mut out, head_only: r.method == "HEAD", keep: false };
        let host = r.h("host").rsplit_once(':').map_or(r.h("host"), |x| x.0);
        if !["127.0.0.1", "localhost"].contains(&host) { let _ = o.send(403, "text/plain", b""); return }
        let gone = if r.method == "POST" {
            let n = r.h("content-length").parse::<u64>().unwrap_or(0);
            if !matches(r.h("x-key")) { let _ = o.send(403, "text/plain", b""); return }
            let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> Res<Value> {
                if r.path == "/upload" { return upload(&r, &mut rd, n) }
                if r.path == "/canvasput" { return crate::canvas::put((&mut rd).take(n)) }
                if r.path == "/mixput" { return crate::studio::put(r.h("x-mix"), (&mut rd).take(n)) }
                let mut b = vec![];
                (&mut rd).take(n.min(400_000_000)).read_to_end(&mut b)?;
                let v = if b.is_empty() { json!({}) } else { serde_json::from_slice(&b)? };
                api(r.path.strip_prefix("/api/").unwrap_or(""), &v)
            })).unwrap_or_else(|_| Err(Fail::Msg("Something unexpected in this file got in the way".into())));
            match done { Ok(v) => o.json(200, &v), Err(e @ (Fail::Msg(_) | Fail::Cancelled | Fail::Denied)) => o.json(400, &json!({"error": e.to_string()})), Err(e) => o.json(500, &json!({"error": format!("Something went wrong ({})", cut(&e.to_string(), 160))})) }.is_err()
        } else {
            match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| answer_get(&r, &mut o))) {
                Ok(Ok(again)) => !again, Ok(Err(Stop::Say(e))) => { o.keep = false; o.json(404, &json!({"error": e.to_string()})).is_err() } _ => true,
            }
        };
        if gone { return }
    }
}
/// Start listening and return the address to open.
pub fn start() -> std::io::Result<String> {
    let l = TcpListener::bind(("127.0.0.1", 0))?;
    let url = format!("http://127.0.0.1:{}/?k={}", l.local_addr()?.port(), key());
    std::thread::spawn(move || for c in l.incoming().flatten() { std::thread::spawn(move || {
        // say goodbye outright: another program started meanwhile, such as FFmpeg, can hold a copy that keeps the connection open
        let end = c.try_clone();
        serve(c);
        if let Ok(e) = end { let _ = e.shutdown(std::net::Shutdown::Write); }
    }); });
    Ok(url)
}
