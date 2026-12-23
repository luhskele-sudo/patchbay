//! Tags in M4A, MP4 and friends.
use super::file::*;
use crate::util::*;
use std::fs::File;

/// One tag, with its values exactly as stored: (type, bytes).
#[derive(Clone, Debug)]
pub struct Item { pub key: String, pub vals: Vec<(u32, Vec<u8>)> }
#[derive(Clone, Debug, Default)]
pub struct Tag { pub items: Vec<Item> }

fn atoms(d: &[u8]) -> Vec<(&[u8], usize, usize, usize)> {
    let (mut a, mut o) = (0, vec![]);
    while a + 8 <= d.len() {
        let (mut n, mut h) = (be(&d[a..a + 4]) as usize, 8);
        if n == 1 && a + 16 <= d.len() { n = be(&d[a + 8..a + 16]) as usize; h = 16 } else if n == 0 { n = d.len() - a }
        if n < h || a + n > d.len() { break }
        o.push((&d[a + 4..a + 8], a, h, n));
        a += n;
    }
    o
}
fn child<'a>(d: &'a [u8], name: &[u8]) -> Option<&'a [u8]> { atoms(d).into_iter().find(|x| x.0 == name).map(|(_, a, h, n)| &d[a + h..a + n]) }
/// QuickTime leaves out the four version bytes that MP4 puts at the start of "meta".
fn meta_skip(d: &[u8]) -> usize { if d.len() >= 8 && &d[4..8] == b"hdlr" { 0 } else { 4.min(d.len()) } }
fn atom(name: &[u8], body: &[u8]) -> Vec<u8> { [((body.len() + 8) as u32).to_be_bytes().to_vec(), name.to_vec(), body.to_vec()].concat() }

/// Where "moov" is in the file: (start, size).
fn moov(f: &mut File) -> Res<(u64, u64)> {
    let (size, mut a) = (f.metadata()?.len(), 0);
    while a + 8 <= size {
        let h = read_at(f, a, 16)?;
        if h.len() < 8 { break }
        let mut n = be(&h[..4]);
        if n == 1 && h.len() == 16 { n = be(&h[8..]) } else if n == 0 { n = size - a }
        if &h[4..8] == b"moov" { return Ok((a, n.min(size - a))) }
        if n < 8 { break }
        a += n;
    }
    msg("The tags in this file are damaged and can't be read")
}
pub fn read(f: &mut File) -> Res<Tag> {
    let (a, n) = moov(f)?;
    let d = read_at(f, a + 8, n as usize - 8)?;
    let mut t = Tag::default();
    let Some(m) = child(&d, b"udta").and_then(|u| child(u, b"meta")) else { return Ok(t) };
    let Some(l) = child(&m[meta_skip(m)..], b"ilst") else { return Ok(t) };
    for (name, a, h, n) in atoms(l) {
        let b = &l[a + h..a + n];
        let vals: Vec<(u32, Vec<u8>)> = atoms(b).iter().filter(|x| x.0 == b"data" && x.3 >= x.2 + 8).map(|(_, a, h, n)| (be(&b[a + h..a + h + 4]) as u32 & 0xff_ffff, b[a + h + 8..a + n].to_vec())).collect();
        if vals.is_empty() { continue }
        let part = |k: &[u8]| child(b, k).and_then(|x| x.get(4..)).map_or(s(""), |x| String::from_utf8_lossy(x).into_owned());
        let key = if name == b"----" { format!("----:{}:{}", part(b"mean"), part(b"name")) } else { latin(name) };
        if key == "gnre" {
            if let Some(g) = (be(&vals[0].1) as usize).checked_sub(1).and_then(super::id3::genre) { if !t.items.iter().any(|i| i.key == "\u{a9}gen") { t.items.push(Item { key: s("\u{a9}gen"), vals: vec![(1, g.into())] }) } }
            continue;
        }
        match t.items.iter_mut().find(|i| i.key == key) { Some(i) => i.vals.extend(vals), None => t.items.push(Item { key, vals }) }
    }
    Ok(t)
}
pub fn text(v: &(u32, Vec<u8>)) -> String { if v.0 == 2 { utf16(&v.1, true) } else { String::from_utf8_lossy(&v.1).into_owned() } }
pub fn int(v: &(u32, Vec<u8>)) -> i64 { let b = &v.1; if b.is_empty() || b.len() > 8 { return 0 } let n = be(b) as i64; let bits = b.len() * 8; if bits < 64 && n >> (bits - 1) & 1 == 1 { n - (1i64 << bits) } else { n } }
pub fn pair(v: &(u32, Vec<u8>)) -> (u64, u64) { (v.1.get(2..4).map_or(0, be), v.1.get(4..6).map_or(0, be)) }
impl Tag {
    pub fn get(&self, k: &str) -> Option<&Item> { self.items.iter().find(|i| i.key == k) }
    pub fn set(&mut self, k: &str, vals: Vec<(u32, Vec<u8>)>) { self.items.retain(|i| i.key != k); if !vals.is_empty() { self.items.push(Item { key: s(k), vals }) } }
    fn list(&self) -> Vec<u8> {
        let mut o = vec![];
        let (pics, rest): (Vec<_>, Vec<_>) = self.items.iter().partition(|i| i.key == "covr");
        for i in rest.into_iter().chain(pics) {
            let data: Vec<u8> = i.vals.iter().flat_map(|(t, b)| atom(b"data", &[t.to_be_bytes().to_vec(), vec![0; 4], b.clone()].concat())).collect();
            if let Some(r) = i.key.strip_prefix("----:") {
                let (m, n) = r.split_once(':').unwrap_or(("com.apple.iTunes", r));
                let full = |k: &[u8], t: &str| atom(k, &[vec![0; 4], t.as_bytes().to_vec()].concat());
                o.extend(atom(b"----", &[full(b"mean", m), full(b"name", n), data].concat()));
            } else { o.extend(atom(&i.key.chars().map(|c| c as u8).collect::<Vec<_>>(), &data)) }
        }
        atom(b"ilst", &o)
    }
}
fn new_meta(old: Option<&[u8]>, list: Vec<u8>, body: u64) -> Vec<u8> {
    let mut o = vec![];
    let mut had = -1;
    match old {
        Some(m) => {
            let k = meta_skip(m);
            o.extend(&m[..k]);
            let mut put = false;
            for (name, a, _, n) in atoms(&m[k..]) { match name { b"ilst" => { o.extend(&list); put = true } b"free" | b"skip" => {} _ => o.extend(&m[k + a..k + a + n]) } }
            if !put { if child(&m[k..], b"hdlr").is_none() { o.extend(atom(b"hdlr", b"\0\0\0\0\0\0\0\0mdirappl\0\0\0\0\0\0\0\0\0")) } o.extend(&list) }
            had = m.len() as i64 - o.len() as i64 - 8;
            if had == -8 { return atom(b"meta", &o) }
        }
        None => { o.extend([0; 4]); o.extend(atom(b"hdlr", b"\0\0\0\0\0\0\0\0mdirappl\0\0\0\0\0\0\0\0\0")); o.extend(&list) }
    }
    o.extend(atom(b"free", &vec![0; padding(had, body)]));
    atom(b"meta", &o)
}
/// Sound data further down the file moves when the tags grow, so every pointer to it has to move too.
fn shift(d: &mut [u8], at: u64, by: i64) {
    let l: Vec<_> = atoms(d).iter().map(|x| (x.0.to_vec(), x.1, x.2, x.3)).collect();
    for (name, a, h, n) in l {
        let b = &mut d[a + h..a + n];
        match &name[..] {
            b"trak" | b"mdia" | b"minf" | b"stbl" => shift(b, at, by),
            b"stco" | b"co64" if b.len() >= 8 => {
                let w = if name == b"stco" { 4 } else { 8 };
                let count = be(&b[4..8]) as usize;
                for c in b[8..].chunks_exact_mut(w).take(count) { let v = be(c); if v > at { let v = (v as i64 + by) as u64; c.copy_from_slice(&v.to_be_bytes()[8 - w..]) } }
            }
            _ => {}
        }
    }
}
pub fn save(t: &Tag, path: &str) -> Res<()> {
    let mut f = File::open(path)?;
    let size = f.metadata()?.len();
    let (at, n) = moov(&mut f)?;
    let d = read_at(&mut f, at + 8, n as usize - 8)?;
    let (mut o, mut put) = (vec![], false);
    for (name, a, h, len) in atoms(&d) {
        if name != b"udta" || put { o.extend(&d[a..a + len]); continue }
        let u = &d[a + h..a + len];
        let (mut nu, mut done, mut end) = (vec![], false, 0);
        for (name, a, h, n) in atoms(u) { if name == b"meta" && !done { nu.extend(new_meta(Some(&u[a + h..a + n]), t.list(), size)); done = true } else { nu.extend(&u[a..a + n]) } end = a + n }
        if !done { nu.extend(new_meta(None, t.list(), size)) }
        nu.extend(&u[end..]);
        o.extend(atom(b"udta", &nu));
        put = true;
    }
    if !put { o.extend(atom(b"udta", &new_meta(None, t.list(), size))) }
    let by = o.len() as i64 - d.len() as i64;
    let mut rest = vec![Piece::Keep(at + n, size - at - n)];
    if by != 0 {
        shift(&mut o, at, by);
        // files made for streaming keep pointers in each fragment as well
        let mut a = at + n;
        let mut out = vec![];
        let mut from = a;
        while a + 8 <= size {
            let h = read_at(&mut f, a, 16)?;
            let mut z = be(&h[..4]);
            if z == 1 && h.len() == 16 { z = be(&h[8..]) } else if z == 0 { z = size - a }
            if z < 8 { break }
            if &h[4..8] == b"moof" && z < 50_000_000 {
                let mut m = read_at(&mut f, a, z as usize)?;
                let mut hit = false;
                let tr: Vec<_> = atoms(&m[8..]).iter().filter(|x| x.0 == b"traf").map(|x| (8 + x.1 + x.2, 8 + x.1 + x.3)).collect();
                for (s0, e0) in tr { let hd: Vec<_> = atoms(&m[s0..e0]).iter().filter(|x| x.0 == b"tfhd").map(|x| s0 + x.1 + x.2).collect(); for p in hd { if m[p + 3] & 1 == 1 { let v = (be(&m[p + 8..p + 16]) as i64 + by) as u64; m[p + 8..p + 16].copy_from_slice(&v.to_be_bytes()); hit = true } } }
                if hit { out.push(Piece::Keep(from, a - from)); out.push(Piece::New(m)); from = a + z }
            }
            a += z;
        }
        out.push(Piece::Keep(from, size - from));
        rest = out;
    }
    let mut p = vec![Piece::Keep(0, at), Piece::New(atom(b"moov", &o))];
    p.extend(rest);
    drop(f);
    rewrite(path, &p)
}

/// Length, rate, channels, bitrate, bits and codec of the first sound track.
pub fn sound(f: &mut File) -> Option<super::Props> {
    let (a, n) = moov(f).ok()?;
    let d = read_at(f, a, n.min(200_000_000) as usize).ok()?;
    for (_, a, h, n) in atoms(&d[8..]).into_iter().filter(|x| x.0 == b"trak") {
        let Some(m) = child(&d[8..][a + h..a + n], b"mdia") else { continue };
        if child(m, b"hdlr").and_then(|b| b.get(8..12)) != Some(b"soun") { continue }
        let t = child(m, b"mdhd")?;
        let (scale, len) = if t.first()? == &1 { (be(t.get(20..24)?), be(t.get(24..32)?)) } else { (be(t.get(12..16)?), be(t.get(16..20)?)) };
        let e = child(child(child(m, b"minf")?, b"stbl")?, b"stsd")?.get(8..)?;
        let kind = e.get(4..8)?;
        let mut p = super::Props { length: len as f64 / (scale as f64).max(1.0), channels: be(e.get(24..26)?) as i64, rate: (be(e.get(32..36)?) >> 16) as i64, ..Default::default() };
        let find = |id: &[u8]| e.windows(4).position(|w| w == id).map(|x| &e[x + 4..]);
        p.codec = s(match kind { b"mp4a" | b"enca" => "AAC", b"alac" => "ALAC", b"ac-3" => "AC3", b"ec-3" => "EAC3", b"Opus" => "OPUS", b"fLaC" => "FLAC", b".mp3" => "MP3", _ => "MP4" });
        if kind == b"mp4a" { if let Some(b) = find(b"esds") {
            // descriptors: kind, a length of up to four bytes, contents
            let skip = |b: &[u8], mut a: usize| { for _ in 0..4 { let c = *b.get(a)?; a += 1; if c & 128 == 0 { break } } Some(a) };
            let mut a = 4;
            if b.get(a) == Some(&3) { a = skip(b, a + 1)?; let fl = *b.get(a + 2)?; a += 3; if fl & 128 != 0 { a += 2 } if fl & 64 != 0 { a += 1 + *b.get(a)? as usize } if fl & 32 != 0 { a += 2 } }
            if b.get(a) == Some(&4) { a = skip(b, a + 1)?; if [0x69, 0x6B].contains(b.get(a)?) { p.codec = s("MP3") } p.bitrate = (be(b.get(a + 9..a + 13)?) / 1000) as i64 }
        } }
        if kind == b"alac" { if let Some(b) = find(b"alac").and_then(|b| b.windows(4).position(|w| w == b"alac").and_then(|x| b.get(x + 8..x + 32))) { p.bits = Some(b[5]); p.channels = b[9] as i64; p.bitrate = (be(&b[16..20]) / 1000) as i64; p.rate = be(&b[20..24]) as i64 } }
        if p.bitrate == 0 {
            // some programs leave it out, so add up the stored pieces
            let z = child(child(child(m, b"minf")?, b"stbl")?, b"stsz")?;
            let (one, k) = (be(z.get(4..8)?), be(z.get(8..12)?));
            let sum: u64 = if one > 0 { one * k } else { z.get(12..)?.chunks_exact(4).map(be).sum() };
            p.bitrate = (sum as f64 * 8.0 / p.length.max(0.01) / 1000.0) as i64;
        }
        return Some(p);
    }
    None
}
