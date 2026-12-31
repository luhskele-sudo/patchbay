//! Saving music from links, with yt-dlp. Patchbay fetches yt-dlp itself, checks it, and does the converting and tagging.
use crate::{apple, artists, env::*, finder, images, jobs::{hub, queue, Job, Piece}, library, media::{self, re}, quality, say, tags, util::*};
use serde_json::{json, Value};
use sha2::Digest;
use std::{fs, io::{BufRead, BufReader, Read, Write}, path::{Path, PathBuf}, process::{Child, Stdio}, sync::{atomic::{AtomicBool, Ordering::SeqCst}, Arc, Mutex}, time::Duration};

const FROM: &str = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";
/// On Windows this is the plain folder build, which starts much sooner than the single file that unpacks itself every time.
const EXE: &str = if cfg!(windows) { "yt-dlp_win.zip" } else { "yt-dlp_linux" };

fn dir() -> PathBuf { data().join("tools") }
/// Each version has a folder of its own, so a new one can arrive while the old one is still working.
fn tool() -> Option<PathBuf> { if let Some(p) = std::env::var_os("PATCHBAY_YTDLP") { return Some(p.into()) } let f = noted(1); if f.is_empty() || f.contains(['/', '\\', '.']) { return None } Some(dir().join(f).join(if cfg!(windows) { "yt-dlp.exe" } else { EXE })).filter(|p| p.is_file()) }
fn noted(line: usize) -> String { fs::read_to_string(dir().join("yt-dlp.txt")).ok().and_then(|t| t.lines().nth(line).map(|l| s(l.trim()))).unwrap_or_default() }
/// YouTube needs a small JavaScript engine as well. It travels inside the program.
#[cfg(windows)]
fn js() -> Option<String> {
    static Q: &[u8] = include_bytes!("../assets/qjs.zst");
    let f = dir().join("qjs-0.18.0.exe");
    if !f.is_file() { fs::create_dir_all(dir()).ok()?; let t = dir().join(format!("{}.tmp", hex(4))); fs::write(&t, zstd::decode_all(Q).ok()?).ok()?; if fs::rename(&t, &f).is_err() { let _ = fs::remove_file(&t); } }
    Some(format!("quickjs:{}", f.display()))
}
#[cfg(not(windows))]
fn js() -> Option<String> { std::env::var("PATCHBAY_QJS").ok().map(|p| format!("quickjs:{p}")) }

// ---------------------------------------------------------------- getting yt-dlp and keeping it current
pub fn agent() -> ureq::Agent {
    ureq::Agent::config_builder().timeout_connect(Some(Duration::from_secs(15))).timeout_recv_response(Some(Duration::from_secs(30))).max_redirects(6).https_only(!cfg!(feature = "testing"))
        .tls_config(ureq::tls::TlsConfig::builder().provider(ureq::tls::TlsProvider::NativeTls).root_certs(ureq::tls::RootCerts::PlatformVerifier).build()).build().into()
}
fn version() -> String { noted(0) }
/// Hand over each file in a zip, one at a time. `want` picks by name before anything is unpacked.
pub fn unpack(d: &[u8], want: &dyn Fn(&str) -> bool, each: &mut dyn FnMut(&str, Vec<u8>) -> Res<()>) -> Res<()> {
    let bad = || Fail::Msg(s("The download couldn't be unpacked. Try again"));
    let n = |p: usize, k: usize| d.get(p..p + k).map(|b| b.iter().rev().fold(0usize, |a, x| a << 8 | *x as usize)).ok_or_else(bad);
    let end = (0..=d.len().saturating_sub(22)).rev().take(66000).find(|&i| d[i..].starts_with(b"PK\x05\x06")).ok_or_else(bad)?;
    let (count, mut p) = (n(end + 10, 2)?, n(end + 16, 4)?);
    for _ in 0..count {
        if !d.get(p..).map_or(false, |x| x.starts_with(b"PK\x01\x02")) { return Err(bad()) }
        let (how, size, full, nl, el, cl, at) = (n(p + 10, 2)?, n(p + 20, 4)?, n(p + 24, 4)?, n(p + 28, 2)?, n(p + 30, 2)?, n(p + 32, 2)?, n(p + 42, 4)?);
        let name = String::from_utf8_lossy(d.get(p + 46..p + 46 + nl).ok_or_else(bad)?).replace('\\', "/");
        p += 46 + nl + el + cl;
        if name.starts_with('/') || name.contains(':') || name.split('/').any(|x| x == "..") { return Err(bad()) }
        if name.ends_with('/') || !want(&name) { continue }
        if full > 400_000_000 { return Err(bad()) }
        let from = at + 30 + n(at + 26, 2)? + n(at + 28, 2)?;
        let raw = d.get(from..from + size).ok_or_else(bad)?;
        let b = match how { 0 => raw.to_vec(), 8 => { let mut b = Vec::with_capacity(full.min(64_000_000)); flate2::read::DeflateDecoder::new(raw).take(full as u64 + 1).read_to_end(&mut b).map_err(|_| bad())?; if b.len() != full { return Err(bad()) } b } _ => return Err(bad()) };
        each(&name, b)?;
    }
    Ok(())
}
/// Writes a zip one file at a time. Music is already packed as small as it gets, so it goes in as it is.
pub struct Zip { f: fs::File, pub at: u64, list: Vec<u8>, pub n: u64, day: u16 }
impl Zip {
    pub fn new(p: &str) -> Res<Zip> {
        let d: u32 = artists::today(now()).parse().unwrap_or(19800101);
        Ok(Zip { f: fs::File::create(p)?, at: 0, list: vec![], n: 0, day: (((d / 10000).saturating_sub(1980)) << 9 | (d / 100 % 100) << 5 | d % 100) as u16 })
    }
    pub fn add(&mut self, name: &str, from: &Path) -> Res<()> {
        let (mut r, mut crc, mut b) = (fs::File::open(from)?, flate2::Crc::new(), vec![0; 1 << 18]);
        loop { let n = r.read(&mut b)?; if n == 0 { break } crc.update(&b[..n]) }
        let size = fs::metadata(from)?.len();
        if size > 0xFFFF_0000 { say!("A file over 4 GB is too big for a zip") }
        let mut h = vec![20, 0, 0, 8, 0, 0, 0, 0];                                        // names are UTF-8, nothing is squeezed
        h.extend(self.day.to_le_bytes());
        for x in [crc.sum(), size as u32, size as u32] { h.extend(x.to_le_bytes()) }
        h.extend((name.len() as u16).to_le_bytes()); h.extend([0, 0]);
        self.f.write_all(b"PK\x03\x04")?; self.f.write_all(&h)?; self.f.write_all(name.as_bytes())?;
        std::io::copy(&mut fs::File::open(from)?, &mut self.f)?;
        let far = self.at >= 0xFFFF_FFFF;                                                   // past 4 GB the place is written in a field of its own
        if far { let k = h.len() - 2; h[k] = 12; }
        self.list.extend(b"PK\x01\x02\x2d\0"); self.list.extend(&h); self.list.extend([0; 10]); self.list.extend((if far { u32::MAX } else { self.at as u32 }).to_le_bytes()); self.list.extend(name.as_bytes());
        if far { self.list.extend([1, 0, 8, 0]); self.list.extend(self.at.to_le_bytes()) }
        self.at += 30 + name.len() as u64 + size; self.n += 1;
        Ok(())
    }
    pub fn end(mut self) -> Res<()> {
        self.f.write_all(&self.list)?;
        let (mut e, len, far) = (vec![], self.list.len() as u64, self.at >= 0xFFFF_FFFF);
        if far {
            e.extend(b"PK\x06\x06"); e.extend(44u64.to_le_bytes()); e.extend([45, 0, 45, 0]); e.extend([0; 8]);
            for x in [self.n, self.n, len, self.at] { e.extend(x.to_le_bytes()) }
            e.extend(b"PK\x06\x07"); e.extend([0; 4]); e.extend((self.at + len).to_le_bytes()); e.extend(1u32.to_le_bytes());
        }
        e.extend(b"PK\x05\x06\0\0\0\0"); e.extend((self.n as u16).to_le_bytes()); e.extend((self.n as u16).to_le_bytes()); e.extend((len as u32).to_le_bytes()); e.extend((if far { u32::MAX } else { self.at as u32 }).to_le_bytes()); e.extend([0, 0]);
        self.f.write_all(&e)?; Ok(self.f.flush()?)
    }
}
/// Unpack a zip that has already been checked against its published checksum.
fn unzip(d: &[u8], to: &Path) -> Res<()> { unpack(d, &|_| true, &mut |n, b| { let out = to.join(n); fs::create_dir_all(out.parent().unwrap_or(to))?; Ok(fs::write(out, b)?) }) }
fn newest() -> Option<String> { latest(FROM, EXE) }
/// The version GitHub's "latest" link leads to, read from the link itself so nothing is downloaded.
fn latest(from: &str, file: &str) -> Option<String> {
    let a: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(12))).max_redirects(0).max_redirects_will_error(false)
        .tls_config(ureq::tls::TlsConfig::builder().provider(ureq::tls::TlsProvider::NativeTls).root_certs(ureq::tls::RootCerts::PlatformVerifier).build()).build().into();
    let r = a.get(format!("{from}/{file}")).call().ok()?;
    re!(r"/download/([\d.]+)/").captures(r.headers().get("location")?.to_str().ok()?).map(|m| s(&m[1]))
}
/// The checksum its makers list for a file on GitHub.
fn published(from: &str, file: &str, what: &str) -> Res<String> {
    let bad = |_| Fail::Msg(format!("Couldn't download {what} from GitHub. Check your internet connection and try again"));
    let sums = agent().get(format!("{from}/SHA2-256SUMS")).call().map_err(bad)?.into_body().read_to_string().map_err(bad)?;
    sums.lines().filter_map(|l| l.split_once("  ")).find(|x| x.1.trim() == file).map(|x| x.0.trim().to_lowercase()).ok_or_else(|| Fail::Msg(format!("GitHub's list of {what} files couldn't be read. Try again later")))
}
/// Asks GitHub's own service for a file as it is. Other servers take no notice.
pub const RAW: &str = "application/vnd.github.raw+json, */*";
/// Fetch a file, telling the page how far along it is. It is kept only if it is exactly the file its makers published.
pub fn download(url: &str, to: &Path, want: &str, what: &str, news: &str) -> Res<()> {
    let r = agent().get(url).header("Accept", RAW).call().map_err(|e| Fail::Msg(format!("Couldn't download {what} from GitHub ({e}). Check your internet connection and try again")))?;
    let size = r.headers().get("content-length").and_then(|v| v.to_str().ok()?.parse::<f64>().ok()).unwrap_or(24e6);
    let (mut rd, mut f, mut h, mut b, mut n, mut sent) = (r.into_body().into_reader(), fs::File::create(to)?, sha2::Sha256::new(), vec![0; 1 << 17], 0f64, 0.0);
    loop {
        let k = rd.read(&mut b).map_err(|_| Fail::Msg(format!("The download of {what} was cut off. Try again")))?;
        if k == 0 { break }
        f.write_all(&b[..k])?; h.update(&b[..k]); n += k as f64;
        if now() - sent > 0.12 { sent = now(); hub().send(json!({"type": news, "p": (n / size).min(1.0)})) }
    }
    f.sync_all()?;
    let got: String = h.finalize().iter().map(|x| format!("{x:02x}")).collect();
    if got != want { say!("The download of {what} didn't match its published checksum, so it was thrown away. Try again") }
    Ok(())
}
static GETTING: AtomicBool = AtomicBool::new(false);
fn fetch_tool() -> Res<()> {
    if GETTING.swap(true, SeqCst) { say!("yt-dlp is already being fetched") }
    struct Off; impl Drop for Off { fn drop(&mut self) { GETTING.store(false, SeqCst) } }
    let _off = Off;
    let want = published(FROM, EXE, "yt-dlp")?;
    let ver = newest().unwrap_or_default();
    fs::create_dir_all(dir())?;
    let part = dir().join(format!("{}.part", hex(4)));
    let go = || -> Res<()> {
        download(&format!("{FROM}/{EXE}"), &part, &want, "yt-dlp", "tool")?;
        let name = format!("yt-dlp-{}", &want[..10]);
        let (new, home) = (dir().join(format!("{}-new", hex(4))), dir().join(&name));
        fs::create_dir_all(&new)?;
        let put = || -> Res<()> {
            if EXE.ends_with(".zip") { unzip(&fs::read(&part)?, &new)? } else { fs::copy(&part, new.join(EXE))?; }
            #[cfg(unix)]
            { use std::os::unix::fs::PermissionsExt; fs::set_permissions(new.join(EXE), fs::Permissions::from_mode(0o755))?; }
            if !home.is_dir() { fs::rename(&new, &home)? }
            Ok(())
        };
        let r = put();
        let _ = fs::remove_dir_all(&new);
        r?;
        fs::write(dir().join("yt-dlp.txt"), format!("{ver}\n{name}\n"))?;
        // older ones go, unless they are still busy
        for f in fs::read_dir(dir())?.flatten() { let n = f.file_name().to_string_lossy().into_owned(); if n.starts_with("yt-dlp-") && n != name { let _ = fs::remove_dir_all(f.path()); } }
        Ok(())
    };
    let r = go();
    let _ = fs::remove_file(&part);
    r.map_err(|e| if let Fail::Denied = e { Fail::Msg(s("Patchbay couldn't save yt-dlp. Your antivirus may be holding it. Try again in a moment")) } else { e })
}

// ---------------------------------------------------------------- running it
/// yt-dlp starts a second copy of itself, so stopping it means stopping both.
struct Tree { #[cfg(windows)] job: isize, #[cfg(not(windows))] pid: u32 }
impl Tree {
    #[cfg(windows)]
    fn new(c: &Child) -> Self {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{Foundation::HANDLE, System::JobObjects::*};
        unsafe {
            let Ok(j) = CreateJobObjectW(None, None) else { return Tree { job: 0 } };
            let mut i = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            i.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let _ = SetInformationJobObject(j, JobObjectExtendedLimitInformation, &i as *const _ as _, std::mem::size_of_val(&i) as u32);
            let _ = AssignProcessToJobObject(j, HANDLE(c.as_raw_handle()));
            Tree { job: j.0 as isize }
        }
    }
    #[cfg(windows)]
    fn stop(&self) { unsafe { let _ = windows::Win32::System::JobObjects::TerminateJobObject(windows::Win32::Foundation::HANDLE(self.job as _), 1); } }
    #[cfg(not(windows))]
    fn new(c: &Child) -> Self { Tree { pid: c.id() } }
    #[cfg(not(windows))]
    fn stop(&self) { let _ = std::process::Command::new("kill").args(["-9", "--", &format!("-{}", self.pid)]).status(); }
}
#[cfg(windows)]
impl Drop for Tree { fn drop(&mut self) { unsafe { let _ = windows::Win32::Foundation::CloseHandle(windows::Win32::Foundation::HANDLE(self.job as _)); } } }

/// Run yt-dlp, passing each line it prints to `line`. `stop` is asked a few times a second whether to give up.
fn run(args: &[String], stop: &(dyn Fn() -> bool + Sync), line: &mut dyn FnMut(&str)) -> Res<()> {
    let Some(exe) = tool() else { say!("Patchbay needs yt-dlp first. Press Get yt-dlp on the Grab page") };
    let mut c = command(&exe);
    c.args(["--ignore-config", "--no-warnings", "--encoding", "utf-8", "--socket-timeout", "20", "--no-plugin-dirs", "--cache-dir"]).arg(dir().join("cache"));
    if let Some(j) = js() { c.args(["--js-runtimes", &j]); }
    c.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).env("PYTHONIOENCODING", "utf-8").env("PYTHONUTF8", "1");
    #[cfg(unix)]
    { use std::os::unix::process::CommandExt; c.process_group(0); }
    let mut p = c.spawn().map_err(|_| Fail::Msg(s("yt-dlp couldn't start. Your antivirus may be holding it. Try updating it on the Grab page")))?;
    let tree = Tree::new(&p);
    let (o, mut e) = (p.stdout.take().unwrap(), p.stderr.take().unwrap());
    let err = std::thread::spawn(move || { let mut b = vec![]; let _ = e.read_to_end(&mut b); String::from_utf8_lossy(&b).into_owned() });
    let over = AtomicBool::new(false);
    std::thread::scope(|sc| {
        sc.spawn(|| while !over.load(SeqCst) { if stop() { tree.stop(); break } std::thread::sleep(Duration::from_millis(90)) });
        let mut r = BufReader::new(o);
        let mut b = vec![];
        while r.read_until(b'\n', &mut b).map_or(false, |n| n > 0) { line(String::from_utf8_lossy(&b).trim_end()); b.clear() }
        over.store(true, SeqCst);
    });
    let ok = p.wait()?.success();
    if stop() { return Err(Fail::Cancelled) }
    if ok { Ok(()) } else { Err(Fail::Msg(why(&err.join().unwrap_or_default()))) }
}
/// Everything yt-dlp can tell about one page, without downloading it.
pub fn page(url: &str, stop: &(dyn Fn() -> bool + Sync)) -> Res<Value> {
    let mut o = String::new();
    run(&["-J", "--no-playlist", "-f", "b/ba/bv*", "--", url].map(s), stop, &mut |l| { o += l; o.push('\n') })?;
    serde_json::from_str(o.trim()).map_err(|_| Fail::Msg(s("The site's answer couldn't be read. Updating yt-dlp may help")))
}
fn why(err: &str) -> String {
    let l = err.lines().rev().find(|l| l.contains("ERROR:")).unwrap_or(err.lines().last().unwrap_or("")).replace("ERROR:", "");
    let low = l.to_lowercase();
    for (k, m) in [("drm", "This one is copy-protected (DRM), so it can't be saved"), ("not a bot", "YouTube is asking for a sign-in from your connection right now. Wait a while and try again"), ("private", "This one is private"), ("age", "This one needs a signed-in, age-checked account"), ("unsupported url", "yt-dlp doesn't know this website"),
        ("not available in your country", "This one isn't available in your country"), ("unavailable", "This one is no longer available"), ("429", "The site is asking for a break. Wait a few minutes and try again"), ("getaddrinfo", "Couldn't reach the site. Check your internet connection"), ("timed out", "The site took too long to answer. Try again"), ("requested format is not available", "The site didn't offer a version Patchbay could use. Updating yt-dlp usually helps"), ("404", "That page doesn't exist"), ("403", "The site refused the download. Updating yt-dlp usually helps")] {
        if low.contains(k) && (k != "age" || low.contains("confirm your age") || low.contains("age-restricted")) { return s(m) }
    }
    let t = re!(r"^\s*\[[^\]]+\]\s*(?:[\w-]+:\s)?").replace(&l, "").split(". Please report").next().unwrap_or("").split("; please report").next().unwrap_or("").trim().to_string();
    if t.is_empty() { s("yt-dlp stopped without giving a reason. Updating it may help") } else { format!("yt-dlp: {}", cut(&t, 200)) }
}

/// Only the picture of a video, saved in `to`, for a moving cover.
pub fn silent(url: &str, to: &Path, stop: &(dyn Fn() -> bool + Sync), on: &dyn Fn(f64)) -> Res<String> {
    let f = "bv*[height<=1080][vcodec^=avc1]/bv*[height<=1080]/bv*/b";
    let mut a = ["--no-playlist", "--newline", "--progress", "--no-simulate", "--progress-template", "download:PB|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s", "--match-filter", "!is_live", "--no-mtime", "--retries", "5", "--concurrent-fragments", "4", "-f", f].map(s).to_vec();
    a.extend([s("--ffmpeg-location"), ffmpeg()?.to_string_lossy().into_owned(), s("-P"), to.to_string_lossy().into_owned(), s("-o"), s("media.%(ext)s"), s("--"), s(url)]);
    run(&a, stop, &mut |l| {
        let v: Vec<f64> = l.strip_prefix("PB|").map_or(vec![], |p| p.split('|').map(|x| x.parse().unwrap_or(0.0)).collect());
        if let [got, sure, about] = v[..] { let all = if sure > 0.0 { sure } else { about }; if all > 0.0 { on((got / all).min(1.0)) } }
    })?;
    fs::read_dir(to)?.flatten().map(|f| f.path()).filter(|p| !["part", "ytdl"].contains(&ext_of(&p.to_string_lossy()).as_str())).max_by_key(|p| fs::metadata(p).map_or(0, |m| m.len())).map(|p| p.to_string_lossy().into_owned()).ok_or(Fail::Msg(s("Nothing was downloaded")))
}

// ---------------------------------------------------------------- finding things
pub fn link(t: &str) -> bool { re!(r"(?i)^https?://\S+$").is_match(t) }
fn picture(v: &Value) -> String {
    if let Some(a) = at(v, "thumbnails").as_array() { let w = |x: &&Value| num(x, "width", 0.0); if let Some(x) = a.iter().filter(|x| w(x) >= 200.0 && link(text(x, "url"))).min_by(|a, b| w(a).total_cmp(&w(b))).or(a.iter().rev().find(|x| link(text(x, "url")))) { return s(text(x, "url")) } }
    s(text(v, "thumbnail"))
}
fn entry(v: &Value) -> Value {
    let url = [text(v, "webpage_url"), text(v, "url"), text(v, "original_url")].into_iter().find(|u| link(u)).map(s).unwrap_or_else(|| format!("https://www.youtube.com/watch?v={}", text(v, "id")));
    let by = ["artist", "uploader", "channel", "creator", "playlist_uploader"].iter().map(|k| text(v, k)).find(|x| !x.is_empty()).unwrap_or("");
    let more = at(v, "entries").is_array() || ["playlist", "multi_video"].contains(&text(v, "_type")) || re!(r"(?i)youtube\.com/(playlist|channel|@)|/sets/").is_match(&url);
    json!({"url": url, "title": if on(v, "title") { text(v, "title") } else { text(v, "id") }, "by": tidy_name(by), "secs": num(v, "duration", 0.0), "art": picture(v), "views": at(v, "view_count"), "list": more, "live": on(v, "is_live") || text(v, "live_status") == "is_live"})
}
static ASK: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);
fn find(b: &Value) -> Res<Value> {
    let mine = Arc::new(AtomicBool::new(false));
    if let Some(o) = ASK.lock().unwrap().replace(mine.clone()) { o.store(true, SeqCst) }           // a new question ends the old one
    let mut q = cut(text(b, "q").trim(), 2000);
    let mut said = Value::Null;
    if re!(r"(?i)^https?://([\w-]+\.)?spotify\.com/").is_match(&q) { say!("Spotify's songs are copy-protected, so they can't be saved. Type the song's name to look for it elsewhere") }
    if let Some(mut l) = apple::playlist(&q)? {
        let songs = l["songs"].take();
        return Ok(json!({"found": songs, "list": l, "said": null}))
    }
    if apple::is(&q) {
        // Apple's own files are locked too, but the link says which song it is
        let r = finder::apple(&q, "song", "US")?;
        let Some(t) = r.first().map(|x| at(x, "tags")) else { say!("Apple's songs are copy-protected, so they can't be saved. Type the song's name to look for it elsewhere") };
        q = format!("{} {}", text(t, "artist"), text(t, "title"));
        said = json!(format!("Apple's own file is copy-protected, so this is a search for {q}"));
    }
    if q.is_empty() { say!("Type a song, or paste a link") }
    let is = link(&q);
    // the same song as its album has it, looked for at the same time
    let one = re!(r"(?i)^https?://(?:[\w-]+\.)?(?:youtube\.com/(?:watch\?(?:\S*&)?v=|shorts/|live/)|youtu\.be/)([\w-]{11})").captures(&q).map(|m| s(&m[1]));
    let (want, typed) = (on(b, "album"), q.clone());
    let albums = std::thread::spawn(move || if !want { Ok(vec![]) } else if let Some(v) = one { artists::album_version(&v).map(|x| x.into_iter().collect()) } else if is { Ok(vec![]) } else { artists::album_songs(&typed) });
    let mut a = ["-J", "--flat-playlist", "--playlist-end", "300"].map(s).to_vec();
    if is { if re!(r"[?&]v=|youtu\.be/").is_match(&q) { a.push(s("--no-playlist")) } } else { q = format!("ytsearch{}:{q}", int_or(b, "n", 16).clamp(1, 40)) }
    a.extend([s("--"), q]);
    let mut o = String::new();
    run(&a, &|| mine.load(SeqCst), &mut |l| { o += l; o.push('\n') })?;
    let v: Value = serde_json::from_str(o.trim()).map_err(|_| Fail::Msg(s("The site's answer couldn't be read. Updating yt-dlp may help")))?;
    let mut all: Vec<Value> = match at(&v, "entries").as_array() { Some(e) => e.iter().filter(|x| x.is_object() && !["[Private video]", "[Deleted video]"].contains(&text(x, "title"))).map(entry).collect(), None => vec![entry(&v)] };
    let songs = albums.join().unwrap_or(Ok(vec![])).unwrap_or_else(|_| { if said.is_null() { said = json!("Couldn't check YouTube Music for the album version just now. Search again to try once more") } vec![] });
    if is && !songs.is_empty() { if let Some(x) = all.first_mut() { x["mv"] = json!(true) } }
    all.retain(|x| !songs.iter().any(|a| text(x, "url").contains(text(a, "v"))));
    for a in songs.iter().rev() { all.insert(0, json!({"url": format!("https://music.youtube.com/watch?v={}", text(a, "v")), "title": a["t"], "by": a["by"], "secs": a["secs"], "art": a["pic"], "plays": a["plays"], "album": a["al"], "list": false, "live": false})) }
    if all.is_empty() { say!("Nothing was found") }
    Ok(json!({"found": all, "list": if is && at(&v, "entries").is_array() { json!({"title": text(&v, "title"), "by": tidy_name(if on(&v, "uploader") { text(&v, "uploader") } else { text(&v, "channel") })}) } else { Value::Null }, "said": said}))
}

// ---------------------------------------------------------------- names and tags
fn tidy_name(t: &str) -> String { re!(r"(?i)( - topic|\s*vevo)$").replace(t.trim(), "").into_owned() }
/// "Artist - Song (Official Video) [4K]" becomes its two useful parts.
pub fn split_title(title: &str, by: &str) -> (String, String) {
    let t = re!(r"(?i)\s*[\(\[][^\)\]]*\b(official|lyrics?|visuali[sz]er|audio|video|m/?v|4k|hd|hq|remastered in|prod\.?|dir\.?|directed)\b[^\)\]]*[\)\]]").replace_all(title, "");
    let t = re!(r"(?i)\s*[|/]\s*(official|lyrics?|audio|video|visuali[sz]er).*$").replace(&t, "");
    let t = re!(r"(?i)\s+(official (music )?(video|audio)|lyric video|music video)\s*$").replace(&t, "");
    let t = re!(r"\s{2,}").replace_all(t.trim().trim_matches('"'), " ").into_owned();
    let t = if t.is_empty() { s(title.trim()) } else { t };
    if let Some(m) = re!(r"^(.{1,80}?)\s+[-–—]\s+(.+)$").captures(&t) { let (a, b) = (m[1].trim(), m[2].trim().trim_matches('"')); if !b.is_empty() { return (s(a), s(b)) } }
    (tidy_name(by), t)
}
/// What the site itself says about the song.
fn own(v: &Value) -> Value {
    let who = |k: &str| at(v, k).as_array().map(|a| a.iter().map(plain).collect::<Vec<_>>().join(", ")).filter(|t| !t.is_empty());
    let (mut a, mut t) = split_title(text(v, "title"), ["uploader", "channel"].iter().map(|k| text(v, k)).find(|x| !x.is_empty()).unwrap_or(""));
    if on(v, "track") { t = s(text(v, "track")); if let Some(x) = who("artists").or(Some(s(text(v, "artist"))).filter(|x| !x.is_empty())) { a = x } }
    let y = if num(v, "release_year", 0.0) > 0.0 { plain(at(v, "release_year")) } else { cut([text(v, "release_date"), if text(v, "extractor_key") == "Generic" { "" } else { text(v, "upload_date") }].into_iter().find(|x| x.len() >= 4).unwrap_or(""), 4) };
    let n = num(v, "track_number", 0.0);
    json!({"title": t, "artist": a, "album": text(v, "album"), "date": y, "track": if n > 0.0 { format!("{n}") } else { s("") }})
}
fn bare(t: &str) -> String { finder::words(&re!(r"(?i)\s*[\(\[]?\b(feat|ft|with|prod)\b\.?.*$").replace(t, "")) }
/// The same song in Apple's catalogue: right title, right artist, about the right length.
fn proper(own: &Value, secs: f64, land: &str) -> Option<Value> {
    let (t, a) = (bare(text(own, "title")), finder::words(text(own, "artist")));
    if t.is_empty() { return None }
    let first = finder::words(re!(r"(?i)\s*(,|&| x | and |feat\.?|ft\.?).*$").replace(text(own, "artist"), "").as_ref());
    let r = finder::apple(&format!("{} {}", text(own, "artist"), re!(r"\s*[\(\[].*$").replace(text(own, "title"), "")), "song", land).ok()?;
    r.into_iter().filter_map(|x| {
        let g = at(&x, "tags");
        let (t2, a2, off) = (bare(text(g, "title")), finder::words(text(g, "artist")), (num(&x, "ms", 0.0) / 1000.0 - secs).abs());
        let same = t2 == t;
        if t2.is_empty() || !(same || (t2.len() > 3 && t.contains(&t2)) || t2.contains(&t)) { return None }
        if a2.is_empty() || !(a.contains(&a2) || a2.contains(&a) || (!first.is_empty() && a2.contains(&first))) { return None }
        if secs > 0.0 && off > if same { 25.0 } else { 5.0 } { return None }
        Some((off + if same { 0.0 } else { 8.0 } + if text(g, "advisory") == "2" { 3.0 } else { 0.0 }, x))
    }).min_by(|a, b| a.0.total_cmp(&b.0)).map(|x| x.1)
}
/// Parts of a video that viewers have marked as not music.
fn talking(v: &Value) -> Vec<(f64, f64)> {
    if text(v, "extractor_key") != "Youtube" { return vec![] }
    let u = format!("https://sponsor.ajay.app/api/skipSegments?videoID={}&categories={}", finder::quote(text(v, "id")), finder::quote(r#"["music_offtopic","intro","outro","sponsor","selfpromo"]"#));
    let Ok(r) = finder::ask(u, "SponsorBlock") else { return vec![] };
    let mut o: Vec<(f64, f64)> = r.as_array().map_or(vec![], |a| a.iter().filter_map(|x| { let g = at(x, "segment").as_array()?; Some((g.first()?.as_f64()?, g.get(1)?.as_f64()?)) }).filter(|x| x.1 - x.0 > 0.8).collect());
    o.sort_by(|a, b| a.0.total_cmp(&b.0));
    o
}
fn kept(cut: &[(f64, f64)], d: f64) -> Vec<(f64, f64)> {
    let (mut o, mut t) = (vec![], 0.0);
    for (a, b) in cut { if *a > t + 0.3 { o.push((t, a.min(d))) } t = t.max(*b) }
    if d > t + 0.3 { o.push((t, d)) }
    o
}

// ---------------------------------------------------------------- one song or video
fn work(j: &Job, out: &str, url: &str, o: &Value) -> Res<()> {
    // once YouTube turns us away, a long list shouldn't keep knocking
    static SHUT: Mutex<(f64, String)> = Mutex::new((0.0, String::new()));
    { let x = SHUT.lock().unwrap(); if now() - x.0 < 20.0 { return Err(Fail::Msg(x.1.clone())) } }
    let tmp = tmpdir().join(format!("grab{}", hex(5)));
    fs::create_dir_all(&tmp)?;
    let r = work_in(j, out, url, o, &tmp);
    if let Err(Fail::Msg(e)) = &r { if e.contains("sign-in") { *SHUT.lock().unwrap() = (now(), e.clone()) } }
    let _ = fs::remove_dir_all(&tmp);
    r
}
fn work_in(j: &Job, out: &str, url: &str, o: &Value, tmp: &Path) -> Res<()> {
    let (fmt, video) = (text(o, "format"), text(o, "format") == "mp4");
    // in a playlist, a music video makes way for the song itself
    let swapped = (on(o, "swap") && !video).then(|| { j.busy("Looking for the album version"); let id = re!(r"(?:[?&]v=|youtu\.be/)([\w-]{11})").captures(url).map(|m| s(&m[1]))?; artists::album_version(&id).unwrap_or_else(|_| { j.also("Couldn't check for an album version"); None }) }).flatten().map(|x| format!("https://music.youtube.com/watch?v={}", text(&x, "v")));
    let url = swapped.as_deref().unwrap_or(url);
    if swapped.is_some() { j.also("The album version, not the music video") }
    let h = int_or(o, "height", 1080).clamp(144, 4320);
    let f = match fmt { "mp4" => format!("bv*[height<={h}][vcodec^=avc1]+ba[acodec^=mp4a]/bv*[height<={h}]+ba/b[height<={h}]/bv*+ba/b"), "m4a" => s("ba[acodec^=mp4a]/ba/b"), "opus" => s("ba[acodec=opus]/ba/b"), "mp3" => s("ba[acodec=mp3]/ba/b"), _ => s("ba/b") };
    let mut a = ["--no-playlist", "--newline", "--progress", "--no-simulate", "--progress-template", "download:PB|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(info.vcodec)s", "--no-mtime", "--retries", "5", "--fragment-retries", "10", "--concurrent-fragments", "4", "--write-info-json", "--write-thumbnail", "-f"].map(s).to_vec();
    a.push(f);
    if video { a.extend(["--merge-output-format", "mp4/mkv"].map(s)) }
    a.extend([s("--ffmpeg-location"), ffmpeg()?.to_string_lossy().into_owned(), s("-P"), tmp.to_string_lossy().into_owned(), s("-o"), s("media.%(ext)s"), s("--"), s(url)]);
    let (mut part, mut top) = (0.0, 0.0);
    j.busy("Finding the best version");
    run(&a, &|| j.stopped(), &mut |l| {
        let Some(p) = l.strip_prefix("PB|") else { return };
        let v: Vec<&str> = p.split('|').collect();
        let n = |i: usize| v.get(i).and_then(|x| x.parse::<f64>().ok()).unwrap_or(0.0);
        let (got, all) = (n(0), if n(1) > 0.0 { n(1) } else { n(2) });
        j.fetched(got, all);
        if all <= 0.0 { return }
        let p = got / all;
        if video && p < top - 0.5 { part += 1.0 }               // the sound comes after the picture
        top = p;
        j.busy("Downloading");
        j.advance(if video { (0.05 + 0.75 * p + part * 0.12).min(0.9) } else { 0.04 + 0.8 * p });
    })?;
    let files: Vec<PathBuf> = fs::read_dir(tmp)?.flatten().map(|f| f.path()).collect();
    let ext = |p: &PathBuf| ext_of(&p.to_string_lossy());
    let meta: Value = files.iter().find(|p| p.to_string_lossy().ends_with(".info.json")).and_then(|p| fs::read(p).ok()).and_then(|d| serde_json::from_slice(&d).ok()).unwrap_or(Value::Null);
    let pic = files.iter().find(|p| ["jpg", "jpeg", "png", "webp", "avif"].contains(&ext(p).as_str())).cloned();
    let Some(got) = files.iter().filter(|p| !["json", "jpg", "jpeg", "png", "webp", "avif", "part", "ytdl", "vtt"].contains(&ext(p).as_str())).max_by_key(|p| fs::metadata(p).map_or(0, |m| m.len())) else { say!("Nothing was downloaded") };
    let got = got.to_string_lossy().into_owned();
    let mut t = own(&meta);
    // an artist page already knows the album and its order, which then win over what others say
    let sure: Vec<(&String, &Value)> = at(o, "tags").as_object().into_iter().flatten().filter(|(k, v)| truthy(v) && k.as_str() != "art").collect();
    for (k, v) in &sure { t[k.as_str()] = (*v).clone() }
    if on(o, "title") && !on(&meta, "title") { t["title"] = json!(text(o, "title")) }
    if video {
        j.busy("Finishing");
        let e = ext_of(&got);
        fs::rename(&got, out).or_else(|_| fs::copy(&got, out).map(|_| ()))?;                 // the temp folder can be on another drive
        j.name(&[text(&t, "artist"), text(&t, "title")].iter().filter(|x| !x.is_empty()).cloned().collect::<Vec<_>>().join(" - "), &e);
        return Ok(());
    }
    j.busy("Converting");
    let mut i = media::probe(&got)?;
    if !i.sound() { say!("That page has no sound to save") }
    let mut src = got.clone();
    if on(o, "trim") {
        let k = kept(&talking(&meta), i.duration);
        let left: f64 = k.iter().map(|x| x.1 - x.0).sum();
        if !k.is_empty() && left > 20.0 && left < i.duration - 0.8 {
            // each kept stretch is listed for FFmpeg to join, without touching the sound
            let l: String = std::iter::once(s("ffconcat version 1.0\n")).chain(k.iter().map(|x| format!("file '{}'\ninpoint {:.3}\noutpoint {:.3}\n", name_of(&got).replace('\'', ""), x.0, x.1))).collect();
            let (lf, cutf) = (tmp.join("parts.txt"), tmp.join(format!("cut.{}", ext_of(&got))));
            fs::write(&lf, l)?;
            if j.ff(&["-f", "concat", "-safe", "0", "-i", &lf.to_string_lossy(), "-map", "0:a:0", "-c", "copy", &cutf.to_string_lossy()].map(s), left, 0.85, 0.88).is_ok() { src = cutf.to_string_lossy().into_owned(); j.also(&format!("Cut {:.0} seconds that weren't music", i.duration - left)); i = media::probe(&src)?; i.duration = left }
        }
    }
    if quality::mono(&i).unwrap_or(false) { j.mono.store(true, SeqCst); j.also("Mono, so left and right play the same sound") }
    let codec = i.acodec.clone().unwrap_or_default();
    let same = match codec.as_str() { "opus" => "opus", "vorbis" => "ogg", "aac" => "m4a", "mp3" => "mp3", "flac" => "flac", "alac" => "m4a", _ => "" };
    let to = if fmt == "best" { if same.is_empty() { "m4a" } else { same } } else { fmt };
    if !media::AUDIO_OUT.contains(&to) { say!("Patchbay can't save as {to}") }
    let made = tmp.join(format!("done.{}", media::file_ext(to))).to_string_lossy().into_owned();
    // without upscaling, a song never gets more kbps than it came with
    let ask = if on(o, "abitrate") && fmt != "best" { int_or(o, "abitrate", 320) } else { 320 };
    let most = (on(o, "noup") && !quality::is_lossless(&i)).then(|| {
        let said = num(&meta, "abr", 0.0);
        (if i.abitrate == 0 && i.kind == "video" && said > 0.0 { said } else { quality::source_rate(&i) }).max(32.0) as i64
    }).filter(|m| *m <= ask);
    let save = |louder: f64| -> Res<Option<f64>> {
        if louder == 0.0 && to == same && !(to == "m4a" && codec == "alac") {
            j.ff(&["-i", &src, "-map", "0:a:0", "-vn", "-map_metadata", "-1", "-c", "copy", &made].map(s), i.duration, 0.88, 0.94)?;
            return Ok(None)
        }
        let (mut got, mut rate) = (None, most.unwrap_or(ask));
        for _ in 0..4 {
            for c in &media::convert_cmds(&i, to, &json!({"abitrate": rate, "exact": most.is_some(), "strip": true, "louder": louder}), &made, None, false)? { got = media::gained(&j.ff(c, i.duration, 0.88, 0.94)?) }
            // encoders aim for a rate and can land above it, so aim lower until the song fits
            let (Some(m), true) = (most, quality::codec(to).is_some() && i.duration > 0.0) else { break };
            let real = fs::metadata(&made)?.len() as f64 * 0.008 / i.duration;
            if real <= m as f64 { break }
            rate = (rate as f64 * m as f64 / real * 0.99) as i64;
        }
        Ok(got)
    };
    let louder = num_in(o, "louder", 0.0, 0.0, 12.0);
    let got = save(louder)?;
    if louder > 0.0 {
        let d = got.unwrap_or(0.0);
        if d < 0.5 { save(0.0)?; }                          // nothing gained, so the song stays as it came
        j.also(&if d < 0.5 { s("Already as loud as it can go, so its volume wasn't changed") } else { format!("{d:.1} dB louder") });
    }
    if let Some(m) = most.filter(|_| quality::codec(to).is_some() && (to != same || got.map_or(false, |d| d >= 0.5))) { j.also(&format!("Kept at the source's {m} kbps")) }
    // names, numbers and a cover
    j.busy("Tagging");
    let mut art: Option<Vec<u8>> = None;
    let mut from = "the page";
    if !sure.is_empty() { let u = text(at(o, "tags"), "art"); art = if on(o, "apple") { finder::artwork(u, 1200, false, true).ok().and_then(|p| fs::read(p).ok()) } else { artists::cover(u) }; from = if on(o, "apple") { "Apple" } else { "the album" } }
    if on(o, "proper") {
        // a link to the song itself leaves nothing to guess
        let exact = on(o, "apple").then(|| finder::apple(text(o, "apple"), "song", text(o, "country")).ok()?.into_iter().find(|x| on(x, "tags"))).flatten();
        if let Some(x) = exact.or_else(|| proper(&t, i.duration, text(o, "country"))) {
            for (k, v) in at(&x, "tags").as_object().into_iter().flatten() { if v != "" && !sure.iter().any(|x| x.0 == k) { t[k] = v.clone() } }
            if t["advisory"] == "0" { t["advisory"] = json!("") }
            if art.is_none() { art = finder::artwork(text(&x, "art"), 1200, false, true).ok().and_then(|p| fs::read(p).ok()) }
            if sure.is_empty() { from = "Apple" }
        }
    }
    if art.is_none() { art = pic.and_then(|p| fs::read(p).ok()).and_then(|d| images::shrink(&d, 1200, true, 92).ok()) }
    if on(o, "source") { t["comment"] = json!(if on(&meta, "webpage_url") { text(&meta, "webpage_url") } else { url }) }
    let cover = art.map_or(tags::Cover::Keep, |d| tags::Cover::Put(Arc::new(d)));
    if tags::can_tag(&made) { if tags::write(&made, &t, &cover, 0, false, false).is_ok() { j.also(&format!("Tagged from {from}")) } }
    if j.stopped() { return Err(Fail::Cancelled) }
    fs::rename(&made, out).or_else(|_| fs::copy(&made, out).map(|_| ()))?;
    j.name(&[text(&t, "artist"), text(&t, "title")].iter().filter(|x| !x.is_empty()).cloned().collect::<Vec<_>>().join(" - "), media::file_ext(to));
    Ok(())
}

/// Many songs in one zip, one after another. Songs already in the library go in from there.
fn zip_job(name: &str, refer: &str, items: Vec<Value>, o: Value) -> Job {
    let (again, opts, title, key) = (items.clone(), o.clone(), s(name), s(refer));
    let list = items.iter().map(|it| { let t = at(it, "tags"); Piece { title: s(if on(t, "title") { text(t, "title") } else { text(it, "title") }), by: s(text(t, "artist")), art: s(text(t, "art")), dir: s(text(it, "dir")), ..Default::default() } }).collect();
    let mut j = Job::fresh(s(name), "zip", "zip", move |j, out| bundle(j, out, &items, &o));
    j.art = again.iter().map(|x| s(text(at(x, "tags"), "art"))).find(|a| !a.is_empty()).unwrap_or_default();
    j.list(list);
    j.redo = Some(Box::new(move |m| zip_job(&format!("{} (missing songs)", title.trim_end_matches(" (missing songs)")), "", m.iter().map(|&i| { let mut x = again[i].clone(); if int_or(&x, "n", 0) == 0 { x["n"] = json!(i + 1) } x }).collect(), opts.clone())));
    *j.refer.lock().unwrap() = Some(key);
    j
}
fn bundle(j: &Job, out: &str, items: &[Value], o: &Value) -> Res<()> {
    let tmp = tmpdir().join(format!("zip{}", hex(5)));
    fs::create_dir_all(&tmp)?;
    let r = bundle_in(j, out, items, o, &tmp);
    let _ = fs::remove_dir_all(&tmp);
    r
}
fn bundle_in(j: &Job, out: &str, items: &[Value], o: &Value, tmp: &Path) -> Res<()> {
    let (mut z, all, mut missed, mut why, mut flat) = (Zip::new(out)?, items.len(), vec![], s(""), vec![]);
    let mut left = 0;
    for (i, it) in items.iter().enumerate() {
        if !j.begin(i, &format!("Song {} of {all}", i + 1), i as f64 / all as f64, (i + 1) as f64 / all as f64) { left += 1; continue }
        if j.quit() { return Err(Fail::Cancelled) }
        let (t, one) = (at(it, "tags"), tmp.join("song"));
        let title = if on(t, "title") { text(t, "title") } else { text(it, "title") };
        let got = match library::file(text(it, "have")) {
            Ok(p) if on(it, "have") => { j.busy("Copying from your library"); let e = ext_of(&p); Ok((PathBuf::from(p), e)) }
            _ => work(j, &one.to_string_lossy(), text(it, "url"), &with(o, &[("title", it["title"].clone()), ("tags", t.clone()), ("swap", at(it, "swap").clone())])).map(|_| (one.clone(), j.unname().map_or(s("m4a"), |n| n.1))),
        };
        j.unname();
        let said = j.said_so_far();
        if j.mono.swap(false, SeqCst) && got.is_ok() { flat.push(s(title)) }
        if j.quit() { return Err(Fail::Cancelled) }
        match got {
            Ok((p, e)) => {
                let n = [text(t, "artist"), title].iter().filter(|x| !x.is_empty()).cloned().collect::<Vec<_>>().join(" - ");
                let dir = safe_name(text(it, "dir")); let dir = cut(dir.trim_matches(|c| c == ' ' || c == '.'), 120);
                z.add(&format!("{}{:0w$} {}.{e}", if dir.is_empty() { s("") } else { format!("{dir}/") }, int_or(it, "n", i as i64 + 1), cut(&safe_name(&n), 150), w = 2), &p)?;
                j.finish(i, "done", fs::metadata(&p).map_or(0, |m| m.len()), if on(it, "have") && said.is_empty() { "Copied from your library" } else { &said });
                j.wrote(z.at);
                let _ = fs::remove_file(&one);
            }
            Err(Fail::Cancelled) => { left += 1; j.finish(i, "skipped", 0, "") }
            Err(e) => {
                why = e.to_string(); missed.push(s(title)); j.finish(i, "failed", 0, &why);
                if why.contains("sign-in") { for (k, x) in items.iter().enumerate().skip(i + 1) { missed.push(s(text(x, "title"))); j.finish(k, "failed", 0, &why) } break }      // it would say the same to all the rest
            }
        }
    }
    if z.n == 0 { return Err(Fail::Msg(if why.is_empty() { s("Every song was skipped") } else { why })) }
    let names = |l: &[String]| if l.len() > 3 { format!("{} and {} more", l[..2].join(", "), l.len() - 2) } else { l.join(", ") };
    if !missed.is_empty() { j.also(&format!("{} of {all} songs. Missing {}: {why}", z.n, names(&missed))) }
    if left > 0 { j.also(&format!("{left} skipped")) }
    if !flat.is_empty() { j.mono.store(true, SeqCst); j.also(&format!("In mono: {}", names(&flat))) }
    z.end()
}

pub fn handle(name: &str, b: &Value) -> Res<Value> {
    Ok(match name {
        "grabtool" => match text(b, "op") {
            "get" => { fetch_tool()?; json!({"have": true, "version": version()}) }
            "check" => { let (v, n) = (version(), newest()); json!({"have": tool().is_some(), "version": v, "newest": n, "old": n.as_ref().map_or(false, |n| !v.is_empty() && *n != v)}) }
            _ => json!({"have": tool().is_some(), "version": version(), "getting": GETTING.load(SeqCst)}),
        },
        "grabfind" => find(b)?,
        "grabmatch" => apple::matches(b),
        "grab" => {
            if tool().is_none() && at(b, "items").as_array().map_or(true, |a| a.iter().any(|x| !on(x, "have"))) { say!("Patchbay needs yt-dlp first. Press Get yt-dlp on the Grab page") }
            let o = at(b, "options").clone();
            let fmt = text(&o, "format");
            if !["best", "mp4"].contains(&fmt) && !media::AUDIO_OUT.contains(&fmt) { say!("Patchbay can't save as {fmt}") }
            if on(b, "zip") {
                let items: Vec<Value> = at(b, "items").as_array().map_or(vec![], |a| a.iter().take(3000).cloned().collect());
                if items.is_empty() { say!("There are no songs to save") }
                if items.iter().any(|it| !on(it, "have") && !link(text(it, "url"))) { say!("That isn't a web link") }
                return Ok(json!({"job": queue().add(zip_job(text(b, "zip"), text(b, "ref"), items, o))}));
            }
            let mut made = vec![];
            for it in at(b, "items").as_array().map_or(&[][..], |a| a).iter().take(3000) {
                let (url, title) = (s(text(it, "url")), s(text(it, "title")));
                if !link(&url) { say!("That isn't a web link") }
                let o = with(&o, &[("title", json!(title)), ("tags", at(it, "tags").clone()), ("swap", at(it, "swap").clone()), ("apple", at(it, "apple").clone())]);
                let shelve = on(&o, "library") && fmt != "mp4";
                let mut j = Job::fresh(if title.is_empty() { url.clone() } else { title.clone() }, if fmt == "mp4" { "video" } else { "audio" }, if fmt == "best" { "m4a" } else { fmt }, move |j, out| work(j, out, &url, &o));
                j.art = s([text(it, "art"), text(at(it, "tags"), "art")].into_iter().find(|a| !a.is_empty()).unwrap_or(""));
                if fmt == "best" { j.said = Some(s("original")) }
                if shelve { j.after = Some(Box::new(|p| { library::add_file(p); })) }
                *j.refer.lock().unwrap() = Some(s(text(it, "url")));
                made.push(queue().add(j));
            }
            json!({"jobs": made})
        }
        _ => return Err(Fail::Other(format!("Unknown request {name}"))),
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn unpacks() {
        let Ok(z) = std::env::var("ZIP") else { return };
        let to = std::env::temp_dir().join("pbzip");
        let _ = std::fs::remove_dir_all(&to);
        super::unzip(&std::fs::read(&z).unwrap(), &to).unwrap();
        let mut d = std::fs::read(&z).unwrap(); d.truncate(9_000_000);
        assert!(super::unzip(&d, &to.join("x")).is_err());
    }
    #[test]
    fn zips() {
        let d = std::env::temp_dir().join(format!("pbz{}", super::hex(4))); std::fs::create_dir_all(&d).unwrap();
        let (a, z) = (d.join("a"), d.join("z.zip").to_string_lossy().into_owned()); std::fs::write(&a, b"some sound").unwrap();
        let mut w = super::Zip::new(&z).unwrap(); w.add("01 Yeat - Monëy.m4a", &a).unwrap(); w.add("02 B.m4a", &a).unwrap(); w.end().unwrap();
        let mut got = vec![]; super::unpack(&std::fs::read(&z).unwrap(), &|_| true, &mut |n, b| { got.push((n.to_string(), b)); Ok(()) }).unwrap();
        assert_eq!(got, [("01 Yeat - Monëy.m4a".to_string(), b"some sound".to_vec()), ("02 B.m4a".to_string(), b"some sound".to_vec())]);
        let _ = std::fs::remove_dir_all(&d);
    }
    /// Past 4 GB a zip needs its longer form. Slow, so it only runs when BIGZIP names a place for the file.
    #[test]
    fn big_zip() {
        let Ok(z) = std::env::var("BIGZIP") else { return };
        let a = std::path::PathBuf::from(format!("{z}.part")); std::fs::File::create(&a).unwrap().set_len(1_500_000_000).unwrap();
        let mut w = super::Zip::new(&z).unwrap(); for n in ["1", "2", "3", "4 é"] { w.add(n, &a).unwrap() } w.end().unwrap();
        let _ = std::fs::remove_file(&a);
    }
    #[test]
    fn titles() {
        for (t, by, a, b) in [("Yeat - Monëy so big (Official Video)", "x", "Yeat", "Monëy so big"), ("Kid Voltage — Low Battery [Lyrics]", "y", "Kid Voltage", "Low Battery"), ("Low Battery", "Kid Voltage - Topic", "Kid Voltage", "Low Battery"), ("A - B (feat. C) [Official Music Video] (4K)", "", "A", "B (feat. C)"), ("Song Name (Remix)", "KidVEVO", "Kid", "Song Name (Remix)"), ("Official", "Z", "Z", "Official"), ("Artist - Song | Official Audio", "", "Artist", "Song"), ("Video Games", "Lana", "Lana", "Video Games"), ("The Buggles - Video Killed The Radio Star (Official Music Video)", "", "The Buggles", "Video Killed The Radio Star"), ("Audio", "LSD", "LSD", "Audio"), ("X - Y (Live in Studio)", "", "X", "Y (Live in Studio)"), ("X - Y (Audiomack Session)", "", "X", "Y (Audiomack Session)")] {
            assert_eq!(super::split_title(t, by), (a.into(), b.into()), "{t}");
        }
    }
}
