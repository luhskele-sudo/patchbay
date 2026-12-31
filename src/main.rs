#![cfg_attr(not(any(test, feature = "testing")), windows_subsystem = "windows")]
//! Patchbay: convert, edit, tag and inspect music, video and pictures.
mod apple;
mod artists;
mod desk;
mod details;
mod discord;
mod env;
mod finder;
mod grab;
mod greet;
mod images;
mod jobs;
mod library;
mod media;
#[cfg(any(windows, test))]
mod menu;
mod moving;
mod quality;
mod server;
mod canvas;
mod clip;
mod stream;
mod studio;
mod tagapi;
mod tags;
mod track;
#[cfg(feature = "testing")]
mod testcli;
mod update;
mod util;
#[cfg(windows)]
mod window;

use std::{sync::atomic::{AtomicBool, Ordering::Relaxed}, time::{Duration, Instant}};

/// Set once Patchbay has a window of its own, so the page can use what that offers.
pub static NATIVE: AtomicBool = AtomicBool::new(false);

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    std::panic::set_hook(Box::new(|p| {
        // kept for bug reports; the page shows its own message
        note(&p.to_string());
    }));
    #[cfg(feature = "testing")]
    if args.first().map(String::as_str) == Some("--test") { return testcli::run() }
    let files: Vec<String> = args.iter().filter(|a| std::path::Path::new(a).exists()).map(|a| std::path::absolute(a).map_or(a.clone(), |p| p.to_string_lossy().into_owned())).collect();
    // --open=tags, from the right-click menu, uses the window that is already there
    let tab = args.iter().find_map(|a| a.strip_prefix("--open="));
    // and so does a plain second start: two at once would write over each other's likes and playlists
    let own = args.iter().any(|a| a == "--no-window" || a == "--browser");
    if !own && desk::pass_on(tab.unwrap_or("convert"), &files) { return }
    desk::put(tab.unwrap_or("convert"), files, tab.is_some());
    greet::used_before();
    update::tidy();
    #[cfg(windows)]
    std::thread::spawn(|| if let Err(e) = menu::sync() { note(&format!("right-click menu: {e}")) });
    std::thread::spawn(env::sweep_old_tmp);
    // the slow parts of starting happen while the window opens
    std::thread::spawn(|| { if env::ffmpeg().is_ok() { env::caps(); } });
    std::thread::spawn(media::ir_scale);
    #[cfg(feature = "testing")]
    NATIVE.store(std::env::var_os("PATCHBAY_TEST_NATIVE").is_some(), Relaxed);
    let url = match server::start() { Ok(u) => u, Err(e) => return trouble(&format!("Patchbay couldn't start its engine ({e}).")) };
    desk::listen(&url);
    discord::wake();
    if args.iter().any(|a| a == "--no-window") { println!("{url}"); return until_alone(180.0) }
    #[cfg(windows)]
    window::run(&url, &args);
    #[cfg(not(windows))]
    { server::browse(&url); until_alone(180.0) }
    finish();
}
/// Wait until the last window has gone. Used when the page is open in a browser instead of our own window.
pub fn until_alone(first: f64) {
    let start = Instant::now();
    loop {
        std::thread::sleep(Duration::from_millis(500));
        if let (Some(t), ever) = jobs::hub().alone() { if if ever { t > 12.0 } else { start.elapsed().as_secs_f64() > first } { break } }
    }
    finish()
}
pub fn finish() -> ! {
    desk::CLOSING.store(true, Relaxed);
    NATIVE.store(false, Relaxed);
    jobs::queue().cancel(None);
    let end = Instant::now();
    while jobs::queue().busy() && end.elapsed() < Duration::from_secs(3) { std::thread::sleep(Duration::from_millis(30)) }
    env::clean_tmp();
    update::reopen();
    std::process::exit(0)
}
/// Add a line to problems.log.
pub fn note(t: &str) { let _ = std::fs::OpenOptions::new().create(true).append(true).open(env::data().join("problems.log")).and_then(|mut f| std::io::Write::write_all(&mut f, format!("{} {t}\n", env::VERSION).as_bytes())); }
pub fn trouble(t: &str) {
    #[cfg(windows)]
    unsafe { use windows::{core::{w, HSTRING}, Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK}}; MessageBoxW(None, &HSTRING::from(t), w!("Patchbay"), MB_OK | MB_ICONERROR); }
    #[cfg(not(windows))]
    eprintln!("{t}");
}
