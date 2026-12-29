//! What is playing, shown on the person's Discord profile. Discord's own app listens on this computer and does the rest,
//! so nobody signs in here and nothing is sent while it isn't running. Off until it is turned on in Settings.
use crate::{artists, env, finder::{self, words}, jobs::hub, media::re, util::*};
use serde_json::{json, Value};
use std::{collections::{HashMap, VecDeque}, io::{self, Write}, sync::{Condvar, Mutex, OnceLock}, time::{Duration, Instant}};

/// Patchbay as Discord knows it. Its name there is what follows "Listening to". Not a secret.
const APP: &str = "1587249500634873948";
/// Discord fetches pictures from the web, so the logo is one that stays where it is.
const LOGO: &str = "https://raw.githubusercontent.com/luhskele-sudo/patchbay/6b6d2642739ee2ed6d94457e56d476e56613e100/assets/discord.png";
const HOME: &str = "https://github.com/luhskele-sudo/patchbay";

// ---------------------------------------------------------------- the line to Discord
#[cfg(windows)]
mod line {
    use std::{fs::{File, OpenOptions}, io::{self, Read, Write}, os::windows::io::AsRawHandle};
    use windows::Win32::{Foundation::HANDLE, System::Pipes::PeekNamedPipe};
    pub struct Line(File);
    pub fn open() -> Option<Line> { (0..10).find_map(|n| OpenOptions::new().read(true).write(true).open(format!(r"\\.\pipe\discord-ipc-{n}")).ok()).map(Line) }
    impl Line {
        /// What has arrived, without waiting for more. Reading an empty pipe would hold up everything after it.
        pub fn take(&mut self, o: &mut Vec<u8>) -> io::Result<()> {
            loop {
                let mut n = 0;
                unsafe { PeekNamedPipe(HANDLE(self.0.as_raw_handle()), None, 0, None, Some(&mut n), None) }.map_err(|_| io::ErrorKind::BrokenPipe)?;
                if n == 0 { return Ok(()) }
                let mut b = vec![0; n as usize];
                let k = self.0.read(&mut b)?;
                o.extend(&b[..k]);
            }
        }
        pub fn put(&mut self, b: &[u8]) -> io::Result<()> { self.0.write_all(b) }
    }
}
#[cfg(not(windows))]
mod line {
    use std::{io::{self, Read, Write}, os::unix::net::UnixStream, path::PathBuf, time::Duration};
    pub struct Line(UnixStream);
    pub fn open() -> Option<Line> {
        let d = ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"].iter().find_map(std::env::var_os).map_or(PathBuf::from("/tmp"), PathBuf::from);
        let c = (0..10).find_map(|n| UnixStream::connect(d.join(format!("discord-ipc-{n}"))).ok())?;
        c.set_read_timeout(Some(Duration::from_millis(10))).ok()?;
        Some(Line(c))
    }
    impl Line {
        pub fn take(&mut self, o: &mut Vec<u8>) -> io::Result<()> {
            let mut b = [0; 4096];
            loop { match self.0.read(&mut b) { Ok(0) => return Err(io::ErrorKind::BrokenPipe.into()), Ok(n) => o.extend(&b[..n]), Err(e) if [io::ErrorKind::WouldBlock, io::ErrorKind::TimedOut].contains(&e.kind()) => return Ok(()), Err(e) => return Err(e) } }
        }
        pub fn put(&mut self, b: &[u8]) -> io::Result<()> { self.0.write_all(b) }
    }
}
const HELLO: u32 = 0; const FRAME: u32 = 1; const CLOSE: u32 = 2; const PING: u32 = 3; const PONG: u32 = 4;
/// Every message is its kind and its length, then JSON.
fn pack(op: u32, v: &Value) -> Vec<u8> { let t = v.to_string(); let mut b = vec![]; let _ = b.write_all(&op.to_le_bytes()); let _ = b.write_all(&(t.len() as u32).to_le_bytes()); b.extend(t.as_bytes()); b }
/// The first whole message, if it has all arrived.
fn unpack(b: &mut Vec<u8>) -> io::Result<Option<(u32, Value)>> {
    if b.len() < 8 { return Ok(None) }
    let n = |i: usize| u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]);
    let (op, len) = (n(0), n(4) as usize);
    if op > PONG || len > 1 << 20 { return Err(io::ErrorKind::InvalidData.into()) }           // something else is using that name
    if b.len() < 8 + len { return Ok(None) }
    let v = serde_json::from_slice(&b[8..8 + len]).unwrap_or(Value::Null);
    b.drain(..8 + len);
    Ok(Some((op, v)))
}

// ---------------------------------------------------------------- what to show
/// What the Player is doing, as the page last told it, and what Discord was last told.
#[derive(Default)]
struct Desk { now: Value, seen: Option<Instant>, state: &'static str, who: String, trouble: String }
fn desk() -> &'static (Mutex<Desk>, Condvar) { static D: OnceLock<(Mutex<Desk>, Condvar)> = OnceLock::new(); D.get_or_init(|| (Mutex::new(Desk { state: "off", ..Default::default() }), Condvar::new())) }

/// Discord turns away lines shorter than two characters or longer than 128.
fn fit(t: &str) -> Option<String> {
    let t = t.trim();
    if t.is_empty() { return None }
    let units = |t: &str| t.encode_utf16().count();
    if units(t) < 2 { return Some(format!("{t}\u{200b}")) }
    if units(t) <= 128 { return Some(s(t)) }
    let mut o = String::new();
    for c in t.chars() { if units(&o) + c.len_utf16() > 127 { break } o.push(c) }
    Some(format!("{}…", o.trim_end()))
}
/// The card for a song. `cover` is a web address, when there is one. None means nothing is shown.
fn card(x: &Value, o: &Value, cover: Option<&str>) -> Option<Value> {
    let playing = on(x, "playing");
    if text(x, "title").is_empty() || (!playing && text(o, "paused") != "show") { return None }
    let mut a = json!({"type": 2, "instance": false, "status_display_type": match text(o, "name") { "artist" if on(x, "artist") => 1, "song" => 2, _ => 0 }});
    a["details"] = json!(fit(text(x, "title"))?);
    if let Some(t) = fit(text(x, "artist")) { a["state"] = json!(t) }
    let art = cover.filter(|u| u.len() <= 256);
    let mut p = json!({"large_image": art.unwrap_or(LOGO)});
    if on(o, "album") { if let Some(t) = fit(text(x, "album")) { p["large_text"] = json!(t) } }
    if art.is_some() && on(o, "badge") { p["small_image"] = json!(LOGO); p["small_text"] = json!(if playing { "Patchbay" } else { "Paused" }) }
    a["assets"] = p;
    let (from, len) = (num(x, "from", 0.0), num(x, "len", 0.0));
    if playing && on(o, "bar") && from > 0.0 { a["timestamps"] = if len > 0.0 { json!({"start": from.round() as i64, "end": (from + len).round() as i64}) } else { json!({"start": from.round() as i64}) } }
    let b = match text(o, "button") {
        "song" => { let v = text(x, "web"); Some(if v.is_empty() { ("Find this song", format!("https://music.youtube.com/search?q={}", finder::quote(&cut(format!("{} {}", text(x, "artist"), text(x, "title")).trim(), 60)))) } else { ("Listen on YouTube Music", format!("https://music.youtube.com/watch?v={}", finder::quote(v))) }) }
        "app" => Some(("Get Patchbay", s(HOME))),
        _ => None };
    if let Some((l, u)) = b.filter(|b| b.1.len() <= 512) { a["buttons"] = json!([{"label": l, "url": u}]) }
    Some(a)
}

// ---------------------------------------------------------------- covers
/// A cover saved inside a file can't be shown, so the same one is looked for on the web: found, not there, or not reached just now.
enum Find { Busy(Instant), Is(Option<String>), Later(Instant) }
fn finds() -> &'static Mutex<HashMap<String, Find>> { static F: OnceLock<Mutex<HashMap<String, Find>>> = OnceLock::new(); F.get_or_init(Default::default) }
/// The name without who else is on it, or which edition it is.
fn bare(t: &str) -> String { words(&re!(r"(?i)\s*[\(\[](feat|ft|with|prod|explicit|clean|bonus|remaster|deluxe|expanded)[^\)\]]*[\)\]]|\s+(feat|ft)\.? .*$|\s+-\s+(single|ep)$").replace_all(t, "")) }
/// Is it by the same people? One of several names is enough.
fn by(artist: &str, found: &str) -> bool {
    let lead = |a: &str| words(re!(r"(?i)\s*(,|;|&| x |feat\.?|ft\.?).*$").replace(a, "").trim());
    let (a, b) = (lead(artist), lead(found));
    let among = |all: &str, one: &str| !one.is_empty() && format!(" {} ", words(all)).contains(&format!(" {one} "));
    !a.is_empty() && (a == b || among(found, &a) || among(artist, &b))
}
/// How well something found online fits: 0 is another song, 1 the song, 2 the song on the same album.
fn fits(x: &Value, title: &str, artist: &str, album: &str) -> u8 {
    let t = at(x, "tags");
    if text(x, "art").is_empty() || !by(artist, text(t, "artist")) || bare(title).is_empty() || bare(text(t, "title")) != bare(title) { return 0 }
    if !bare(album).is_empty() && bare(text(t, "album")) == bare(album) { 2 } else { 1 }
}
/// The cover of the album itself, for songs that aren't on it anywhere else: leaks, edits and other extras filed under its name.
fn record(artist: &str, album: &str) -> Res<Option<String>> {
    static KNOWN: Mutex<Option<HashMap<String, Option<String>>>> = Mutex::new(None);
    if bare(album).is_empty() || artist.is_empty() { return Ok(None) }
    let k = format!("{}|{}", words(artist), words(album));
    if let Some(u) = KNOWN.lock().unwrap().get_or_insert_default().get(&k) { return Ok(u.clone()) }
    let term = format!("{artist} {album}");
    let (mut got, mut last) = (None, None);
    for go in [&(|| finder::apple(&term, "album", "")) as &dyn Fn() -> Res<Vec<Value>>, &|| finder::deezer(&term, "album")] {
        match go() { Ok(l) => got = pick(&l, artist, album), Err(e) => last = Some(e) }
        if got.is_some() { break }
    }
    if let (None, Some(e)) = (&got, last) { return Err(e) }
    KNOWN.lock().unwrap().get_or_insert_default().insert(k, got.clone());
    Ok(got)
}
/// The album of that name by those people. One named exactly so goes before a deluxe edition or a single.
fn pick(l: &[Value], artist: &str, album: &str) -> Option<String> {
    let ok: Vec<&Value> = l.iter().filter(|x| !text(x, "art").is_empty() && by(artist, text(x, "artist")) && bare(text(x, "album")) == bare(album)).collect();
    ok.iter().find(|x| words(text(x, "album")) == words(album)).or(ok.first()).map(|x| finder::sized(text(x, "art"), 600))
}
fn search(title: &str, artist: &str, album: &str, band: &str) -> Res<Option<String>> {
    let term = format!("{artist} {title}");
    let (mut best, mut last, mut heard) = ((0, None), None, false);
    for go in [&(|| finder::apple(&term, "song", "")) as &dyn Fn() -> Res<Vec<Value>>, &|| finder::deezer(&term, "song")] {
        match go() {
            Ok(l) => { heard = true; for x in &l { let n = fits(x, title, artist, album); if n > best.0 { best = (n, Some(finder::sized(text(x, "art"), 600))) } } }
            Err(e) => last = Some(e),
        }
        if best.0 == 2 || (best.0 == 1 && bare(album).is_empty()) { break }
    }
    // the album it is filed under says more than another release the song is also on
    if best.0 < 2 {
        for who in [band, artist] { match record(who, album) { Ok(Some(u)) => return Ok(Some(u)), Ok(None) => {} Err(e) => { if best.0 == 0 { return Err(e) } } } if band == artist { break } }
    }
    match last { Some(e) if !heard => Err(e), _ => Ok(best.1) }
}
/// The web address of a song's cover. The outer None means it is still being looked for.
fn cover(x: &Value, o: &Value) -> Option<Option<String>> {
    if text(o, "cover") != "online" { return Some(None) }
    if on(x, "pic") { return Some(Some(artists::sized(text(x, "pic"), "w600-h600-l90-rj")).filter(|u| u.starts_with("https://"))) }
    let (t, a, al, band) = (s(text(x, "title")), s(text(x, "artist")), s(text(x, "album")), s(text(x, "band")));
    if t.is_empty() || a.is_empty() { return Some(None) }
    let k = format!("{}|{}|{}|{}", words(&a), words(&t), words(&al), words(&band));
    let mut f = finds().lock().unwrap();
    match f.get(&k) {
        Some(Find::Is(u)) => return Some(u.clone()),
        Some(Find::Busy(w)) => return (w.elapsed() > Duration::from_secs(4)).then_some(None),                         // the logo stands in when it takes long
        Some(Find::Later(w)) if w.elapsed() < Duration::from_secs(60) => return Some(None),
        _ => {}
    }
    f.insert(k.clone(), Find::Busy(Instant::now()));
    std::thread::spawn(move || {
        let r = std::panic::catch_unwind(|| search(&t, &a, &al, &band)).unwrap_or(Ok(None));
        finds().lock().unwrap().insert(k, match r { Ok(u) => Find::Is(u), Err(_) => Find::Later(Instant::now()) });
        desk().1.notify_all();
    });
    None
}

// ---------------------------------------------------------------- keeping Discord up to date
struct Talk { line: line::Line, got: Vec<u8>, ready: bool, since: Instant, told: Option<Value> }
impl Talk {
    fn begin() -> Option<Talk> { let mut line = line::open()?; line.put(&pack(HELLO, &json!({"v": 1, "client_id": APP}))).ok()?; Some(Talk { line, got: vec![], ready: false, since: Instant::now(), told: None }) }
    /// Take in what Discord said. An error means the line is gone.
    fn hear(&mut self) -> io::Result<()> {
        self.line.take(&mut self.got)?;
        while let Some((op, v)) = unpack(&mut self.got)? {
            match op {
                PING => self.line.put(&pack(PONG, &v))?,
                CLOSE => { set("wait", None, Some(text(&v, "message"))); return Err(io::ErrorKind::ConnectionAborted.into()) }
                FRAME if text(&v, "evt") == "READY" => { self.ready = true; let u = at(at(&v, "data"), "user"); set("on", Some(if on(u, "global_name") { text(u, "global_name") } else { text(u, "username") }), Some("")) }
                FRAME if text(&v, "evt") == "ERROR" => { let m = text(at(&v, "data"), "message"); crate::note(&format!("discord: {}", cut(m, 300))); set("on", None, Some(m)) }
                FRAME if text(&v, "cmd") == "SET_ACTIVITY" => set("on", None, Some("")),
                _ => {}
            }
        }
        if !self.ready && self.since.elapsed() > Duration::from_secs(20) { return Err(io::ErrorKind::TimedOut.into()) }
        Ok(())
    }
    fn tell(&mut self, a: &Option<Value>) -> io::Result<()> { self.line.put(&pack(FRAME, &json!({"cmd": "SET_ACTIVITY", "nonce": hex(8), "args": {"pid": std::process::id(), "activity": a}}))) }
}
/// Note how it is going, and let Settings know when that changed.
fn set(state: &'static str, who: Option<&str>, trouble: Option<&str>) {
    let mut d = desk().0.lock().unwrap();
    let was = (d.state, d.who.clone(), d.trouble.clone());
    d.state = state;
    if let Some(w) = who { d.who = s(w) } else if state != "on" { d.who.clear() }
    if let Some(t) = trouble { d.trouble = s(t) }
    if was != (d.state, d.who.clone(), d.trouble.clone()) { hub().send(with(&view(&d), &[("type", json!("discord"))])) }
}
fn view(d: &Desk) -> Value { json!({"state": d.state, "who": d.who, "trouble": d.trouble}) }

fn work() {
    let (lock, bell) = desk();
    let (mut talk, mut tried): (Option<Talk>, Option<Instant>) = (None, None);
    let mut sent: VecDeque<Instant> = VecDeque::new();                                   // Discord takes five changes in 20 seconds
    loop {
        let o = env::setting("discord");
        let (x, still) = { let d = lock.lock().unwrap(); (d.now.clone(), d.seen.map_or(true, |t| t.elapsed() > Duration::from_millis(700))) };
        let mut nap = Duration::from_millis(1500);
        if !on(&o, "on") {
            if let Some(mut t) = talk.take() { if t.ready { let _ = t.tell(&None); } }
            tried = None;
            set("off", None, Some(""));
            nap = Duration::from_secs(3600);
        } else {
            if talk.is_none() && tried.map_or(true, |t| t.elapsed() > Duration::from_secs(5)) { tried = Some(Instant::now()); talk = Talk::begin(); if talk.is_none() { set("wait", None, None) } }
            if let Some(t) = talk.as_mut() {
                let r = t.hear().and_then(|_| {
                    if !t.ready { nap = Duration::from_millis(60); return Ok(()) }
                    while sent.front().map_or(false, |w| w.elapsed() > Duration::from_secs(20)) { sent.pop_front(); }
                    // someone skipping through songs is left to settle on one first
                    if !still { nap = Duration::from_millis(200); return Ok(()) }
                    let shows = on(&x, "playing") || text(&o, "paused") == "show";
                    let Some(c) = (if shows { cover(&x, &o) } else { Some(None) }) else { nap = Duration::from_millis(300); return Ok(()) };
                    let want = card(&x, &o, c.as_deref());
                    if t.told.as_ref().map_or(want.is_none(), |a| Some(a) == want.as_ref()) { return Ok(()) }
                    if sent.len() >= 5 { nap = Duration::from_millis(500); return Ok(()) }
                    t.tell(&want)?;
                    sent.push_back(Instant::now());
                    t.told = want;
                    nap = Duration::from_millis(150);                                      // hear what it thinks of that
                    Ok(())
                });
                if r.is_err() { talk = None; tried = Some(Instant::now()); set("wait", None, None) }
            }
        }
        let d = lock.lock().unwrap();
        // a change that came in meanwhile is dealt with at once
        if d.now == x && env::setting("discord") == o { let _ = bell.wait_timeout(d, nap); }
    }
}
/// Look at the settings again, and start working if this is the first time it is wanted.
pub fn wake() {
    static ON: OnceLock<()> = OnceLock::new();
    if ON.get().is_none() && !on(&env::setting("discord"), "on") { return }
    ON.get_or_init(|| { std::thread::spawn(|| loop { if std::panic::catch_unwind(work).is_err() { std::thread::sleep(Duration::from_secs(5)) } }); });
    let _d = desk().0.lock().unwrap();
    desk().1.notify_all();
}
pub fn handle(name: &str, b: &Value) -> Res<Value> {
    Ok(match name {
        "discordnow" => { { let mut d = desk().0.lock().unwrap(); if text(&d.now, "id") != text(b, "id") || d.seen.is_none() { d.seen = Some(Instant::now()) } d.now = b.clone(); } wake(); json!({}) }
        // whether a song's cover was found, for the picture of the card in Settings
        "discordcover" => { let o = env::setting("discord"); let c = if on(&o, "on") { cover(b, &o) } else { Some(None) }; json!({"busy": c.is_none(), "art": c.flatten()}) }
        "discord" => view(&desk().0.lock().unwrap()),
        _ => return Err(Fail::Other(format!("Unknown request {name}"))),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn opts() -> Value { json!({"on": true, "name": "app", "album": true, "cover": "online", "badge": true, "bar": true, "paused": "hide", "button": "none"}) }
    fn song() -> Value { json!({"id": "a", "title": "Liftëd", "artist": "Yeat", "album": "Alivë", "from": 1000.4, "len": 208.0, "playing": true}) }
    #[test]
    fn cards() {
        let c = card(&song(), &opts(), Some("https://x/a.jpg")).unwrap();
        assert_eq!((text(&c, "details"), text(&c, "state"), text(at(&c, "assets"), "large_text")), ("Liftëd", "Yeat", "Alivë"));
        assert_eq!((c["type"].as_i64(), c["status_display_type"].as_i64()), (Some(2), Some(0)));
        assert_eq!(c["timestamps"], json!({"start": 1000, "end": 1208}));
        assert_eq!(text(at(&c, "assets"), "small_image"), LOGO);
        assert!(c.get("buttons").is_none());
        let c = card(&song(), &opts(), None).unwrap();                                       // the logo isn't shown twice
        assert!(text(at(&c, "assets"), "large_image") == LOGO && c["assets"].get("small_image").is_none());
        let still = with(&song(), &[("playing", json!(false))]);
        assert!(card(&still, &opts(), None).is_none());
        let c = card(&still, &with(&opts(), &[("paused", json!("show")), ("button", json!("song")), ("name", json!("artist"))]), Some("https://x")).unwrap();
        assert!(c.get("timestamps").is_none() && c["assets"]["small_text"] == "Paused" && c["status_display_type"] == 1);
        assert_eq!(c["buttons"][0]["url"], "https://music.youtube.com/search?q=Yeat%20Lift%C3%ABd");
        assert!(card(&json!({}), &opts(), None).is_none());
    }
    #[test]
    fn lines() {
        assert_eq!(fit(" "), None);
        assert_eq!(fit("U").unwrap().chars().count(), 2);
        assert_eq!(fit(&"é".repeat(128)).unwrap().chars().count(), 128);
        assert_eq!(fit(&"🎵".repeat(90)).unwrap().encode_utf16().count(), 127);
    }
    #[test]
    fn frames() {
        let mut b = pack(FRAME, &json!({"a": "ë"})); b.extend(pack(PING, &json!(1))); let end = b.split_off(b.len() - 1);
        assert_eq!(unpack(&mut b).unwrap(), Some((FRAME, json!({"a": "ë"}))));
        assert_eq!(unpack(&mut b).unwrap(), None);
        b.extend(end);
        assert_eq!(unpack(&mut b).unwrap(), Some((PING, json!(1)))); assert!(b.is_empty());
        assert!(unpack(&mut b"HTTP/1.1 400".to_vec()).is_err());
    }
    #[test]
    fn matching() {
        let x = |t: &str, a: &str, al: &str| json!({"art": "https://x", "tags": {"title": t, "artist": a, "album": al}});
        assert_eq!(fits(&x("Liftëd", "Yeat", "Alivë"), "Liftëd", "Yeat", "Alive"), 2);
        assert_eq!(fits(&x("Song (feat. B)", "A & B", "One (Deluxe)"), "Song", "A", "One"), 2);
        assert_eq!(fits(&x("Song", "A", "Hits"), "Song", "A, B", "One"), 1);
        assert_eq!(fits(&x("Song", "Someone Else", "One"), "Song", "A", "One"), 0);
        assert_eq!(fits(&x("Song (Live)", "A", "One"), "Song", "A", "One"), 0);
        assert_eq!(fits(&x("Song", "Banana", "One"), "Song", "Ana", "One"), 0);
        let r = |al: &str, a: &str, u: &str| json!({"art": u, "album": al, "artist": a});
        let l = [r("ADL", "Someone Else", "https://1"), r("ADL (Deluxe)", "Yeat", "https://2"), r("ADL", "Yeat", "https://3")];
        assert_eq!(pick(&l, "Yeat, Don Toliver", "ADL").as_deref(), Some("https://3"));
        assert_eq!(pick(&l[..2], "Yeat", "adl").as_deref(), Some("https://2"));
        assert_eq!(pick(&l[..1], "Yeat", "ADL"), None);
        assert_eq!(fits(&x("愛", "", "One"), "愛", "", "One"), 0);
    }
}
