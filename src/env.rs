//! Paths, settings and finding FFmpeg.
use crate::util::*;
use serde_json::{json, Value};
use std::{collections::HashSet, fs, io::{Read, Write}, path::{Path, PathBuf}, process::{Child, Command, Stdio}, sync::{Mutex, OnceLock, RwLock}, time::{Duration, Instant}};

pub const VERSION: &str = "3.21.0";

pub fn data() -> &'static Path {
    static D: OnceLock<PathBuf> = OnceLock::new();
    D.get_or_init(|| {
        let d = std::env::var_os("PATCHBAY_DATA").map(PathBuf::from).unwrap_or_else(|| {
            if cfg!(windows) { std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(home).join("Patchbay") } else { home().join(".local/share/patchbay") }
        });
        let _ = fs::create_dir_all(&d);
        d
    })
}
fn home() -> PathBuf { std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from).unwrap_or_else(|| ".".into()) }

/// One private temp folder per run; removed on exit.
pub fn tmpdir() -> &'static Path {
    static T: OnceLock<PathBuf> = OnceLock::new();
    T.get_or_init(|| { let d = std::env::temp_dir().join(format!("patchbay-{}", hex(5))); let _ = fs::create_dir_all(&d); d })
}
pub fn tmp(prefix: &str, ext: &str) -> PathBuf { tmpdir().join(format!("{prefix}{}{ext}", hex(6))) }
pub fn clean_tmp() { let _ = fs::remove_dir_all(tmpdir()); }
/// Remove temp folders left by a crash more than a day ago.
pub fn sweep_old_tmp() {
    let Ok(it) = fs::read_dir(std::env::temp_dir()) else { return };
    for e in it.flatten() {
        if e.file_name().to_string_lossy().starts_with("patchbay-") && e.metadata().and_then(|m| m.modified()).map_or(false, |t| t.elapsed().map_or(false, |d| d.as_secs() > 86400)) { let _ = fs::remove_dir_all(e.path()); }
    }
}

// ---------------------------------------------------------------- settings
fn defaults() -> Value {
    json!({"outMode": "folder", "outDir": home().join("Downloads").join("Patchbay").to_string_lossy(), "theme": "dark", "parallel": 2, "hw": false, "sound": false,
           "strict": false, "updates": true, "menu": true, "intro": "session", "seen": "", "share": 50,
           "discord": {"on": false, "name": "app", "album": true, "cover": "online", "badge": true, "bar": true, "paused": "hide", "button": "none"}, "ui": {}})
}
fn merge(into: &mut Value, new: &Value) {
    let (Some(o), Some(n)) = (into.as_object_mut(), new.as_object()) else { return };
    for (k, v) in n {
        if let Some(old) = o.get(k) { if std::mem::discriminant(old) == std::mem::discriminant(v) { o.insert(k.clone(), v.clone()); } }
    }
    for (k, lo, hi) in [("share", 20, 90), ("parallel", 1, 8)] { let x = o[k].as_f64().unwrap_or(0.0) as i64; o.insert(k.into(), json!(x.clamp(lo, hi))); }
}
fn store() -> &'static RwLock<Value> {
    static S: OnceLock<RwLock<Value>> = OnceLock::new();
    S.get_or_init(|| {
        let mut d = defaults();
        if let Some(v) = fs::read(data().join("settings.json")).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) { merge(&mut d, &v) }
        RwLock::new(d)
    })
}
pub fn settings() -> Value { store().read().unwrap().clone() }
pub fn setting(k: &str) -> Value { at(&store().read().unwrap(), k).clone() }
pub fn out_dir() -> PathBuf { PathBuf::from(setting("outDir").as_str().unwrap_or(".")) }
pub fn hw_on() -> bool { truthy(&setting("hw")) }
pub fn save_settings(new: &Value) -> Res<Value> {
    let mut s = store().write().unwrap();
    merge(&mut s, new);
    // written beside the old file first, so a power cut can't leave it half done
    let (f, t) = (data().join("settings.json"), data().join("settings.json.new"));
    fs::write(&t, serde_json::to_vec_pretty(&*s)?)?;
    fs::rename(&t, &f)?;
    Ok(s.clone())
}

// ---------------------------------------------------------------- FFmpeg
#[cfg(windows)]
static PACKED: &[u8] = include_bytes!("../assets/ffmpeg.zst");
#[cfg(windows)]
const ENGINE: &str = "ffmpeg-9.0.2";

pub fn ffmpeg() -> Res<&'static Path> {
    static F: OnceLock<Result<PathBuf, String>> = OnceLock::new();
    F.get_or_init(|| {
        if let Some(p) = std::env::var_os("PATCHBAY_FFMPEG") { return Ok(p.into()) }
        unpack()
    }).as_deref().map_err(|e| Fail::Msg(e.clone()))
}
#[cfg(not(windows))]
fn unpack() -> Result<PathBuf, String> { Ok("ffmpeg".into()) }
/// FFmpeg travels inside the program and is set out once, on the first start.
#[cfg(windows)]
fn unpack() -> Result<PathBuf, String> {
    let dir = data().join("engine");
    let exe = dir.join(format!("{ENGINE}.exe"));
    let size = u64::from_le_bytes(include_bytes!("../assets/ffmpeg.size").as_slice().try_into().unwrap());
    if fs::metadata(&exe).map_or(false, |m| m.len() == size) { return Ok(exe) }
    let go = || -> std::io::Result<()> {
        fs::create_dir_all(&dir)?;
        let part = dir.join(format!("{}.part", hex(4)));
        let mut d = zstd::stream::read::Decoder::new(PACKED)?;
        d.window_log_max(28)?;
        let mut f = fs::File::create(&part)?;
        let r = std::io::copy(&mut d, &mut f).and_then(|_| f.sync_all());
        drop(f);
        if let Err(e) = r { let _ = fs::remove_file(&part); return Err(e) }
        if let Err(e) = fs::rename(&part, &exe) { let _ = fs::remove_file(&part); if fs::metadata(&exe).map_or(true, |m| m.len() != size) { return Err(e) } }
        for old in fs::read_dir(&dir)?.flatten() { if old.path() != exe { let _ = fs::remove_file(old.path()); } }
        Ok(())
    };
    go().map(|_| exe).map_err(|e| format!("Patchbay couldn't set up its media engine ({e}). Make sure the drive isn't full and start it again"))
}

pub fn command(exe: &Path) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(exe);
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
    c
}
pub fn ff_cmd<S: AsRef<std::ffi::OsStr>>(args: &[S]) -> Res<Command> {
    let mut c = command(ffmpeg()?);
    c.args(args).stdin(Stdio::null());
    Ok(c)
}
fn slurp(p: Option<impl Read + Send + 'static>) -> std::thread::JoinHandle<Vec<u8>> {
    std::thread::spawn(move || { let mut b = vec![]; if let Some(mut p) = p { let _ = p.read_to_end(&mut b); } b })
}
/// Wait for a program, but not for ever. None means it was stopped.
pub fn wait_for(c: &mut Child, secs: u64) -> Option<std::process::ExitStatus> {
    let end = Instant::now() + Duration::from_secs(secs);
    loop {
        if let Ok(Some(s)) = c.try_wait() { return Some(s) }
        if Instant::now() > end { let _ = c.kill(); let _ = c.wait(); return None }
        std::thread::sleep(Duration::from_millis(3));
    }
}
/// Run FFmpeg and return whether it worked, with its output and messages as text.
pub fn ff_text<S: AsRef<std::ffi::OsStr>>(args: &[S], secs: u64) -> Res<(bool, String, String)> {
    let mut c = command(ffmpeg()?);
    c.arg("-hide_banner").args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut p = c.spawn()?;
    let (o, e) = (slurp(p.stdout.take()), slurp(p.stderr.take()));
    let ok = wait_for(&mut p, secs).map_or(false, |s| s.success());
    let t = |h: std::thread::JoinHandle<Vec<u8>>| String::from_utf8_lossy(&h.join().unwrap_or_default()).replace("\r\n", "\n");
    Ok((ok, t(o), t(e)))
}
/// Run any other program and return what it printed.
pub fn output_of(exe: &Path, args: &[&str], input: &[u8], secs: u64) -> Option<Vec<u8>> {
    let mut p = command(exe).args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let o = slurp(p.stdout.take());
    if let Some(mut i) = p.stdin.take() { let _ = i.write_all(input); }
    wait_for(&mut p, secs)?;
    o.join().ok()
}

pub struct Caps { pub encoders: HashSet<String>, pub zscale: bool, pub rubberband: bool, pub irnorm: bool, pub av1: Option<&'static str> }
pub fn caps() -> &'static Caps {
    static C: OnceLock<Caps> = OnceLock::new();
    C.get_or_init(|| {
        // each answer comes from a separate run, so ask all three at once
        let ask = |a: &'static [&'static str]| std::thread::spawn(move || ff_text(a, 60).map(|r| r.1).unwrap_or_default());
        let (e, f, h) = (ask(&["-encoders"]), ask(&["-filters"]), ask(&["-h", "filter=afir"]));
        let list = |t: String, flags: std::ops::RangeInclusive<usize>| -> HashSet<String> {
            t.lines().filter(|l| l.starts_with(' ')).filter_map(|l| { let mut w = l.split_whitespace(); let a = w.next()?; let b = w.next()?; (flags.contains(&a.len()) && b != "=").then(|| b.to_string()) }).collect()
        };
        let (enc, fil) = (list(e.join().unwrap_or_default(), 6..=6), list(f.join().unwrap_or_default(), 2..=3));
        Caps { zscale: fil.contains("zscale") && fil.contains("tonemap"), rubberband: fil.contains("rubberband"), irnorm: h.join().unwrap_or_default().contains("irnorm"),
               av1: if enc.contains("libsvtav1") { Some("libsvtav1") } else if enc.contains("libaom-av1") { Some("libaom-av1") } else { None }, encoders: enc }
    })
}
/// Find a graphics-card encoder that really works on this machine.
pub fn hw_encoder() -> &'static str {
    static H: Mutex<Option<&'static str>> = Mutex::new(None);
    let mut h = H.lock().unwrap();
    *h.get_or_insert_with(|| ["nvenc", "qsv", "amf"].into_iter().find(|n| {
        let e = format!("h264_{n}");
        caps().encoders.contains(&e) && ff_text(&["-v", "error", "-f", "lavfi", "-i", "color=s=640x360:r=30:d=0.3", "-pix_fmt", "yuv420p", "-c:v", &e, "-f", "null", "-"], 20).map_or(false, |r| r.0)
    }).unwrap_or(""))
}
