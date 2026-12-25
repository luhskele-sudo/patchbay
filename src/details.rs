//! Everything a file says about itself, in readable groups.
use crate::{env, images, jobs::Job, media::{self, re, Info, IMAGE_EXT}, say, tags::{self, file::*, id3::Body, Tag}, util::*};
use md5::Digest;
use serde_json::{json, Value};
use std::{fs::{self, File}, io::Read, path::{Path, PathBuf}, time::SystemTime};

type Rows = Vec<(String, String)>;
#[derive(Default)]
struct Group { name: String, rows: Rows, closed: bool, private: bool, cover: bool, tags: bool }
impl Group { fn new(n: impl Into<String>, rows: Rows) -> Self { Group { name: n.into(), rows, ..Default::default() } } }
fn r(k: impl Into<String>, v: impl std::fmt::Display) -> (String, String) { (k.into(), v.to_string()) }

fn sniff(h: &[u8]) -> (String, &'static [&'static str]) {
    let g = |a: usize, b: usize| h.get(a..b).unwrap_or(&[]);
    if g(0, 4) == b"RIFF" { return match g(8, 12) { b"WAVE" => (s("WAV audio"), &["wav"]), b"WEBP" => (s("WebP picture"), &["webp"]), b"AVI " => (s("AVI video"), &["avi"]), _ => (s("RIFF file"), &[]) } }
    if g(4, 8) == b"ftyp" {
        let b = latin(g(8, 12)); let b = b.trim_matches(|c| c == ' ' || c == '\0');
        if ["heic", "heix", "mif1", "hevc"].contains(&b) { return (s("HEIC picture"), &["heic", "heif"]) }
        if ["avif", "avis"].contains(&b) { return (s("AVIF picture"), &["avif"]) }
        return (format!("MPEG-4 container ({b})"), &["mp4", "m4a", "m4v", "m4b", "mov", "3gp", "m4r", "alac"]);
    }
    let magic: &[(&[u8], &str, &'static [&'static str])] = &[(b"ID3", "MP3 with ID3 tags", &["mp3"]), (b"fLaC", "FLAC audio", &["flac"]), (b"OggS", "Ogg container", &["ogg", "oga", "opus", "ogv", "spx"]), (b"\x89PNG", "PNG picture", &["png", "apng"]), (b"\xff\xd8\xff", "JPEG picture", &["jpg", "jpeg", "jfif"]), (b"GIF8", "GIF picture", &["gif"]),
        (b"\x1aE\xdf\xa3", "Matroska or WebM", &["mkv", "webm", "mka", "weba"]), (b"BM", "BMP picture", &["bmp"]), (b"\x30\x26\xb2\x75", "Windows Media", &["wma", "wmv", "asf"]), (b"II*\0", "TIFF picture", &["tif", "tiff"]), (b"MM\0*", "TIFF picture", &["tif", "tiff"]), (b"FORM", "AIFF audio", &["aif", "aiff"]),
        (b"MAC ", "Monkey's Audio", &["ape"]), (b"wvpk", "WavPack audio", &["wv"]), (b"\0\0\x01\0", "Icon", &["ico"]), (b"FLV", "Flash video", &["flv"]), (b"%PDF", "PDF document", &["pdf"]), (b"8BPS", "Photoshop document", &["psd"])];
    if let Some(m) = magic.iter().find(|m| h.starts_with(m.0)) { return (s(m.1), m.2) }
    if h.len() > 2 && h[0] == 0xFF && h[1] & 0xE0 == 0xE0 { return if h[1] & 6 == 0 { (s("AAC audio (ADTS)"), &["aac"]) } else { (s("MPEG audio"), &["mp3", "mp2"]) } }
    (s(""), &[])
}
fn when(t: std::io::Result<SystemTime>) -> String { t.map_or(s(""), |t| chrono::DateTime::<chrono::Local>::from(t).format("%Y-%m-%d %H:%M:%S").to_string()) }
fn long(t: &str) -> String { let t = t.replace('\0', ""); let t = t.trim(); let n = t.chars().count(); if n > 6000 { format!("{}… ({} characters)", cut(t, 6000), commas(n as u64)) } else { s(t) } }
fn bytes(b: &[u8]) -> String {
    let t = latin(b); let t = t.trim_matches(|c| c == '\0' || c == ' ');
    if !t.is_empty() && t.bytes().all(|c| (32..127).contains(&c)) { return s(t) }
    if b.len() > 24 { format!("(binary, {} bytes)", commas(b.len() as u64)) } else { b.iter().map(|x| format!("{x:02x}")).collect::<Vec<_>>().join(" ") }
}
fn many(v: Vec<String>) -> String { let n = v.len(); v.into_iter().take(64).collect::<Vec<_>>().join(", ") + &if n > 64 { format!(" and {} more", n - 64) } else { s("") } }
fn size(n: f64) -> String { let (mut n, mut i) = (n, 0); while n >= 1024.0 && i < 3 { n /= 1024.0; i += 1 } if i == 0 { format!("{n:.0} bytes") } else { format!("{n:.2} {}", ["", "KB", "MB", "GB"][i]) } }

fn file_group(path: &str) -> Res<Group> {
    let m = fs::metadata(path)?;
    let mut h = vec![]; File::open(path)?.take(16).read_to_end(&mut h)?;
    let (kind, exts) = sniff(&h);
    let ext = ext_of(path);
    let mut o = vec![r("Name", name_of(path)), r("Folder", Path::new(path).parent().map_or(s(""), |p| p.to_string_lossy().into_owned())), r("Size", format!("{} ({} bytes)", size(m.len() as f64), commas(m.len()))), r("Contents", if kind.is_empty() { "Not recognised from its first bytes" } else { &kind })];
    if !exts.is_empty() && !exts.contains(&ext.as_str()) { o.push(r("Warning", format!("The name ends in .{ext}, but the contents are {kind}"))) }
    o.extend([r("Modified", when(m.modified())), r("Created", when(m.created())), r("Last opened", when(m.accessed())), r("Read-only", if m.permissions().readonly() { "Yes" } else { "No" })]);
    Ok(Group::new("File", o))
}

fn clock(t: f64) -> String { format!("{}:{:02}:{:05.2}", (t / 3600.0) as i64, (t % 3600.0 / 60.0) as i64, t % 60.0) }
fn ff_groups(path: &str) -> Res<Vec<Group>> {
    let (_, _, err) = env::ff_text(&["-i", path], 60)?;
    let Some(m) = re!(r"Input #0, (.+?), from '").captures(&err) else { return Ok(vec![]) };
    let mut out = vec![Group::new("Container", vec![r("Format", &m[1])])];
    let (mut cur, mut chap, mut in_chap) = (0usize, None::<usize>, false);
    for l in err[m.get(0).unwrap().start()..].lines().skip(1) {
        let t = l.trim();
        if t.is_empty() || ["Metadata:", "Side data:", "Chapters:"].contains(&t) || t.starts_with("At least one output") { continue }
        if let Some(d) = re!(r"^Duration: ([^,]+)(?:, start: ([^,]+))?(?:, bitrate: (.+))?").captures(t) {
            for (i, k) in ["Duration", "Starts at", "Overall bitrate"].iter().enumerate() { if let Some(v) = d.get(i + 1).filter(|v| v.as_str() != "N/A") { out[cur].rows.push(r(*k, v.as_str())) } }
        } else if let Some(c) = re!(r"^Stream #0:(\d+)(?:\[(0x\w+)\])?(?:\((\w+)\))?: (\w+): (.+)").captures(t) {
            let mut g = Group::new(format!("Stream {}, {}", c[1].parse::<u32>().unwrap_or(0) + 1, c[4].to_lowercase()), vec![]);
            if let Some(l) = c.get(3).filter(|l| l.as_str() != "und") { g.rows.push(r("Language", l.as_str())) }
            g.rows.extend(stream(&c[4], &c[5]));
            if let Some(i) = c.get(2) { g.rows.push(r("Stream ID", i.as_str())) }
            out.push(g); cur = out.len() - 1; in_chap = false;
        } else if let Some(c) = re!(r"^Chapter #0:(\d+): start ([\d.]+), end ([\d.]+)").captures(t) {
            let i = *chap.get_or_insert_with(|| { out.push(Group::new("Chapters", vec![])); out.len() - 1 });
            let n = |k: usize| c[k].parse::<f64>().unwrap_or(0.0);
            out[i].rows.push(r(format!("Chapter {}", n(1) as i64 + 1), format!("{} to {}", clock(n(2)), clock(n(3)))));
            in_chap = true;
        } else if let Some(c) = re!(r"^([^:]{1,60}?)\s*: ?(.*)").captures(t) {
            if !in_chap { out[cur].rows.push(r(c[1].trim(), &c[2])) } else if c[1].trim() == "title" { if let Some(l) = chap.and_then(|i| out[i].rows.last_mut()) { l.1 = format!("{}, {}", l.1, &c[2]) } }
        }
    }
    Ok(out)
}
/// Splits at commas that aren't inside brackets.
fn outside(t: &str) -> Vec<String> {
    let (mut o, mut depth, mut cur) = (vec![], 0i32, s(""));
    for c in t.chars() { match c { '(' | '[' => { depth += 1; cur.push(c) } ')' | ']' => { depth -= 1; cur.push(c) } ',' if depth <= 0 => o.push(std::mem::take(&mut cur)), _ => cur.push(c) } }
    o.push(cur);
    o.into_iter().map(|x| s(x.trim())).collect()
}
fn stream(typ: &str, desc: &str) -> Rows {
    let parts = outside(desc);
    let mut o = vec![r("Codec", &parts[0])];
    for p in &parts[1..] {
        if let Some(m) = re!(r"^(\d+) Hz$").captures(p) { o.push(r("Sample rate", format!("{} Hz", commas(m[1].parse().unwrap_or(0))))) }
        else if re!(r"^[\d.]+ kb/s").is_match(p) { o.push(r("Bitrate", p.replace("kb/s", "kbps"))) }
        else if let Some(m) = re!(r"^(\d+)x(\d+)(?: \[SAR (\S+) DAR (\S+)\])?").captures(p) { o.push(r("Dimensions", format!("{} × {}", &m[1], &m[2]))); if let (Some(a), Some(b)) = (m.get(3), m.get(4)) { o.push(r("Pixel shape", a.as_str())); o.push(r("Display shape", b.as_str())) } }
        else if re!(r"^[\d.]+k? fps").is_match(p) { o.push(r("Frame rate", p)) }
        else if re!(r" tb[rnc]\b").is_match(p) { o.push(r("Time base", p)) }
        else if typ == "Audio" && re!(r"^(mono|stereo|\d\.\d|\d+ channels|quad|hexagonal|octagonal)").is_match(p) { o.push(r("Channels", p)) }
        else if typ == "Audio" && re!(r"^(s16|s24|s32|flt|dbl|u8|s64)").is_match(p) { o.push(r("Decoded as", p)) }
        else if typ == "Video" && re!(r"^(yuv|rgb|bgr|gbr|gray|pal8|nv|p0|ya|monob|monow|argb|rgba)").is_match(p) { o.push(r("Pixel format", p)) }
        else { o.push(r("Also", p)) }
    }
    o
}

// ---------------------------------------------------------------- music
/// What an MP3's first frame says, including the encoder's own notes.
fn mp3_rows(path: &str) -> Res<Rows> {
    let mut f = File::open(path)?;
    let at = tags::id3::front(&mut f, 0)? as u64;
    let d = read_at(&mut f, at, 8192)?;
    let mut o = vec![];
    let head = d.windows(4).position(|w| w[0] == 0xFF && w[1] & 0xE0 == 0xE0 && w[1] >> 3 & 3 != 1 && w[1] >> 1 & 3 != 0 && w[2] >> 4 != 15 && w[2] >> 2 & 3 != 3);
    let find = |t: &[u8]| d.windows(4).position(|w| w == t);
    let i = match (find(b"Xing"), find(b"Info")) { (Some(a), Some(b)) => Some(a.min(b)), (a, b) => a.or(b) };
    let mode = match i.filter(|i| d.len() >= i + 146) { Some(i) => {
        let v = &d[i..];
        let fl = be(&v[4..8]);
        let mut p = 8;
        let mut skip = |bit: u64, n: usize| { let a = p; if fl & bit != 0 { p += n; Some(a) } else { None } };
        let (fr, _, _, q) = (skip(1, 4), skip(2, 4), skip(4, 100), skip(8, 4));
        if let Some(a) = fr { o.push(r("Frames", commas(be(&v[a..a + 4])))) }
        if let Some(a) = q { o.push(r("VBR quality", be(&v[a..a + 4]))) }
        let t = &v[p..p + 9];
        let mut m = if &v[..4] == b"Xing" { "Variable (VBR)" } else { "Constant (CBR)" };
        if [&b"LAME"[..], b"Lavf", b"Lavc", b"L3.9", b"GOGO"].contains(&&t[..4]) {
            o.push(r("Encoder tag", latin(t).trim_matches(|c| c == '\0' || c == ' ')));
            if v[p + 10] > 0 { o.push(r("Low-pass set by encoder", format!("{} Hz", commas(v[p + 10] as u64 * 100)))) }
            let dl = be(&v[p + 21..p + 24]);
            if dl > 0 { o.push(r("Encoder delay and padding", format!("{} and {} samples", dl >> 12, dl & 4095))) }
            m = match v[p + 9] & 15 { 1 | 8 => "Constant (CBR)", 2 | 9 => "Average (ABR)", 3..=6 => "Variable (VBR)", _ => m };
        }
        m } None => "Unknown, probably constant" };
    if let Some(h) = head {
        let b = &d[h..];
        o.insert(0, r("Layer", 4 - (b[1] >> 1 & 3)));
        o.insert(0, r("MPEG version", match b[1] >> 3 & 3 { 3 => "1", 2 => "2", _ => "2.5" }));
        o.insert(0, r("Channel mode", ["Stereo", "Joint stereo", "Dual channel", "Mono"][(b[3] >> 6) as usize]));
        o.insert(0, r("Bitrate mode", mode));
    }
    Ok(o)
}
fn tag_groups(path: &str) -> Res<Vec<Group>> {
    let Ok(t) = tags::open(path) else { return Ok(vec![]) };
    let mut out = vec![];
    let ext = ext_of(path);
    let mut rows = if ext == "mp3" || ext == "mp2" { mp3_rows(path).unwrap_or_default() } else { vec![] };
    if let Tag::Vorbis(v) = &t { if v.home == tags::vorbis::Home::Flac {
        if let Ok((b, ..)) = tags::vorbis::blocks(&mut File::open(path)?) { if let Some(i) = b.iter().find(|b| b.0 == 0 && b.1.len() >= 34) {
            let d = &i.1;
            rows.extend([r("Bit depth", ((d[12] & 1) << 4 | d[13] >> 4) + 1), r("Samples", commas((d[13] as u64 & 15) << 32 | be(&d[14..18]))), r("Audio MD5 in header", d[18..34].iter().map(|x| format!("{x:02x}")).collect::<String>()), r("Block size", be(&d[2..4]))]);
        } }
    } }
    if rows.is_empty() { if let Some(b) = tags::props(path, &t).bits { rows.push(r("Bit depth", b)) } }
    if !rows.is_empty() { out.push(Group::new("Encoding", rows)) }
    let f = tags::fields(&t);
    if !f.is_empty() { out.push(Group { tags: true, ..Group::new("Song tags", f.iter().map(|(k, v)| r(k.as_str(), long(v.as_str().unwrap_or("")))).collect()) }) }
    let mut raw: Rows = vec![];
    match &t {
        Tag::Id3(t) => {
            if t.had { raw.push(r("Version", format!("2.{}.0", t.major))) }
            for f in &t.frames { raw.push((tags::id3::Tag::key(f), match &f.body { Body::Pic { .. } => s("(picture)"), Body::Text(_, v) => many(v.clone()), Body::Own { vals, .. } => many(vals.clone()), Body::Note { text, .. } => long(text), Body::Url(u) | Body::OwnUrl { url: u, .. } => s(u), Body::Raw(b) => bytes(b) })) }
        }
        Tag::Mp4(t) => for i in &t.items { raw.push((i.key.clone(), if i.key == "covr" { s("(picture)") } else { many(i.vals.iter().map(|v| match (i.key.as_str(), v.0) { ("trkn" | "disk", _) => { let p = tags::mp4::pair(v); format!("{}, {}", p.0, p.1) } (_, 1 | 2) => long(&tags::mp4::text(v)), (_, 21 | 0) if v.1.len() <= 8 => tags::mp4::int(v).to_string(), _ => bytes(&v.1) }).collect()) })) },
        Tag::Vorbis(t) => { raw.push(r("Vendor", &t.vendor)); for (k, v) in &t.items { raw.push((k.clone(), if k.eq_ignore_ascii_case("metadata_block_picture") { s("(picture)") } else { long(v) })) } }
        Tag::Asf(t) => for a in &t.items { raw.push((a.name.clone(), if a.name.eq_ignore_ascii_case("WM/Picture") { s("(picture)") } else { long(&tags::asf_text(&a.val)) })) },
        Tag::Ape(t) => for i in &t.items { raw.push((i.key.clone(), if i.key.to_lowercase().starts_with("cover art") { s("(picture)") } else if i.binary() { bytes(&i.data) } else { many(i.vals()) })) },
    }
    if !raw.is_empty() { out.push(Group { closed: true, ..Group::new("Raw tags", raw) }) }
    if let Some((d, m)) = tags::picture(&t) { let (w, h) = images::size_of(&d); out.push(Group { cover: true, ..Group::new("Cover picture", vec![r("Dimensions", format!("{w} × {h}")), r("Type", m), r("Size", size(d.len() as f64))]) }) }
    if let Some(d) = tags::moving(&t) { out.push(Group::new("Moving cover", vec![r("Type", if crate::moving::kind(&d) == Some("gif") { "GIF" } else { "Video" }), r("Size", size(d.len() as f64))])) }
    Ok(out)
}

// ---------------------------------------------------------------- pictures
fn exif_text(v: &exif::Value) -> String {
    use exif::Value as V;
    let j = |v: Vec<String>| many(v);
    match v {
        V::Ascii(a) => long(&a.iter().map(|b| String::from_utf8_lossy(b).into_owned()).collect::<Vec<_>>().join(", ")),
        V::Byte(b) => if b.len() == 1 { b[0].to_string() } else { bytes(b) }, V::Undefined(b, _) => bytes(b),
        V::Short(a) => j(a.iter().map(|x| x.to_string()).collect()), V::Long(a) => j(a.iter().map(|x| x.to_string()).collect()), V::SByte(a) => j(a.iter().map(|x| x.to_string()).collect()), V::SShort(a) => j(a.iter().map(|x| x.to_string()).collect()), V::SLong(a) => j(a.iter().map(|x| x.to_string()).collect()),
        V::Rational(a) => j(a.iter().map(|x| if x.denom == 0 { s("undefined") } else { g(x.to_f64()) }).collect()), V::SRational(a) => j(a.iter().map(|x| if x.denom == 0 { s("undefined") } else { g(x.to_f64()) }).collect()),
        V::Float(a) => j(a.iter().map(|x| g(*x as f64)).collect()), V::Double(a) => j(a.iter().map(|x| g(*x)).collect()), _ => s("(unreadable)"),
    }
}
fn icc_rows(d: &[u8]) -> Rows {
    let tag = |id: &[u8]| -> Option<String> {
        for i in 0..be(d.get(128..132)?) as usize {
            let e = d.get(132 + i * 12..144 + i * 12)?;
            if &e[..4] != id { continue }
            let b = d.get(be(&e[4..8]) as usize..)?.get(..be(&e[8..12]) as usize)?;
            return Some(match b.get(..4)? { b"desc" => latin(b.get(12..12 + be(b.get(8..12)?) as usize)?), b"text" => latin(&b[8..]), b"mluc" => utf16(b.get(be(b.get(24..28)?) as usize..)?.get(..be(b.get(20..24)?) as usize)?, true), _ => return None }.trim_matches(|c: char| c == '\0' || c.is_whitespace()).into());
        }
        None
    };
    let mut o = vec![];
    if let Some(t) = tag(b"desc") { o.push(r("Profile", t)) }
    if let Some(t) = tag(b"cprt") { o.push(r("Copyright", t)) }
    o.push(r("Size", size(d.len() as f64)));
    o
}
fn png_chunks(d: &[u8]) -> Vec<(&[u8], usize, &[u8])> { let (mut a, mut o) = (8, vec![]); while a + 8 <= d.len() { let n = be(&d[a..a + 4]) as usize; o.push((&d[a + 4..a + 8], a, d.get(a + 8..a + 8 + n).unwrap_or(&[]))); a += 12 + n } o }
fn unzip(d: &[u8]) -> String { let mut o = vec![]; let _ = flate2::read::ZlibDecoder::new(d).take(4_000_000).read_to_end(&mut o); String::from_utf8_lossy(&o).into_owned() }
fn image_groups(path: &str) -> Res<Vec<Group>> {
    let d = fs::read(path)?;
    let p = images::probe(path)?;
    let (w, h) = if p.w > 0 { let z = images::size_of(&d); if z.0 > 0 { z } else { (p.w, p.h) } } else { (0, 0) };
    let long_name = match p.format { "PNG" => "Portable network graphics", "JPEG" => "JPEG (ISO 10918)", "GIF" => "Compuserve GIF", "WEBP" => "WebP image", "TIFF" => "Adobe TIFF", "BMP" => "Windows Bitmap", "ICO" => "Windows Icon", "HEIF" => "HEIF container", "AVIF" => "AVIF (AV1 picture)", x => x };
    let pic = images::load_bytes(&d, &ext_of(path), Some(path)).ok();
    let mut rows = vec![r("Format", long_name), r("Dimensions", format!("{w} × {h}")), r("Megapixels", format!("{:.2}", w as f64 * h as f64 / 1e6))];
    if let Some(x) = &pic {
        let sof = if p.format == "JPEG" { images::jpeg_sections(&d).iter().find(|x| (0xC0..=0xCF).contains(&x.0) && ![0xC4, 0xC8, 0xCC].contains(&x.0)).and_then(|x| d.get(x.1 + 9).copied()) } else { None };
        rows.push(r("Colour mode", match (sof, p.format, d.get(25)) { (Some(1), ..) | (_, "PNG", Some(0)) => "Greyscale", (Some(4), ..) => "CMYK", (_, "PNG", Some(3)) | (_, "GIF", _) => "Palette", (_, "PNG", Some(4)) => "Greyscale with transparency", _ if x.im.color().has_alpha() => "RGB with transparency", _ => "RGB" }));
    }
    if p.frames > 1 { rows.push(r("Frames", p.frames)) }
    let jpg = p.format == "JPEG";
    let sect = if jpg { images::jpeg_sections(&d) } else { vec![] };
    let body = |(_, a, n): &(u8, usize, usize)| d.get(a + 4..a + 2 + n).unwrap_or(&[]);
    if let Some(b) = sect.iter().filter(|x| x.0 == 0xE0).map(body).find(|b| b.starts_with(b"JFIF\0") && b.len() >= 12) { let k = match b[7] { 1 => 1.0, 2 => 2.54, _ => 0.0 }; if k > 0.0 { rows.push(r("Resolution", format!("{} × {} dpi", g((be(&b[8..10]) as f64 * k * 10.0).round() / 10.0), g((be(&b[10..12]) as f64 * k * 10.0).round() / 10.0)))) } }
    if p.format == "PNG" { if let Some(c) = png_chunks(&d).iter().find(|c| c.0 == b"pHYs" && c.2.len() == 9 && c.2[8] == 1) { let f = |a: usize| g((be(&c.2[a..a + 4]) as f64 * 0.0254 * 10.0).round() / 10.0); rows.push(r("Resolution", format!("{} × {} dpi", f(0), f(4)))) } }
    if let Some(q) = images::jpeg_quality(&d) { rows.push(r("Estimated JPEG quality", format!("{q} out of 100"))) }
    if jpg { rows.push(r("Progressive", if sect.iter().any(|x| x.0 == 0xC2) { "Yes" } else { "No" })) }
    let mut out = vec![Group::new("Picture", rows)];
    // camera details, straight from the file so the orientation is shown as stored
    let raw: Vec<u8> = if jpg { sect.iter().filter(|x| x.0 == 0xE1).map(body).find_map(|b| b.strip_prefix(b"Exif\0\0")).unwrap_or(&[]).to_vec() } else if p.format == "PNG" { png_chunks(&d).iter().find(|c| c.0 == b"eXIf").map_or(vec![], |c| c.2.to_vec()) }
        else if p.format == "WEBP" { images::riff(&d).iter().find(|c| &c.0 == b"EXIF").map_or(vec![], |c| c.1.strip_prefix(b"Exif\0\0").unwrap_or(c.1).to_vec()) } else if p.format == "TIFF" { d.clone() } else { pic.as_ref().map_or(vec![], |p| p.exif.clone()) };
    if !raw.is_empty() { if let Ok(e) = exif::Reader::new().read_raw(raw) {
        use exif::{Context as C, In, Tag as T};
        for (title, ctx) in [("EXIF", C::Tiff), ("Camera settings", C::Exif), ("Location", C::Gps), ("EXIF compatibility", C::Interop)] {
            let mut rows: Rows = e.fields().filter(|f| f.ifd_num == In::PRIMARY && f.tag.context() == ctx && ![0x8769, 0x8825, 0xA005].contains(&f.tag.number())).map(|f| { let n = f.tag.to_string(); (if n.starts_with("Tag(") { format!("Tag 0x{:04x}", f.tag.number()) } else { n }, exif_text(&f.value)) }).collect();
            if ctx == C::Gps && !rows.is_empty() {
                let deg = |t: T, rf: T, neg: &str| -> Option<f64> { let exif::Value::Rational(v) = &e.get_field(t, In::PRIMARY)?.value else { return None }; if v.iter().any(|x| x.denom == 0) { return None } let x: f64 = v.iter().take(3).enumerate().map(|(i, x)| x.to_f64() / 60f64.powi(i as i32)).sum(); Some(if e.get_field(rf, In::PRIMARY).map_or(false, |f| exif_text(&f.value) == neg) { -x } else { x }) };
                if let (Some(a), Some(b)) = (deg(T::GPSLatitude, T::GPSLatitudeRef, "S"), deg(T::GPSLongitude, T::GPSLongitudeRef, "W")) { rows.insert(0, r("Coordinates", format!("{a:.6}, {b:.6}"))) }
            }
            if !rows.is_empty() { out.push(Group { private: ctx == C::Gps, ..Group::new(title, rows) }) }
        }
    } }
    if let Some(p) = pic.as_ref().filter(|p| !p.icc.is_empty()) { out.push(Group::new("Colour profile", icc_rows(&p.icc))) }
    let mut extra: Rows = vec![];
    let mut xmp = s("");
    if jpg {
        for b in sect.iter().filter(|x| x.0 == 0xE1).map(body) { if let Some(x) = b.strip_prefix(b"http://ns.adobe.com/xap/1.0/\0") { xmp = String::from_utf8_lossy(x).into_owned() } }
        for b in sect.iter().filter(|x| x.0 == 0xFE).map(body) { extra.push(r("comment", long(&String::from_utf8_lossy(b)))) }
    } else if p.format == "WEBP" { if let Some(c) = images::riff(&d).iter().find(|c| &c.0 == b"XMP ") { xmp = String::from_utf8_lossy(c.1).into_owned() } }
    if p.format == "GIF" || (p.format == "WEBP" && p.frames > 1) {
        let loops = if p.format == "GIF" { d.windows(11).position(|w| w == b"NETSCAPE2.0").and_then(|a| d.get(a + 13..a + 15)).map(le) } else { images::riff(&d).iter().find(|c| &c.0 == b"ANIM").and_then(|c| c.1.get(4..6)).map(le) };
        if p.frames > 1 { extra.push(r("Plays", match loops { Some(0) => s("Forever"), Some(1) if p.format == "WEBP" => s("Once"), None => s("Once"), Some(n) => format!("{} times", if p.format == "GIF" { n + 1 } else { n }) })) }
        if p.format == "GIF" { if let Some(a) = d.windows(2).position(|w| w == [0x21, 0xFE]) { let n = *d.get(a + 2).unwrap_or(&0) as usize; if let Some(c) = d.get(a + 3..a + 3 + n).filter(|c| n > 3 && d.get(a + 3 + n) == Some(&0) && c.is_ascii()) { extra.push(r("comment", latin(c))) } } }
    }
    if p.format == "PNG" {
        for (id, _, b) in png_chunks(&d) {
            if id == b"gAMA" && b.len() == 4 { extra.push(r("gamma", g(be(b) as f64 / 1e5))); continue }
            let Some(k) = b.iter().position(|c| *c == 0).filter(|_| [&b"tEXt"[..], b"zTXt", b"iTXt"].contains(&id)) else { continue };
            let (key, v) = (latin(&b[..k]), &b[k + 1..]);
            let t = match id { b"tEXt" => latin(v), b"zTXt" => unzip(v.get(1..).unwrap_or(&[])), _ => { let q = v.first() == Some(&1); let mut n = 0; let at = v.iter().enumerate().skip(2).find(|(_, c)| { if **c == 0 { n += 1 } n == 2 }).map_or(v.len(), |x| x.0 + 1); if q { unzip(&v[at..]) } else { String::from_utf8_lossy(&v[at..]).into_owned() } } };
            if key == "XML:com.adobe.xmp" { xmp = t } else { extra.push((key, long(&t))) }
        }
    }
    if !xmp.is_empty() {
        let skip = |k: &str| k.starts_with("xmlns") || k.starts_with("rdf") || k.starts_with("x:");
        let mut rows: Rows = re!(r#"\s([\w-]+:[\w-]+)="([^"]*)""#).captures_iter(&xmp).filter(|c| !skip(&c[1])).map(|c| r(&c[1], long(&c[2]))).collect();
        for c in re!(r"<([\w-]+:[\w-]+)(?:\s[^>]*)?>").captures_iter(&xmp) {
            if skip(&c[1]) { continue }
            let end = format!("</{}>", &c[1]);
            let a = c.get(0).unwrap().end();
            if let Some(n) = xmp[a..].find(&end) { let v = re!(r"\s*<[^>]+>\s*").replace_all(&xmp[a..a + n], " ").trim().to_string(); if !v.is_empty() { rows.push(r(&c[1], long(&v))) } }
        }
        if !rows.is_empty() { out.push(Group::new("XMP", rows)) }
    }
    if !extra.is_empty() { out.push(Group::new("Embedded text and extras", extra)) }
    Ok(out)
}

// ---------------------------------------------------------------- the file's building blocks
fn boxes(f: &mut File, mut a: u64, end: u64, depth: usize, o: &mut Rows) -> Res<()> {
    while a + 8 <= end && o.len() < 160 {
        let b = read_at(f, a, 16)?;
        if b.len() < 8 { break }
        let (mut n, t, mut h) = (be(&b[..4]), b[4..8].to_vec(), 8);
        if n == 1 && b.len() == 16 { n = be(&b[8..16]); h = 16 } else if n == 0 { n = end - a }
        if n < h || !t.iter().all(|c| (32..127).contains(c) || *c == 0xA9) { break }
        o.push((format!("{}{}", "  ".repeat(depth), latin(&t)), format!("{} bytes at {}", commas(n), commas(a))));
        match &t[..] { b"moov" | b"trak" | b"mdia" | b"minf" | b"udta" | b"stbl" | b"edts" | b"ilst" => boxes(f, a + h, a + n, depth + 1, o)?, b"meta" => boxes(f, a + h + 4, a + n, depth + 1, o)?, _ => {} }
        a += n;
    }
    Ok(())
}
fn structure(path: &str) -> Res<Vec<Group>> {
    let mut f = File::open(path)?;
    let size = f.metadata()?.len();
    let h = read_at(&mut f, 0, 12)?;
    let mut o: Rows = vec![];
    let at = |n: u64, a: u64| format!("{} bytes at {}", commas(n), commas(a));
    if h.get(4..8) == Some(b"ftyp") { boxes(&mut f, 0, size, 0, &mut o)? }
    else if h.starts_with(b"RIFF") || h.starts_with(b"FORM") { for (id, a, n) in tags::id3::chunks(&mut f, h[0] == b'F')?.into_iter().take(160) { o.push((latin(&id), at(n, a - 8))) } }
    else if h.starts_with(b"\x89PNG") { let mut a = 8; while a + 8 <= size && o.len() < 160 { let b = read_at(&mut f, a, 8)?; if b.len() < 8 { break } let n = be(&b[..4]); o.push((latin(&b[4..]), at(n, a))); a += 12 + n } }
    else if h.starts_with(b"fLaC") { let mut a = 4; loop { let b = read_at(&mut f, a, 4)?; if b.len() < 4 { break } let (t, n) = ((b[0] & 127) as usize, be(&b[1..])); o.push((["STREAMINFO", "PADDING", "APPLICATION", "SEEKTABLE", "VORBIS_COMMENT", "CUESHEET", "PICTURE"].get(t).map_or_else(|| format!("Block {t}"), |x| s(x)), at(n, a))); a += 4 + n; if b[0] & 128 != 0 { break } } }
    else if h.starts_with(b"\xff\xd8") {
        let d = read_at(&mut f, 0, 20_000_000)?;
        for (m, a, n) in images::jpeg_sections(&d).into_iter().take(160) {
            let name = match m { 0xE0..=0xEF => format!("APP{} {}", m - 0xE0, latin(d.get(a + 4..(a + 12).min(d.len())).unwrap_or(&[]).split(|c| *c == 0).next().unwrap_or(&[]))), 0xDB => s("Quantisation table"), 0xC4 => s("Huffman table"), 0xC0 => s("Frame"), 0xC2 => s("Progressive frame"), 0xDA => s("Picture data"), 0xFE => s("Comment"), 0xDD => s("Restart interval"), _ => format!("Marker {m:02X}") };
            o.push((name, at(n as u64, a as u64)));
        }
    }
    Ok(if o.is_empty() { vec![] } else { vec![Group { closed: true, ..Group::new("File structure", o) }] })
}

// ---------------------------------------------------------------- ExifTool, when the person has it
pub fn exiftool() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("PATCHBAY_EXIFTOOL") { return Some(p.into()) }
    let name = if cfg!(windows) { "exiftool.exe" } else { "exiftool" };
    let mut all: Vec<PathBuf> = std::env::var_os("PATH").map_or(vec![], |p| std::env::split_paths(&p).map(|d| d.join(name)).collect());
    if cfg!(windows) {
        all.extend([r"C:\exiftool\exiftool.exe", r"C:\Program Files\exiftool\exiftool.exe", r"C:\Windows\exiftool.exe"].map(PathBuf::from));
        if let Some(l) = std::env::var_os("LOCALAPPDATA") { all.push(PathBuf::from(l).join(r"Programs\ExifTool\ExifTool.exe")) }
    }
    all.into_iter().find(|p| p.is_file())
}
fn exiftool_groups(path: &str) -> Res<Vec<Group>> {
    let Some(exe) = exiftool() else { return Ok(vec![]) };
    let Some(v) = env::output_of(&exe, &["-j", "-G1", "-a", "-u", "-charset", "filename=utf8", "-@", "-"], format!("{path}\n").as_bytes(), 60).and_then(|o| serde_json::from_slice::<Value>(&o).ok()) else { return Ok(vec![]) };
    let Some(o) = v.get(0).and_then(|x| x.as_object()) else { return Ok(vec![]) };
    Ok(vec![Group::new("ExifTool", o.iter().filter(|(k, _)| *k != "SourceFile").map(|(k, v)| (k.clone(), long(&match v { Value::Bool(b) => s(if *b { "True" } else { "False" }), Value::Array(a) => a.iter().map(plain).collect::<Vec<_>>().join(", "), v => plain(v) }))).collect())])
}

pub fn read(path: &str) -> Res<Value> {
    let mut out = vec![file_group(path)?];
    let mut todo: Vec<(&str, fn(&str) -> Res<Vec<Group>>)> = if IMAGE_EXT.contains(&ext_of(path).as_str()) { vec![("Picture", image_groups)] } else { vec![("Media", ff_groups)] };
    if todo[0].0 == "Media" && tags::can_tag(path) { todo.push(("Tag", tag_groups)) }
    todo.push(("Structure", structure));
    todo.push(("ExifTool", exiftool_groups));
    for (n, f) in todo {
        match std::panic::catch_unwind(|| f(path)) { Ok(Ok(g)) => out.extend(g), Ok(Err(e)) => out.push(Group::new("Couldn't be read", vec![r(n, cut(&e.to_string(), 160))])), Err(_) => out.push(Group::new("Couldn't be read", vec![r(n, "This part of the file is damaged")])) }
    }
    Ok(out.into_iter().filter_map(|g| {
        let rows: Vec<_> = g.rows.into_iter().filter(|x| !x.1.is_empty()).map(|x| json!([x.0, x.1])).collect();
        if rows.is_empty() { return None }
        let mut o = json!({"name": g.name, "rows": rows});
        for (k, v) in [("closed", g.closed), ("private", g.private), ("cover", g.cover), ("tags", g.tags)] { if v { o[k] = json!(true) } }
        Some(o)
    }).collect())
}
pub fn hashes(path: &str, audio: bool) -> Res<Value> {
    let (mut a, mut b, mut c) = (md5::Md5::new(), sha1::Sha1::new(), sha2::Sha256::new());
    let mut f = File::open(path)?;
    let mut buf = vec![0; 1 << 20];
    loop { let n = f.read(&mut buf)?; if n == 0 { break } a.update(&buf[..n]); b.update(&buf[..n]); c.update(&buf[..n]) }
    let hx = |d: &[u8]| d.iter().map(|x| format!("{x:02x}")).collect::<String>();
    let mut rows = vec![json!(["MD5", hx(&a.finalize())]), json!(["SHA-1", hx(&b.finalize())]), json!(["SHA-256", hx(&c.finalize())])];
    if audio { let (ok, o, _) = env::ff_text(&["-v", "error", "-i", path, "-map", "0:a:0", "-f", "md5", "-"], 900)?; if let Some((_, h)) = o.trim().split_once('=').filter(|_| ok) { rows.push(json!(["Sound only, MD5", h])) } }
    Ok(json!({"name": "Fingerprints", "rows": rows}))
}

// ---------------------------------------------------------------- a copy without the private parts
fn clean_jpeg(src: &str, out: &str) -> Res<()> {
    let d = fs::read(src)?;
    let sect = images::jpeg_sections(&d);
    let mut o = d[..2].to_vec();
    let turn = sect.iter().filter(|x| x.0 == 0xE1).filter_map(|(_, a, n)| d.get(a + 4..a + 2 + n)).find(|b| b.starts_with(b"Exif\0\0")).map_or(1, images::orientation);
    if turn > 1 {                                 // without this the photo would lie on its side
        let b = [b"Exif\0\0II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0".to_vec(), vec![turn, 0, 0, 0, 0, 0, 0, 0]].concat();
        o.extend([0xFF, 0xE1]); o.extend((b.len() as u16 + 2).to_be_bytes()); o.extend(b);
    }
    for (m, a, n) in sect {
        if m == 0xDA { o.extend(&d[a..]); break }
        let icc = m == 0xE2 && d.get(a + 4..a + 15) == Some(b"ICC_PROFILE");
        if icc || !((0xE1..=0xED).contains(&m) || m == 0xEF || m == 0xFE) { o.extend(&d[a..(a + 2 + n).min(d.len())]) }
    }
    Ok(fs::write(out, o)?)
}
fn clean_png(src: &str, out: &str) -> Res<()> {
    let d = fs::read(src)?;
    let mut o = d[..8].to_vec();
    for (id, a, b) in png_chunks(&d) { if ![&b"tEXt"[..], b"iTXt", b"zTXt", b"eXIf", b"tIME"].contains(&id) { o.extend(&d[a..(a + 12 + b.len()).min(d.len())]) } }
    Ok(fs::write(out, o)?)
}
pub fn clean(i: &Info, j: &Job, out: &str) -> Res<()> {
    if i.kind == "image" {
        return match i.ext.as_str() {
            "jpg" | "jpeg" | "jfif" => clean_jpeg(&i.path, out), "png" | "apng" => clean_png(&i.path, out),
            e => { let f = match e { "tif" => "tiff", "heif" => "heic", x => x }; if !images::OUTPUTS.contains(&f) { say!("Patchbay can read this kind of picture but not write it") } images::convert(&i.path, f, out, &json!({"strip": true, "imgq": 95})) }
        };
    }
    let mut a: Vec<String> = ["-i", &i.path, "-map", "0:V?", "-map", "0:a?"].map(s).to_vec();
    if i.ext == "mkv" { a.extend(["-map", "0:s?"].map(s)) }
    a.extend(["-c", "copy", "-map_metadata", "-1", "-map_chapters", "-1", "-fflags", "+bitexact", "-flags", "+bitexact", out].map(s));
    j.ff(&a, i.duration, 0.0, 1.0)?;
    if tags::can_tag(out) { if let Ok(mut t) = tags::open(out) { if !tags::fields(&t).is_empty() || tags::picture(&t).is_some() { tags::wipe(&mut t); let _ = tags::save(&t, out); } } }
    let _ = media::VIDEO_OUT;
    Ok(())
}
