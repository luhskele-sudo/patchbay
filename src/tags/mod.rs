//! Reading and writing song tags in every format, under one set of names.
pub mod ape;
pub mod asf;
pub mod file;
pub mod id3;
pub mod mp4;
pub mod vorbis;

use crate::{images, media, media::re, moving as film, say, util::*};
use file::*;
use id3::Body;
use lofty::{file::TaggedFileExt, config::ParseOptions, file::{AudioFile, FileType}, probe::Probe};
use serde_json::{json, Map, Value};
use std::{fs::{self, File}, time::UNIX_EPOCH};

pub const SEP: &str = "\\\\";          // several values in one field are shown as  one\\two
pub const EXTS: &[&str] = &["mp3", "mp2", "m4a", "m4b", "m4r", "mp4", "m4v", "flac", "ogg", "oga", "opus", "wma", "asf", "wmv", "wav", "aiff", "aif", "ape", "wv", "alac", "tta", "mpc", "spx", "dsf"];

type Names = &'static [(&'static str, &'static str)];
const ID3: Names = &[("title", "TIT2"), ("artist", "TPE1"), ("album", "TALB"), ("albumartist", "TPE2"), ("date", "TDRC"), ("track", "TRCK"), ("disc", "TPOS"), ("genre", "TCON"), ("composer", "TCOM"), ("bpm", "TBPM"), ("compilation", "TCMP"), ("grouping", "TIT1"), ("copyright", "TCOP"), ("publisher", "TPUB"), ("isrc", "TSRC"), ("titlesort", "TSOT"), ("artistsort", "TSOP"), ("albumsort", "TSOA"), ("albumartistsort", "TSO2"), ("composersort", "TSOC"), ("encodedby", "TENC"), ("conductor", "TPE3"), ("remixer", "TPE4"), ("lyricist", "TEXT"), ("initialkey", "TKEY"), ("language", "TLAN"), ("subtitle", "TIT3"), ("originalartist", "TOPE"), ("encodersettings", "TSSE"), ("length", "TLEN"), ("mediatype", "TMED")];
const MP4: Names = &[("title", "\u{a9}nam"), ("artist", "\u{a9}ART"), ("album", "\u{a9}alb"), ("albumartist", "aART"), ("date", "\u{a9}day"), ("track", "trkn"), ("disc", "disk"), ("genre", "\u{a9}gen"), ("composer", "\u{a9}wrt"), ("bpm", "tmpo"), ("compilation", "cpil"), ("grouping", "\u{a9}grp"), ("copyright", "cprt"), ("lyrics", "\u{a9}lyr"), ("comment", "\u{a9}cmt"), ("titlesort", "sonm"), ("artistsort", "soar"), ("albumsort", "soal"), ("albumartistsort", "soaa"), ("composersort", "soco"), ("description", "desc"), ("longdescription", "ldes"), ("encodersettings", "\u{a9}too"), ("advisory", "rtng"), ("gapless", "pgap"), ("purchasedate", "purd"), ("work", "\u{a9}wrk"), ("movementname", "\u{a9}mvn"), ("show", "tvsh")];
const VORBIS: Names = &[("title", "TITLE"), ("artist", "ARTIST"), ("album", "ALBUM"), ("albumartist", "ALBUMARTIST"), ("date", "DATE"), ("track", "TRACKNUMBER"), ("disc", "DISCNUMBER"), ("genre", "GENRE"), ("composer", "COMPOSER"), ("bpm", "BPM"), ("comment", "COMMENT"), ("encodedby", "ENCODEDBY"), ("encodersettings", "ENCODER")];
const ASF: Names = &[("title", "Title"), ("artist", "Author"), ("album", "WM/AlbumTitle"), ("albumartist", "WM/AlbumArtist"), ("date", "WM/Year"), ("track", "WM/TrackNumber"), ("disc", "WM/PartOfSet"), ("genre", "WM/Genre"), ("composer", "WM/Composer"), ("comment", "Description"), ("bpm", "WM/BeatsPerMinute"), ("compilation", "WM/IsCompilation"), ("grouping", "WM/ContentGroupDescription"), ("lyrics", "WM/Lyrics"), ("copyright", "Copyright"), ("publisher", "WM/Publisher"), ("isrc", "WM/ISRC"), ("conductor", "WM/Conductor"), ("lyricist", "WM/Writer"), ("initialkey", "WM/InitialKey"), ("titlesort", "WM/TitleSortOrder"), ("artistsort", "WM/ArtistSortOrder"), ("albumsort", "WM/AlbumSortOrder"), ("encodedby", "WM/EncodedBy"), ("encodersettings", "WM/EncodingSettings"), ("remixer", "WM/ModifiedBy"), ("mood", "WM/Mood")];
const APE: Names = &[("title", "Title"), ("artist", "Artist"), ("album", "Album"), ("albumartist", "Album Artist"), ("date", "Year"), ("track", "Track"), ("disc", "Disc"), ("genre", "Genre"), ("composer", "Composer"), ("comment", "Comment"), ("isrc", "ISRC"), ("publisher", "Publisher"), ("copyright", "Copyright"), ("lyrics", "Lyrics"), ("encodersettings", "Encoder")];

fn stored(m: Names, name: &str) -> Option<&'static str> { m.iter().find(|x| x.0 == name).map(|x| x.1) }
fn known(m: Names, raw: &str) -> Option<&'static str> { m.iter().find(|x| x.1.eq_ignore_ascii_case(raw)).map(|x| x.0) }
/// Names used by other programs for the same thing in free-form fields.
pub fn free_name(raw: &str) -> String {
    let up = raw.to_uppercase();
    s(match up.as_str() { "ITUNESADVISORY" => "advisory", "ALBUM ARTIST" => "albumartist", "YEAR" => "date", "ORGANIZATION" | "LABEL" => "publisher", "UNSYNCEDLYRICS" => "lyrics", "TRACK" => "track", "DISC" => "disc", "KEY" => "initialkey", "DESCRIPTION" => "description", "CONTENTGROUP" => "grouping", _ => return up.to_lowercase() })
}
fn free_out(name: &str) -> String { if name == "advisory" { s("ITUNESADVISORY") } else { name.to_uppercase() } }
fn name_in(m: Names, raw: &str) -> String { known(m, raw).map_or_else(|| free_name(raw), s) }
pub fn can_tag(path: &str) -> bool { EXTS.contains(&ext_of(path).as_str()) }

// ---------------------------------------------------------------- opening
#[derive(Clone, Debug)]
pub enum Tag { Id3(id3::Tag), Mp4(mp4::Tag), Vorbis(vorbis::Tag), Asf(asf::Tag), Ape(ape::Tag) }
const DAMAGED: &str = "The tags in this file are damaged and can't be read";

pub fn open(path: &str) -> Res<Tag> {
    let mut f = File::open(path).map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { Fail::Msg(s("That file has moved or been deleted")) } else { Fail::Msg(s("This file is open in another program or is read-only")) })?;
    // a mangled file must not take the program down with it
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> Res<Tag> {
        let h = read_at(&mut f, 0, 16)?;
        let g = |a: usize, b: usize| h.get(a..b).unwrap_or(&[]);
        let after = id3::front(&mut f, 0)? as u64;
        let b = if after > 0 { read_at(&mut f, after, 4)? } else { g(0, 4).to_vec() };
        let front = |f: &mut File, h| id3::open(f, h).map(Tag::Id3);
        Ok(match &b[..] {
            b"fLaC" => Tag::Vorbis(vorbis::open(&mut f, false)?),
            b"OggS" => Tag::Vorbis(vorbis::open(&mut f, true)?),
            b"TTA1" => front(&mut f, id3::Home::Front)?,
            b"MAC " | b"wvpk" | b"MPCK" => Tag::Ape(ape::read(&mut f)?),
            x if x.starts_with(b"MP+") => Tag::Ape(ape::read(&mut f)?),
            b"RIFF" | b"RF64" if g(8, 12) == b"WAVE" => front(&mut f, id3::Home::Riff)?,
            b"FORM" if g(8, 11) == b"AIF" => front(&mut f, id3::Home::Aiff)?,
            b"DSD " => front(&mut f, id3::Home::Dsf)?,
            b"\x30\x26\xb2\x75" => Tag::Asf(asf::read(&mut f)?),
            _ if g(4, 8) == b"ftyp" => Tag::Mp4(mp4::read(&mut f)?),
            _ if after > 0 || (b.len() > 1 && b[0] == 0xFF && b[1] & 0xE0 == 0xE0) || ["mp3", "mp2"].contains(&ext_of(path).as_str()) => front(&mut f, id3::Home::Front)?,
            _ => say!("Patchbay can't tag this kind of file"),
        })
    }));
    r.unwrap_or_else(|_| msg(DAMAGED)).map_err(|e| if let Fail::Msg(_) = e { e } else { Fail::Msg(s(DAMAGED)) })
}
pub fn save(t: &Tag, path: &str) -> Res<()> {
    match t { Tag::Id3(t) => id3::save(t, path), Tag::Mp4(t) => mp4::save(t, path), Tag::Vorbis(t) => vorbis::save(t, path), Tag::Asf(t) => asf::save(t, path), Tag::Ape(t) => ape::save(t, path) }
}
fn joined(v: &[String]) -> String { v.iter().filter(|x| !x.is_empty()).cloned().collect::<Vec<_>>().join(SEP) }
pub fn pair(n: &str, total: &str) -> String { if !total.is_empty() && total != "0" { format!("{n}/{total}") } else if n == "0" { s("") } else { s(n) } }

// ---------------------------------------------------------------- reading
pub type Fields = Map<String, Value>;
pub fn fields(t: &Tag) -> Fields {
    let mut o = Fields::new();
    let mut put = |name: &str, v: String| {
        if v.is_empty() { return }
        match o.get(name).and_then(|x| x.as_str()) { None => { o.insert(s(name), v.into()); } Some(x) if x == v => {} Some(x) => { let j = format!("{x}{SEP}{v}"); o.insert(s(name), j.into()); } }
    };
    match t {
        Tag::Id3(t) => for f in &t.frames {
            match &f.body {
                Body::Own { desc, vals, .. } => { let n = free_name(desc); put(if n.is_empty() { "txxx" } else { &n }, joined(vals)) }
                Body::Text(_, v) if f.id == "TCON" => put("genre", joined(&id3::genres(v))),
                Body::Text(_, v) => if let Some(n) = known(ID3, &f.id) { put(n, joined(v)) },
                Body::Note { desc, text, .. } if f.id == "COMM" => put(&if desc.is_empty() { s("comment") } else { format!("comment {}", desc.to_lowercase()) }, joined(&text.split('\0').map(s).collect::<Vec<_>>())),
                Body::Note { text, .. } => put("lyrics", text.clone()),
                Body::OwnUrl { url, .. } => put("www", url.clone()),
                _ => {}
            }
        },
        Tag::Mp4(t) => for i in &t.items {
            if i.key == MOVING_MP4 { continue }
            let first = &i.vals[0];
            if let Some(r) = i.key.strip_prefix("----:") { put(&free_name(r.splitn(2, ':').last().unwrap_or(r)), joined(&i.vals.iter().map(mp4::text).collect::<Vec<_>>())); continue }
            let Some(n) = known(MP4, &i.key) else { continue };
            match i.key.as_str() {
                "trkn" | "disk" => { let (a, b) = mp4::pair(first); put(n, pair(&a.to_string(), &b.to_string())) }
                "rtng" => { let v = mp4::int(first); put(n, if v == 4 { 1 } else { v }.to_string()) }
                "cpil" | "pgap" => put(n, s(if mp4::int(first) != 0 { "1" } else { "" })),
                "tmpo" => put(n, mp4::int(first).to_string()),
                _ => put(n, joined(&i.vals.iter().map(mp4::text).collect::<Vec<_>>())),
            }
        },
        Tag::Vorbis(t) => {
            let mut low: Vec<(String, Vec<String>)> = vec![];
            for (k, v) in &t.items { let k = k.to_uppercase(); match low.iter_mut().find(|x| x.0 == k) { Some(x) => x.1.push(v.clone()), None => low.push((k, vec![v.clone()])) } }
            let total = |names: [&str; 2]| names.iter().find_map(|n| low.iter().find(|x| x.0 == *n)).map_or(s(""), |x| x.1[0].clone());
            for (k, v) in &low {
                if ["METADATA_BLOCK_PICTURE", "COVERART", "COVERARTMIME", "TRACKTOTAL", "TOTALTRACKS", "DISCTOTAL", "TOTALDISCS"].contains(&k.as_str()) { continue }
                let n = name_in(VORBIS, k);
                let mut v = joined(v);
                if (n == "track" || n == "disc") && !v.contains('/') { v = pair(&v, &total(if n == "track" { ["TRACKTOTAL", "TOTALTRACKS"] } else { ["DISCTOTAL", "TOTALDISCS"] })) }
                put(&n, v);
            }
        }
        Tag::Asf(t) => {
            for a in &t.items {
                if a.name.eq_ignore_ascii_case("WM/Picture") || a.name == MOVING { continue }
                put(&name_in(ASF, &a.name), asf_text(&a.val));
            }
            if let Some(c) = o.get("compilation").and_then(|x| x.as_str()).map(|x| x.to_lowercase()) { if c == "true" || c == "1" { o.insert(s("compilation"), "1".into()); } else { o.remove("compilation"); } }
        }
        Tag::Ape(t) => for i in t.items.iter().filter(|i| !i.binary()) { put(&name_in(APE, &i.key), joined(&i.vals())) },
    }
    o
}
pub fn asf_text(v: &asf::Val) -> String { match v { asf::Val::Text(t) => t.clone(), asf::Val::Bool(b) => s(if *b { "True" } else { "False" }), asf::Val::Int(_, n) => n.to_string(), asf::Val::Bytes(b) | asf::Val::Guid(b) => format!("[{} bytes of data]", b.len()) } }
fn is_png(d: &[u8]) -> bool { d.starts_with(b"\x89PNG") }
pub fn mime(d: &[u8]) -> &'static str { if is_png(d) { "image/png" } else { "image/jpeg" } }

/// The front cover and its kind.
pub fn picture(t: &Tag) -> Option<(Vec<u8>, String)> {
    match t {
        Tag::Id3(t) => { let p: Vec<_> = t.frames.iter().filter_map(|f| if let Body::Pic { mime, kind, data, .. } = &f.body { if mime.starts_with("video/") { None } else { Some((*kind, data, mime)) } } else { None }).collect(); p.iter().find(|x| x.0 == 3).or(p.first()).map(|x| (x.1.clone(), x.2.clone())) }
        Tag::Mp4(t) => t.get("covr").map(|i| (i.vals[0].1.clone(), s(if i.vals[0].0 == 14 { "image/png" } else { "image/jpeg" }))),
        Tag::Vorbis(t) => { let mut p = t.pictures(); p.retain(|x| !x.moves()); p.iter().find(|x| x.kind == 3).or(p.first()).map(|x| (x.data.clone(), x.mime.clone())) }
        Tag::Asf(t) => t.items.iter().find(|a| a.name.eq_ignore_ascii_case("WM/Picture")).and_then(|a| {
            let asf::Val::Bytes(d) = &a.val else { return None };
            let n = le(d.get(1..5)?) as usize;
            let mut a = 5;
            let mut text = || { let b = a; while a + 1 < d.len() && (d[a] != 0 || d[a + 1] != 0) { a += 2 } let t = utf16(&d[b..a], false); a += 2; t };
            let m = text();
            text();
            Some((d.get(a..a + n)?.to_vec(), m))
        }),
        Tag::Ape(t) => t.items.iter().find(|i| i.key.eq_ignore_ascii_case("Cover Art (Front)")).and_then(|i| { let p = i.data.iter().position(|c| *c == 0)?; let d = i.data[p + 1..].to_vec(); let m = s(mime(&d)); Some((d, m)) }),
    }.filter(|p| !p.0.is_empty())
}

const MOVING: &str = "Moving Cover";
const MOVING_MP4: &str = "----:com.patchbay:MOVINGCOVER";
/// ID3 keeps files of any kind in "GEOB": the text's encoding, what it is, its file name, its description, then the file.
const GEOB: &[u8] = b"\0video/mp4\0cover.mp4\0Moving Cover\0";
/// The moving cover: Patchbay's own, a video stored as a picture, or an ordinary cover that is an animated picture.
pub fn moving(t: &Tag) -> Option<Vec<u8>> {
    let own = match t {
        Tag::Id3(t) => t.frames.iter().find_map(|f| match &f.body { Body::Raw(b) if f.id == "GEOB" => b.strip_prefix(GEOB).map(|d| d.to_vec()), Body::Pic { mime, data, .. } if mime.starts_with("video/") => Some(data.clone()), _ => None }),
        Tag::Mp4(t) => t.get(MOVING_MP4).map(|i| i.vals[0].1.clone()),
        Tag::Vorbis(t) => t.pictures().into_iter().find(|p| p.moves()).map(|p| p.data),
        Tag::Asf(t) => t.items.iter().find_map(|a| match &a.val { asf::Val::Bytes(d) if a.name == MOVING => Some(d.clone()), _ => None }),
        Tag::Ape(t) => t.items.iter().find(|i| i.key == MOVING).map(|i| i.data.clone()),
    };
    own.or_else(|| picture(t).map(|p| p.0)).filter(|d| film::kind(d).is_some())
}
/// Put a moving cover in, or take it out. The ordinary cover stays as it is.
pub fn set_moving(t: &mut Tag, d: Option<&[u8]>) {
    // an animated picture used as the cover keeps only its first frame, or it would still move
    if let Some((p, _)) = picture(t) { if film::kind(&p).is_some() { let one = images::shrink(&p, 3000, false, 92).ok(); set_picture(t, one.as_deref()) } }
    match t {
        Tag::Id3(t) => { t.frames.retain(|f| !matches!(&f.body, Body::Raw(b) if f.id == "GEOB" && b.starts_with(GEOB)) && !matches!(&f.body, Body::Pic { mime, .. } if mime.starts_with("video/"))); if let Some(d) = d { t.frames.push(id3::Frame { id: s("GEOB"), body: Body::Raw([GEOB, d].concat()) }) } }
        Tag::Mp4(t) => t.set(MOVING_MP4, d.map_or(vec![], |d| vec![(0, d.to_vec())])),
        Tag::Vorbis(t) => t.set_moving(d.map(|d| vorbis::Picture { kind: 0, mime: s("video/mp4"), desc: s(MOVING), w: 0, h: 0, depth: 0, colors: 0, data: d.to_vec() })),
        Tag::Asf(t) => { t.items.retain(|a| a.name != MOVING); if let Some(d) = d { t.items.push(asf::Attr { name: s(MOVING), val: asf::Val::Bytes(d.to_vec()), lang: None, stream: None }) } }
        Tag::Ape(t) => { t.items.retain(|i| i.key != MOVING); if let Some(d) = d { t.items.push(ape::Item { key: s(MOVING), flags: 2, data: d.to_vec() }) } }
    }
}

#[derive(Default, Debug)]
pub struct Props { pub length: f64, pub rate: i64, pub bitrate: i64, pub channels: i64, pub bits: Option<u8>, pub codec: String }
pub fn props(path: &str, t: &Tag) -> Props {
    let mut p = Props { codec: ext_of(path).to_uppercase(), ..Default::default() };
    let size = fs::metadata(path).map_or(0, |m| m.len()) as f64;
    if let Tag::Asf(_) = t { if let Ok(x) = asf_props(path) { return x } }
    if let Tag::Mp4(_) = t { return File::open(path).ok().and_then(|mut f| mp4::sound(&mut f)).unwrap_or(p) }
    if let Tag::Vorbis(vorbis::Tag { home: vorbis::Home::OggFlac, .. }) = t {
        if let Some((rate, channels, bits, n)) = File::open(path).ok().and_then(|mut f| vorbis::ogg_flac(&mut f)) { let l = n as f64 / rate.max(1) as f64; return Props { length: l, rate, channels, bits: Some(bits), bitrate: (size * 8.0 / l.max(0.01) / 1000.0) as i64, codec: s("FLAC") } }
    }
    if let Tag::Id3(id3::Tag { home: id3::Home::Dsf, .. }) = t {
        if let Ok(h) = File::open(path).and_then(|mut f| read_at(&mut f, 28, 52)) { if h.len() == 52 { let (ch, r, bits, n) = (le(&h[24..28]), le(&h[28..32]), le(&h[32..36]), le(&h[36..44])); p = Props { length: n as f64 / (r as f64).max(1.0), rate: r as i64, channels: ch as i64, bitrate: (r * ch * bits / 1000) as i64, bits: Some(bits as u8), codec: s("DSD") } } }
        return p;
    }
    if let Ok(h) = File::open(path).and_then(|mut f| { let a = id3::front(&mut f, 0)? as u64; read_at(&mut f, a, 22) }) {
        if h.starts_with(b"TTA1") && h.len() == 22 { let (ch, bits, r, n) = (le(&h[6..8]), le(&h[8..10]), le(&h[10..14]), le(&h[14..18])); let l = n as f64 / (r as f64).max(1.0); return Props { length: l, rate: r as i64, channels: ch as i64, bitrate: (size * 8.0 / l.max(0.01) / 1000.0) as i64, bits: Some(bits as u8), codec: s("TTA") } }
    }
    let r = std::panic::catch_unwind(|| Probe::open(path).ok()?.options(ParseOptions::new().read_tags(false).read_cover_art(false)).guess_file_type().ok()?.read().ok());
    let Ok(Some(f)) = r else { return p };
    let x = f.properties();
    p.length = x.duration().as_secs_f64();
    p.rate = x.sample_rate().unwrap_or(0) as i64;
    p.channels = x.channels().unwrap_or(0) as i64;
    p.bits = x.bit_depth();
    p.bitrate = x.audio_bitrate().filter(|b| *b > 0).or(x.overall_bitrate()).unwrap_or(0) as i64;
    p.codec = s(match f.file_type() {
        FileType::Mpeg => if ext_of(path) == "mp2" { "MP2" } else { "MP3" }, FileType::Aac => "AAC", FileType::Flac => "FLAC", FileType::Opus => "OPUS", FileType::Vorbis => "VORBIS", FileType::Speex => "SPEEX", FileType::Wav => "WAV", FileType::Aiff => "AIFF",
        FileType::Ape => "APE", FileType::WavPack => "WAVPACK", FileType::Mpc => "MUSEPACK",
        _ => return p,
    });
    p
}
fn asf_props(path: &str) -> Res<Props> {
    let h = asf::header(&mut File::open(path)?)?;
    let mut p = Props { codec: s("WMA"), ..Default::default() };
    for (id, b) in asf::objects(&h[30..]) {
        if id == asf::FILE && b.len() >= 80 { p.length = (le(&b[40..48]) as f64 / 1e7 - le(&b[56..64]) as f64 / 1e3).max(0.0) }
        if id == *b"\x91\x07\xdc\xb7\xb7\xa9\xcf\x11\x8e\xe6\x00\xc0\x0c\x20\x53\x65" && b.len() >= 70 && b[..4] == *b"\x40\x9e\x69\xf8" { p.channels = le(&b[56..58]) as i64; p.rate = le(&b[58..62]) as i64; p.bitrate = (le(&b[62..66]) * 8 / 1000) as i64; p.codec = s(match le(&b[54..56]) { 0x163 => "WMA LOSSLESS", 0x162 => "WMA PRO", _ => "WMA" }) }
    }
    Ok(p)
}

/// Everything the tag table shows for one file.
pub fn row(path: &str) -> Res<Map<String, Value>> {
    let t = open(path)?;
    let (st, p) = (fs::metadata(path)?, props(path, &t));
    let kind = match &t { Tag::Id3(t) => format!("ID3v2.{}", if t.had { t.major } else { 3 }), Tag::Mp4(_) => s("MP4"), Tag::Vorbis(_) => s("Vorbis"), Tag::Asf(_) => s("ASF"), Tag::Ape(_) => s("APEv2") };
    let cover = picture(&t).map(|(d, m)| { let (w, h) = images::size_of(&d); json!({"mime": m, "size": d.len(), "w": w, "h": h, "key": mark(&d)}) });
    let film = moving(&t).map(|d| json!({"size": d.len(), "key": mark(&d)}));
    let v = json!({"f": fields(&t), "cover": cover, "moving": film, "size": st.len(), "mtime": st.modified().ok().and_then(|m| m.duration_since(UNIX_EPOCH).ok()).map_or(0.0, |d| d.as_secs_f64()),
                   "length": p.length, "rate": p.rate, "bitrate": p.bitrate, "channels": p.channels, "bits": p.bits, "codec": p.codec, "tagtype": kind});
    Ok(v.as_object().unwrap().clone())
}
/// Tells one picture from another.
pub fn mark(d: &[u8]) -> String { format!("{}-{:x}", d.len(), short_hash(d)) }
fn short_hash(d: &[u8]) -> u32 { d.iter().fold(0x811c9dc5, |h: u32, b| (h ^ *b as u32).wrapping_mul(0x01000193)) }

// ---------------------------------------------------------------- writing
fn title_case(n: &str) -> String { let mut c = n.chars(); c.next().map_or(s(""), |f| f.to_uppercase().collect::<String>() + c.as_str()) }
fn number(name: &str, v: &str) -> Res<(u16, u16)> {
    let Some(m) = re!(r"^\s*(\d*)\s*(?:/\s*(\d*)\s*)?$").captures(v) else { say!("{} has to be a number like 3 or 3/12", title_case(name)) };
    let n = |i: usize| m.get(i).map_or("", |x| x.as_str()).parse::<u64>().unwrap_or(if m.get(i).map_or(true, |x| x.as_str().is_empty()) { 0 } else { u64::MAX });
    if n(1).max(n(2)) > 32767 { say!("{} number is too large", title_case(name)) }
    Ok((n(1) as u16, n(2) as u16))
}
fn yes(v: &str) -> bool { ["1", "true", "yes"].contains(&v.trim().to_lowercase().as_str()) }

/// Write one field; an empty value removes it.
pub fn set_field(t: &mut Tag, name: &str, val: &str) -> Res<()> {
    let name = name.trim().to_lowercase();
    let name = name.as_str();
    let val = val.replace("\r\n", "\n");
    let mut vals: Vec<String> = if name == "lyrics" || name == "comment" { if val.is_empty() { vec![] } else { vec![val.clone()] } } else { val.split(SEP).filter(|v| !v.is_empty()).map(s).collect() };
    if name == "advisory" && !vals.is_empty() && !["0", "1", "2"].contains(&val.as_str()) { say!("The advisory has to be 0 (none), 1 (explicit) or 2 (clean)") }
    if name == "compilation" { vals = if yes(&val) { vec![s("1")] } else { vec![] } }
    let up = free_out(name);
    match t {
        Tag::Id3(t) => {
            let note = name == "comment" || name.starts_with("comment ");
            if let Some(id) = stored(ID3, name) { t.set_text(id, vals) }
            else if name == "lyrics" { t.frames.retain(|f| f.id != "USLT"); if !vals.is_empty() { t.frames.push(id3::Frame { id: s("USLT"), body: Body::Note { enc: 3, lang: *b"eng", desc: s(""), text: val } }) } }
            else if note {
                let desc = s(name.get(8..).unwrap_or(""));
                t.frames.retain(|f| !matches!(&f.body, Body::Note { desc: d, .. } if f.id == "COMM" && d.to_lowercase() == desc));
                if !vals.is_empty() { t.frames.push(id3::Frame { id: s("COMM"), body: Body::Note { enc: 3, lang: *b"eng", desc, text: val } }) }
            } else if name == "www" { t.frames.retain(|f| f.id != "WXXX"); if !vals.is_empty() { t.frames.push(id3::Frame { id: s("WXXX"), body: Body::OwnUrl { enc: 3, desc: s(""), url: val } }) } }
            else { t.frames.retain(|f| !matches!(&f.body, Body::Own { desc, .. } if free_name(desc) == name)); if !vals.is_empty() { t.frames.push(id3::Frame { id: s("TXXX"), body: Body::Own { enc: 3, desc: up, vals } }) } }
        }
        Tag::Mp4(t) => {
            t.items.retain(|i| !i.key.strip_prefix("----:").map_or(false, |r| free_name(r.splitn(2, ':').last().unwrap_or(r)) == name));
            let texts = |v: &[String]| v.iter().map(|x| (1u32, x.as_bytes().to_vec())).collect::<Vec<_>>();
            let Some(key) = stored(MP4, name) else { return Ok(if !vals.is_empty() { t.set(&format!("----:com.apple.iTunes:{up}"), texts(&vals)) }) };
            if vals.is_empty() { t.set(key, vec![]); return Ok(()) }
            let v = match key {
                "trkn" | "disk" => { let (a, b) = number(name, &val)?; let mut d = [vec![0, 0], a.to_be_bytes().to_vec(), b.to_be_bytes().to_vec()].concat(); if key == "trkn" { d.extend([0, 0]) } vec![(0, d)] }
                "rtng" => vec![(21, vec![val.parse().unwrap_or(0)])],
                "tmpo" => { let Some(n) = val.trim().replace(',', ".").parse::<f64>().ok().filter(|x| x.is_finite()) else { say!("BPM has to be a number") }; vec![(21, (round(n).clamp(0.0, 65535.0) as u16).to_be_bytes().to_vec())] }
                "cpil" | "pgap" => if yes(&val) { vec![(21, vec![1])] } else { vec![] },
                _ => texts(&vals),
            };
            t.set(key, v);
        }
        Tag::Vorbis(t) => {
            let drop: &[&str] = match name { "track" => &["TRACKTOTAL", "TOTALTRACKS"], "disc" => &["DISCTOTAL", "TOTALDISCS"], _ => &[] };
            t.items.retain(|(k, _)| name_in(VORBIS, k) != name && !drop.contains(&k.to_uppercase().as_str()));
            if !drop.is_empty() {
                if vals.is_empty() { return Ok(()) }
                let (n, total) = val.split_once('/').unwrap_or((&val, ""));
                if !n.trim().is_empty() { t.items.push((s(stored(VORBIS, name).unwrap()), s(n.trim()))) }
                if !total.trim().is_empty() { t.items.push((s(drop[0]), s(total.trim()))) }
                return Ok(());
            }
            let key: String = stored(VORBIS, name).map_or(up, s).chars().map(|c| if (' '..='}').contains(&c) && c != '=' { c } else { '_' }).collect();
            t.items.extend(vals.into_iter().map(|v| (key.clone(), v)));
        }
        Tag::Asf(t) => {
            t.items.retain(|a| name_in(ASF, &a.name) != name || a.name.eq_ignore_ascii_case("WM/Picture"));
            let key = stored(ASF, name).map_or(up, s);
            for v in vals { t.items.push(asf::Attr { name: key.clone(), val: if name == "compilation" { asf::Val::Bool(true) } else { asf::Val::Text(v) }, lang: None, stream: None }) }
        }
        Tag::Ape(t) => {
            t.items.retain(|i| i.binary() || name_in(APE, &i.key) != name);
            if !vals.is_empty() { t.items.push(ape::Item { key: stored(APE, name).map_or(up, s), flags: 0, data: vals.join("\0").into_bytes() }) }
        }
    }
    Ok(())
}
/// Replace every cover with one front cover, or remove them all.
pub fn set_picture(t: &mut Tag, d: Option<&[u8]>) {
    let m = d.map_or("", mime);
    match t {
        Tag::Id3(t) => { t.frames.retain(|f| f.id != "APIC" || matches!(&f.body, Body::Pic { mime, .. } if mime.starts_with("video/"))); if let Some(d) = d { t.frames.push(id3::Frame { id: s("APIC"), body: Body::Pic { mime: s(m), kind: 3, desc: s(""), data: d.to_vec() } }) } }
        Tag::Mp4(t) => t.set("covr", d.map_or(vec![], |d| vec![(if is_png(d) { 14 } else { 13 }, d.to_vec())])),
        Tag::Vorbis(t) => t.set_picture(d.map(|d| { let (w, h) = images::size_of(d); vorbis::Picture { kind: 3, mime: s(m), desc: s(""), w, h, depth: 24, colors: 0, data: d.to_vec() } })),
        Tag::Asf(t) => { t.items.retain(|a| !a.name.eq_ignore_ascii_case("WM/Picture")); if let Some(d) = d { t.items.push(asf::Attr { name: s("WM/Picture"), val: asf::Val::Bytes([vec![3], (d.len() as u32).to_le_bytes().to_vec(), utf16le(m), vec![0; 4], d.to_vec()].concat()), lang: None, stream: None }) } }
        Tag::Ape(t) => { t.items.retain(|i| !i.key.to_lowercase().starts_with("cover art")); if let Some(d) = d { t.items.push(ape::Item { key: s("Cover Art (Front)"), flags: 2, data: [if is_png(d) { &b"cover.png\0"[..] } else { b"cover.jpg\0" }, d].concat() }) } }
    }
}
pub fn wipe(t: &mut Tag) {
    match t { Tag::Id3(t) => t.frames.clear(), Tag::Mp4(t) => t.items.clear(), Tag::Vorbis(t) => { t.items.clear(); t.pics.clear() } Tag::Asf(t) => t.items.clear(), Tag::Ape(t) => t.items.clear() }
}

/// A picture file as JPEG or PNG data, shrunk if it is over the limit.
pub fn cover_bytes(path: &str, limit: u32) -> Res<Vec<u8>> {
    let raw = fs::read(path)?;
    let (w, h) = images::size_of(&raw);
    let plain = raw.starts_with(b"\xff\xd8\xff") || is_png(&raw);
    if plain && !(limit > 0 && w.max(h) > limit) && raw.len() < 12_000_000 { return Ok(raw) }
    let lim = if limit > 0 { limit } else { 3000 };
    if images::kind_of(&raw[..raw.len().min(64)], &ext_of(path)) == images::Kind::Other { return images::as_jpeg(&images::thumbnail(&images::load(path)?.im, lim), 92) }
    images::shrink(&raw, lim, false, 92)
}
pub enum Cover { Keep, Remove, Put(std::sync::Arc<Vec<u8>>) }
/// Apply edits and hand back the tags as they were.
pub fn write(path: &str, changes: &Value, cover: &Cover, limit: u32, clear: bool, keep_time: bool) -> Res<Tag> { write_all(path, changes, cover, &Cover::Keep, limit, clear, keep_time) }
/// The same, with a moving cover as well.
pub fn write_all(path: &str, changes: &Value, cover: &Cover, film: &Cover, limit: u32, clear: bool, keep_time: bool) -> Res<Tag> {
    let before = open(path)?;
    let mut t = before.clone();
    if clear { wipe(&mut t) }
    if let Some(c) = changes.as_object() { for (k, v) in c { set_field(&mut t, k, &plain(v))? } }
    match cover {
        Cover::Remove => set_picture(&mut t, None),
        Cover::Put(d) => set_picture(&mut t, Some(d)),
        Cover::Keep => if limit > 0 { if let Some((d, _)) = picture(&t) { let (w, h) = images::size_of(&d); if w.max(h) > limit { set_picture(&mut t, Some(&images::shrink(&d, limit, false, 92)?)) } } }
    }
    match film { Cover::Keep => {} Cover::Remove => set_moving(&mut t, None), Cover::Put(d) => set_moving(&mut t, Some(d)) }
    let when = fs::metadata(path)?.modified().ok();
    save(&t, path)?;
    if let Some(w) = when.filter(|_| keep_time) { let _ = fs::OpenOptions::new().write(true).open(path).and_then(|f| f.set_modified(w)); }
    Ok(before)
}

// ---------------------------------------------------------------- after an export
/// Bring tags across from the original, then apply the ones typed in.
pub fn carry(src: &str, out: &str, edits: Option<&Value>, cover: Option<&str>, strip: bool, changed: bool) -> Res<()> {
    if !can_tag(out) { return Ok(()) }
    let Ok(mut f) = open(out) else { return Ok(()) };             // the sound is fine; it just stays untagged
    let (mut new, mut pic, mut film) = (Fields::new(), None, None);
    if !strip && can_tag(src) { if let Ok(o) = open(src) {
        let stale = re!(r"^(itunsmpb|itunnorm|encodersettings|length|replaygain_.*|r128_.*|gapless)$");
        new = fields(&o).into_iter().filter(|(k, _)| !if changed { stale.is_match(k) } else { k == "encodersettings" || k == "itunsmpb" }).collect();
        pic = picture(&o);
        film = moving(&o).filter(|d| film::kind(d) == Some("mp4"));
    } }
    let typed = edits.and_then(|e| e.as_object());
    if let Some(e) = typed { for (k, v) in e { new.insert(k.clone(), plain(v).into()); } }
    let junk = re!(r"^(RATING|MAJOR_BRAND|MINOR_VERSION|COMPATIBLE_BRANDS|CREATION_TIME|HANDLER_NAME|VENDOR_ID|ITUNES_CDDB_\w+)$");
    for k in fields(&f).keys() { if (junk.is_match(&k.to_uppercase()) || k == "encodersettings") && !new.contains_key(k) { set_field(&mut f, k, "")? } }
    for (k, v) in &new { if let Err(e) = set_field(&mut f, k, v.as_str().unwrap_or("")) { if typed.map_or(false, |t| t.contains_key(k)) { return Err(e) } } }
    match cover { Some("none") => set_picture(&mut f, None), Some(c) => set_picture(&mut f, Some(&cover_bytes(c, 1600)?)), None => if let Some((d, _)) = pic { if picture(&f).is_none() { set_picture(&mut f, Some(&d)) } } }
    if let Some(d) = film { set_moving(&mut f, Some(&d)) }
    save(&f, out)
}
/// The simple set the Audio page shows.
pub fn simple(path: &str) -> Value { if can_tag(path) { if let Ok(t) = open(path) { return Value::Object(fields(&t)) } } media::read_tags(path) }
