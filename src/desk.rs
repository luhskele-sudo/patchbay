//! Files handed to Patchbay from outside, such as the right-click menu. Windows starts the program once for
//! every picked file; the first one opens (or is already open), and the others pass their file to it and leave.
use crate::{env::data, jobs::hub, say, server, tagapi, util::*};
use serde_json::{json, Value};
use std::{fs, io::{Read, Write}, net::TcpStream, path::PathBuf, sync::{atomic::{AtomicBool, Ordering::SeqCst}, Mutex}, time::{Duration, Instant}};

/// Held for as long as this Patchbay is the one that takes in files. Windows lets go of it even after a crash.
static LOCK: Mutex<Option<fs::File>> = Mutex::new(None);
pub static CLOSING: AtomicBool = AtomicBool::new(false);
fn lock_file() -> Option<fs::File> { fs::OpenOptions::new().create(true).truncate(false).write(true).open(data().join("open.lock")).ok() }
fn address() -> PathBuf { data().join("open.json") }

// ---------------------------------------------------------------- the one that was just started
fn pass(tab: &str, files: &[String]) -> Option<()> {
    let to: Value = serde_json::from_slice(&fs::read(address()).ok()?).ok()?;
    #[cfg(windows)]
    unsafe { let _ = windows::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow(num(&to, "pid", 0.0) as u32); }      // or its window would only blink on the taskbar
    let body = json!({"tab": tab, "files": files}).to_string();
    let mut c = TcpStream::connect_timeout(&([127, 0, 0, 1], num(&to, "port", 0.0) as u16).into(), Duration::from_millis(500)).ok()?;
    c.set_read_timeout(Some(Duration::from_secs(3))).ok()?;
    c.write_all(format!("POST /api/hand HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Key: {}\r\nContent-Length: {}\r\n\r\n{body}", text(&to, "key"), body.len()).as_bytes()).ok()?;
    let mut a = [0; 12];
    c.read_exact(&mut a).ok()?;
    (&a == b"HTTP/1.1 200").then_some(())
}
/// Give the files to the Patchbay that is open. False means there is none, and this one should open itself.
pub fn pass_on(tab: &str, files: &[String]) -> bool {
    let start = Instant::now();
    // the other one may still be starting, or just closing
    while start.elapsed() < Duration::from_secs(12) {
        let Some(f) = lock_file() else { return false };
        if f.try_lock().is_ok() { *LOCK.lock().unwrap() = Some(f); return false }
        if pass(tab, files).is_some() { return true }
        std::thread::sleep(Duration::from_millis(60));
    }
    false
}

// ---------------------------------------------------------------- the one that is open
/// Let later ones find this Patchbay. When another is open already, this one takes over once that closes.
pub fn listen(url: &str) {
    let Some((at, key)) = url.split_once("/?k=") else { return };
    let me = json!({"port": at.rsplit(':').next().and_then(|p| p.parse::<u16>().ok()), "key": key, "pid": std::process::id()}).to_string();
    let tell = move || { let _ = fs::write(address(), me); };
    if LOCK.lock().unwrap().is_some() { return tell() }
    let Some(f) = lock_file() else { return };
    if f.try_lock().is_ok() { *LOCK.lock().unwrap() = Some(f); return tell() }
    std::thread::spawn(move || if f.lock().is_ok() { *LOCK.lock().unwrap() = Some(f); tell() });
}

struct Queue { list: Vec<(String, String)>, last: Option<Instant> }
static QUEUE: Mutex<Queue> = Mutex::new(Queue { list: vec![], last: None });
static CALLING: AtomicBool = AtomicBool::new(false);
pub fn waiting() -> bool { !QUEUE.lock().unwrap().list.is_empty() }
/// Keep files until the page asks for them. `more` says others may be right behind.
pub fn put(tab: &str, files: Vec<String>, more: bool) {
    let mut q = QUEUE.lock().unwrap();
    q.list.extend(files.into_iter().map(|f| (s(tab), f)));
    if more { q.last = Some(Instant::now()) }
}
/// Files from another start of the program.
pub fn hand(b: &Value) -> Res<Value> {
    if CLOSING.load(SeqCst) { say!("Patchbay is closing") }
    put(text(b, "tab"), at(b, "files").as_array().map_or(vec![], |a| a.iter().map(plain).collect()), true);
    hub().send(json!({"type": "front"}));                           // the small player makes way for the whole window
    #[cfg(windows)]
    crate::window::front();
    // the page may still be loading, so this is repeated until it has answered
    if !CALLING.swap(true, SeqCst) { std::thread::spawn(|| { while waiting() { hub().send(json!({"type": "open"})); std::thread::sleep(Duration::from_millis(400)) } CALLING.store(false, SeqCst) }); }
    Ok(json!({}))
}
/// The next files to open and the page they are for, once no more are coming in. An empty tab means there are none.
pub fn take() -> Value {
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(4) && QUEUE.lock().unwrap().last.map_or(false, |t| t.elapsed() < Duration::from_millis(350)) { std::thread::sleep(Duration::from_millis(30)) }
    let (tab, mut files) = {
        let mut q = QUEUE.lock().unwrap();
        let Some(tab) = q.list.first().map(|x| x.0.clone()) else { return json!({"tab": ""}) };
        let (now, later): (Vec<_>, Vec<_>) = std::mem::take(&mut q.list).into_iter().partition(|x| x.0 == tab);
        q.list = later;
        (tab, now.into_iter().map(|x| x.1).collect::<Vec<_>>())
    };
    files.sort_by_cached_key(|f| f.to_lowercase());                 // they arrive in any order
    let got = if tab == "tags" { tagapi::open_paths(files) } else { json!({"files": server::add_paths(files, false)}) };
    with(&got, &[("tab", json!(tab))])
}
