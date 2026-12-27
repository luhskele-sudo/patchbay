//! Everything that knows about FFmpeg: probing files and building commands.
use crate::{env::*, say, util::*};
use regex::Regex;
use serde_json::{json, Value};
use std::{fs, io::Read, path::{Path, PathBuf}, process::Stdio, sync::OnceLock};

pub const AUDIO_EXT: &[&str] = &["mp3", "flac", "wav", "m4a", "opus", "ogg", "oga", "aac", "aiff", "aif", "wma", "alac", "ac3", "m4b", "mka", "amr", "ape", "wv", "caf", "mp2", "au", "dts", "weba"];
pub const VIDEO_EXT: &[&str] = &["mp4", "mov", "mkv", "webm", "avi", "wmv", "m4v", "flv", "mpg", "mpeg", "ts", "mts", "m2ts", "3gp", "ogv", "vob", "asf", "f4v", "mxf"];
pub const IMAGE_EXT: &[&str] = &["png", "jpg", "jpeg", "jfif", "webp", "avif", "heic", "heif", "tif", "tiff", "bmp", "ico", "gif", "tga", "ppm", "pgm", "jp2", "psd", "dds", "qoi", "apng"];
pub const AUDIO_OUT: &[&str] = &["mp3", "m4a", "flac", "wav", "opus", "ogg", "aac", "aiff", "alac", "wma"];
pub const VIDEO_OUT: &[&str] = &["mp4", "mov", "mkv", "webm", "avi", "wmv", "gif"];
pub const LOSSLESS: &[&str] = &["flac", "wav", "aiff", "alac"];
const EQ_BANDS: [i64; 10] = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const REVERB_GAIN: f64 = 0.9;

macro_rules! re { ($e:expr) => {{ static R: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new(); R.get_or_init(|| regex::Regex::new($e).unwrap()) }} }
pub(crate) use re;

/// What is known about one file.
#[derive(Clone, Debug, Default)]
pub struct Info {
    pub path: String, pub name: String, pub ext: String, pub size: u64, pub kind: &'static str, pub duration: f64, pub bitrate: i64, pub audio_tracks: usize,
    pub cover: Option<usize>, pub vcodec: Option<String>, pub w: i64, pub h: i64, pub sar: bool, pub fps: f64, pub pix: String, pub matrix: String, pub hdr: bool,
    pub acodec: Option<String>, pub rate: i64, pub channels: i64, pub abitrate: i64, pub deep: bool, pub animated: bool, pub frames: Option<u32>, pub uploaded: bool,
}
impl Info {
    pub fn sound(&self) -> bool { self.acodec.is_some() }
    fn vc(&self) -> &str { self.vcodec.as_deref().unwrap_or("") }
    fn ac(&self) -> &str { self.acodec.as_deref().unwrap_or("") }
}

// ---------------------------------------------------------------- probing
fn secs(c: &regex::Captures) -> f64 { c[1].parse::<f64>().unwrap_or(0.0) * 3600.0 + c[2].parse::<f64>().unwrap_or(0.0) * 60.0 + c[3].parse::<f64>().unwrap_or(0.0) }

pub fn probe(path: &str) -> Res<Info> {
    let ext = ext_of(path);
    let mut i = Info { path: s(path), name: name_of(path), ext: ext.clone(), size: fs::metadata(path)?.len(), rate: 44100, channels: 2, ..Default::default() };
    if i.size == 0 { say!("This file is empty") }
    if IMAGE_EXT.contains(&ext.as_str()) {
        match crate::images::probe(path) {
            Err(_) if !["gif", "webp", "apng", "png"].contains(&ext.as_str()) => say!("This image is damaged or in a format Patchbay can't read"),
            Err(_) => {}
            Ok(p) => {
                (i.w, i.h, i.frames) = (p.w as i64, p.h as i64, Some(p.frames));
                if !(p.frames > 1 && (ext == "gif" || ext == "apng")) { i.kind = "image"; i.vcodec = Some(p.format.to_lowercase()); return Ok(i) }
            }
        }
    }
    let (_, _, err) = ff_text(&["-i", path], 60)?;
    let Some(at) = (if err.starts_with("Input #0") { Some(0) } else { err.find("\nInput #0") }) else { say!("Patchbay can't read this file. It may be damaged or not a media file") };
    let body = &err[at..];
    if let Some(m) = re!(r"Duration: (\d+):(\d+):([\d.]+)").captures(body) { i.duration = secs(&m) }
    i.bitrate = re!(r"bitrate: (\d+) kb/s").captures(body).map_or(0, |m| m[1].parse().unwrap_or(0));
    for b in re!(r"\n\s+Stream #0:").split(body).skip(1) {
        let line = b.split('\n').next().unwrap_or("");
        let Some(m) = re!(r"^(\d+)(?:\[[^\]]*\])?(?:\([^)]*\))?: (Video|Audio|Subtitle): (\w+)").captures(line) else { continue };
        let (idx, codec) = (m[1].parse::<usize>().unwrap_or(0), m[3].to_string());
        if &m[2] == "Video" {
            if line.contains("(attached pic)") || (AUDIO_EXT.contains(&ext.as_str()) && ["mjpeg", "png", "bmp", "webp"].contains(&codec.as_str())) { i.cover = Some(idx); continue }
            if i.vcodec.is_some() { continue }
            let Some(d) = re!(r", (\d{2,5})x(\d{2,5})").captures(line) else { continue };
            let (mut w, mut h) = (d[1].parse::<i64>().unwrap(), d[2].parse::<i64>().unwrap());
            if let Some(a) = re!(r"SAR (\d+):(\d+)").captures(line) {
                let (x, y) = (a[1].parse::<f64>().unwrap(), a[2].parse::<f64>().unwrap());
                if x > 0.0 && y > 0.0 && x != y { w = round(w as f64 * x / y) as i64; i.sar = true }
            }
            if let Some(r) = re!(r"rotation of (-?[\d.]+) degrees").captures(b) { if round(r[1].parse::<f64>().unwrap_or(0.0).abs()) as i64 % 180 == 90 { std::mem::swap(&mut w, &mut h) } }
            let f = re!(r"([\d.]+)(k?) fps").captures(line).or_else(|| re!(r"([\d.]+)(k?) tbr").captures(line)).map_or(30.0, |f| f[1].parse::<f64>().unwrap_or(30.0) * if f[2].is_empty() { 1.0 } else { 1000.0 });
            i.pix = Regex::new(&format!(r"Video: {codec}[^,]*(?:\([^)]*\))*, (\w+)")).unwrap().captures(line).map_or(String::new(), |p| s(&p[1]));
            i.matrix = re!(r"\((?:tv|pc)?,? ?(bt709|smpte170m|bt470bg|bt2020nc)[,/)]").captures(line).map_or(String::new(), |p| s(&p[1]));
            i.hdr = line.contains("smpte2084") || line.contains("arib-std-b67");
            (i.w, i.h, i.fps, i.vcodec) = (w, h, if f > 0.0 { f.min(240.0) } else { 30.0 }, Some(codec));
        } else if &m[2] == "Audio" {
            i.audio_tracks += 1;
            if i.acodec.is_some() { continue }
            i.rate = re!(r"(\d+) Hz").captures(line).map_or(44100, |m| m[1].parse().unwrap_or(44100));
            let ch = re!(r"Hz, ([^,]+)").captures(line).map_or(s("stereo"), |m| s(m[1].trim()));
            i.channels = match ch.as_str() { "mono" => 1, "stereo" => 2, c => re!(r"^(\d+)(?:\.(\d))?").captures(c).map_or(2, |m| m[1].parse::<i64>().unwrap_or(2) + m.get(2).map_or(0, |x| x.as_str().parse().unwrap_or(0))) };
            i.abitrate = re!(r"(\d+) kb/s").captures(line).map_or(0, |m| m[1].parse().unwrap_or(0));
            i.deep = re!(r"s24|s32|24 bit|pcm_f|fltp?, .*(?:pcm_f)").is_match(line) && !["mp3", "aac", "opus", "vorbis"].contains(&codec.as_str());
            i.acodec = Some(codec);
        }
    }
    i.kind = if i.vcodec.is_some() { "video" } else if i.sound() { "audio" } else { say!("This file has no audio, video or picture in it") };
    if i.duration == 0.0 {
        let (_, _, err) = ff_text(&["-i", path, "-map", if i.kind == "audio" { "0:a:0" } else { "0:v:0" }, "-f", "null", "-"], 600)?;
        if let Some(m) = re!(r"time=(\d+):(\d+):([\d.]+)").captures_iter(&err).last() { i.duration = secs(&m) }
    }
    if i.duration == 0.0 { say!("Patchbay couldn't work out how long this file is") }
    i.animated = ext == "gif" || ext == "apng";
    Ok(i)
}

/// The basic tags of files the tag reader doesn't cover.
pub fn read_tags(path: &str) -> Value {
    let out = ff_text(&["-v", "error", "-i", path, "-f", "ffmetadata", "-"], 60).map(|r| r.1).unwrap_or_default().replace("\\\n", " ");
    let mut t: std::collections::HashMap<String, String> = Default::default();
    for line in out.lines().skip(1) {
        if line.starts_with('[') { if line.starts_with("[STREAM]") { continue } break }
        if line.starts_with(';') { continue }
        let (mut k, mut v, mut esc, mut eq) = (String::new(), String::new(), false, false);
        for c in line.chars() {
            if !esc && c == '\\' { esc = true; continue }
            if !esc && !eq && c == '=' { eq = true; continue }
            esc = false;
            if eq { v.push(c) } else { k.push(c) }
        }
        if eq { t.entry(k.to_lowercase()).or_insert(v); }
    }
    Value::Object(["title", "artist", "album", "date", "genre", "track"].iter().map(|k| (s(k), json!(t.get(*k).cloned().unwrap_or_default()))).collect())
}

// ---------------------------------------------------------------- waveform
/// 8-bit peak pairs, at most 200 per second and 240k in total.
pub fn peaks(path: &str, duration: f64) -> Res<(Vec<u8>, f64)> {
    let rate = 8000usize;
    let per = (240000.0 / duration.max(0.1)).max(4.0).min(200.0);
    let step = ((rate as f64 / per) as usize).max(2);
    let mut p = ff_cmd(&["-v", "error", "-i", path, "-map", "0:a:0", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"])?.stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
    let mut o = p.stdout.take().unwrap();
    let (mut out, mut buf, mut have) = (vec![], vec![0u8; step * 2 * 512], 0);
    loop {
        let n = o.read(&mut buf[have..])?;
        have += n;
        let whole = have / (step * 2) * (step * 2);
        for c in buf[..whole].chunks_exact(step * 2) {
            let (mut lo, mut hi) = (i16::MAX, i16::MIN);
            for x in c.chunks_exact(2) { let v = i16::from_le_bytes([x[0], x[1]]); lo = lo.min(v); hi = hi.max(v) }
            out.push(((lo >> 8) + 128) as u8);
            out.push(((hi >> 8) + 128) as u8);
        }
        buf.copy_within(whole..have, 0);
        have -= whole;
        if n == 0 { break }
    }
    let _ = p.wait();
    Ok((out, rate as f64 / step as f64))
}

/// Change speed and pitch apart from each other.
pub fn stretch(tempo: f64, pitch: f64, sr: i64) -> Args {
    if (tempo - 1.0).abs() <= 1e-4 && (pitch - 1.0).abs() <= 1e-5 { return vec![] }
    if caps().rubberband { return vec![format!("rubberband=tempo={tempo:.5}:pitch={pitch:.6}")] }
    let mut f = vec![];
    if (pitch - 1.0).abs() > 1e-5 { f.extend([format!("asetrate={}", round(sr as f64 * pitch)), format!("aresample={sr}")]) }
    let mut t = tempo / pitch;
    while t > 2.0 { f.push(s("atempo=2")); t /= 2.0 }
    while t < 0.5 { f.push(s("atempo=0.5")); t *= 2.0 }
    f.push(format!("atempo={t:.5}"));
    f
}

/// Python's random numbers, so the room sounds exactly as it always has.
struct Twister { m: [u32; 624], i: usize }
impl Twister {
    fn new(seed: u32) -> Self {
        let mut m = [0u32; 624];
        m[0] = 19650218;
        for i in 1..624 { m[i] = 1812433253u32.wrapping_mul(m[i - 1] ^ (m[i - 1] >> 30)).wrapping_add(i as u32) }
        let mut i = 1;
        for _ in 0..624 { m[i] = (m[i] ^ (m[i - 1] ^ (m[i - 1] >> 30)).wrapping_mul(1664525)).wrapping_add(seed); i += 1; if i >= 624 { m[0] = m[623]; i = 1 } }
        for _ in 0..623 { m[i] = (m[i] ^ (m[i - 1] ^ (m[i - 1] >> 30)).wrapping_mul(1566083941)).wrapping_sub(i as u32); i += 1; if i >= 624 { m[0] = m[623]; i = 1 } }
        m[0] = 0x8000_0000;
        Twister { m, i: 624 }
    }
    fn next(&mut self) -> u32 {
        if self.i >= 624 {
            for k in 0..624 { let y = (self.m[k] & 0x8000_0000) | (self.m[(k + 1) % 624] & 0x7fff_ffff); self.m[k] = self.m[(k + 397) % 624] ^ (y >> 1) ^ if y & 1 == 1 { 0x9908_b0df } else { 0 } }
            self.i = 0;
        }
        let mut y = self.m[self.i]; self.i += 1;
        y ^= y >> 11; y ^= (y << 7) & 0x9d2c_5680; y ^= (y << 15) & 0xefc6_0000; y ^ (y >> 18)
    }
    fn random(&mut self) -> f64 { let (a, b) = ((self.next() >> 5) as f64, (self.next() >> 6) as f64); (a * 67108864.0 + b) / 9007199254740992.0 }
}
/// The room used for reverb, in the preview and in the export alike.
pub fn reverb_ir() -> Res<(&'static Path, f64)> {
    static F: OnceLock<(PathBuf, f64)> = OnceLock::new();
    if let Some((p, k)) = F.get() { if p.exists() { return Ok((p, *k)) } }
    let mut r = Twister::new(7);
    let (sr, n) = (48000.0, (48000.0f64 * 2.4) as usize);
    let mut ch = [vec![], vec![]];
    for c in &mut ch {
        let mut lp = 0.0;
        for i in 0..n {
            let t = i as f64 / sr;
            let k = 0.55 * (-1.6 * t).exp() + 0.04;                 // highs die away faster
            lp += k * ((-1.0 + 2.0 * r.random()) - lp);
            c.push(lp * (-3.1 * t).exp() * (i as f64 / 700.0).min(1.0));
        }
    }
    let peak = ch.iter().flatten().fold(0.0f64, |m, x| m.max(x.abs()));
    let mut pcm = Vec::with_capacity(n * 4);
    let mut e = 0.0;
    for i in 0..n { for c in &ch { let v = (c[i] / peak * 32000.0) as i16; e += (v as f64 / 32768.0).powi(2); pcm.extend(v.to_le_bytes()) } }
    let mut w = b"RIFF".to_vec();
    w.extend((36 + pcm.len() as u32).to_le_bytes()); w.extend(b"WAVEfmt \x10\0\0\0\x01\0\x02\0"); w.extend(48000u32.to_le_bytes()); w.extend(192000u32.to_le_bytes()); w.extend(b"\x04\0\x10\0data"); w.extend((pcm.len() as u32).to_le_bytes()); w.extend(pcm);
    let f = tmpdir().join("room.wav");
    let part = tmp("room", ".part");
    fs::write(&part, w)?;
    fs::rename(&part, &f)?;
    let (p, k) = F.get_or_init(|| (f, REVERB_GAIN / (e / 2.0).sqrt()));
    Ok((p, *k))
}
pub fn ir_scale() -> f64 { reverb_ir().map_or(1.0, |r| r.1) }

// ---------------------------------------------------------------- encoders
type Args = Vec<String>;
macro_rules! args { ($($x:expr),* $(,)?) => { vec![$($x.to_string()),*] } }
fn push(a: &mut Args, x: &[&str]) { a.extend(x.iter().map(|x| s(x))) }
fn quality(o: &Value) -> usize { match text(o, "quality") { "balanced" => 1, "small" => 2, _ => 0 } }
fn wants_match(o: &Value) -> bool { at(o, "abitrate").as_str() == Some("match") }
fn digits(o: &Value, k: &str) -> Option<String> { let t = plain(at(o, k)); (!t.is_empty() && t.bytes().all(|c| c.is_ascii_digit())).then_some(t) }
fn channels(o: &Value) -> Option<&str> { at(o, "channels").as_str().filter(|c| *c == "1" || *c == "2") }

/// Audio encoder arguments for an output format.
pub fn aenc(fmt: &str, o: &Value, info: &Info) -> Args {
    let br = if wants_match(o) { 256 } else { int_or(o, "abitrate", 256) };
    let deep = text(o, "depth") == "24" || ((at(o, "depth").is_null() || text(o, "depth") == "auto") && info.deep);
    let k = |top: i64| format!("{}k", br.min(top));
    let mut a = match fmt {
        // MP3 has a few fixed steps, so any other rate is reached on average
        "mp3" if on(o, "exact") => args!["-c:a", "libmp3lame", "-abr", "1", "-b:a", k(320), "-id3v2_version", "3"],
        "mp3" => args!["-c:a", "libmp3lame", "-b:a", k(320), "-id3v2_version", "3"],
        "m4a" => args!["-c:a", "aac", "-b:a", k(320), "-movflags", "+faststart"],
        "aac" => args!["-c:a", "aac", "-b:a", k(320)],
        "opus" => args!["-c:a", "libopus", "-b:a", k(256)],
        "ogg" => args!["-c:a", "libvorbis", "-b:a", k(320)],
        "wma" => args!["-c:a", "wmav2", "-b:a", k(256)],
        "flac" => { let mut a = args!["-c:a", "flac", "-compression_level", "8"]; push(&mut a, if deep { &["-sample_fmt", "s32", "-bits_per_raw_sample", "24"] } else { &["-sample_fmt", "s16"] }); a }
        "wav" => args!["-c:a", if deep { "pcm_s24le" } else { "pcm_s16le" }],
        "aiff" => args!["-c:a", if deep { "pcm_s24be" } else { "pcm_s16be" }, "-write_id3v2", "1"],
        _ => args!["-c:a", "alac", "-sample_fmt", if deep { "s32p" } else { "s16p" }, "-movflags", "+faststart"],
    };
    if fmt != "opus" {
        match digits(o, "rate").filter(|r| r.trim_start_matches('0') != "") {
            Some(r) => a.extend(args!["-ar", r]),
            None if ["mp3", "wma", "aac", "m4a", "ogg"].contains(&fmt) && info.rate > 48000 => push(&mut a, &["-ar", "48000"]),
            _ => {}
        }
    }
    if let Some(c) = channels(o) { push(&mut a, &["-ac", c]) } else if info.channels > 2 && fmt != "flac" && fmt != "wav" { push(&mut a, &["-ac", "2"]) }
    a
}

/// Video encoder arguments. o: quality, codec.
fn venc(fmt: &str, o: &Value, _info: &Info, soft: bool) -> Args {
    let q = quality(o);
    let codec = if on(o, "codec") { text(o, "codec") } else { "auto" };
    let av1 = (codec == "av1").then(|| caps().av1).flatten();
    if fmt == "webm" && av1.is_none() {
        return args!["-c:v", "libvpx-vp9", "-crf", [24, 31, 38][q], "-b:v", "0", "-row-mt", "1", "-deadline", "good", "-cpu-used", "4", "-pix_fmt", "yuv420p"];
    }
    if fmt == "avi" { return args!["-c:v", "mpeg4", "-vtag", "xvid", "-q:v", [3, 5, 9][q], "-pix_fmt", "yuv420p"] }
    if fmt == "wmv" { return args!["-c:v", "wmv2", "-q:v", [3, 5, 9][q], "-pix_fmt", "yuv420p"] }
    let mp4 = fmt == "mp4" || fmt == "mov";
    let mut tail = args!["-pix_fmt", "yuv420p"];
    if mp4 { push(&mut tail, &["-movflags", "+faststart"]) }
    let done = |mut a: Args, tag: &Args| { a.extend(tag.iter().cloned()); a.extend(tail.iter().cloned()); a };
    if let Some(e) = av1 {
        let crf = [24, 32, 42][q];
        return done(if e == "libsvtav1" { args!["-c:v", "libsvtav1", "-preset", "8", "-crf", crf] } else { args!["-c:v", "libaom-av1", "-crf", crf, "-b:v", "0", "-cpu-used", "8", "-row-mt", "1", "-tiles", "2x2"] }, &vec![]);
    }
    let h265 = codec == "h265";
    let tag = if h265 && mp4 { args!["-tag:v", "hvc1"] } else { vec![] };
    let hw = if soft || !hw_on() { "" } else { hw_encoder() };
    if !hw.is_empty() {
        let n = [19, 24, 30][q] + if h265 { 3 } else { 0 };
        let mut a = args!["-c:v", format!("{}_{hw}", if h265 { "hevc" } else { "h264" })];
        a.extend(match hw { "nvenc" => args!["-preset", "p5", "-rc", "vbr", "-cq", n, "-b:v", "0"], "qsv" => args!["-global_quality", n], _ => args!["-rc", "cqp", "-qp_i", n, "-qp_p", n + 2] });
        return done(a, &tag);
    }
    if h265 { return done(args!["-c:v", "libx265", "-preset", "fast", "-crf", [20, 25, 30][q], "-x265-params", "log-level=error"], &tag) }
    done(args!["-c:v", "libx264", "-preset", "medium", "-crf", [18, 22, 28][q]], &vec![])
}

fn vaudio(fmt: &str, o: &Value, info: &Info) -> Args {
    let br = if wants_match(o) { 192 } else { int_or(o, "abitrate", 192) }.min(320);
    let mut a = args!["-c:a", match fmt { "webm" => "libopus", "avi" => "libmp3lame", "wmv" => "wmav2", _ => "aac" }, "-b:a", format!("{br}k")];
    if info.channels > 2 { push(&mut a, &["-ac", "2"]) }
    if info.rate > 48000 && fmt != "webm" { push(&mut a, &["-ar", "48000"]) }
    a
}

fn copy_v(fmt: &str, c: &str) -> bool {
    match fmt { "mp4" => &["h264", "hevc", "av1", "mpeg4"][..], "mov" => &["h264", "hevc", "mpeg4", "prores"], "mkv" => &["h264", "hevc", "av1", "vp9", "vp8", "mpeg4", "mpeg2video", "prores"], "webm" => &["vp9", "vp8", "av1"], _ => &[] }.contains(&c)
}
fn copy_a(fmt: &str, c: &str) -> bool {
    match fmt { "mp4" => &["aac", "mp3", "ac3", "alac"][..], "mov" => &["aac", "mp3", "alac"], "mkv" => &["aac", "mp3", "ac3", "opus", "vorbis", "flac", "dts", "eac3"], "webm" => &["opus", "vorbis"],
        "mp3" => &["mp3"], "m4a" | "aac" => &["aac"], "opus" => &["opus"], "ogg" => &["vorbis"], "flac" => &["flac"], "alac" => &["alac"], _ => &[] }.contains(&c)
}

fn meta_args(info: &Info) -> Args {
    // Ogg and Opus keep their tags on the stream rather than on the file.
    args!["-map_metadata", if ["opus", "ogg", "oga"].contains(&info.ext.as_str()) && info.kind == "audio" { "0:s:a:0" } else { "0" }]
}

/// Round halves up, the way the window does.
fn rnd(n: f64) -> i64 { (n + 0.5) as i64 }
fn even(n: f64) -> i64 { (rnd(n / 2.0) * 2).max(2) }

fn is_rgb(i: &Info) -> bool { ["rgb", "bgr", "gbr", "argb", "abgr", "pal8", "0rgb", "bgr0"].iter().any(|p| i.pix.starts_with(p)) }
fn matrix(i: &Info) -> &str {
    if i.hdr && caps().zscale { "bt709" } else if !i.matrix.is_empty() { &i.matrix } else if i.w.min(i.h) >= 720 || i.w.max(i.h) >= 1280 { "bt709" } else { "smpte170m" }
}
/// Filters that put any source into ordinary, correctly labelled colour.
pub fn color_prep(i: &Info) -> Args {
    if i.hdr && caps().zscale {
        return args!["zscale=t=linear:npl=203", "format=gbrpf32le", "zscale=p=bt709", "tonemap=mobius:param=0.5:desat=0", "zscale=t=bt709:m=bt709:r=tv", "format=yuv420p", "setparams=colorspace=bt709:color_trc=bt709:color_primaries=bt709"];
    }
    if is_rgb(i) || !i.matrix.is_empty() { vec![] } else { vec![format!("setparams=colorspace={}", matrix(i))] }
}
/// Scale so the short side matches '1080p' style names, never upwards.
pub fn fit_height(i: &Info, height: i64) -> (i64, i64) {
    let short = i.w.min(i.h) as f64;
    let k = if height > 0 { (height as f64 / short).min(1.0) } else { 1.0 };
    (even(i.w as f64 * k), even(i.h as f64 * k))
}
fn norm_filter(measured: f64) -> String { format!("volume={:.2}dB,alimiter=limit=0.89:level=false", (-14.0 - measured).max(-40.0).min(30.0)) }
/// Turn a song up by `gain` dB, holding its peaks just under full scale. The loudness is measured on both sides, for `gained` to read.
fn louder_filter(gain: f64) -> String { format!("ebur128@was=framelog=quiet,volume={gain:.2}dB,alimiter=limit=0.94:attack=5:release=80:level=false,ebur128@now=framelog=quiet") }
/// How many dB louder a song really became, which is less than asked when its peaks were already high.
pub fn gained(said: &str) -> Option<f64> {
    let l: Vec<f64> = re!(r"I:\s*(-?[\d.]+) LUFS").captures_iter(said).filter_map(|m| m[1].parse().ok()).collect();
    if let [was, now] = l[..] { (was > -70.0).then_some(now - was) } else { None }
}
pub fn file_ext(fmt: &str) -> &str { if fmt == "alac" { "m4a" } else { fmt } }

// ---------------------------------------------------------------- plain conversion
/// The FFmpeg runs that turn info's file into fmt.
pub fn convert_cmds(info: &Info, fmt: &str, o: &Value, out: &str, measured: Option<f64>, soft: bool) -> Res<Vec<Args>> {
    let src = args!["-i", info.path];
    let meta = if on(o, "strip") { args!["-map_metadata", "-1", "-map_chapters", "-1"] } else { meta_args(info) };
    let all = |parts: Vec<Args>| -> Args { parts.concat() };
    let has_rate = digits(o, "rate").is_some();
    if AUDIO_OUT.contains(&fmt) {
        if !info.sound() { say!("This video has no sound to extract") }
        let mut maps = args!["-map", "0:a:0"];
        match info.cover.filter(|_| !on(o, "strip") && ["mp3", "m4a", "flac", "alac"].contains(&fmt)) {
            Some(c) => maps.extend(args!["-map", format!("0:{c}"), "-c:v", "copy", "-disposition:v:0", "attached_pic"]),
            None => push(&mut maps, &["-vn"]),
        }
        // A lossy source going to the same codec is copied, not squeezed twice.
        let gain = num_in(o, "louder", 0.0, 0.0, 12.0);
        let same = copy_a(fmt, info.ac()) && !LOSSLESS.contains(&fmt) && !on(o, "normalize") && gain == 0.0 && !has_rate && channels(o).is_none() && (info.kind == "video" || on(o, "copy_ok"));
        let mut enc = if same { args!["-c:a", "copy"] } else { aenc(fmt, o, info) };
        let af = if gain > 0.0 { args!["-af", louder_filter(gain)] } else { measured.map_or(vec![], |m| args!["-af", norm_filter(m)]) };
        if !af.is_empty() && !enc.iter().any(|x| x == "-ar") && fmt != "opus" { enc.extend(args!["-ar", if LOSSLESS.contains(&fmt) { info.rate } else { info.rate.min(48000) }]) }
        return Ok(vec![all(vec![src, maps, af, enc, meta, args![out]])]);
    }
    if fmt == "gif" {
        let (w, h) = fit_height(info, int_or(o, "height", 480));
        let f = num(o, "fps", 0.0);
        let fps = info.fps.min(if f != 0.0 { f } else { 15.0 });
        let prep: String = color_prep(info).iter().map(|x| format!("{x},")).collect();
        return Ok(vec![all(vec![src, args!["-filter_complex", format!("[0:v:0]{prep}fps={},scale={w}:{h}:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle", g(fps)), "-an", "-loop", "0", out]])]);
    }
    // video to video
    let (height, fps) = (int_or(o, "height", 0), num(o, "fps", 0.0));
    let mut vf: Args = vec![];
    let (w, h) = fit_height(info, height);
    if info.sar || (w, h) != (info.w, info.h) { vf.extend(args![format!("scale={w}:{h}:flags=lanczos"), "setsar=1"]) }
    if fps != 0.0 && fps < info.fps - 0.01 { vf.push(format!("fps={}", g(fps))) }
    let wanted = match text(o, "codec") { "h264" => "h264", "h265" => "hevc", "av1" => "av1", _ => "" };
    let q = if on(o, "quality") { text(o, "quality") } else { "auto" };
    let vcopy = q == "auto" && vf.is_empty() && copy_v(fmt, info.vc()) && (wanted.is_empty() || wanted == info.vc()) && !info.animated;
    if info.hdr && !vcopy { let mut p = color_prep(info); p.extend(vf); vf = p }
    let mut maps = args!["-map", "0:v:0"];
    let mute = on(o, "mute") || !info.sound();
    push(&mut maps, if mute { &["-an"] } else if ["mkv", "mp4", "mov"].contains(&fmt) { &["-map", "0:a"] } else { &["-map", "0:a:0"] });
    let acopy = q == "auto" && !on(o, "normalize") && info.sound() && copy_a(fmt, info.ac()) && (info.audio_tracks < 2 || fmt == "mkv");
    if fmt == "mkv" && info.ext == "mkv" { push(&mut maps, &["-map", "0:s?", "-c:s", "copy"]) }
    let mut aud = if mute { vec![] } else if acopy { args!["-c:a", "copy"] } else { vaudio(fmt, o, info) };
    if let Some(m) = measured.filter(|_| !mute) { let had = aud.iter().any(|x| x == "-ar"); aud.extend(args!["-af", norm_filter(m)]); if !had { push(&mut aud, &["-ar", "48000"]) } }
    if vcopy {
        let mut v = args!["-c:v", "copy"];
        if fmt == "mp4" || fmt == "mov" { if info.vc() == "hevc" { push(&mut v, &["-tag:v", "hvc1"]) } push(&mut v, &["-movflags", "+faststart"]) }
        return Ok(vec![all(vec![src, maps, v, aud, meta, args![out]])]);
    }
    let filt = if vf.is_empty() { vec![] } else { args!["-vf", vf.join(",")] };
    if q == "size" {
        let target = num(o, "targetMB", 0.0);
        if target <= 0.0 { say!("Enter the file size to aim for, in MB") }
        let abr = if mute { 0 } else if target * 8000.0 / info.duration > 700.0 { 128 } else { 64 };
        let vbr = (target * 8192.0 * 0.965 / info.duration - abr as f64) as i64;
        if vbr < 40 { say!("{} MB is too small for {:.0} seconds of video. Trim it first or choose a larger size", g(target), info.duration) }
        let o2 = with(o, &[("quality", json!("balanced")), ("codec", if text(o, "codec") == "av1" { json!("h264") } else { at(o, "codec").clone() }), ("abitrate", json!(abr))]);
        let mut v = venc(fmt, &o2, info, true);
        for flag in ["-crf", "-q:v", "-b:v"] { if let Some(i) = v.iter().position(|x| x == flag) { v.drain(i..i + 2); } }
        v.extend(args!["-b:v", format!("{vbr}k")]);
        if !mute { aud = vaudio(fmt, &o2, info); if let Some(m) = measured { aud.extend(args!["-af", norm_filter(m)]) } }
        if v.iter().any(|x| x == "libx264" || x == "libvpx-vp9") {
            let log = args!["-passlogfile", tmp("pass", "").to_string_lossy()];
            return Ok(vec![all(vec![src.clone(), args!["-map", "0:v:0", "-an"], filt.clone(), v.clone(), args!["-pass", "1"], log.clone(), args!["-f", "null", "-"]]),
                           all(vec![src, maps, filt, v, args!["-pass", "2"], log, aud, meta, args![out]])]);
        }
        return Ok(vec![all(vec![src, maps, filt, v, args!["-maxrate", format!("{vbr}k"), "-bufsize", format!("{}k", vbr * 2)], aud, meta, args![out]])]);
    }
    let mut v = venc(fmt, o, info, soft);
    if q == "auto" { v = cap_rate(v, info, (w * h) as f64 / (info.w * info.h) as f64) }
    Ok(vec![all(vec![src, maps, filt, v, aud, meta, args![out]])])
}

/// Stop a re-encode from growing past what the original had to give.
fn cap_rate(mut v: Args, info: &Info, scale: f64) -> Args {
    let have = info.bitrate - info.abitrate;
    if have < 200 || info.animated { return v }
    let need = match info.vc() { "hevc" => 0.65, "vp9" => 0.7, "av1" => 0.55, "mpeg4" => 1.6, "mpeg2video" => 2.2, "prores" => 6.0, "wmv2" => 1.8, "wmv3" => 1.4, "vc1" => 1.3, _ => 1.0 };
    let name = v[v.iter().position(|x| x == "-c:v").unwrap() + 1].clone();
    let to = if name.contains("265") || name.contains("hevc") { 0.65 } else if name.contains("av1") { 0.55 } else if name.contains("vp9") { 0.7 } else if name == "mpeg4" { 1.6 } else if name == "wmv2" { 1.8 } else { 1.0 };
    let k = (round(have as f64 / need * to * 1.15 * scale.min(1.0)) as i64).max(150);
    if name.contains("vp9") || name.contains("libaom") { let i = v.iter().position(|x| x == "-b:v").unwrap(); v[i + 1] = format!("{k}k"); }
    else if name == "libx264" || name == "libx265" || name.contains("nvenc") { v.extend(args!["-maxrate", format!("{k}k"), "-bufsize", format!("{}k", k * 2)]) }
    v
}

// ---------------------------------------------------------------- editing
/// Turns the editor's settings into inputs and a filter graph.
pub struct Edit<'a> { pub info: &'a Info, pub p: Value, measured: Option<f64>, pub start: f64, pub end: f64, cut: bool, speed: f64, pub kept: f64, pub dur: f64, fin: f64, fout: f64, inputs: Args, n: usize, pub graph: Vec<String> }

impl<'a> Edit<'a> {
    pub fn new(info: &'a Info, p: &Value, measured: Option<f64>) -> Res<Self> {
        let d = info.duration;
        let (mut start, mut end) = (num_in(p, "start", 0.0, 0.0, d), num_in(p, "end", d, 0.0, d));
        if end - start < 0.01 { say!("The selection is empty. Drag the handles apart first") }
        let mut cut = text(p, "mode") == "cut";
        if cut {
            if start < 0.005 && end > d - 0.005 { say!("Removing the selection would leave nothing. Select a smaller part") }
            if start < 0.005 { (cut, start, end) = (false, end, d) } else if end > d - 0.005 { (cut, start, end) = (false, 0.0, start) }
        }
        let speed = num_in(p, "speed", 1.0, 0.25, 4.0);
        let kept = if cut { d - (end - start) } else { end - start };
        let dur = kept / speed;
        let mut inputs = if cut { vec![] } else { args!["-ss", format!("{start:.4}"), "-t", format!("{kept:.4}")] };
        inputs.extend(args!["-i", info.path]);
        Ok(Edit { info, p: p.clone(), measured, start, end, cut, speed, kept, dur, fin: num_in(p, "fadeIn", 0.0, 0.0, dur), fout: num_in(p, "fadeOut", 0.0, 0.0, dur), inputs, n: 1, graph: vec![] })
    }
    fn add_input(&mut self, f: &str) -> usize { self.inputs.extend(args!["-i", f]); self.n += 1; self.n - 1 }

    /// Drop the middle part for 'remove selection'.
    fn split(&mut self, src: &str, a: bool) -> String {
        let (t, pts, sp, v, k) = if a { ("atrim", "asetpts", "asplit", "v=0:a=1", "a") } else { ("trim", "setpts", "split", "v=1:a=0", "v") };
        self.graph.push(format!("{src}{sp}[{k}1][{k}2];[{k}1]{t}=0:{:.4},{pts}=PTS-STARTPTS[{k}3];[{k}2]{t}=start={:.4},{pts}=PTS-STARTPTS[{k}4];[{k}3][{k}4]concat=n=2:{v}[{k}5]", self.start, self.end));
        format!("[{k}5]")
    }

    // -- sound
    pub fn audio(&mut self, out: &str) -> Res<String> {
        let p = self.p.clone();
        let mut src = s("[0:a:0]");
        if self.cut { src = self.split(&src, true) }
        let sr = self.info.rate;
        let mut f = args!["asetpts=PTS-STARTPTS"];
        let (mono, reverb) = (on(&p, "mono"), num_in(&p, "reverb", 0.0, 0.0, 1.0));
        f.push(format!("aformat=channel_layouts={}", if mono && reverb == 0.0 { "mono" } else { "stereo" }));
        if mono && reverb != 0.0 { push(&mut f, &["pan=stereo|c0=.5*c0+.5*c1|c1=.5*c0+.5*c1"]) }
        if on(&p, "reverse") { push(&mut f, &["areverse"]) }
        let pitch = 2f64.powf(num_in(&p, "pitch", 0.0, -24.0, 24.0) / 12.0);
        let mut tempo = self.speed;
        if on(&p, "vinyl") {                                  // speed and pitch move together, like a turntable
            if (self.speed - 1.0).abs() > 1e-4 { f.extend(args![format!("asetrate={}", round(sr as f64 * self.speed)), format!("aresample={sr}")]) }
            tempo = 1.0;
        }
        if (tempo - 1.0).abs() > 1e-4 || (pitch - 1.0).abs() > 1e-5 {
            f.extend(stretch(tempo, pitch, sr));
        }
        let mut boost = false;
        for (hz, v) in EQ_BANDS.iter().zip(at(&p, "eq").as_array().map(|a| a.as_slice()).unwrap_or(&[])) {
            let gain = float(v).unwrap_or(0.0).max(-15.0).min(15.0);
            if gain.abs() > 0.04 && (*hz as f64) < sr as f64 / 2.0 { f.push(format!("equalizer=f={hz}:t=q:w=1.41:g={gain:.2}")); boost |= gain > 0.0 }
        }
        if on(&p, "denoise") { push(&mut f, &["highpass=f=60,afftdn=nr=14:nf=-38"]) }
        if reverb != 0.0 {
            let tail = if self.fout == 0.0 && !on(&p, "exact") { 2.0 } else { 0.0 };
            f.push(format!("apad=pad_dur={:.1}", tail + 0.5));          // room for the echo to ring out
            let (file, scale) = reverb_ir()?;
            let ir = self.add_input(&file.to_string_lossy());
            let norm = if caps().irnorm { "irnorm=-1" } else { "gtype=none" };
            self.graph.push(format!("{src}{},aresample=48000,asplit[dry][w0];[{ir}:a]aformat=channel_layouts=stereo[ir];[w0][ir]afir=dry=1:wet=1:{norm},volume={:.5}[wet];[dry][wet]amix=inputs=2:normalize=0:duration=first[mix]", f.join(","), scale * reverb));
            (src, f) = (s("[mix]"), vec![format!("atrim=duration={:.4}", self.dur + tail)]);
            boost = true;
        }
        let gain = num_in(&p, "gain", 0.0, -40.0, 24.0);
        if gain.abs() > 0.04 { f.push(format!("volume={gain:.2}dB")); boost |= gain > 0.0 }
        if let Some(m) = self.measured { f.push(norm_filter(m)) } else if boost { push(&mut f, &["alimiter=limit=0.97:level=false"]) }
        let curve = match text(&p, "curve") { "smooth" => "hsin", "slow" => "qua", _ => "tri" };
        if self.fin > 0.0 { f.push(format!("afade=t=in:st=0:d={:.4}:curve={curve}", self.fin)) }
        if self.fout > 0.0 { f.push(format!("afade=t=out:st={:.4}:d={:.4}:curve={curve}", self.dur - self.fout, self.fout)) }
        self.graph.push(format!("{src}{}{out}", f.join(",")));
        Ok(s(out))
    }

    // -- picture
    /// Size after turning and cropping, before resizing.
    fn geometry(&self) -> (i64, i64, Option<[i64; 4]>) {
        let (mut w, mut h) = (self.info.w, self.info.h);
        if num(&self.p, "rotate", 0.0) as i64 % 180 != 0 { std::mem::swap(&mut w, &mut h) }
        let c = at(&self.p, "crop");
        let (cw, ch) = (num_in(c, "w", 1.0, 0.01, 1.0), num_in(c, "h", 1.0, 0.01, 1.0));
        let (cx, cy) = (num_in(c, "x", 0.0, 0.0, 1.0 - cw), num_in(c, "y", 0.0, 0.0, 1.0 - ch));
        let b = [rnd(cx * w as f64), rnd(cy * h as f64), rnd(cw * w as f64).max(2), rnd(ch * h as f64).max(2)];
        (w, h, if b[2] >= w - 1 && b[3] >= h - 1 { None } else { Some(b) })
    }
    pub fn out_size(&self, even_only: bool) -> (i64, i64) {
        let (w, h, b) = self.geometry();
        let (mut w, mut h) = b.map_or((w as f64, h as f64), |b| (b[2] as f64, b[3] as f64));
        let (width, height) = (num_in(&self.p, "width", 0.0, 0.0, 7680.0), num_in(&self.p, "height", 0.0, 0.0, 7680.0));
        if width > 0.0 { (w, h) = (width, h * width / w) } else if height > 0.0 && height < w.min(h) { let k = height / w.min(h); w *= k; h *= k }
        if even_only { (even(w), even(h)) } else { (rnd(w).max(1), rnd(h).max(1)) }
    }
    pub fn video(&mut self, out: &str, fps: Option<f64>, fades: bool, even_only: bool, yuv: bool) -> Res<String> {
        let (p, info) = (self.p.clone(), self.info);
        let mut src = s("[0:v:0]");
        if self.cut { src = self.split(&src, false) }
        let mut f = args!["setpts=PTS-STARTPTS"];
        f.extend(color_prep(info));
        if info.sar { f.extend(args![format!("scale={}:{}", info.w, info.h), "setsar=1"]) }
        if on(&p, "reverse") { push(&mut f, &["reverse"]) }
        if (self.speed - 1.0).abs() > 1e-4 { f.extend(args![format!("setpts=PTS/{:.5}", self.speed), format!("fps={}", g(fps.unwrap_or(info.fps)))]) }
        else if let Some(x) = fps.filter(|x| *x < info.fps - 0.01) { f.push(format!("fps={}", g(x))) }
        match (num(&p, "rotate", 0.0) as i64).rem_euclid(360) { 90 => push(&mut f, &["transpose=1"]), 180 => push(&mut f, &["hflip", "vflip"]), 270 => push(&mut f, &["transpose=2"]), _ => {} }
        if on(&p, "flipH") { push(&mut f, &["hflip"]) }
        if on(&p, "flipV") { push(&mut f, &["vflip"]) }
        let (w, h, b) = self.geometry();
        if let Some(b) = b { f.push(format!("crop={}:{}:{}:{}:exact=1", b[2], b[3], b[0], b[1])) }
        let (ow, oh) = self.out_size(even_only);
        if (ow, oh) != b.map_or((w, h), |b| (b[2], b[3])) { f.extend(args![format!("scale={ow}:{oh}:flags=lanczos"), "setsar=1"]) }
        let tint = color_filters(&p);
        let mat = matrix(info);
        let tinted = !tint.is_empty();
        f.extend(tint);
        if yuv && (tinted || is_rgb(info)) { f.extend(args![format!("scale=out_color_matrix={mat}:out_range=tv"), "format=yuv420p", format!("setparams=colorspace={mat}:range=tv")]) }
        if fades && self.fin > 0.0 { f.push(format!("fade=t=in:st=0:d={:.4}", self.fin)) }
        if fades && self.fout > 0.0 { f.push(format!("fade=t=out:st={:.4}:d={:.4}", self.dur - self.fout, self.fout)) }
        let caps_: Vec<&Value> = at(&p, "captions").as_array().map_or(vec![], |a| a.iter().filter(|c| on(c, "png")).collect());
        if caps_.is_empty() { self.graph.push(format!("{src}{}{out}", f.join(","))); return Ok(s(out)) }
        self.graph.push(format!("{src}{}[c0]", f.join(",")));
        for (i, c) in caps_.iter().enumerate() {
            let n = self.add_input(&save_png(text(c, "png"))?);
            let (a, b) = (num(c, "from", 0.0).max(0.0), num(c, "to", 0.0).max(0.0));
            let en = if b > 0.0 { format!(":enable='between(t,{a:.3},{b:.3})'") } else { String::new() };
            let last = if i == caps_.len() - 1 { s(out) } else { format!("[c{}]", i + 1) };
            let how = if yuv { format!(":out_color_matrix={mat}:out_range=tv,format=yuva420p") } else { s(",format=rgba") };
            self.graph.push(format!("[{n}:v]scale={ow}:{oh}{how}[t{i}];[c{i}][t{i}]overlay=0:0:eof_action=repeat{en}{last}"));
        }
        Ok(s(out))
    }
    pub fn args(&self) -> Args { let mut a = self.inputs.clone(); a.extend(args!["-filter_complex", self.graph.join(";")]); a }
}

/// The same maths as the CSS filters used in the preview.
fn color_filters(p: &Value) -> Args {
    let (b, c, sa) = (num_in(p, "bright", 1.0, 0.0, 3.0), num_in(p, "contrast", 1.0, 0.0, 3.0), num_in(p, "sat", 1.0, 0.0, 3.0));
    let mut f: Args = vec![];
    if (b - 1.0).abs() > 0.004 || (c - 1.0).abs() > 0.004 {
        let e = format!("clip((clip(val*{b:.4},0,255)-127.5)*{c:.4}+127.5,0,255)");
        f.extend(args!["format=gbrp", format!("lutrgb=r='{e}':g='{e}':b='{e}'")]);
    }
    if (sa - 1.0).abs() > 0.004 {
        if f.is_empty() { push(&mut f, &["format=gbrp"]) }
        let m = sat_matrix(sa);
        f.push(format!("colorchannelmixer={}", ["rr", "rg", "rb", "gr", "gg", "gb", "br", "bg", "bb"].iter().zip(m).map(|(k, v)| format!("{k}={v:.5}")).collect::<Vec<_>>().join(":")));
    }
    f
}
pub fn sat_matrix(s: f64) -> [f64; 9] {
    [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s, 0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s, 0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s]
}
pub fn data_url(d: &str) -> Option<Vec<u8>> { use base64::Engine; base64::engine::general_purpose::STANDARD.decode(d.split_once(',')?.1).ok() }
/// Store a data: URL drawn by the editor.
pub fn save_png(d: &str) -> Res<String> {
    let Some(b) = data_url(d).filter(|_| d.starts_with("data:image/png;base64,")) else { say!("A picture couldn't be read") };
    let f = tmp("cap", ".png");
    fs::write(&f, b)?;
    Ok(f.to_string_lossy().into_owned())
}

/// True if the only change is where the file starts and ends.
pub fn clean_edit(p: &Value) -> bool {
    !(text(p, "mode") == "cut" || ["fadeIn", "fadeOut", "pitch", "gain", "reverb", "rotate", "width", "height"].iter().any(|k| num(p, k, 0.0) != 0.0) || (num(p, "speed", 1.0) - 1.0).abs() > 1e-4
        || ["reverse", "normalize", "mono", "denoise", "crop", "flipH", "flipV", "captions", "mute"].iter().any(|k| on(p, k)) || at(p, "eq").as_array().map_or(false, |a| a.iter().any(truthy)) || !color_filters(p).is_empty())
}
pub fn lossless_cmd(info: &Info, p: &Value, out: &str) -> Res<Args> {
    let e = Edit::new(info, p, None)?;
    let mut a = args!["-ss", format!("{:.4}", e.start), "-t", format!("{:.4}", e.kept), "-i", info.path];
    push(&mut a, if info.kind == "video" { &["-map", "0:v:0?", "-map", "0:a?"] } else { &["-map", "0:a:0"] });
    if let Some(c) = info.cover.filter(|_| ["mp3", "m4a", "flac"].contains(&info.ext.as_str())) { a.extend(args!["-map", format!("0:{c}"), "-disposition:v:0", "attached_pic"]) }
    push(&mut a, &["-c", "copy"]);
    a.extend(tag_args(info, p));
    a.extend(args!["-avoid_negative_ts", "make_zero", out]);
    Ok(a)
}
fn tag_args(info: &Info, p: &Value) -> Args {
    let mut a = meta_args(info);
    if let Some(t) = at(p, "tags").as_object() { for (k, v) in t { if ["title", "artist", "album", "date", "genre", "track"].contains(&k.as_str()) { a.extend(args!["-metadata", format!("{k}={}", plain(v))]) } } }
    a
}

pub fn audio_cmd(info: &Info, p: &Value, fmt: &str, out: &str, measured: Option<f64>) -> Res<(Args, f64)> {
    let mut e = Edit::new(info, p, measured)?;
    let mut maps = args!["-map", e.audio("[aout]")?];
    if ["mp3", "m4a", "flac", "alac"].contains(&fmt) {
        let c = text(p, "cover");
        if c == "none" {} else if !c.is_empty() {
            let n = e.add_input(c);
            maps.extend(args!["-map", format!("{n}:v:0"), "-c:v", "mjpeg", "-pix_fmt", "yuvj444p", "-q:v", "2", "-disposition:v:0", "attached_pic"]);
        } else if let Some(c) = info.cover { maps.extend(args!["-map", format!("0:{c}"), "-c:v", "copy", "-disposition:v:0", "attached_pic"]) }
    }
    let i2 = Info { channels: if on(p, "mono") { 1 } else { 2 }, ..info.clone() };
    let mut enc = aenc(fmt, p, &i2);
    if !enc.iter().any(|x| x == "-ar") && fmt != "opus" { enc.extend(args!["-ar", if LOSSLESS.contains(&fmt) { info.rate } else { info.rate.min(48000) }]) }
    Ok(([e.args(), maps, enc, tag_args(info, p), args![out]].concat(), e.dur))
}

pub fn video_cmd(info: &Info, p: &Value, fmt: &str, out: &str, measured: Option<f64>, soft: bool) -> Res<(Args, f64)> {
    let mut e = Edit::new(info, p, measured)?;
    let f = num(p, "fps", 0.0);
    let mut maps = args!["-map", e.video("[vout]", (f != 0.0).then_some(f), true, true, true)?];
    let mut aud = args!["-an"];
    if info.sound() && !on(p, "mute") {
        e.p = with(p, &[("exact", json!(true))]);           // keep sound as long as the picture
        maps.extend(args!["-map", e.audio("[aout]")?]);
        aud = vaudio(fmt, p, &Info { channels: 2, ..info.clone() });
        if fmt != "webm" && !aud.iter().any(|x| x == "-ar") { push(&mut aud, &["-ar", "48000"]) }
    }
    Ok(([e.args(), maps, venc(fmt, p, info, soft), aud, args!["-map_metadata", "0", out]].concat(), e.dur))
}

/// A song with a still or a video behind it. The last value says whether the sound could be kept as it is.
pub fn song_video_cmd(song: &Info, pic: &Info, p: &Value, fmt: &str, out: &str, soft: bool) -> Res<(Args, f64, bool)> {
    let mut e = Edit::new(song, p, None)?;
    // every ordinary player knows these pairs; MP3 inside an MP4 is the one that trips some up
    let same = matches!((fmt, song.ac()), ("mp4" | "mov" | "mkv", "aac") | ("webm" | "mkv", "opus" | "vorbis") | ("mkv", "mp3" | "flac"));
    let copy = same && clean_edit(p) && e.start < 0.005 && e.end > song.duration - 0.005;
    let sound = if copy { e.inputs = args!["-i", song.path]; s("0:a:0") } else { e.audio("[aout]")? };
    let side = |k: &str| int_or(p, k, 1080).clamp(16, 4096) / 2 * 2;
    let (w, h) = (side("w"), side("h"));
    let n = e.n;
    // AVI and WMV can't say how their colours are meant, and players then expect the older kind
    let old = fmt == "avi" || fmt == "wmv";
    let label = if old { "smpte170m" } else { "bt709" };
    let to_yuv = |f: &mut Args| f.extend(args![format!("scale=out_color_matrix={label}:out_range=tv"), "format=yuv420p", format!("setparams=range=tv:colorspace={label}")]);
    let mut f: Args = vec![];
    let mut from_v = format!("[{n}:v:0]");
    if pic.kind == "image" {
        // drawn once and then repeated, which is far quicker than reading it for every frame
        e.inputs.extend(args!["-framerate", 30, "-i", text(p, "still")]);
        to_yuv(&mut f);
        f.extend(args!["loop=loop=-1:size=1:start=0", "setpts=N/(30*TB)"]);
    } else {
        let looped = text(p, "after") != "hold";
        if looped { e.inputs.extend(args!["-stream_loop", -1]) }
        let at = num_in(p, "from", 0.0, 0.0, (pic.duration - 0.05).max(0.0));
        if at > 0.0 { e.inputs.extend(args!["-ss", format!("{at:.4}")]) }
        e.inputs.extend(args!["-an", "-i", pic.path]);
        let fps = if pic.fps < 20.0 { 30.0 } else { pic.fps.min(60.0) };
        let c = Some(text(p, "color")).filter(|c| c.len() == 7 && c.starts_with('#') && c[1..].bytes().all(|b| b.is_ascii_hexdigit())).map_or(s("0x000000"), |c| format!("0x{}", &c[1..]));
        f.extend(args!["setpts=PTS-STARTPTS", format!("fps={}", g(fps))]);
        if !looped { push(&mut f, &["tpad=stop_mode=clone:stop=-1"]) }
        if is_rgb(pic) {                                       // GIFs can be see-through
            e.graph.push(format!("{from_v}{},format=rgba[g];color=c={c}:s={}x{}:r={}[u];[u][g]overlay=format=gbrp[k]", f.join(","), pic.w, pic.h, g(fps)));
            (from_v, f) = (s("[k]"), vec![]);
            to_yuv(&mut f);
        } else { f.extend(color_prep(pic)) }
        if pic.sar { f.extend(args![format!("scale={}:{}", pic.w, pic.h), "setsar=1"]) }
        match text(p, "fit") {
            "fill" => f.extend(args![format!("scale={w}:{h}:force_original_aspect_ratio=increase:flags=lanczos"), format!("crop={w}:{h}")]),
            "color" => f.extend(args![format!("scale={w}:{h}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos"), format!("pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color={c}")]),
            "blur" => {
                let (bw, bh, sigma) = ((w + 7) / 8, (h + 7) / 8, w.min(h) as f64 / 200.0);
                let m = (sigma * 3.0).ceil() as i64;
                let (mw, mh) = (bw + m * 2, bh + m * 2);
                e.graph.push(format!("{from_v}{},split[p0][p1];[p0]scale={mw}:{mh}:force_original_aspect_ratio=increase,crop={mw}:{mh},gblur=sigma={sigma:.3},crop={bw}:{bh},scale={w}:{h},format=yuv420p,lutyuv=y='16+(val-16)*0.75':u='128+(val-128)*0.75':v='128+(val-128)*0.75'[p2];[p1]scale={w}:{h}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos[p3]", if f.is_empty() { s("null") } else { f.join(",") }));
                (from_v, f) = (s("[p2][p3]"), args!["overlay=(W-w)/2:(H-h)/2"]);
            }
            _ => f.push(format!("scale={w}:{h}:flags=lanczos")),
        }
        push(&mut f, &["setsar=1", "format=yuv420p"]);
        if old && !is_rgb(pic) && matrix(pic) != label { f.push(format!("scale=in_color_matrix={}:out_color_matrix={label}", matrix(pic))); f.push(format!("setparams=colorspace={label}")) }
    }
    e.n += 1;
    if e.fin > 0.0 { f.push(format!("fade=t=in:st=0:d={:.4}", e.fin)) }
    if e.fout > 0.0 { f.push(format!("fade=t=out:st={:.4}:d={:.4}", e.dur - e.fout, e.fout)) }
    e.graph.push(format!("{from_v}{}[vout]", f.join(",")));
    let mut aud = if copy { args!["-c:a", "copy"] } else { vaudio(fmt, &with(p, &[("abitrate", json!(if fmt == "wmv" || fmt == "webm" { 256 } else { 320 }))]), &Info { channels: 2, ..song.clone() }) };
    if !copy && fmt != "webm" && song.rate < 44100 { push(&mut aud, &["-ar", "48000"]) }
    let dur = e.dur;
    Ok(([e.args(), args!["-map", "[vout]", "-map", sound], venc(fmt, p, pic, soft), aud, meta_args(song), args!["-t", format!("{dur:.4}"), out]].concat(), dur, copy))
}

/// Loudness of the finished sound, read back with parse_loudness.
pub fn measure_cmd(info: &Info, p: Option<&Value>) -> Res<Args> {
    let Some(p) = p else { return Ok(args!["-i", info.path, "-map", "0:a:0", "-af", "loudnorm=print_format=json", "-f", "null", "-"]) };
    let mut e = Edit::new(info, &with(p, &[("fadeIn", json!(0)), ("fadeOut", json!(0)), ("captions", Value::Null)]), None)?;
    e.audio("[m0]")?;
    e.graph.push(s("[m0]loudnorm=print_format=json[aout]"));
    let mut a = e.args();
    push(&mut a, &["-map", "[aout]", "-f", "null", "-"]);
    Ok(a)
}
pub fn parse_loudness(err: &str) -> Option<f64> {
    re!(r#""input_i"\s*:\s*"([^"]+)""#).captures_iter(err).last().and_then(|m| m[1].parse::<f64>().ok()).filter(|v| v.is_finite() && *v > -70.0)
}

// ---------------------------------------------------------------- GIFs
pub fn gif_cmd(info: &Info, p: &Value, fmt: &str, out: &str, scale: f64) -> Res<(Args, f64)> {
    let fps = num_in(p, "fps", 15.0, 1.0, 50.0);
    let mut p = p.clone();
    if scale != 1.0 {
        let base = Edit::new(info, &p, None)?.out_size(false).0;
        p = with(&p, &[("width", json!((round(base as f64 * scale) as i64).max(32))), ("height", json!(0))]);
    }
    let mut e = Edit::new(info, &p, None)?;
    e.video("[v0]", Some(fps), true, fmt == "mp4", true)?;
    let bounce = text(&p, "loopStyle") == "bounce";
    e.graph.push(s(if bounce { "[v0]split[f0][r0];[r0]reverse,setpts=PTS-STARTPTS[r1];[f0][r1]concat=n=2:v=1:a=0[v1]" } else { "[v0]null[v1]" }));
    let times = num_in(&p, "loops", 0.0, 0.0, 1000.0) as i64;            // 0 means forever
    let tail = match fmt {
        "gif" => {
            let colors = num_in(&p, "colors", 256.0, 4.0, 256.0) as i64;
            let dither = match text(&p, "dither") { "pattern" => "bayer:bayer_scale=3", "none" => "none", _ => "sierra2_4a" };
            let per = text(&p, "palette") == "frame";
            let mode = if per { "single" } else if text(&p, "palette") == "motion" { "diff" } else { "full" };
            e.graph.push(format!("[v1]split[g0][g1];[g0]palettegen=max_colors={colors}:stats_mode={mode}:reserve_transparent=0[pal];[g1][pal]paletteuse=dither={dither}:diff_mode=rectangle{}[g2]", if per { ":new=1" } else { "" }));
            args!["-map", "[g2]", "-loop", if times == 0 { 0 } else if times == 1 { -1 } else { times - 1 }]
        }
        "webp" => args!["-map", "[v1]", "-c:v", "libwebp_anim", "-quality", num_in(&p, "webpq", 75.0, 1.0, 100.0) as i64, "-loop", times],
        "apng" => args!["-map", "[v1]", "-c:v", "apng", "-plays", times, "-f", "apng"],
        _ => args!["-map", "[v1]", "-c:v", "libx264", "-crf", "20", "-preset", "medium", "-pix_fmt", "yuv420p", "-movflags", "+faststart"],
    };
    Ok(([e.args(), tail, args!["-an", out]].concat(), e.dur * if bounce { 2.0 } else { 1.0 }))
}

// ---------------------------------------------------------------- joining
pub fn join_cmd(infos: &[Info], p: &Value, fmt: &str, out: &str) -> Res<(Args, f64)> {
    let video = VIDEO_OUT.contains(&fmt);
    let shortest = infos.iter().map(|i| i.duration).fold(f64::MAX, f64::min);
    let fade = num_in(p, "crossfade", 0.0, 0.0, 10.0).min(shortest / 2.05);
    let (mut a, mut gr): (Args, Args) = (vec![], vec![]);
    for i in infos { a.extend(args!["-i", i.path]) }
    let n = infos.len();
    if video {
        if infos.iter().any(|i| i.kind != "video") { say!("To join as a video, every file has to be a video") }
        let (w, h) = (even(infos[0].w as f64), even(infos[0].h as f64));
        let fps = infos.iter().map(|i| i.fps).fold(0.0, f64::max).min(60.0);
        for (k, i) in infos.iter().enumerate() {
            gr.push(format!("[{k}:v:0]scale={w}:{h}:force_original_aspect_ratio=decrease:flags=lanczos,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps={},format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS,trim=duration={:.4}[v{k}]", g(fps), i.duration));
        }
    }
    for (k, i) in infos.iter().enumerate() {
        if i.sound() { gr.push(format!("[{k}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS,apad,atrim=duration={:.4}[a{k}]", i.duration)) }
        else if video { gr.push(format!("anullsrc=r=48000:cl=stereo,atrim=duration={:.4}[a{k}]", i.duration)) } else { say!("{} has no sound", i.name) }
    }
    let (mut t, mut va, mut aa) = (infos.iter().map(|i| i.duration).sum::<f64>(), s("[vx]"), s("[ax]"));
    if fade > 0.02 {
        (t, va, aa) = (infos[0].duration, s("[v0]"), s("[a0]"));
        for k in 1..n {
            if video { gr.push(format!("{va}[v{k}]xfade=transition=fade:duration={fade:.3}:offset={:.4}[vx{k}]", t - fade)); va = format!("[vx{k}]") }
            gr.push(format!("{aa}[a{k}]acrossfade=d={fade:.3}:c1=qsin:c2=qsin[ax{k}]"));
            aa = format!("[ax{k}]");
            t += infos[k].duration - fade;
        }
    } else if video { gr.push((0..n).map(|k| format!("[v{k}][a{k}]")).collect::<String>() + &format!("concat=n={n}:v=1:a=1[vx][ax]")) }
    else { gr.push((0..n).map(|k| format!("[a{k}]")).collect::<String>() + &format!("concat=n={n}:v=0:a=1[ax]")) }
    let base = Info { channels: 2, rate: 48000, ..infos[0].clone() };
    a.extend(args!["-filter_complex", gr.join(";")]);
    if video { a.extend(args!["-map", va]) }
    a.extend(args!["-map", aa]);
    if video { a.extend(venc(fmt, p, &base, false)); a.extend(vaudio(fmt, p, &base)) } else { a.extend(aenc(fmt, p, &base)) }
    a.extend(args!["-map_metadata", "-1", out]);
    Ok((a, t))
}
