//! The export queue: runs FFmpeg, reports progress, names finished files.
use crate::{details, env::*, grab, images, media::{self, Info}, quality, say, tags, util::*};
use serde_json::{json, Value};
use std::{collections::{BTreeMap, HashSet, VecDeque}, fs, io::{BufRead, BufReader}, path::{Path, PathBuf}, process::{Child, Stdio}, sync::{atomic::{AtomicBool, AtomicU64, Ordering::SeqCst}, mpsc, Arc, Condvar, Mutex, OnceLock, RwLock}, time::Instant};

// ---------------------------------------------------------------- a file the window has open
pub struct Ready { pub play: String, pub peaks: Arc<Vec<u8>>, pub json: Value }
#[derive(Default)]
pub struct Entry { pub info: RwLock<Info>, pub ready: Mutex<Option<Ready>>, pub judged: Mutex<Option<quality::Judged>> }
impl Entry {
    pub fn new(i: Info) -> Arc<Self> { Arc::new(Entry { info: RwLock::new(i), ..Default::default() }) }
    pub fn get(&self) -> Info { self.info.read().unwrap().clone() }
}
pub type File = Arc<Entry>;

// ---------------------------------------------------------------- news for the window
#[derive(Default)]
pub struct Hub { clients: Mutex<Vec<(u64, mpsc::Sender<String>)>>, last: Mutex<Option<Instant>>, n: AtomicU64 }
impl Hub {
    pub fn join(&self) -> (u64, mpsc::Receiver<String>) { let (a, b) = mpsc::channel(); let id = self.n.fetch_add(1, SeqCst); self.clients.lock().unwrap().push((id, a)); (id, b) }
    pub fn leave(&self, id: u64) { self.clients.lock().unwrap().retain(|c| c.0 != id); *self.last.lock().unwrap() = Some(Instant::now()) }
    pub fn send(&self, m: Value) { let t = m.to_string(); for c in self.clients.lock().unwrap().iter() { let _ = c.1.send(t.clone()); } }
    /// Seconds since the last window went away, or None while one is open. The second value is false if none ever came.
    pub fn alone(&self) -> (Option<f64>, bool) { let l = *self.last.lock().unwrap(); (if self.clients.lock().unwrap().is_empty() { Some(l.map_or(f64::MAX, |t| t.elapsed().as_secs_f64())) } else { None }, l.is_some()) }
}
pub fn hub() -> &'static Hub { static H: OnceLock<Hub> = OnceLock::new(); H.get_or_init(Default::default) }

// ---------------------------------------------------------------- one export
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum St { Waiting, Running, Done, Failed, Cancelled }
struct Now { state: St, progress: f64, step: String, error: String, out: String, size: u64, note: String, started: f64, finished: f64, sent: f64 }
type Work = Box<dyn Fn(&Job, &str) -> Res<()> + Send + Sync>;
pub struct Job { part: Mutex<(String, f64, f64)>, pub id: u64, pub title: String, pub kind: &'static str, pub fmt: String, pub src: Option<File>, from: u64, suffix: String, pub preview: bool, base: String, pub refer: Mutex<Option<String>>, work: Work, now: Mutex<Now>, stop: AtomicBool, proc: Mutex<Option<Arc<Mutex<Child>>>>, named: Mutex<Option<(String, String)>>, pub mono: AtomicBool, pub said: Option<String>, pub after: Option<Box<dyn Fn(&str) + Send + Sync>> }
impl Job {
    fn new(src: &File, kind: &'static str, fmt: &str, suffix: &str, preview: bool, work: impl Fn(&Job, &str) -> Res<()> + Send + Sync + 'static) -> Job {
        let i = src.get();
        Job { from: i.size, suffix: s(suffix), preview, base: stem_of(&i.name), src: Some(src.clone()), ..Job::fresh(i.name.clone(), kind, fmt, work) }
    }
    /// A job that doesn't start from an open file.
    pub fn fresh(title: String, kind: &'static str, fmt: &str, work: impl Fn(&Job, &str) -> Res<()> + Send + Sync + 'static) -> Job {
        static IDS: AtomicU64 = AtomicU64::new(1);
        Job { part: Mutex::new((s(""), 0.0, 1.0)), id: IDS.fetch_add(1, SeqCst), base: title.clone(), title, kind, fmt: s(fmt), src: None, from: 0, suffix: s(""), preview: false, refer: Mutex::new(None), work: Box::new(work),
              now: Mutex::new(Now { state: St::Waiting, progress: 0.0, step: s(""), error: s(""), out: s(""), size: 0, note: s(""), started: 0.0, finished: 0.0, sent: 0.0 }), stop: AtomicBool::new(false), proc: Mutex::new(None), named: Mutex::new(None), mono: AtomicBool::new(false), said: None, after: None }
    }
    pub fn stopped(&self) -> bool { self.stop.load(SeqCst) }
    /// What the job is doing right now, in a word or two.
    pub fn busy(&self, t: &str) { let lead = self.part.lock().unwrap().0.clone(); let t = if lead.is_empty() { t } else { &lead }; let mut n = self.now.lock().unwrap(); if n.step != t { n.step = s(t); drop(n); self.push() } }
    /// For a job made of several: what this piece is called, and which stretch of the progress is its own.
    pub fn part(&self, t: &str, lo: f64, hi: f64) { *self.part.lock().unwrap() = (s(t), lo, hi); self.busy(t); self.advance(0.0) }
    /// The name a piece settled on, leaving the job's own name alone.
    pub fn unname(&self) -> Option<(String, String)> { self.named.lock().unwrap().take() }
    /// Settle on a better name and type once they are known.
    pub fn name(&self, base: &str, ext: &str) { *self.named.lock().unwrap() = Some((s(base), s(ext))) }
    /// Add to what is already noted.
    pub fn also(&self, t: &str) { let mut n = self.now.lock().unwrap(); n.note = if n.note.is_empty() { s(t) } else { format!("{}. {t}", n.note) } }
    pub fn view(&self) -> Value {
        let n = self.now.lock().unwrap();
        json!({"id": self.id, "title": self.title, "kind": self.kind, "fmt": self.said.as_ref().unwrap_or(&self.fmt), "step": n.step, "state": match n.state { St::Waiting => "waiting", St::Running => "running", St::Done => "done", St::Failed => "failed", St::Cancelled => "cancelled" },
               "progress": (n.progress * 1e4).round() / 1e4, "error": n.error, "name": name_of(&n.out), "size": n.size, "note": n.note, "mono": self.mono.load(SeqCst), "preview": self.preview, "ref": *self.refer.lock().unwrap(),
               "took": if n.started > 0.0 { ((if n.finished > 0.0 { n.finished } else { now() } - n.started) * 10.0).round() / 10.0 } else { 0.0 }, "from": self.from})
    }
    fn push(&self) { hub().send(json!({"type": "job", "job": self.view()})) }
    pub fn advance(&self, p: f64) {
        let (lo, hi) = { let x = self.part.lock().unwrap(); (x.1, x.2) };
        { let mut n = self.now.lock().unwrap(); n.progress = lo + (hi - lo) * p.clamp(0.0, 1.0); let t = now(); if t - n.sent < 0.1 { return } n.sent = t }
        self.push()
    }
    pub fn note(&self, t: impl Into<String>) { self.now.lock().unwrap().note = t.into() }
    pub fn out(&self) -> Option<String> { let n = self.now.lock().unwrap(); (n.state == St::Done).then(|| n.out.clone()) }
    pub fn state(&self) -> St { self.now.lock().unwrap().state }
    /// Run one FFmpeg command, mapping its progress onto lo..hi.
    pub fn ff(&self, args: &[String], duration: f64, lo: f64, hi: f64) -> Res<String> {
        if self.stop.load(SeqCst) { return Err(Fail::Cancelled) }
        run_ff(args, duration, &|f| self.advance(lo + (hi - lo) * f), Some(self))
    }
    fn loudness(&self, cmd: &[String], dur: f64, hi: f64) -> Res<Option<f64>> {
        let v = media::parse_loudness(&self.ff(cmd, dur, 0.0, hi)?);
        if v.is_none() { self.note("Too quiet to measure, so the loudness was left alone") }
        Ok(v)
    }
}

/// Turn FFmpeg's last words into something readable.
fn explain(err: &str) -> String {
    let low = err.to_lowercase();
    for (k, m) in [("no space left", "The drive is full. Free some space or pick another output folder"), ("permission denied", "Windows blocked writing to this folder. Pick another output folder in Settings"),
                   ("no such file", "The original file has moved or been deleted"), ("cannot allocate memory", "Not enough memory. Try a shorter selection or a smaller size"), ("invalid data found", "Part of this file is damaged and can't be read")] {
        if low.contains(k) { return s(m) }
    }
    let last = err.lines().filter(|l| !l.trim().is_empty() && !l.starts_with(' ')).last().map(str::trim).unwrap_or("no reason given");
    format!("FFmpeg stopped: {}", cut(last, 220))
}
pub fn run_ff<S: AsRef<std::ffi::OsStr>>(args: &[S], duration: f64, on: &dyn Fn(f64), job: Option<&Job>) -> Res<String> {
    let mut c = command(ffmpeg()?);
    c.args(["-hide_banner", "-y", "-nostdin", "-nostats", "-progress", "pipe:1"]).args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut p = c.spawn()?;
    let (o, e) = (p.stdout.take().unwrap(), p.stderr.take().unwrap());
    let p = Arc::new(Mutex::new(p));
    if let Some(j) = job { *j.proc.lock().unwrap() = Some(p.clone()); if j.stop.load(SeqCst) { let _ = p.lock().unwrap().kill(); } }
    let tail = std::thread::spawn(move || {
        let mut t: VecDeque<String> = VecDeque::with_capacity(61);
        let mut r = BufReader::new(e);
        let mut b = vec![];
        while r.read_until(b'\n', &mut b).map_or(false, |n| n > 0) { if t.len() == 60 { t.pop_front(); } t.push_back(String::from_utf8_lossy(&b).trim_end().to_string()); b.clear() }
        t.into_iter().collect::<Vec<_>>().join("\n")
    });
    for l in BufReader::new(o).lines().map_while(Result::ok) {
        if let Some(us) = l.strip_prefix("out_time_us=").and_then(|x| x.trim().parse::<f64>().ok()) { if duration > 0.0 && us >= 0.0 { on((us / 1e6 / duration).min(0.999)) } }
    }
    let st = p.lock().unwrap().wait()?;
    let err = tail.join().unwrap_or_default();
    if let Some(j) = job { *j.proc.lock().unwrap() = None; if j.stop.load(SeqCst) { return Err(Fail::Cancelled) } }
    if !st.success() { return Err(Fail::Msg(explain(&err))) }
    Ok(err)
}

// ---------------------------------------------------------------- the queue
#[derive(Default)]
struct Inner { jobs: BTreeMap<u64, Arc<Job>>, running: usize, names: HashSet<String> }
pub struct Queue { q: Mutex<Inner>, wake: Condvar }
pub fn queue() -> &'static Queue {
    static Q: OnceLock<Queue> = OnceLock::new();
    static ON: OnceLock<()> = OnceLock::new();
    let q = Q.get_or_init(|| Queue { q: Default::default(), wake: Condvar::new() });
    ON.get_or_init(|| for _ in 0..8 { std::thread::spawn(move || q.work()); });
    q
}
impl Queue {
    pub fn add(&self, j: Job) -> Value { let j = Arc::new(j); self.q.lock().unwrap().jobs.insert(j.id, j.clone()); self.wake.notify_all(); j.push(); j.view() }
    pub fn get(&self, id: u64) -> Option<Arc<Job>> { self.q.lock().unwrap().jobs.get(&id).cloned() }
    pub fn wake(&self) { self.wake.notify_all() }
    pub fn views(&self) -> Vec<Value> { self.q.lock().unwrap().jobs.values().filter(|j| !j.preview).map(|j| j.view()).collect() }
    #[cfg(feature = "testing")]
    pub fn views_all(&self) -> Vec<Value> { self.q.lock().unwrap().jobs.values().map(|j| with(&j.view(), &[("out", json!(j.now.lock().unwrap().out))])).collect() }
    pub fn busy(&self) -> bool { self.q.lock().unwrap().jobs.values().any(|j| !j.preview && matches!(j.state(), St::Waiting | St::Running)) }
    fn work(&self) {
        loop {
            let mut g = self.q.lock().unwrap();
            let j = loop {
                let room = g.running < setting("parallel").as_u64().unwrap_or(2) as usize;
                if let Some(j) = g.jobs.values().find(|j| j.state() == St::Waiting && (j.preview || room)).cloned() { break j }
                g = self.wake.wait(g).unwrap();
            };
            { let mut n = j.now.lock().unwrap(); n.state = St::Running; n.started = now() }
            if !j.preview { g.running += 1 }
            drop(g);
            self.run(&j);
            if !j.preview { self.q.lock().unwrap().running -= 1 }
            self.wake.notify_all();
        }
    }
    /// Pick a free name; nothing is ever overwritten.
    fn target(&self, j: &Job) -> Res<PathBuf> { self.target_as(j, &j.base, media::file_ext(&j.fmt)) }
    fn target_as(&self, j: &Job, base: &str, ext: &str) -> Res<PathBuf> {
        let ext = format!(".{ext}");
        if j.preview { return Ok(tmpdir().join(format!("preview{}{ext}", j.id))) }
        let mut folder = out_dir();
        if setting("outMode") == "source" { if let Some(i) = j.src.as_ref().map(|f| f.get()).filter(|i| !i.uploaded) { folder = Path::new(&i.path).parent().unwrap_or(Path::new(".")).to_path_buf() } }
        if fs::create_dir_all(&folder).is_err() { say!("The output folder can't be used. Pick another one in Settings") }
        let safe = safe_name(&format!("{base}{}", j.suffix));
        let mut base = cut(safe.trim_matches(|c| c == ' ' || c == '.'), 180);
        if base.is_empty() { base = s("file") }
        let mut g = self.q.lock().unwrap();
        let (mut n, mut p) = (1, folder.join(format!("{base}{ext}")));
        let low = |p: &Path| p.to_string_lossy().to_lowercase();
        while p.exists() || g.names.contains(&low(&p)) { n += 1; p = folder.join(format!("{base} ({n}){ext}")) }
        g.names.insert(low(&p));
        Ok(p)
    }
    fn run(&self, j: &Job) {
        j.push();
        let mut held = None;
        let r = (|| -> Res<(String, u64)> {
            if j.stop.load(SeqCst) { return Err(Fail::Cancelled) }
            let fin = self.target(j)?;
            let part = fin.with_file_name(format!(".{}.part.{}", hex(4), fin.extension().unwrap_or_default().to_string_lossy()));
            held = Some((fin.clone(), part.clone()));
            let went = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| (j.work)(j, &part.to_string_lossy())));
            went.unwrap_or_else(|_| Err(Fail::Msg(s("Something unexpected in this file stopped the export"))))?;
            if j.stop.load(SeqCst) { return Err(Fail::Cancelled) }
            let size = fs::metadata(&part).map_or(0, |m| m.len());
            if size == 0 { say!("Nothing was written. The selection may be outside the file") }
            let fin = match j.named.lock().unwrap().clone() {
                Some((b, e)) => { self.q.lock().unwrap().names.remove(&fin.to_string_lossy().to_lowercase()); let f = self.target_as(j, if b.is_empty() { &j.base } else { &b }, &e)?; if let Some(h) = held.as_mut() { h.0 = f.clone() } f }
                None => fin,
            };
            fs::rename(&part, &fin)?;
            Ok((fin.to_string_lossy().into_owned(), size))
        })();
        if let Some((f, p)) = held { let _ = fs::remove_file(p); self.q.lock().unwrap().names.remove(&f.to_string_lossy().to_lowercase()); }
        {
            let mut n = j.now.lock().unwrap();
            match r { Ok((o, z)) => { n.state = St::Done; n.out = o; n.size = z; n.progress = 1.0 } Err(Fail::Cancelled) => n.state = St::Cancelled, Err(e) => { n.state = St::Failed; n.error = e.to_string() } }
            n.finished = now();
        }
        if let (Some(f), Some(p)) = (&j.after, j.out()) { f(&p) }
        j.push();
    }
    pub fn cancel(&self, id: Option<u64>) {
        let all: Vec<_> = self.q.lock().unwrap().jobs.values().filter(|j| id.map_or(true, |i| i == j.id)).cloned().collect();
        for j in all {
            let mut n = j.now.lock().unwrap();
            if !matches!(n.state, St::Waiting | St::Running) { continue }
            j.stop.store(true, SeqCst);
            let waiting = n.state == St::Waiting;
            if waiting { n.state = St::Cancelled }
            drop(n);
            if waiting { j.push() } else if let Some(p) = j.proc.lock().unwrap().as_ref() { let _ = p.lock().unwrap().kill(); }
        }
    }
    pub fn clear(&self) { self.q.lock().unwrap().jobs.retain(|_, j| j.preview || matches!(j.state(), St::Waiting | St::Running)) }
}

/// Try the graphics card first, then the processor if the driver refuses.
fn soft_fallback(j: &Job, build: &dyn Fn(bool) -> Res<Vec<String>>, dur: f64, lo: f64) -> Res<()> {
    match j.ff(&build(false)?, dur, lo, 1.0) {
        Err(Fail::Msg(_)) if hw_on() => { j.note("The graphics card refused this one, so the processor did it"); j.ff(&build(true)?, dur, lo, 1.0).map(|_| ()) }
        r => r.map(|_| ()),
    }
}

// ---------------------------------------------------------------- work
/// Turn 'match the original' into a bitrate.
fn matched(j: &Job, f: &File, i: &Info, fmt: &str, o: &Value) -> Res<Value> {
    if text(o, "abitrate") != "match" || quality::codec(fmt).is_none() { return Ok(o.clone()) }
    let Some(p) = quality::plan(i, &f.judged, fmt)? else { return Ok(with(o, &[("abitrate", json!(0)), ("copy_ok", json!(false))])) };
    let rate = plain(at(o, "rate"));
    let mut keep = p.copy && !on(o, "normalize") && !(!rate.is_empty() && rate.bytes().all(|c| c.is_ascii_digit())) && !["1", "2"].contains(&text(o, "channels"));
    if keep && on(o, "may_copy") { j.note("Same format, so the sound was copied untouched") } else {
        j.note(format!("Matched at {} kbps{}", p.kbps, if p.fooled { format!(", because the sound stops at {:.1} kHz", p.cutoff.unwrap_or(0.0) / 1000.0) } else { s("") }));
        keep = false;
    }
    Ok(with(o, &[("abitrate", json!(p.kbps)), ("copy_ok", json!(keep))]))
}
fn typed(p: &Value) -> Option<&Value> { Some(at(p, "tags")).filter(|v| v.is_object()) }
fn cover(p: &Value) -> Option<&str> { Some(text(p, "cover")).filter(|c| !c.is_empty()) }

pub fn convert(f: &File, fmt: &str, o: &Value) -> Job {
    let (src, fm, o) = (f.clone(), s(fmt), o.clone());
    Job::new(f, f.get().kind, fmt, "", false, move |j, out| {
        let i = src.get();
        let o = matched(j, &src, &i, &fm, &with(&o, &[("may_copy", json!(true))]))?;
        if i.kind == "image" { return images::convert(&i.path, &fm, out, &o) }
        let video = media::VIDEO_OUT.contains(&fm.as_str());
        let (mut lo, mut measured) = (0.0, None);
        if on(&o, "normalize") && i.sound() && fm != "gif" && !(on(&o, "mute") && video) { lo = 0.3; measured = j.loudness(&media::measure_cmd(&i, None)?, i.duration, lo)? }
        let cmds = media::convert_cmds(&i, &fm, &o, out, measured, false)?;
        if cmds.len() == 1 && video { soft_fallback(j, &|soft| Ok(media::convert_cmds(&i, &fm, &o, out, measured, soft)?.remove(0)), i.duration, lo)? } else {
            let step = (1.0 - lo) / cmds.len() as f64;
            for (k, c) in cmds.iter().enumerate() { j.ff(c, i.duration, lo + k as f64 * step, lo + (k + 1) as f64 * step)?; }
        }
        if media::AUDIO_OUT.contains(&fm.as_str()) { tags::carry(&i.path, out, None, None, on(&o, "strip"), on(&o, "normalize"))? }
        Ok(())
    })
}
const ONLY_TRIM: &str = "Keeping the original quality only works when you trim and change nothing else";

pub fn export_audio(f: &File, p: &Value) -> Res<Job> {
    let i = f.get();
    let mut fmt = if at(p, "format").is_null() { s("mp3") } else { s(text(p, "format")) };
    let mut p = p.clone();
    if on(&p, "lossless") {
        fmt = match i.ext.as_str() { "oga" => s("ogg"), "aif" => s("aiff"), e => s(e) };
        let exact = if i.acodec.as_deref() == Some("alac") { s("alac") } else { fmt.clone() };
        // writing these again loses nothing and cuts to the exact sample
        if media::LOSSLESS.contains(&exact.as_str()) { fmt = exact; p = with(&p, &[("lossless", json!(false)), ("depth", json!("auto")), ("rate", json!("")), ("channels", json!(""))]) }
    }
    if !media::AUDIO_OUT.contains(&fmt.as_str()) && !on(&p, "lossless") { say!("Unknown audio format") }
    let (src, fm, suffix) = (f.clone(), fmt.clone(), if at(&p, "suffix").is_null() { s(" (edit)") } else { s(text(&p, "suffix")) });
    let preview = on(&p, "preview");
    Ok(Job::new(f, "audio", &fmt, &suffix, preview, move |j, out| {
        let i = src.get();
        let p = matched(j, &src, &i, &fm, &p)?;
        if on(&p, "lossless") {
            if !media::clean_edit(&p) { say!("{ONLY_TRIM}") }
            j.ff(&media::lossless_cmd(&i, &p, out)?, i.duration, 0.0, 1.0)?;
            return tags::carry(&i.path, out, typed(&p), cover(&p), false, true);
        }
        let (mut measured, mut lo) = (None, 0.0);
        if on(&p, "normalize") { lo = 0.4; measured = j.loudness(&media::measure_cmd(&i, Some(&p))?, i.duration, lo)? }
        let (cmd, dur) = media::audio_cmd(&i, &p, &fm, out, measured)?;
        j.ff(&cmd, dur, lo, 1.0)?;
        tags::carry(&i.path, out, typed(&p), cover(&p), false, true)
    }))
}
pub fn export_video(f: &File, p: &Value) -> Res<Job> {
    let i = f.get();
    let loss = on(p, "lossless");
    let fmt = if loss { i.ext.clone() } else if at(p, "format").is_null() { s("mp4") } else { s(text(p, "format")) };
    if media::AUDIO_OUT.contains(&fmt.as_str()) {
        if !i.sound() { say!("This video has no sound to save") }
        return export_audio(f, &with(p, &[("lossless", json!(false))]));
    }
    if !loss && !media::VIDEO_OUT.contains(&fmt.as_str()) { say!("Unknown video format") }
    let (src, fm, p, preview) = (f.clone(), fmt.clone(), p.clone(), on(p, "preview"));
    Ok(Job::new(f, "video", &fmt, " (edit)", preview, move |j, out| {
        let i = src.get();
        if loss {
            if !media::clean_edit(&p) { say!("{ONLY_TRIM}") }
            return j.ff(&media::lossless_cmd(&i, &p, out)?, i.duration, 0.0, 1.0).map(|_| ());
        }
        let (mut measured, mut lo) = (None, 0.0);
        if on(&p, "normalize") && i.sound() && !on(&p, "mute") { lo = 0.25; measured = j.loudness(&media::measure_cmd(&i, Some(&p))?, i.duration, lo)? }
        let dur = media::Edit::new(&i, &p, None)?.dur;
        soft_fallback(j, &|soft| Ok(media::video_cmd(&i, &p, &fm, out, measured, soft)?.0), dur, lo)
    }))
}
/// A song with a picture or a video behind it.
pub struct SongVideo { song: File, pic: Info, p: Value, fmt: String }
impl SongVideo {
    pub fn new(song: File, pic: Info, p: Value) -> Res<Self> {
        let (fmt, i) = (s(text(&p, "format")), song.get());
        if !media::VIDEO_OUT.contains(&fmt.as_str()) || fmt == "gif" { say!("Unknown video format") }
        if !i.sound() { say!("{} has no sound", i.name) }
        if pic.kind == "audio" { say!("Choose a picture or a video to go with the song") }
        if pic.kind == "image" && !on(&p, "still") { say!("The picture didn't arrive. Try again") }      // stills come drawn exactly as the preview shows them
        Ok(SongVideo { song, pic, p, fmt })
    }
    fn make(&self, j: &Job, out: &str) -> Res<()> {
        let i = self.song.get();
        let (_, dur, copied) = media::song_video_cmd(&i, &self.pic, &self.p, &self.fmt, out, false)?;
        if copied { j.note("The sound was copied untouched") }
        soft_fallback(j, &|soft| Ok(media::song_video_cmd(&i, &self.pic, &self.p, &self.fmt, out, soft)?.0), dur, 0.0)
    }
}
pub fn song_video(v: SongVideo) -> Res<Job> { Ok(Job::new(&v.song.clone(), "video", &v.fmt.clone(), "", false, move |j, out| v.make(j, out))) }
/// Many of them, one after another, in one zip. A song that fails is left out and named.
pub fn song_videos(list: Vec<SongVideo>, name: &str) -> Res<Job> {
    if list.is_empty() { say!("There are no songs to save") }
    let first = list[0].song.clone();
    let mut j = Job::fresh(s(name), "zip", "zip", move |j, out| {
        let (mut z, all, mut used, mut missed, mut why) = (grab::Zip::new(out)?, list.len(), HashSet::new(), vec![], s(""));
        for (k, v) in list.iter().enumerate() {
            j.part(&format!("Video {} of {all}", k + 1), k as f64 / all as f64, (k + 1) as f64 / all as f64);
            let (title, tmp) = (v.song.get().name, tmp("songvideo", &format!(".{}", v.fmt)));
            let r = v.make(j, &tmp.to_string_lossy()).and_then(|_| {
                let base = cut(&safe_name(&stem_of(&title)), 150);
                let (mut n, mut name) = (1, format!("{base}.{}", v.fmt));
                while !used.insert(name.to_lowercase()) { n += 1; name = format!("{base} ({n}).{}", v.fmt) }
                z.add(&name, &tmp)
            });
            let _ = fs::remove_file(&tmp);
            j.note("");
            if j.stopped() { return Err(Fail::Cancelled) }
            match r { Ok(()) => {} Err(Fail::Cancelled) => return Err(Fail::Cancelled), Err(e) => { why = e.to_string(); missed.push(title) } }
        }
        if z.n == 0 { return Err(Fail::Msg(why)) }
        if !missed.is_empty() { j.note(format!("{} of {all} videos. Missing {}: {why}", z.n, if missed.len() > 3 { format!("{} and {} more", missed[..2].join(", "), missed.len() - 2) } else { missed.join(", ") })) }
        z.end()
    });
    j.src = Some(first);                                       // so that "next to the original" has a place to mean
    Ok(j)
}
pub fn export_gif(f: &File, p: &Value) -> Res<Job> {
    let fmt = if at(p, "format").is_null() { s("gif") } else { s(text(p, "format")) };
    if !["gif", "webp", "apng", "mp4"].contains(&fmt.as_str()) { say!("Unknown format") }
    let preview = on(p, "preview");
    let (src, fm, p) = (f.clone(), fmt.clone(), p.clone());
    Ok(Job::new(f, "gif", &fmt, if preview || fmt == "gif" { "" } else { " (gif)" }, preview, move |j, out| {
        let i = src.get();
        let limit = num(&p, "maxMB", 0.0).max(0.0) * 1048576.0;
        let (mut scale, tries) = (1.0, if limit > 0.0 { 6 } else { 1 });
        for t in 0..tries {
            let (cmd, dur) = media::gif_cmd(&i, &p, &fm, out, scale)?;
            let lo = if t == 0 { 0.0 } else { 0.5 + 0.08 * t as f64 };
            j.ff(&cmd, dur, lo, if tries == 1 { 1.0 } else if t == 0 { 0.5 } else { lo + 0.08 })?;
            let size = fs::metadata(out)?.len() as f64;
            if limit == 0.0 || size <= limit {
                if scale < 1.0 { j.note(format!("Made {} px wide to fit the size limit", round(media::Edit::new(&i, &p, None)?.out_size(false).0 as f64 * scale))) }
                return Ok(());
            }
            scale *= ((limit / size).sqrt() * 0.95).clamp(0.3, 0.93);
        }
        j.note(format!("Couldn't get under {} MB. Shorten it, or lower the frames per second", g(num(&p, "maxMB", 0.0))));
        Ok(())
    }))
}
pub fn export_image(f: &File, p: &Value) -> Res<Job> {
    let fmt = if at(p, "format").is_null() { s("png") } else { s(text(p, "format")) };
    if !images::OUTPUTS.contains(&fmt.as_str()) { say!("Unknown picture format") }
    let (src, fm, p) = (f.clone(), fmt.clone(), p.clone());
    Ok(Job::new(f, "image", &fmt, " (edit)", false, move |_, out| images::edit(&src.get().path, &fm, out, &p)))
}
pub fn export_frame(f: &File, p: &Value) -> Res<Job> {
    let (t, src, p) = (num(p, "at", 0.0), f.clone(), p.clone());
    Ok(Job::new(f, "image", "png", &format!(" at {}m{:05.2}s", (t / 60.0) as i64, t.rem_euclid(60.0)), false, move |j, out| {
        let i = src.get();
        // the frame on screen is the last one that started before "at"
        let t = (num(&p, "at", 0.0).min(i.duration - 0.02) - 1.0 / i.fps + 0.001).max(0.0);
        let q = with(&p, &[("start", json!(t)), ("end", json!(i.duration)), ("mode", json!("keep")), ("speed", json!(1)), ("reverse", json!(false)), ("captions", Value::Null), ("fadeIn", json!(0)), ("fadeOut", json!(0))]);
        let mut e = media::Edit::new(&i, &q, None)?;
        e.video("[vout]", None, false, false, false)?;
        let mut a = e.args();
        a.extend(["-map", "[vout]", "-frames:v", "1", "-update", "1", out].map(s));
        j.ff(&a, 0.0, 0.0, 1.0).map(|_| ())
    }))
}
pub fn clean_copy(f: &File) -> Job { let (src, i) = (f.clone(), f.get()); Job::new(f, i.kind, &i.ext, " (clean)", false, move |j, out| details::clean(&src.get(), j, out)) }
pub fn join(files: Vec<File>, p: &Value) -> Res<Job> {
    let fmt = if at(p, "format").is_null() { s("mp3") } else { s(text(p, "format")) };
    if files.len() < 2 { say!("Add at least two files to join") }
    let n = files.len();
    let base = match text(p, "name").trim() { "" => format!("{} (joined)", stem_of(&files[0].get().name)), t => s(t) };
    let (first, fm, p) = (files[0].clone(), fmt.clone(), p.clone());
    let mut j = Job::new(&first, if media::VIDEO_OUT.contains(&fmt.as_str()) { "video" } else { "audio" }, &fmt, "", false, move |j, out| {
        let infos: Vec<Info> = files.iter().map(|f| f.get()).collect();
        let (cmd, dur) = media::join_cmd(&infos, &p, &fm, out)?;
        j.ff(&cmd, dur, 0.0, 1.0).map(|_| ())
    });
    j.title = format!("{n} files joined");
    j.base = base;
    Ok(j)
}
