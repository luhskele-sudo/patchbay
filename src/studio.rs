//! What the Studio on the Audio page needs: sound ready to mix, saved projects, and turning a finished mix into a file.
use crate::{env::*, jobs, media, say, server, util::*};
use serde_json::{json, Value};
use std::{collections::HashMap, fs, io::{Read, Seek, SeekFrom, Write}, path::{Path, PathBuf}, process::Stdio, sync::{Arc, Mutex, OnceLock}};

/// One stretch of sound at the project's own rate: stereo, 32-bit float, with speed, pitch and direction already in it.
pub struct Stem { path: PathBuf, frames: u64, peaks: Vec<u8> }
pub const PPS: u64 = 200;                                     // points in the waveform for each second
type Slot = Arc<Mutex<Option<Arc<Stem>>>>;
fn stems() -> &'static Mutex<HashMap<String, Slot>> { static M: OnceLock<Mutex<HashMap<String, Slot>>> = OnceLock::new(); M.get_or_init(Default::default) }
pub fn stem(key: &str) -> Res<Arc<Stem>> {
    let slot = stems().lock().unwrap().get(key).cloned();
    let got = slot.and_then(|s| s.lock().unwrap().clone());
    got.ok_or(Fail::Msg(s("That sound is no longer open")))
}
impl Stem {
    pub fn peaks(&self) -> &[u8] { &self.peaks }
    /// `n` frames from frame `a` on, or fewer at the end.
    pub fn read(&self, a: u64, n: u64) -> Res<Vec<u8>> {
        let a = a.min(self.frames);
        let mut b = vec![0; (n.min(self.frames - a).min(4_000_000) * 8) as usize];
        let mut f = fs::File::open(&self.path)?;
        f.seek(SeekFrom::Start(a * 8))?;
        f.read_exact(&mut b)?;
        Ok(b)
    }
}

fn make(b: &Value) -> Res<Value> {
    let f = server::get(text(b, "id"))?;
    let i = f.get();
    if !i.sound() { say!("{} has no sound", i.name) }
    let rate = if num(b, "rate", 48000.0) as u32 == 44100 { 44100 } else { 48000 };
    let (speed, pitch, tape, back) = (num_in(b, "speed", 1.0, 0.25, 4.0), num_in(b, "pitch", 0.0, -24.0, 24.0), on(b, "tape"), on(b, "reverse"));
    let id = format!("{}|{rate}|{speed:.5}|{pitch:.3}|{}|{back}", text(b, "id"), tape && speed != 1.0);
    let slot = stems().lock().unwrap().entry(name_key(&id)).or_default().clone();
    let mut slot = slot.lock().unwrap();                      // a second request for the same sound waits for the first
    let got = match slot.as_ref() { Some(x) => x.clone(), None => {
        let path = tmpdir().join(format!("stem-{}.f32", name_key(&id)));
        let r = decode(&i.path, i.rate.max(1), rate, speed, pitch, tape, back, &path);
        if r.is_err() { let _ = fs::remove_file(&path); }
        let x = Arc::new(r?);
        *slot = Some(x.clone());
        x
    } };
    Ok(json!({"key": name_key(&id), "frames": got.frames, "rate": rate, "pps": PPS}))
}
/// Letters and digits only, since it becomes part of an address.
fn name_key(id: &str) -> String { let mut h = [0xcbf29ce484222325u64, 0x9ae16a3b2f90404f]; for (k, x) in h.iter_mut().enumerate() { for c in id.bytes() { *x = (*x ^ (c as u64 + k as u64)).wrapping_mul(0x100000001b3) } } format!("{:016x}{:016x}", h[0], h[1]) }

fn decode(src: &str, from: i64, rate: u32, speed: f64, pitch: f64, tape: bool, back: bool, out: &Path) -> Res<Stem> {
    let mut f = vec![s("aformat=channel_layouts=stereo")];
    let mut tempo = speed;
    if tape { if speed != 1.0 { f.push(format!("asetrate={}", round(from as f64 * speed))) } tempo = 1.0 }
    f.push(format!("aresample={rate}"));
    f.extend(media::stretch(tempo, 2f64.powf(pitch / 12.0), rate as i64));
    if back { f.push(s("areverse")) }
    let mut p = ff_cmd(&["-v", "error", "-i", src, "-map", "0:a:0", "-vn", "-af", &f.join(","), "-ac", "2", "-ar", &rate.to_string(), "-f", "f32le", "-"])?.stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
    let mut o = p.stdout.take().unwrap();
    let mut w = std::io::BufWriter::with_capacity(1 << 20, fs::File::create(out)?);
    let step = (rate as u64 / PPS) as usize * 8;
    let (mut buf, mut have, mut frames, mut peaks) = (vec![0u8; step * 256], 0usize, 0u64, vec![]);
    let mut point = |c: &[u8]| {
        let (mut lo, mut hi) = (1f32, -1f32);
        for x in c.chunks_exact(8) { let v = (f32::from_le_bytes([x[0], x[1], x[2], x[3]]) + f32::from_le_bytes([x[4], x[5], x[6], x[7]])) / 2.0; lo = lo.min(v); hi = hi.max(v) }
        peaks.push((lo.clamp(-1.0, 1.0) * 127.0 + 128.0) as u8); peaks.push((hi.clamp(-1.0, 1.0) * 127.0 + 128.0) as u8);
    };
    loop {
        let n = o.read(&mut buf[have..])?;
        have += n;
        let whole = if n == 0 { have / 8 * 8 } else { have / step * step };
        for c in buf[..whole].chunks(step) { point(c) }
        w.write_all(&buf[..whole])?;
        frames += whole as u64 / 8;
        buf.copy_within(whole..have, 0);
        have -= whole;
        if n == 0 { break }
    }
    w.flush()?;
    if !p.wait()?.success() && frames == 0 { say!("The sound in this file couldn't be read") }
    if frames == 0 { say!("There's no sound in this file") }
    Ok(Stem { path: out.to_path_buf(), frames, peaks })
}

// ---------------------------------------------------------------- the finished mix
const HEAD: u64 = 58;
fn mix_path(key: &str) -> Res<PathBuf> { if key.len() != 24 || !key.bytes().all(|c| c.is_ascii_hexdigit()) { say!("That mix is no longer open") } Ok(tmpdir().join(format!("mix{key}"))) }
/// Sound arrives in order, a few seconds at a time.
pub fn put(key: &str, mut from: impl Read) -> Res<Value> {
    let mut f = fs::OpenOptions::new().append(true).open(mix_path(key)?.join("mix.wav"))?;
    let n = std::io::copy(&mut from, &mut f)?;
    Ok(json!({"n": n}))
}
fn begin() -> Res<Value> { let key = hex(12); let d = mix_path(&key)?; fs::create_dir_all(&d)?; fs::write(d.join("mix.wav"), vec![0u8; HEAD as usize])?; Ok(json!({"key": key})) }
fn finish(b: &Value) -> Res<Value> {
    let (dir, rate) = (mix_path(text(b, "key"))?, num(b, "rate", 48000.0) as u32);
    let p = dir.join("mix.wav");
    let mut f = fs::OpenOptions::new().read(true).write(true).open(&p)?;
    let mut n = (f.metadata()?.len() - HEAD) / 8;
    // an echo gets room to ring out, and the silence after it goes
    let floor = (n as f64 - num(b, "tail", 0.0) * rate as f64).max(0.0) as u64;
    let mut buf = vec![0u8; 8 * 4096];
    while n > floor {
        let k = (n - floor).min(4096);
        f.seek(SeekFrom::Start(HEAD + (n - k) * 8))?;
        f.read_exact(&mut buf[..(k * 8) as usize])?;
        let loud = buf[..(k * 8) as usize].chunks_exact(4).rposition(|x| f32::from_le_bytes([x[0], x[1], x[2], x[3]]).abs() > 1e-4);
        match loud { Some(i) => { n = n - k + i as u64 / 2 + 1; break } None => n -= k }
    }
    if n == 0 { let _ = fs::remove_dir_all(&dir); say!("There's nothing to save yet") }
    let bytes = n * 8;
    if bytes + HEAD > u32::MAX as u64 { let _ = fs::remove_dir_all(&dir); say!("This mix is too long to save in one file") }
    f.set_len(HEAD + bytes)?;
    let mut h = vec![];
    h.extend(b"RIFF"); h.extend(((HEAD - 8 + bytes) as u32).to_le_bytes()); h.extend(b"WAVEfmt "); h.extend(18u32.to_le_bytes()); h.extend(3u16.to_le_bytes()); h.extend(2u16.to_le_bytes());
    h.extend(rate.to_le_bytes()); h.extend((rate * 8).to_le_bytes()); h.extend(8u16.to_le_bytes()); h.extend(32u16.to_le_bytes()); h.extend(0u16.to_le_bytes());
    h.extend(b"fact"); h.extend(4u32.to_le_bytes()); h.extend((n as u32).to_le_bytes()); h.extend(b"data"); h.extend((bytes as u32).to_le_bytes());
    f.seek(SeekFrom::Start(0))?;
    f.write_all(&h)?;
    drop(f);
    let name = safe_name(text(b, "name").trim());
    let name = if name.is_empty() { s("Mix") } else { cut(&name, 120) };
    let mut i = media::probe(&p.to_string_lossy())?;
    i.uploaded = true; i.name = format!("{name}.wav");
    let mut q = with(at(b, "params"), &[("suffix", json!(""))]);
    if on(&q, "cover") { q["cover"] = json!(server::get(text(&q, "cover"))?.get().path) }
    let mut j = jobs::export_audio(&jobs::Entry::new(i), &q)?;
    j.after = Some(Box::new(move |_| { let _ = fs::remove_dir_all(&dir); }));
    Ok(json!({"job": jobs::queue().add(j)}))
}

// ---------------------------------------------------------------- projects
fn home() -> PathBuf { data().join("studio") }
fn file_of(name: &str) -> Res<PathBuf> { let n = cut(safe_name(name.trim()).trim_matches(['.', ' ']), 80); if n.is_empty() { say!("Give the project a name first") } Ok(home().join(format!("{n}.json"))) }
/// Files go into a project by their place on the disk. Ones that were pasted in have no place of their own, so they get one.
fn save(b: &Value) -> Res<Value> {
    let f = if on(b, "last") { home().join("last").join("open.json") } else { file_of(text(b, "name"))? };
    fs::create_dir_all(f.parent().unwrap())?;
    let mut files = serde_json::Map::new();
    for id in at(b, "files").as_array().map_or(&[][..], |a| a).iter().filter_map(|x| x.as_str()) {
        let Ok(e) = server::raw(id) else { continue };
        let i = e.get();
        let mut path = i.path.clone();
        if i.uploaded {
            let to = home().join("files").join(id).join(&i.name);
            if !to.exists() { fs::create_dir_all(to.parent().unwrap())?; let part = to.with_extension("part"); fs::copy(&i.path, &part)?; fs::rename(&part, &to)?; }
            path = to.to_string_lossy().into_owned();
        }
        files.insert(s(id), json!(path));
    }
    let t = f.with_extension(format!("{}.new", hex(3)));
    fs::write(&t, json!({"v": 1, "at": now() as u64, "name": text(b, "name"), "files": files, "project": at(b, "project")}).to_string())?;
    if let Err(e) = fs::rename(&t, &f) { let _ = fs::remove_file(&t); return Err(e.into()) }
    Ok(json!({}))
}
fn open(b: &Value) -> Res<Value> {
    let f = if on(b, "last") { home().join("last").join("open.json") } else { file_of(text(b, "name"))? };
    let Ok(t) = fs::read(&f) else { if on(b, "last") { return Ok(json!({})) } say!("That project is gone") };
    let v: Value = serde_json::from_slice(&t).map_err(|_| Fail::Msg(s("That project is damaged and can't be opened")))?;
    let (mut files, mut lost) = (serde_json::Map::new(), vec![]);
    for (id, p) in at(&v, "files").as_object().into_iter().flatten() {
        let p = p.as_str().unwrap_or("");
        match server::register(p, false) { Ok(x) => { files.insert(id.clone(), x); } Err(_) => lost.push(name_of(p)) }
    }
    Ok(json!({"name": text(&v, "name"), "project": at(&v, "project"), "files": files, "lost": lost}))
}
fn list() -> Value {
    let mut l: Vec<(f64, Value)> = fs::read_dir(home()).into_iter().flatten().flatten().filter(|e| ext_of(&e.file_name().to_string_lossy()) == "json").filter_map(|e| {
        let v: Value = serde_json::from_slice(&fs::read(e.path()).ok()?).ok()?;
        Some((num(&v, "at", 0.0), json!({"name": stem_of(&e.path().to_string_lossy()), "at": at(&v, "at"), "tracks": at(at(&v, "project"), "tracks").as_array().map_or(0, |a| a.len())})))
    }).collect();
    l.sort_by(|a, b| b.0.total_cmp(&a.0));
    json!({"projects": l.into_iter().map(|x| x.1).collect::<Vec<_>>()})
}

pub fn handle(name: &str, b: &Value) -> Res<Value> {
    match name {
        "mixstem" => make(b),
        "mixbegin" => begin(),
        "mixend" => finish(b),
        "mixdrop" => { let _ = fs::remove_dir_all(mix_path(text(b, "key"))?); Ok(json!({})) }
        "mixsave" => save(b),
        "mixopen" => open(b),
        "mixlist" => Ok(list()),
        "mixdelete" => { fs::remove_file(file_of(text(b, "name"))?)?; Ok(list()) }
        _ => say!("Unknown request"),
    }
}
