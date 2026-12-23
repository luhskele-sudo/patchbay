//! ID3 tags: MP3, and tucked inside WAV, AIFF, DSF and TTA files.
use super::file::*;
use crate::util::*;
use std::fs::File;

#[derive(Clone, Debug, PartialEq)]
pub enum Body {
    Text(u8, Vec<String>), Own { enc: u8, desc: String, vals: Vec<String> }, Note { enc: u8, lang: [u8; 3], desc: String, text: String },
    Url(String), OwnUrl { enc: u8, desc: String, url: String }, Pic { mime: String, kind: u8, desc: String, data: Vec<u8> }, Raw(Vec<u8>),
}
#[derive(Clone, Debug)]
pub struct Frame { pub id: String, pub body: Body }
/// Where in the file the tag lives.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Home { Front, Riff, Aiff, Dsf }
#[derive(Clone, Debug)]
pub struct Tag { pub major: u8, pub had: bool, pub frames: Vec<Frame>, pub home: Home }

pub const GENRES: &str = "Blues|Classic Rock|Country|Dance|Disco|Funk|Grunge|Hip-Hop|Jazz|Metal|New Age|Oldies|Other|Pop|R&B|Rap|Reggae|Rock|Techno|Industrial|Alternative|Ska|Death Metal|Pranks|Soundtrack|Euro-Techno|Ambient|Trip-Hop|Vocal|Jazz+Funk|Fusion|Trance|Classical|Instrumental|Acid|House|Game|Sound Clip|Gospel|Noise|Alt. Rock|Bass|Soul|Punk|Space|Meditative|Instrumental Pop|Instrumental Rock|Ethnic|Gothic|Darkwave|Techno-Industrial|Electronic|Pop-Folk|Eurodance|Dream|Southern Rock|Comedy|Cult|Gangsta Rap|Top 40|Christian Rap|Pop/Funk|Jungle|Native American|Cabaret|New Wave|Psychedelic|Rave|Showtunes|Trailer|Lo-Fi|Tribal|Acid Punk|Acid Jazz|Polka|Retro|Musical|Rock & Roll|Hard Rock|Folk|Folk-Rock|National Folk|Swing|Fast-Fusion|Bebop|Latin|Revival|Celtic|Bluegrass|Avantgarde|Gothic Rock|Progressive Rock|Psychedelic Rock|Symphonic Rock|Slow Rock|Big Band|Chorus|Easy Listening|Acoustic|Humour|Speech|Chanson|Opera|Chamber Music|Sonata|Symphony|Booty Bass|Primus|Porn Groove|Satire|Slow Jam|Club|Tango|Samba|Folklore|Ballad|Power Ballad|Rhythmic Soul|Freestyle|Duet|Punk Rock|Drum Solo|A Cappella|Euro-House|Dance Hall|Goa|Drum & Bass|Club-House|Hardcore|Terror|Indie|BritPop|Afro-Punk|Polsk Punk|Beat|Christian Gangsta Rap|Heavy Metal|Black Metal|Crossover|Contemporary Christian|Christian Rock|Merengue|Salsa|Thrash Metal|Anime|JPop|Synthpop|Abstract|Art Rock|Baroque|Bhangra|Big Beat|Breakbeat|Chillout|Downtempo|Dub|EBM|Eclectic|Electro|Electroclash|Emo|Experimental|Garage|Global|IDM|Illbient|Industro-Goth|Jam Band|Krautrock|Leftfield|Lounge|Math Rock|New Romantic|Nu-Breakz|Post-Punk|Post-Rock|Psytrance|Shoegaze|Space Rock|Trop Rock|World Music|Neoclassical|Audiobook|Audio Theatre|Neue Deutsche Welle|Podcast|Indie Rock|G-Funk|Dubstep|Garage Rock|Psybient";
pub fn genre(n: usize) -> Option<&'static str> { GENRES.split('|').nth(n) }
/// "(17)Rock" and "17" both mean Rock in older files.
pub fn genres(vals: &[String]) -> Vec<String> {
    let mut o: Vec<String> = vec![];
    for v in vals {
        let mut t = v.as_str();
        let mut found = vec![];
        while let Some(r) = t.strip_prefix('(') {
            if r.starts_with('(') { t = r; break }
            let Some((n, rest)) = r.split_once(')') else { break };
            match n { "RX" => found.push(s("Remix")), "CR" => found.push(s("Cover")), n => match n.parse().ok().and_then(genre) { Some(g) => found.push(s(g)), None => break } }
            t = rest;
        }
        if !t.is_empty() { let g = t.parse().ok().and_then(genre).map_or(s(t), s); if !found.contains(&g) { found.push(g) } }
        o.extend(found);
    }
    o
}

const OLD: &[(&str, &str)] = &[("UFI", "UFID"), ("TT1", "TIT1"), ("TT2", "TIT2"), ("TT3", "TIT3"), ("TP1", "TPE1"), ("TP2", "TPE2"), ("TP3", "TPE3"), ("TP4", "TPE4"), ("TCM", "TCOM"), ("TXT", "TEXT"), ("TLA", "TLAN"), ("TCO", "TCON"), ("TAL", "TALB"), ("TPA", "TPOS"), ("TRK", "TRCK"), ("TRC", "TSRC"), ("TYE", "TYER"), ("TDA", "TDAT"), ("TIM", "TIME"), ("TRD", "TRDA"), ("TMT", "TMED"), ("TFT", "TFLT"), ("TBP", "TBPM"), ("TCP", "TCMP"), ("TCR", "TCOP"), ("TPB", "TPUB"), ("TEN", "TENC"), ("TSS", "TSSE"), ("TOF", "TOFN"), ("TLE", "TLEN"), ("TDY", "TDLY"), ("TKE", "TKEY"), ("TOT", "TOAL"), ("TOA", "TOPE"), ("TOL", "TOLY"), ("TOR", "TORY"), ("TXX", "TXXX"), ("WAF", "WOAF"), ("WAR", "WOAR"), ("WAS", "WOAS"), ("WCM", "WCOM"), ("WCP", "WCOP"), ("WPB", "WPUB"), ("WXX", "WXXX"), ("COM", "COMM"), ("ULT", "USLT"), ("PIC", "APIC"), ("CNT", "PCNT"), ("POP", "POPM"), ("GEO", "GEOB"), ("TST", "TSOT"), ("TSP", "TSOP"), ("TSA", "TSOA"), ("TS2", "TSO2"), ("TSC", "TSOC"), ("MCI", "MCDI")];

fn syncsafe(b: &[u8]) -> usize { b.iter().fold(0, |a, x| a << 7 | (*x & 127) as usize) }
fn to_syncsafe(n: usize) -> [u8; 4] { [(n >> 21 & 127) as u8, (n >> 14 & 127) as u8, (n >> 7 & 127) as u8, (n & 127) as u8] }
fn resync(b: &[u8]) -> Vec<u8> { let mut o = Vec::with_capacity(b.len()); let mut i = 0; while i < b.len() { o.push(b[i]); i += if b[i] == 0xFF && b.get(i + 1) == Some(&0) { 2 } else { 1 } } o }

fn decode(enc: u8, b: &[u8]) -> String {
    match enc {
        1 => match b.get(..2) { Some(b"\xff\xfe") => utf16(&b[2..], false), Some(b"\xfe\xff") => utf16(&b[2..], true), _ => utf16(b, false) },
        2 => utf16(b, true), 3 => String::from_utf8_lossy(b).into_owned(), _ => latin(b),
    }
}
/// One string up to its end mark, and what follows it.
fn string<'a>(enc: u8, b: &'a [u8]) -> (String, &'a [u8]) {
    if enc == 1 || enc == 2 {
        let mut i = 0;
        while i + 1 < b.len() { if b[i] == 0 && b[i + 1] == 0 { return (decode(enc, &b[..i]), &b[i + 2..]) } i += 2 }
        (decode(enc, b), &[])
    } else { match b.iter().position(|c| *c == 0) { Some(i) => (decode(enc, &b[..i]), &b[i + 1..]), None => (decode(enc, b), &[]) } }
}
fn strings(enc: u8, mut b: &[u8]) -> Vec<String> { let mut o = vec![]; while !b.is_empty() { let (t, r) = string(enc, b); o.push(t); b = r } while o.len() > 1 && o.last().map_or(false, |t| t.is_empty()) { o.pop(); } o }

fn parse(id: &str, b: &[u8], old: bool) -> Body {
    let go = || -> Option<Body> {
        let e = *b.first()?;
        if e > 3 && !id.starts_with('W') { return None }
        Some(match id {
            "TXXX" => { let (d, r) = string(e, &b[1..]); Body::Own { enc: e, desc: d, vals: strings(e, r) } }
            _ if id.starts_with('T') => Body::Text(e, strings(e, &b[1..])),
            "COMM" | "USLT" => { let l = b.get(1..4)?.try_into().ok()?; let (d, r) = string(e, &b[4..]); Body::Note { enc: e, lang: l, desc: d, text: strings(e, r).join("\0") } }
            "WXXX" => { let (d, r) = string(e, &b[1..]); Body::OwnUrl { enc: e, desc: d, url: latin(r).trim_end_matches('\0').into() } }
            _ if id.starts_with('W') => Body::Url(latin(b).trim_end_matches('\0').into()),
            "APIC" if old => { let m = match b.get(1..4)? { b"PNG" => "image/png", b"JPG" => "image/jpeg", _ => "image/" }; let (d, r) = string(e, b.get(5..)?); Body::Pic { mime: s(m), kind: b[4], desc: d, data: r.to_vec() } }
            "APIC" => { let (m, r) = string(0, &b[1..]); let (d, x) = string(e, r.get(1..)?); Body::Pic { mime: if m.contains('/') || m.is_empty() { m } else { format!("image/{}", m.to_lowercase()) }, kind: r[0], desc: d, data: x.to_vec() } }
            _ => return None,
        })
    };
    go().unwrap_or_else(|| Body::Raw(b.to_vec()))
}

/// Read a whole tag starting with its "ID3" header.
pub fn read(d: &[u8], home: Home) -> Tag {
    let mut t = Tag { major: 3, had: false, frames: vec![], home };
    if d.len() < 10 || &d[..3] != b"ID3" { return t }
    let (major, flags) = (d[3], d[5]);
    let mut b = d[10..(10 + syncsafe(&d[6..10])).min(d.len())].to_vec();
    t.major = major; t.had = true;
    if flags & 0x80 != 0 && major < 4 { b = resync(&b) }
    let mut a = 0;
    if flags & 0x40 != 0 && major > 2 && b.len() > 4 { a = if major == 4 { syncsafe(&b[..4]) } else { be(&b[..4]) as usize + 4 } }
    let hs = if major == 2 { 6 } else { 10 };
    while a + hs <= b.len() && b[a] != 0 {
        let idn = if major == 2 { 3 } else { 4 };
        let raw = &b[a..a + idn];
        if !raw.iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || *c == b' ') { break }
        let mut id = latin(raw);
        let (mut n, fl) = match major { 2 => (be(&b[a + 3..a + 6]) as usize, 0), 3 => (be(&b[a + 4..a + 8]) as usize, b[a + 9]), _ => (syncsafe(&b[a + 4..a + 8]), b[a + 9]) };
        if major == 4 && n > 127 {
            // some versions of iTunes wrote plain sizes; believe whichever leads to another frame
            let ok = |n: usize| { let e = a + hs + n; e == b.len() || b.get(e) == Some(&0) || b.get(e..e + 4).map_or(false, |x| x.iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())) };
            let other = be(&b[a + 4..a + 8]) as usize;
            if !ok(n) && ok(other) { n = other }
        }
        a += hs;
        if n == 0 { continue }
        if a + n > b.len() { break }
        let mut x = b[a..a + n].to_vec();
        a += n;
        let (group, packed, secret, uns, len) = match major { 3 => (fl & 0x20 != 0, fl & 0x80 != 0, fl & 0x40 != 0, false, fl & 0x80 != 0), 4 => (fl & 0x40 != 0, fl & 8 != 0, fl & 4 != 0, fl & 2 != 0 || flags & 0x80 != 0, fl & 1 != 0), _ => (false, false, false, false, false) };
        if secret { continue }
        if major == 3 && len && x.len() > 4 { x.drain(..4); }
        if group && !x.is_empty() { x.remove(0); }
        if major == 4 && len && x.len() > 4 { x.drain(..4); }
        if uns { x = resync(&x) }
        if packed { let mut o = vec![]; if std::io::Read::read_to_end(&mut flate2::read::ZlibDecoder::new(&x[..]), &mut o).is_err() { continue } x = o }
        if major == 2 { match OLD.iter().find(|o| o.0 == id) { Some(o) => id = s(o.1), None => continue } }
        let body = parse(&id, &x, major == 2);
        t.frames.push(Frame { id, body });
    }
    // everything is kept under the newest names in memory
    {
        let one = |t: &Tag, id: &str| t.text(id).map(|v| v.join("/"));
        let (y, d, h) = (one(&t, "TYER"), one(&t, "TDAT"), one(&t, "TIME"));
        if let Some(y) = y.filter(|_| t.text("TDRC").is_none()) {
            let mut v = y;
            if let Some(d) = d.filter(|d| d.len() == 4 && d.is_ascii() && v.len() == 4) { v = format!("{v}-{}-{}", &d[2..], &d[..2]); if let Some(h) = h.filter(|h| h.len() == 4 && h.is_ascii()) { v = format!("{v} {}:{}", &h[..2], &h[2..]) } }
            t.set_text("TDRC", vec![v]);
        }
        if let Some(y) = one(&t, "TORY") { t.set_text("TDOR", vec![y]) }
        for f in &mut t.frames { if f.id == "IPLS" { f.id = s("TIPL"); if let Body::Raw(b) = &f.body { f.body = parse("TIPL", b, false) } } }
        t.frames.retain(|f| !["TYER", "TDAT", "TIME", "TORY", "TRDA", "TSIZ", "RVAD", "EQUA"].contains(&f.id.as_str()));
    }
    t
}
impl Tag {
    pub fn text(&self, id: &str) -> Option<&Vec<String>> { self.frames.iter().find_map(|f| match &f.body { Body::Text(_, v) if f.id == id => Some(v), _ => None }) }
    pub fn set_text(&mut self, id: &str, v: Vec<String>) { self.frames.retain(|f| f.id != id); if !v.is_empty() { self.frames.push(Frame { id: s(id), body: Body::Text(3, v) }) } }
    pub fn key(f: &Frame) -> String {
        match &f.body { Body::Own { desc, .. } | Body::OwnUrl { desc, .. } | Body::Pic { desc, .. } => format!("{}:{desc}", f.id), Body::Note { desc, lang, .. } => format!("{}:{desc}:{}", f.id, latin(lang)), _ => f.id.clone() }
    }
    fn body(&self, v: u8) -> Vec<u8> {
        let mut fs: Vec<Frame> = self.frames.clone();
        if v == 3 {
            // older players only know the older date and people frames
            let mut o = vec![];
            for f in fs {
                match (&f.id[..], &f.body) {
                    ("TDRC", Body::Text(_, x)) => {
                        let t = x.first().cloned().unwrap_or_default();
                        let n = |a: usize, b: usize| t.get(a..b).filter(|x| x.bytes().all(|c| c.is_ascii_digit()));
                        let mut put = |id: &str, v: String| o.push(Frame { id: s(id), body: Body::Text(0, vec![v]) });
                        if let Some(y) = n(0, 4) {
                            put("TYER", s(y));
                            if let (Some(m), Some(d)) = (n(5, 7), n(8, 10)) { put("TDAT", format!("{d}{m}")); if let (Some(h), Some(m)) = (n(11, 13), n(14, 16)) { put("TIME", format!("{h}{m}")) } }
                        } else if !t.is_empty() { o.push(Frame { id: s("TYER"), body: Body::Text(3, vec![t]) }) }
                    }
                    ("TDOR", Body::Text(_, x)) => if let Some(y) = x.first().and_then(|t| t.get(..4)) { o.push(Frame { id: s("TORY"), body: Body::Text(0, vec![s(y)]) }) },
                    ("TIPL" | "TMCL", Body::Text(e, x)) => o.push(Frame { id: s("IPLS"), body: Body::Text(*e, x.clone()) }),
                    ("ASPI" | "EQU2" | "RVA2" | "SEEK" | "SIGN" | "TDEN" | "TDRL" | "TDTG" | "TMOO" | "TPRO", _) => {}
                    _ => o.push(f),
                }
            }
            fs = o;
        }
        let enc = |e: u8| if v == 3 && e > 1 { 1 } else { e };
        let put = |e: u8, t: &str, end: bool| -> Vec<u8> {
            let mut o = match e { 0 => t.chars().map(|c| if (c as u32) < 256 { c as u8 } else { b'?' }).collect(), 1 => [b"\xff\xfe".to_vec(), utf16le(t)].concat(), 2 => t.encode_utf16().flat_map(|u| u.to_be_bytes()).collect(), _ => t.as_bytes().to_vec() };
            if end { o.extend(if e == 1 || e == 2 { &[0u8, 0][..] } else { &[0u8][..] }) }
            o
        };
        let fits = |e: u8, all: &[&str]| if e == 0 && all.iter().any(|t| t.chars().any(|c| c as u32 > 255)) { enc(3) } else { enc(e) };
        let many = |e: u8, v: &[String]| -> Vec<u8> { let mut o = vec![]; for (i, t) in v.iter().enumerate() { o.extend(put(e, t, i + 1 < v.len())) } o };
        let mut out = vec![];
        for f in &fs {
            let b = match &f.body {
                Body::Text(e, v) => { let e = fits(*e, &v.iter().map(|x| x.as_str()).collect::<Vec<_>>()); [vec![e], many(e, v)].concat() }
                Body::Own { enc: e, desc, vals } => { let mut a: Vec<&str> = vals.iter().map(|x| x.as_str()).collect(); a.push(desc); let e = fits(*e, &a); [vec![e], put(e, desc, true), many(e, vals)].concat() }
                Body::Note { enc: e, lang, desc, text } => { let e = fits(*e, &[desc, text]); [vec![e], lang.to_vec(), put(e, desc, true), put(e, text, false)].concat() }
                Body::Url(u) => put(0, u, false),
                Body::OwnUrl { enc: e, desc, url } => { let e = fits(*e, &[desc]); [vec![e], put(e, desc, true), put(0, url, false)].concat() }
                Body::Pic { mime, kind, desc, data } => { let e = fits(0, &[desc]); [vec![e], put(0, mime, true), vec![*kind], put(e, desc, true), data.clone()].concat() }
                Body::Raw(b) => b.clone(),
            };
            out.extend(f.id.bytes());
            out.extend(if v == 4 { to_syncsafe(b.len()) } else { (b.len() as u32).to_be_bytes() });
            out.extend([0, 0]);
            out.extend(b);
        }
        out
    }
    /// The finished tag, padded to fill the room it already has when that makes sense.
    fn build(&self, had: Option<usize>, rest: u64) -> Res<Vec<u8>> {
        if self.frames.is_empty() { return Ok(vec![]) }
        // Windows and older players expect 2.3, so only files that already use 2.4 stay on it.
        let v = if self.major == 4 && self.had { 4 } else { 3 };
        let b = self.body(v);
        if b.len() > 0x0fff_0000 { return msg("These tags are too large to store. Use a smaller cover") }
        let pad = padding(had.map_or(-1, |h| h as i64 - 10 - b.len() as i64), rest);
        let mut o = b"ID3".to_vec();
        o.extend([v, 0, 0]);
        o.extend(to_syncsafe(b.len() + pad));
        o.extend(b);
        o.extend(vec![0; pad]);
        Ok(o)
    }
    fn v1(&self) -> Vec<u8> {
        let fit = |t: String, n: usize| { let mut b: Vec<u8> = t.chars().take(n).map(|c| if (c as u32) < 256 { c as u8 } else { b'?' }).collect(); b.resize(n, 0); b };
        let one = |id: &str| self.text(id).map_or(s(""), |v| v.join("/"));
        let g = genres(self.text("TCON").unwrap_or(&vec![])).first().and_then(|g| GENRES.split('|').position(|x| x == g)).unwrap_or(255);
        let mut o = b"TAG".to_vec();
        o.extend(fit(one("TIT2"), 30)); o.extend(fit(one("TPE1"), 30)); o.extend(fit(one("TALB"), 30)); o.extend(fit(one("TDRC"), 4)); o.extend([0; 28]);   // no comment here: many programs would list it twice
        o.extend([0, one("TRCK").split('/').next().unwrap_or("").parse().unwrap_or(0), g as u8]);
        o
    }
}

/// Size of the tag at the front of a file, header included.
pub fn front(f: &mut File, at: u64) -> std::io::Result<usize> { let h = read_at(f, at, 10)?; Ok(if h.len() == 10 && &h[..3] == b"ID3" { 10 + syncsafe(&h[6..10]) + if h[5] & 0x10 != 0 { 10 } else { 0 } } else { 0 }) }
/// (name, where its contents start, how long they are) for WAV and AIFF.
pub fn chunks(f: &mut File, big: bool) -> std::io::Result<Vec<([u8; 4], u64, u64)>> {
    let (size, mut a, mut o) = (f.metadata()?.len(), 12u64, vec![]);
    while a + 8 <= size { let h = read_at(f, a, 8)?; if h.len() < 8 { break } let n = if big { be(&h[4..]) } else { le(&h[4..]) }; o.push((h[..4].try_into().unwrap(), a + 8, n.min(size - a - 8))); a += 8 + n + (n & 1) }
    Ok(o)
}
fn is_tag(c: &[u8; 4]) -> bool { c.eq_ignore_ascii_case(b"id3 ") }

pub fn open(f: &mut File, home: Home) -> Res<Tag> {
    let size = f.metadata()?.len();
    match home {
        Home::Front => {
            let n = front(f, 0)?;
            let mut t = read(&read_at(f, 0, n)?, home);
            if n == 0 && size > 128 {
                let v = read_at(f, size - 128, 128)?;
                if &v[..3] == b"TAG" {
                    let g = |a: usize, b: usize| s(latin(&v[a..b]).split('\0').next().unwrap_or("").trim_end());
                    for (id, x) in [("TIT2", g(3, 33)), ("TPE1", g(33, 63)), ("TALB", g(63, 93)), ("TDRC", g(93, 97))] { if !x.is_empty() { t.set_text(id, vec![x]) } }
                    let c = g(97, 125);
                    if !c.is_empty() { t.frames.push(Frame { id: s("COMM"), body: Body::Note { enc: 0, lang: *b"eng", desc: s("ID3v1 Comment"), text: c } }) }
                    if v[125] == 0 && v[126] != 0 { t.set_text("TRCK", vec![v[126].to_string()]) }
                    if let Some(g) = genre(v[127] as usize) { t.set_text("TCON", vec![s(g)]) }
                }
            }
            Ok(t)
        }
        Home::Dsf => { let h = read_at(f, 0, 28)?; let p = le(&h[20..28]); let n = if p > 0 { front(f, p)? } else { 0 }; Ok(read(&read_at(f, p, n)?, home)) }
        _ => { let c = chunks(f, home == Home::Aiff)?.into_iter().find(|c| is_tag(&c.0)); Ok(match c { Some((_, a, n)) => read(&read_at(f, a, n as usize)?, home), None => read(&[], home) }) }
    }
}
pub fn save(t: &Tag, path: &str) -> Res<()> {
    let mut f = File::open(path)?;
    let size = f.metadata()?.len();
    match t.home {
        Home::Front => {
            let old = front(&mut f, 0)? as u64;
            if old > size { return msg("The tags in this file are damaged, so it was left alone") }
            let new = t.build((old > 0).then_some(old as usize), size - old)?;
            let v1 = size >= 128 + old && &read_at(&mut f, size - 128, 3)? == b"TAG";
            let mut p = vec![Piece::New(new), Piece::Keep(old, size - old - if v1 { 128 } else { 0 })];
            if v1 { p.push(Piece::New(t.v1())) }
            drop(f);
            rewrite(path, &p)
        }
        Home::Dsf => {
            let h = read_at(&mut f, 0, 28)?;
            let p = le(&h[20..28]);
            let (end, old) = if p > 0 && p <= size { (p, size - p) } else { (size, 0) };
            let new = t.build((old > 0).then_some(old as usize), end)?;
            let head = [h[..12].to_vec(), (end + new.len() as u64).to_le_bytes().to_vec(), (if new.is_empty() { 0 } else { end }).to_le_bytes().to_vec()].concat();
            drop(f);
            rewrite(path, &[Piece::New(head), Piece::Keep(28, end - 28), Piece::New(new)])
        }
        _ => {
            let big = t.home == Home::Aiff;
            let num = |n: u64| if big { (n as u32).to_be_bytes() } else { (n as u32).to_le_bytes() };
            let all = chunks(&mut f, big)?;
            let had = all.iter().find(|c| is_tag(&c.0)).map(|c| c.2 as usize);
            let mut new = t.build(had, size)?;
            if new.len() & 1 == 1 { new.push(0); let n = syncsafe(&new[6..10]) + 1; new[6..10].copy_from_slice(&to_syncsafe(n)) }
            let head = read_at(&mut f, 0, 12)?;
            if had == Some(new.len()) && all.iter().filter(|c| is_tag(&c.0)).count() == 1 {
                let a = all.iter().find(|c| is_tag(&c.0)).unwrap().1;
                drop(f);
                return rewrite(path, &[Piece::Keep(0, a), Piece::New(new.clone()), Piece::Keep(a + new.len() as u64, size - a - new.len() as u64)]);
            }
            let (mut p, mut total) = (vec![], 4u64);
            for (id, a, n) in all.iter().filter(|c| !is_tag(&c.0)) {
                p.push(Piece::New([id.to_vec(), num(*n).to_vec()].concat()));
                p.push(Piece::Keep(*a, *n));
                if n & 1 == 1 { p.push(Piece::New(vec![0])) }
                total += 8 + n + (n & 1);
            }
            if !new.is_empty() { total += 8 + new.len() as u64; p.push(Piece::New([if big { b"ID3 " } else { b"id3 " }.to_vec(), num(new.len() as u64).to_vec(), new].concat())) }
            p.insert(0, Piece::New([head[..4].to_vec(), num(total).to_vec(), head[8..12].to_vec()].concat()));
            drop(f);
            rewrite(path, &p)
        }
    }
}
