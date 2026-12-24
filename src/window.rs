//! Patchbay's own window. The page inside is drawn by WebView2, which is part of Windows.
//! Where that is missing, the page opens in an Edge or Chrome window instead.
use crate::{env::data, server, util::*, NATIVE};
use raw_window_handle::{DisplayHandle, HandleError, HasDisplayHandle, HasWindowHandle, RawWindowHandle, Win32WindowHandle, WindowHandle};
use serde_json::{json, Value};
use std::{ffi::c_void, fs, num::NonZeroIsize, os::windows::process::CommandExt, path::{Path, PathBuf}, sync::{atomic::{AtomicIsize, Ordering::Relaxed}, Mutex, OnceLock}, time::{Duration, Instant}};
use tao::{dpi::{LogicalSize, PhysicalPosition, PhysicalSize}, event::{Event, WindowEvent}, event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy}, platform::windows::{IconExtWindows, WindowBuilderExtWindows, WindowExtWindows}, window::{Icon, ProgressBarState, ProgressState, UserAttentionType, WindowBuilder}};
use webview2_com::{take_pwstr, Microsoft::Web::WebView2::Win32::*, ProcessFailedEventHandler, WebMessageReceivedEventHandler};
use windows::{core::{Interface, HSTRING, PCWSTR, PWSTR, HRESULT}, Win32::{Foundation::{E_FAIL, HWND}, Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_CAPTION_COLOR, DWMWA_USE_IMMERSIVE_DARK_MODE, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DEFAULT, DWMWCP_ROUND}, UI::{Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON}, WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOZORDER}}, System::LibraryLoader::{GetProcAddress, LoadLibraryExW, LOAD_WITH_ALTERED_SEARCH_PATH}}};
use wry::{NewWindowResponse, WebContext, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

// ---------------------------------------------------------------- Microsoft's small loader, kept inside the program
static LOADER: &[u8] = include_bytes!("../assets/WebView2Loader.dll");
fn loader() -> Option<isize> {
    static L: OnceLock<Option<isize>> = OnceLock::new();
    *L.get_or_init(|| {
        let dir = data().join("engine");
        fs::create_dir_all(&dir).ok()?;
        let f = dir.join("WebView2Loader.dll");
        if fs::read(&f).map_or(true, |d| d != LOADER) {
            let t = dir.join(format!("{}.tmp", hex(4)));
            fs::write(&t, LOADER).ok()?;
            if fs::rename(&t, &f).is_err() { let _ = fs::remove_file(&t); }
        }
        unsafe { LoadLibraryExW(&HSTRING::from(f.as_os_str()), None, LOAD_WITH_ALTERED_SEARCH_PATH) }.ok().map(|h| h.0 as isize)
    })
}
macro_rules! forward { ($($name:ident ( $($a:ident : $t:ty),* );)*) => { $(
    #[no_mangle]
    unsafe extern "system" fn $name($($a: $t),*) -> HRESULT {
        let f = loader().and_then(|l| GetProcAddress(windows::Win32::Foundation::HMODULE(l as *mut c_void), windows::core::PCSTR(concat!(stringify!($name), "\0").as_ptr())));
        match f { Some(f) => { let f: unsafe extern "system" fn($($t),*) -> HRESULT = std::mem::transmute(f); f($($a),*) } None => E_FAIL }
    } )* } }
forward! {
    CompareBrowserVersions(a: PCWSTR, b: PCWSTR, r: *mut i32);
    CreateCoreWebView2Environment(h: *mut c_void);
    CreateCoreWebView2EnvironmentWithOptions(folder: PCWSTR, user: PCWSTR, options: *mut c_void, h: *mut c_void);
    GetAvailableCoreWebView2BrowserVersionString(folder: PCWSTR, v: *mut PWSTR);
    GetAvailableCoreWebView2BrowserVersionStringWithOptions(folder: PCWSTR, options: *mut c_void, v: *mut PWSTR);
}

// ---------------------------------------------------------------- talking to the window from elsewhere
enum Say { Ready, Close, Asked, Theme(bool, u32), Full(bool), Progress(Option<u64>, bool), Attention, Reload, Front, Small(Option<(f64, f64)>), Drag }
static TO: Mutex<Option<EventLoopProxy<Say>>> = Mutex::new(None);
static HANDLE: AtomicIsize = AtomicIsize::new(0);
fn say(s: Say) { if let Some(p) = TO.lock().unwrap().as_ref() { let _ = p.send_event(s); } }
/// Requests from the page: {"op": "ready" | "close" | "asked" | "theme" | "progress" | "done"}
pub fn tell(b: &Value) {
    match text(b, "op") {
        "ready" => say(Say::Ready), "close" => { crate::update::AGAIN.store(on(b, "again"), Relaxed); say(Say::Close) }, "asked" => say(Say::Asked), "done" => say(Say::Attention),
        "theme" => { let c = u32::from_str_radix(text(b, "colour").trim_start_matches('#'), 16).unwrap_or(0x1b1c20); say(Say::Theme(on(b, "dark"), c)) }
        "full" => say(Say::Full(on(b, "on"))), "drag" => say(Say::Drag),
        "small" => say(Say::Small(on(b, "on").then(|| (num_in(b, "w", 400.0, 160.0, 900.0), num_in(b, "h", 92.0, 60.0, 900.0))))),
        "progress" => say(Say::Progress(float(at(b, "p")).map(|p| (p * 100.0).clamp(0.0, 100.0) as u64), on(b, "bad"))),
        _ => {}
    }
}
/// Bring the window forward, because files are about to open in it.
pub fn front() { say(Say::Front) }
/// The window file dialogs should belong to.
pub struct Owner(NonZeroIsize);
impl HasWindowHandle for Owner { fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> { Ok(unsafe { WindowHandle::borrow_raw(RawWindowHandle::Win32(Win32WindowHandle::new(self.0))) }) } }
impl HasDisplayHandle for Owner { fn display_handle(&self) -> Result<DisplayHandle<'_>, HandleError> { Ok(DisplayHandle::windows()) } }
pub fn owner() -> Option<Owner> {
    let own = NonZeroIsize::new(HANDLE.load(Relaxed)).or_else(|| NonZeroIsize::new(unsafe { windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow() }.0 as isize));
    own.map(Owner)
}
fn paint(hwnd: HWND, dark: bool, rgb: u32) {
    let (d, c) = (dark as i32, (rgb & 0xff) << 16 | rgb & 0xff00 | rgb >> 16 & 0xff);
    unsafe {
        let _ = DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, &d as *const _ as _, 4);
        let _ = DwmSetWindowAttribute(hwnd, DWMWA_CAPTION_COLOR, &c as *const _ as _, 4);       // Windows 11 only; older versions ignore it
    }
}

/// Windows 11 rounds ordinary windows by itself, but has to be asked when there is no title bar.
fn round_off(hwnd: HWND, on: bool) {
    let v = if on { DWMWCP_ROUND.0 } else { DWMWCP_DEFAULT.0 };
    unsafe { let _ = DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &v as *const _ as _, 4); }
}

// ---------------------------------------------------------------- files dropped on the window
/// The page passes dropped files along as they are, so the originals are used and nothing is copied.
fn watch_drops(w: &ICoreWebView2) -> windows::core::Result<()> {
    let h = WebMessageReceivedEventHandler::create(Box::new(|_, a| {
        let Some(a) = a else { return Ok(()) };
        let mut m = PWSTR::null();
        unsafe { a.WebMessageAsJson(&mut m)? };
        let Ok(m) = serde_json::from_str::<Value>(&take_pwstr(m)) else { return Ok(()) };
        let id = s(text(&m, "drop"));
        if id.is_empty() { return Ok(()) }
        let mut paths = vec![];
        unsafe {
            let list = a.cast::<ICoreWebView2WebMessageReceivedEventArgs2>()?.AdditionalObjects()?;
            let mut n = 0;
            list.Count(&mut n)?;
            for i in 0..n {
                let f = list.GetValueAtIndex(i)?.cast::<ICoreWebView2File>()?;
                let mut p = PWSTR::null();
                f.Path(&mut p)?;
                paths.push(take_pwstr(p));
            }
        }
        if paths.is_empty() || paths.iter().any(|p| !Path::new(p).is_absolute() || !Path::new(p).exists()) { return Ok(()) }   // the page sends the contents instead
        let tags = on(&m, "tags");
        std::thread::spawn(move || server::dropped(&id, paths, tags));
        Ok(())
    }));
    let mut t = 0;
    unsafe { w.add_WebMessageReceived(&h, &mut t)? };
    let f = ProcessFailedEventHandler::create(Box::new(|_, a| {
        let mut k = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
        if let Some(a) = a { unsafe { a.ProcessFailedKind(&mut k)? } }
        if k == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED { say(Say::Reload) }
        Ok(())
    }));
    unsafe { w.add_ProcessFailed(&f, &mut t) }
}

// ---------------------------------------------------------------- the window itself
/// Tests can open the frame without a page in it.
fn bare() -> bool { cfg!(feature = "testing") && std::env::var_os("PATCHBAY_TEST_FRAME").is_some() }
fn place() -> PathBuf { data().join("window.json") }
pub fn run(url: &str, args: &[String]) {
    let web = args.iter().any(|a| a == "--browser") || (wry::webview_version().is_err() && !bare());
    if web || open(url).is_none() { NATIVE.store(false, Relaxed); in_browser(url); crate::until_alone(180.0) }
}
/// Returns only when the window couldn't be made.
fn open(url: &str) -> Option<()> {
    if bare() { println!("{url}") }
    let ev = EventLoopBuilder::<Say>::with_user_event().build();
    let old: Value = fs::read(place()).ok().and_then(|d| serde_json::from_slice(&d).ok()).unwrap_or(Value::Null);
    let dark = crate::env::setting("theme") != "light";
    let ui = crate::env::setting("ui");
    let bg = u32::from_str_radix(text(at(&ui, "look"), "bar"), 16).unwrap_or(if dark { 0x1b1c20 } else { 0xe6e8ee });
    let icon = Icon::from_resource(1, None).ok();
    let mut b = WindowBuilder::new().with_title("Patchbay").with_window_icon(icon.clone()).with_taskbar_icon(Icon::from_resource(1, Some(PhysicalSize::new(48, 48))).ok()).with_min_inner_size(LogicalSize::new(720.0, 520.0)).with_visible(false).with_drag_and_drop(false);
    // the size and place it had last time, if that is still on a screen
    let n = |k: &str| float(at(&old, k));
    let spot = match (n("x"), n("y"), n("w"), n("h")) { (Some(x), Some(y), Some(w), Some(h)) if w >= 300.0 && h >= 300.0 => Some((x, y, w, h)), _ => None };
    let fits = spot.map_or(false, |(x, y, w, _)| ev.available_monitors().any(|m| { let (p, z) = (m.position(), m.size()); x + w > p.x as f64 + 120.0 && x < (p.x + z.width as i32) as f64 - 120.0 && y >= p.y as f64 - 12.0 && y < (p.y + z.height as i32) as f64 - 80.0 }));
    b = match spot {
        Some((x, y, w, h)) if fits => b.with_position(PhysicalPosition::new(x as i32, y as i32)).with_inner_size(PhysicalSize::new(w as u32, h as u32)),
        _ => {
            let room = ev.primary_monitor().map(|m| m.size().to_logical::<f64>(m.scale_factor()));
            let (w, h) = room.map_or((1400.0, 900.0), |r: LogicalSize<f64>| (1400f64.min(r.width - 40.0), 900f64.min(r.height - 90.0)));
            b.with_inner_size(LogicalSize::new(w, h))
        }
    };
    let win = b.build(&ev).ok()?;
    let hwnd = HWND(win.hwnd() as *mut c_void);
    if !fits { if let Some(m) = win.current_monitor() { let (p, z, o) = (m.position(), m.size(), win.outer_size()); win.set_outer_position(PhysicalPosition::new(p.x + (z.width as i32 - o.width as i32) / 2, p.y + ((z.height as i32 - o.height as i32) / 2 - 16).max(0))) } }
    paint(hwnd, dark, bg);
    NATIVE.store(true, Relaxed);
    *TO.lock().unwrap() = Some(ev.create_proxy());
    HANDLE.store(win.hwnd(), Relaxed);
    let mut ctx = WebContext::new(Some(data().join("webview")));
    let home = s(url.split("/?").next().unwrap_or(url)) + "/";
    let view = WebViewBuilder::new_with_web_context(&mut ctx).with_url(url).with_background_color(((bg >> 16) as u8, (bg >> 8) as u8, bg as u8, 255))
        .with_additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,Translate --autoplay-policy=no-user-gesture-required")
        .with_browser_accelerator_keys(false).with_hotkeys_zoom(true).with_clipboard(true).with_devtools(cfg!(feature = "testing"))
        .with_navigation_handler(move |u| { let ours = u.starts_with(&home) || u.starts_with("about:"); if !ours && u.starts_with("https://") { server::browse(&u) } ours })
        .with_new_window_req_handler(|u, _| { if u.starts_with("https://") { server::browse(&u) } NewWindowResponse::Deny })
        .build(&win);
    let view = match view { Ok(v) => Some(v), Err(_) if bare() => None, Err(_) => { HANDLE.store(0, Relaxed); *TO.lock().unwrap() = None; return None } };
    let focus = |v: &Option<wry::WebView>| if let Some(v) = v { let _ = v.focus(); };
    if let Some(v) = &view { let _ = watch_drops(&v.webview()); }
    focus(&view);
    let (born, mut shown, mut asked, mut seen) = (Instant::now(), false, None::<Instant>, spot.unwrap_or((0.0, 0.0, 0.0, 0.0)));
    let big = on(&old, "max");
    let mut little: Option<bool> = None;                            // the small player is showing; holds whether the window was maximized before
    let mut corner = match (n("sx"), n("sy")) { (Some(x), Some(y)) => Some((x, y)), _ => None };
    ev.run(move |e, _, flow| {
        let _ = &ctx;
        let show = |shown: &mut bool| if !*shown { *shown = true; if big { win.set_maximized(true) } win.set_visible(true); win.set_focus(); focus(&view); };
        let close = |seen: (f64, f64, f64, f64), little: Option<bool>, corner: Option<(f64, f64)>| {
            win.set_visible(false);
            let _ = fs::write(place(), json!({"x": seen.0, "y": seen.1, "w": seen.2, "h": seen.3, "max": little.unwrap_or(win.is_maximized()), "sx": corner.map(|c| c.0), "sy": corner.map(|c| c.1)}).to_string());
            crate::finish()
        };
        let mut note = || if little.is_some() { if let Ok(p) = win.outer_position() { if !win.is_minimized() { corner = Some((p.x as f64, p.y as f64)) } } } else if shown && !win.is_maximized() && !win.is_minimized() && win.fullscreen().is_none() { if let Ok(p) = win.outer_position() { let z = win.inner_size(); seen = (p.x as f64, p.y as f64, z.width as f64, z.height as f64) } };
        match e {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => { note(); asked = Some(Instant::now()); if view.as_ref().map_or(true, |v| v.evaluate_script("window.closing()").is_err()) { close(seen, little, corner) } }
            Event::WindowEvent { event: WindowEvent::Resized(_) | WindowEvent::Moved(_), .. } => note(),
            Event::WindowEvent { event: WindowEvent::Focused(true), .. } => { win.request_user_attention(None); focus(&view) }
            Event::UserEvent(m) => match m {
                Say::Ready => show(&mut shown), Say::Asked => asked = None, Say::Close => close(seen, little, corner), Say::Reload => if let Some(v) = &view { let _ = v.reload(); },
                Say::Theme(d, c) => paint(hwnd, d, c), Say::Full(f) => win.set_fullscreen(f.then(|| tao::window::Fullscreen::Borderless(None))),
                Say::Progress(p, bad) => win.set_progress_bar(ProgressBarState { state: Some(match p { None => ProgressState::None, _ if bad => ProgressState::Error, _ => ProgressState::Normal }), progress: p, desktop_filename: None }),
                Say::Drag => unsafe { if GetAsyncKeyState(VK_LBUTTON.0 as i32) < 0 { let _ = win.drag_window(); } },
                Say::Small(Some((w, h))) => {
                    if little.is_none() {
                        note();
                        little = Some(win.is_maximized());
                        win.set_fullscreen(None); win.set_maximized(false);
                        win.set_min_inner_size(None::<LogicalSize<f64>>);
                        win.set_decorations(false); win.set_undecorated_shadow(false); win.set_resizable(false); win.set_always_on_top(true);
                    }
                    let k = win.scale_factor();
                    let (w, h) = (w * k, h * k);
                    // without a frame the page fills the whole window, so the outer size is set directly
                    unsafe { let _ = SetWindowPos(hwnd, None, 0, 0, w.round() as i32, h.round() as i32, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE); }
                    // where it was last time, moved back in if that has left the screens or the new shape would hang over an edge
                    let rooms: Vec<_> = win.available_monitors().map(|m| (m.position().x as f64, m.position().y as f64, m.size().width as f64, m.size().height as f64)).collect();
                    let home = win.current_monitor().map_or((0.0, 0.0, 1280.0, 720.0), |m| (m.position().x as f64, m.position().y as f64, m.size().width as f64, m.size().height as f64));
                    let (x, y) = corner.unwrap_or((home.0 + home.2 - w - 24.0 * k, home.1 + home.3 - h - 72.0 * k));
                    let r = rooms.into_iter().find(|r| x + w / 2.0 >= r.0 && x + w / 2.0 < r.0 + r.2 && y + h / 2.0 >= r.1 && y + h / 2.0 < r.1 + r.3).unwrap_or(home);
                    let (x, y) = (x.min(r.0 + r.2 - w).max(r.0), y.min(r.1 + r.3 - h).max(r.1));
                    corner = Some((x, y));
                    win.set_outer_position(PhysicalPosition::new(x as i32, y as i32));
                    round_off(hwnd, true); focus(&view);
                }
                Say::Small(None) => if let Some(big) = little.take() {
                    win.set_always_on_top(false); win.set_decorations(true); win.set_resizable(true);
                    win.set_min_inner_size(Some(LogicalSize::new(720.0, 520.0)));
                    round_off(hwnd, false);
                    if seen.2 >= 300.0 { win.set_inner_size(PhysicalSize::new(seen.2 as u32, seen.3 as u32)); win.set_outer_position(PhysicalPosition::new(seen.0 as i32, seen.1 as i32)); }
                    if big { win.set_maximized(true) }
                    win.set_focus(); focus(&view);
                },
                Say::Front => if shown { win.set_minimized(false); win.set_focus(); },
                Say::Attention => if !win.is_focused() { win.request_user_attention(Some(UserAttentionType::Informational)) },
            },
            _ => {}
        }
        // never leave someone waiting: a page that doesn't answer is shown, or closed, anyway
        if !shown && born.elapsed() > Duration::from_millis(2500) { show(&mut shown) }
        if asked.map_or(false, |t| t.elapsed() > Duration::from_millis(1500)) { close(seen, little, corner) }
        *flow = if !shown || asked.is_some() { ControlFlow::WaitUntil(Instant::now() + Duration::from_millis(200)) } else { ControlFlow::Wait };
    })
}

// ---------------------------------------------------------------- without WebView2
fn in_browser(url: &str) {
    let tails = [r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe", r"BraveSoftware\Brave-Browser\Application\brave.exe"];
    let roots: Vec<PathBuf> = ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"].iter().filter_map(|k| std::env::var_os(k)).map(PathBuf::from).collect();
    match tails.iter().flat_map(|t| roots.iter().map(move |r| r.join(t))).find(|p| p.is_file()) {
        Some(exe) => { let _ = std::process::Command::new(exe).raw_arg(format!("--app=\"{url}\" --user-data-dir=\"{}\" --window-size=1400,900 --no-first-run --no-default-browser-check --disable-features=Translate,msEdgeSidebarV2 --autoplay-policy=no-user-gesture-required", data().join("window").display())).spawn(); }
        None => server::browse(url),
    }
}
