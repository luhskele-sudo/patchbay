//! What the picture editor needs from the engine: whole pictures to open, kept projects, and finished pictures turned into files.
//! The window does the drawing. A project is one file made by the window, with a small note beside it for the list.
use crate::{env::*, images, jobs, say, server, util::*};
use serde_json::{json, Value};
use std::{fs, io::Read, path::PathBuf};

fn sent(key: &str) -> Res<PathBuf> { if key.len() != 24 || !key.bytes().all(|c| c.is_ascii_hexdigit()) { say!("That picture is no longer open") } Ok(tmpdir().join(format!("canvas{key}"))) }
/// Something large from the window, kept until a request says what it is for.
pub fn put(from: impl Read) -> Res<Value> {
    let key = hex(12);
    let p = sent(&key)?;
    let r = fs::File::create(&p).and_then(|mut f| { let mut from = from; std::io::copy(&mut from, &mut f) });
    if let Err(e) = r { let _ = fs::remove_file(&p); return Err(e.into()) }
    Ok(json!({"key": key}))
}

/// The picture at its full size, in a type the window can draw.
pub fn source(id: &str) -> Res<PathBuf> {
    let i = server::get(id)?.get();
    if i.kind != "image" { say!("{} isn't a picture", i.name) }
    if ["jpg", "jpeg", "png", "webp", "gif", "bmp"].contains(&i.ext.as_str()) { return Ok(PathBuf::from(&i.path)) }
    let out = tmpdir().join(format!("whole{id}.png"));
    if !out.exists() { let part = out.with_extension(format!("{}.part", hex(3))); images::whole(&i.path, &part.to_string_lossy())?; fs::rename(&part, &out)?; }
    Ok(out)
}

// ---------------------------------------------------------------- projects
fn home() -> PathBuf { data().join("canvas") }
fn file_of(name: &str) -> Res<PathBuf> { let n = cut(safe_name(name.trim()).trim_matches(['.', ' ']), 80); if n.is_empty() { say!("Give the project a name first") } Ok(home().join(format!("{n}.pbimg"))) }
fn last() -> PathBuf { home().join("last").join("open.pbimg") }
fn note(p: &std::path::Path) -> PathBuf { p.with_extension("json") }
fn save(b: &Value) -> Res<Value> {
    let (from, to) = (sent(text(b, "key"))?, if on(b, "last") { last() } else { file_of(text(b, "name"))? });
    fs::create_dir_all(to.parent().unwrap())?;
    let part = to.with_extension(format!("{}.new", hex(3)));
    let moved = fs::rename(&from, &part).or_else(|_| fs::copy(&from, &part).map(|_| ())).and_then(|_| fs::rename(&part, &to));   // the two folders can be on different disks
    let _ = fs::remove_file(&from);
    if let Err(e) = moved { let _ = fs::remove_file(&part); return Err(e.into()) }
    fs::write(note(&to), json!({"at": now() as u64, "note": at(b, "note")}).to_string())?;
    Ok(json!({}))
}
pub fn open(name: &str) -> Res<PathBuf> { let p = if name.is_empty() { last() } else { file_of(name)? }; if !p.exists() { say!("That project is gone") } Ok(p) }
fn list() -> Value {
    let mut l: Vec<(f64, Value)> = fs::read_dir(home()).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "pbimg")).map(|p| {
        let v: Value = fs::read(note(&p)).ok().and_then(|t| serde_json::from_slice(&t).ok()).unwrap_or(json!({}));
        (num(&v, "at", 0.0), json!({"name": stem_of(&p.to_string_lossy()), "at": at(&v, "at"), "note": at(&v, "note")}))
    }).collect();
    l.sort_by(|a, b| b.0.total_cmp(&a.0));
    json!({"projects": l.into_iter().map(|x| x.1).collect::<Vec<_>>(), "last": last().exists()})
}

/// The finished picture goes through the same savers as every other export.
fn export(b: &Value) -> Res<Value> {
    let (from, fmt, p) = (sent(text(b, "key"))?, s(text(b, "format")), at(b, "params").clone());
    if fmt != "psd" && !images::OUTPUTS.contains(&fmt.as_str()) { say!("Unknown picture format") }
    let name = safe_name(text(b, "name").trim());
    let name = if name.is_empty() { s("Picture") } else { cut(&name, 120) };
    let photo = if on(b, "from") { server::raw(text(b, "from")).ok().map(|f| f.get().path) } else { None };
    let (gone, kind) = (from.clone(), fmt.clone());
    let mut j = jobs::Job::fresh(name, "image", &fmt, move |_, out| {
        if kind == "psd" { fs::copy(&from, out)?; return Ok(()) }
        images::finish(&from.to_string_lossy(), photo.as_deref(), &kind, out, &p)
    });
    j.after = Some(Box::new(move |_| { let _ = fs::remove_file(&gone); }));
    Ok(json!({"job": jobs::queue().add(j)}))
}

/// The names of the fonts on this computer. The browser's own list asks for permission on every start.
#[cfg(windows)]
fn fonts() -> Vec<String> {
    use windows::Win32::{Foundation::LPARAM, Graphics::Gdi::*};
    unsafe extern "system" fn each(f: *const LOGFONTW, _: *const TEXTMETRICW, _: u32, out: LPARAM) -> i32 {
        let (name, out) = unsafe { (&(*f).lfFaceName, &mut *(out.0 as *mut Vec<String>)) };
        out.push(String::from_utf16_lossy(&name[..name.iter().position(|c| *c == 0).unwrap_or(name.len())]));
        1
    }
    let mut v: Vec<String> = vec![];
    unsafe {
        let dc = GetDC(None);
        EnumFontFamiliesExW(dc, &LOGFONTW { lfCharSet: DEFAULT_CHARSET, ..Default::default() }, Some(each), LPARAM(&mut v as *mut _ as isize), 0);
        ReleaseDC(None, dc);
    }
    tidy(v)
}
#[cfg(not(windows))]
fn fonts() -> Vec<String> {
    let o = std::process::Command::new("fc-list").args([":", "family"]).output().map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
    tidy(o.lines().filter_map(|l| l.split(',').next()).map(str::to_owned).collect())
}
fn tidy(mut v: Vec<String>) -> Vec<String> {
    v.retain(|n| !n.is_empty() && !n.starts_with('@')); // names with @ are for text written sideways
    v.sort_by_key(|n| n.to_lowercase()); v.dedup(); v
}

pub fn handle(name: &str, b: &Value) -> Res<Value> {
    match name {
        "canvassave" => save(b),
        "canvaslist" => Ok(list()),
        "canvasfonts" => Ok(json!({"fonts": fonts()})),
        "canvasdelete" => { let p = file_of(text(b, "name"))?; fs::remove_file(&p)?; let _ = fs::remove_file(note(&p)); Ok(list()) }
        "canvasforget" => { let _ = fs::remove_file(last()); let _ = fs::remove_file(note(&last())); Ok(json!({})) }
        "canvasexport" => export(b),
        _ => say!("Unknown request"),
    }
}
