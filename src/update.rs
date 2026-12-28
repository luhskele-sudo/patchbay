//! Keeping Patchbay itself current. The "download" branch of the repository holds the newest one,
//! with latest.json beside it: {"version": "2.3.2", "sha256": "..."}.
use crate::{env::{data, VERSION}, grab, media::re, say, util::*};
use serde_json::{json, Value};
use std::{fs, path::{Path, PathBuf}, sync::{atomic::{AtomicBool, Ordering::SeqCst}, OnceLock}, time::Duration};

/// Where new versions are published, as "owner/name". Left empty, the page offers no updates.
const REPO: &str = "luhskele-sudo/patchbay";
const OLD: &str = ".before-update-";

/// Set when Patchbay should open again once it has closed.
pub static AGAIN: AtomicBool = AtomicBool::new(false);
static READY: AtomicBool = AtomicBool::new(false);
static GETTING: AtomicBool = AtomicBool::new(false);

/// The addresses a file on the download branch can be read from. They sit on different servers, so one can work where the other is blocked.
fn places(file: &str) -> Vec<String> {
    #[cfg(feature = "testing")]
    if let Ok(u) = std::env::var("PATCHBAY_TEST_UPDATES") { return u.split(' ').map(|x| format!("{x}/{file}")).collect() }
    if REPO.is_empty() { return vec![] }
    vec![format!("https://raw.githubusercontent.com/{REPO}/download/{file}"), format!("https://api.github.com/repos/{REPO}/contents/{file}?ref=download")]
}
/// Try each address in turn. If none works, say why, and keep the reasons in problems.log.
fn each<T>(file: &str, go: impl Fn(&str) -> Res<T>) -> Res<T> {
    let mut why: Option<Fail> = None;
    let all = places(file);
    // a second round, because a connection can drop for a moment
    for (i, u) in all.iter().chain(&all).enumerate() {
        if i > 0 && i == all.len() { std::thread::sleep(Duration::from_millis(1200)) }
        match go(u) { Ok(x) => return Ok(x), Err(e) => { crate::note(&format!("update, {u}: {e}")); why.get_or_insert(e); } }
    }
    Err(why.unwrap_or(Fail::Msg(s("Updates aren't set up in this copy of Patchbay"))))
}
/// The running program's file, noted before anything can move it.
pub fn exe() -> Option<&'static Path> { static E: OnceLock<Option<PathBuf>> = OnceLock::new(); E.get_or_init(|| std::env::current_exe().ok()).as_deref() }

pub fn newer(a: &str, b: &str) -> bool {
    let n = |v: &str| { let mut p: Vec<u64> = v.split('.').map(|x| x.parse().unwrap_or(0)).collect(); p.resize(p.len().max(4), 0); p };
    n(a) > n(b)
}
/// The newest version and its checksum.
fn latest() -> Res<(String, String)> {
    each("latest.json", |u| {
        let t = grab::agent().get(u).header("Accept", grab::RAW).call().and_then(|r| r.into_body().read_to_string()).map_err(|e| Fail::Msg(format!("Couldn't check for a new version. GitHub didn't answer properly ({e})")))?;
        let v: Value = serde_json::from_str(&t).unwrap_or(Value::Null);
        let (n, sum) = (s(text(&v, "version")), text(&v, "sha256").to_lowercase());
        // the version becomes part of a file name and the checksum decides what may run, so both have to look right
        if re!(r"^\d+(\.\d+){1,3}$").is_match(&n) && re!(r"^[0-9a-f]{64}$").is_match(&sum) { Ok((n, sum)) } else { say!("Couldn't check for a new version. GitHub's answer couldn't be read") }
    })
}
fn check() -> Res<Value> {
    let ready = READY.load(SeqCst);
    let n = match latest() { Ok(x) => Some(x.0), Err(_) if ready => None, Err(e) => return Err(e) };
    Ok(json!({"newest": n, "old": n.as_ref().map_or(false, |n| newer(n, VERSION)), "ready": ready, "news": format!("https://github.com/{REPO}/blob/main/CHANGES.md")}))
}

/// What is new, as CHANGES.md beside the newest version tells it.
fn notes() -> Res<String> {
    each("CHANGES.md", |u| grab::agent().get(u).header("Accept", grab::RAW).call().and_then(|r| r.into_body().read_to_string()).map_err(|e| Fail::Msg(format!("Couldn't get the list of what's new ({e})"))))
}

/// Windows lets a running program's file be renamed but not replaced, so the old one steps aside and the new one takes its name.
fn swap(new: &Path, exe: &Path) -> Res<()> {
    let aside = exe.with_file_name(format!("{}{OLD}{}", name_of(&exe.to_string_lossy()), hex(4)));
    fs::rename(exe, &aside)?;
    if let Err(e) = fs::rename(new, exe) { let _ = fs::rename(&aside, exe); return Err(e.into()) }
    Ok(())
}
fn get() -> Res<()> {
    if READY.load(SeqCst) { return Ok(()) }
    if GETTING.swap(true, SeqCst) { say!("The update is already being downloaded") }
    struct Off; impl Drop for Off { fn drop(&mut self) { GETTING.store(false, SeqCst) } }
    let _off = Off;
    let Some((ver, want)) = Some(latest()?).filter(|x| newer(&x.0, VERSION)) else { say!("There's no newer version to download right now") };
    let Some(exe) = exe() else { say!("Patchbay couldn't find its own file to update") };
    let part = exe.with_file_name(format!("{}.part", hex(6)));
    let r = each(&format!("Patchbay-{ver}.exe"), |u| grab::download(u, &part, &want, "the update", "update")).and_then(|_| {
        #[cfg(unix)]
        { use std::os::unix::fs::PermissionsExt; fs::set_permissions(&part, fs::Permissions::from_mode(0o755))?; }
        swap(&part, exe)
    });
    let _ = fs::remove_file(&part);
    r.map_err(|e| if let Fail::Denied = e { Fail::Msg(s("Windows wouldn't let Patchbay change its own file. Move Patchbay.exe to a folder of yours, such as Documents, and try again")) } else { e })?;
    READY.store(true, SeqCst);
    Ok(())
}

/// Clear away the version an update replaced. It may still be closing, so this keeps trying for a while.
pub fn tidy() {
    let Some(exe) = exe() else { return };
    let start = format!("{}{OLD}", name_of(&exe.to_string_lossy()));
    std::thread::spawn(move || for _ in 0..20 {
        let left = exe.parent().and_then(|d| fs::read_dir(d).ok()).map_or(0, |d| d.flatten().filter(|f| f.file_name().to_string_lossy().starts_with(&start) && fs::remove_file(f.path()).is_err()).count());
        if left == 0 { break }
        std::thread::sleep(Duration::from_secs(1));
    });
}
/// The last thing before closing: open the new version, if that was asked for.
pub fn reopen() {
    if !AGAIN.load(SeqCst) { return }
    let Some(exe) = exe() else { return };
    // an antivirus may hold a new file for a moment
    for _ in 0..20 { if std::process::Command::new(exe).current_dir(data()).spawn().is_ok() { return } std::thread::sleep(Duration::from_millis(250)); }
    crate::trouble("Patchbay was updated but couldn't open itself again. Open it the way you usually do.");
}
pub fn handle(b: &Value) -> Res<Value> {
    if text(b, "op") == "get" { get()?; return Ok(json!({"ready": true})) }
    if text(b, "op") == "notes" { return Ok(json!({"text": notes()?})) }
    check()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn versions() {
        assert!(newer("2.3.1", "2.3.0") && newer("2.10.0", "2.9.9") && newer("3.0", "2.9.9") && newer("2.3.0.1", "2.3"));
        assert!(!newer("2.3.0", "2.3.0") && !newer("2.3", "2.3.0") && !newer("2.2.9", "2.3.0") && !newer("", "2.3.0"));
    }
    #[test]
    fn swapping() {
        let d = std::env::temp_dir().join(format!("pbswap{}", hex(4))); fs::create_dir_all(&d).unwrap();
        let (e, n) = (d.join("Patchbay.exe"), d.join("x.part"));
        fs::write(&e, "old").unwrap(); fs::write(&n, "new").unwrap();
        swap(&n, &e).unwrap();
        assert_eq!(fs::read(&e).unwrap(), b"new");
        assert!(swap(&n, &e).is_err());                     // nothing to put there: the program must still be in place
        assert_eq!(fs::read(&e).unwrap(), b"new");
        let _ = fs::remove_dir_all(&d);
    }
}
