//! Vorbis comments: FLAC, Ogg Vorbis, Opus, Speex and FLAC in Ogg.
use super::file::*;
use crate::util::*;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use std::fs::File;

#[derive(Clone, Debug, Default)]
pub struct Picture { pub kind: u32, pub mime: String, pub desc: String, pub w: u32, pub h: u32, pub depth: u32, pub colors: u32, pub data: Vec<u8> }
impl Picture {
    pub fn moves(&self) -> bool { self.mime.starts_with("video/") }
    pub fn read(d: &[u8]) -> Option<Self> {
        let mut a = 0;
        let mut u = |n: usize| -> Option<&[u8]> { let x = d.get(a..a + n)?; a += n; Some(x) };
        let kind = be(u(4)?) as u32;
        let n = be(u(4)?) as usize; let mime = latin(u(n)?);
        let n = be(u(4)?) as usize; let desc = String::from_utf8_lossy(u(n)?).into_owned();
        let (w, h, depth, colors) = (be(u(4)?) as u32, be(u(4)?) as u32, be(u(4)?) as u32, be(u(4)?) as u32);
        let n = be(u(4)?) as usize;
        Some(Picture { kind, mime, desc, w, h, depth, colors, data: u(n)?.to_vec() })
    }
    pub fn write(&self) -> Vec<u8> {
        let t = |b: &[u8]| [(b.len() as u32).to_be_bytes().to_vec(), b.to_vec()].concat();
        [self.kind.to_be_bytes().to_vec(), t(self.mime.as_bytes()), t(self.desc.as_bytes()), [self.w, self.h, self.depth, self.colors].iter().flat_map(|x| x.to_be_bytes()).collect(), t(&self.data)].concat()
    }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Home { Flac, Vorbis, Opus, Speex, OggFlac }
#[derive(Clone, Debug)]
pub struct Tag { pub home: Home, pub had: bool, pub vendor: String, pub items: Vec<(String, String)>, pub pics: Vec<Picture>, tail: Vec<u8> }

/// Returns the vendor, the comments and where they end.
fn comments(d: &[u8]) -> (String, Vec<(String, String)>, usize) {
    let mut a = 0;
    let mut t = || -> Option<String> { let n = le(d.get(a..a + 4)?) as usize; let x = String::from_utf8_lossy(d.get(a + 4..a + 4 + n)?).into_owned(); a += 4 + n; Some(x) };
    let vendor = t().unwrap_or_default();
    a = 4 + d.get(..4).map_or(0, le) as usize;
    let n = d.get(a..a + 4).map_or(0, le);
    a += 4;
    let mut o = vec![];
    for _ in 0..n {
        let Some(l) = d.get(a..a + 4).map(|x| le(x) as usize) else { break };
        let Some(x) = d.get(a + 4..a + 4 + l) else { break };
        a += 4 + l;
        let x = String::from_utf8_lossy(x);
        if let Some((k, v)) = x.split_once('=') { o.push((s(k), s(v))) }
    }
    (vendor, o, a.min(d.len()))
}
impl Tag {
    fn build(&self) -> Vec<u8> {
        let t = |b: &str| [(b.len() as u32).to_le_bytes().to_vec(), b.as_bytes().to_vec()].concat();
        let mut o = t(&self.vendor);
        o.extend((self.items.len() as u32).to_le_bytes());
        for (k, v) in &self.items { o.extend(t(&format!("{k}={v}"))) }
        o
    }
    pub fn pictures(&self) -> Vec<Picture> {
        if self.home == Home::Flac { return self.pics.clone() }
        self.items.iter().filter(|i| i.0.eq_ignore_ascii_case("metadata_block_picture")).filter_map(|i| B64.decode(i.1.trim()).ok().and_then(|b| Picture::read(&b))).collect()
    }
    pub fn set_picture(&mut self, p: Option<Picture>) {
        let kept: Vec<Picture> = self.pictures().into_iter().filter(Picture::moves).collect();
        self.lay(p.into_iter().chain(kept).collect());
    }
    /// The moving cover comes after the ordinary one, because some players take whichever is first.
    pub fn set_moving(&mut self, p: Option<Picture>) {
        let mut l = self.pictures();
        if p.is_none() && !l.iter().any(Picture::moves) { return }
        l.retain(|x| !x.moves());
        l.extend(p);
        self.lay(l);
    }
    fn lay(&mut self, l: Vec<Picture>) {
        self.pics.clear();
        self.items.retain(|i| !i.0.eq_ignore_ascii_case("metadata_block_picture") && !i.0.eq_ignore_ascii_case("coverart") && !i.0.eq_ignore_ascii_case("coverartmime"));
        for p in l { if self.home == Home::Flac { self.pics.push(p) } else { self.items.push((s("metadata_block_picture"), B64.encode(p.write()))) } }
    }
}

// ---------------------------------------------------------------- FLAC
/// (kind, contents) of each block, where they start, and where the sound starts.
pub fn blocks(f: &mut File) -> Res<(Vec<(u8, Vec<u8>)>, u64, u64)> {
    let start = super::id3::front(f, 0)? as u64;
    if read_at(f, start, 4)? != b"fLaC" { return msg("The tags in this file are damaged and can't be read") }
    let (mut a, mut o) = (start + 4, vec![]);
    loop {
        let h = read_at(f, a, 4)?;
        if h.len() < 4 { return msg("The tags in this file are damaged and can't be read") }
        let n = be(&h[1..4]);
        o.push((h[0] & 127, read_at(f, a + 4, n as usize)?));
        a += 4 + n;
        if h[0] & 128 != 0 { return Ok((o, start, a)) }
    }
}
fn open_flac(f: &mut File) -> Res<Tag> {
    let (b, ..) = blocks(f)?;
    let vc = b.iter().find(|x| x.0 == 4);
    let (vendor, items, _) = vc.map_or((s("Patchbay"), vec![], 0), |x| comments(&x.1));
    Ok(Tag { home: Home::Flac, had: vc.is_some(), vendor, items, pics: b.iter().filter(|x| x.0 == 6).filter_map(|x| Picture::read(&x.1)).collect(), tail: vec![] })
}
fn save_flac(t: &Tag, path: &str) -> Res<()> {
    let mut f = File::open(path)?;
    let size = f.metadata()?.len();
    let (old, start, sound) = blocks(&mut f)?;
    if sound > size { return msg("The tags in this file are damaged, so it was left alone") }
    let mut new: Vec<(u8, Vec<u8>)> = old.into_iter().filter(|b| ![1, 4, 6].contains(&b.0)).collect();
    new.push((4, t.build()));
    for p in &t.pics { new.push((6, p.write())) }
    if new.iter().any(|b| b.1.len() > 0xff_ffff) { return msg("This cover is too large for a FLAC file. Pick one under 16 MB") }
    let used: u64 = new.iter().map(|b| 4 + b.1.len() as u64).sum();
    let mut pad = padding(sound as i64 - start as i64 - 4 - used as i64 - 4, size);
    pad = pad.min(0xff_ffff);
    new.push((1, vec![0; pad]));
    let mut o = b"fLaC".to_vec();
    let n = new.len();
    for (i, (k, b)) in new.into_iter().enumerate() { o.push(k | if i + 1 == n { 128 } else { 0 }); o.extend(&(b.len() as u32).to_be_bytes()[1..]); o.extend(b) }
    drop(f);
    rewrite(path, &[Piece::Keep(0, start), Piece::New(o), Piece::Keep(sound, size - sound)])
}

// ---------------------------------------------------------------- Ogg
struct Page { at: usize, len: usize, body: usize, flags: u8, serial: u32, seq: u32, segs: Vec<u8> }
fn page(d: &[u8], at: usize) -> Option<Page> {
    let h = d.get(at..at + 27)?;
    if &h[..4] != b"OggS" { return None }
    let segs = d.get(at + 27..at + 27 + h[26] as usize)?.to_vec();
    let body = at + 27 + segs.len();
    let len = 27 + segs.len() + segs.iter().map(|x| *x as usize).sum::<usize>();
    if at + len > d.len() { return None }
    Some(Page { at, len, body, flags: h[5], serial: le(&h[14..18]) as u32, seq: le(&h[18..22]) as u32, segs })
}
fn crc(d: &[u8]) -> u32 {
    static T: std::sync::OnceLock<[u32; 256]> = std::sync::OnceLock::new();
    let t = T.get_or_init(|| std::array::from_fn(|i| { let mut r = (i as u32) << 24; for _ in 0..8 { r = if r >> 31 == 1 { r << 1 ^ 0x04c1_1db7 } else { r << 1 } } r }));
    d.iter().fold(0, |c, b| c << 8 ^ t[(c >> 24) as usize ^ *b as usize])
}
fn sealed(mut p: Vec<u8>) -> Vec<u8> { p[22..26].fill(0); let c = crc(&p); p[22..26].copy_from_slice(&c.to_le_bytes()); p }
/// The stream's kind, its number, and its header pages after the first with the packets inside them.
fn headers(d: &[u8]) -> Res<(Home, u32, Vec<Page>, Vec<Vec<u8>>)> {
    let bad = || Fail::Msg(s("The tags in this file are damaged and can't be read"));
    let (mut a, mut who) = (0, None);
    while let Some(p) = page(d, a) {
        if p.flags & 2 == 0 { break }
        let b = &d[p.body..p.at + p.len];
        let k = if b.starts_with(b"\x01vorbis") { Home::Vorbis } else if b.starts_with(b"OpusHead") { Home::Opus } else if b.starts_with(b"Speex   ") { Home::Speex } else if b.starts_with(b"\x7fFLAC") { Home::OggFlac } else { a += p.len; continue };
        who = Some((k, p.serial));
        break;
    }
    let Some((k, serial)) = who else { return msg("Patchbay can't tag this kind of file") };
    let want = if k == Home::Vorbis { 2 } else { 1 };
    let (mut pages, mut packs, mut cur) = (vec![], vec![], vec![]);
    let mut a = 0;
    let mut first = true;
    while packs.len() < want || !cur.is_empty() {
        let p = page(d, a).ok_or_else(bad)?;
        a += p.len;
        if p.serial != serial { continue }
        if first { first = false; continue }
        let mut b = p.body;
        for z in &p.segs { cur.extend(&d[b..b + *z as usize]); b += *z as usize; if *z < 255 { packs.push(std::mem::take(&mut cur)) } }
        pages.push(p);
    }
    Ok((k, serial, pages, packs))
}
fn lead(k: Home) -> usize { match k { Home::Vorbis => 7, Home::Opus => 8, Home::OggFlac => 4, _ => 0 } }
fn open_ogg(f: &mut File) -> Res<Tag> {
    let n = f.metadata()?.len().min(64_000_000) as usize;
    // headers are at the front, so a small first read is nearly always enough
    let mut d = read_at(f, 0, n.min(300_000))?;
    let r = match headers(&d) { Err(_) if n > d.len() => { d = read_at(f, 0, n)?; headers(&d)? } r => r? };
    let (home, _, _, packs) = r;
    let l = lead(home).min(packs[0].len());
    let (vendor, items, end) = comments(&packs[0][l..]);
    let rest = &packs[0][(l + end).min(packs[0].len())..];
    // Opus may keep private data after the comments, marked by its first bit
    let tail = if home == Home::Opus && rest.first().map_or(false, |b| b & 1 == 1) { rest.to_vec() } else { vec![] };
    Ok(Tag { home, had: true, vendor, items, pics: vec![], tail })
}
fn save_ogg(t: &Tag, path: &str) -> Res<()> {
    let d = std::fs::read(path)?;
    let (home, serial, pages, mut packs) = headers(&d)?;
    let body = t.build();
    let old = packs[0].len();
    let mut p = packs[0][..lead(home)].to_vec();
    p.extend(&body);
    match home {
        Home::Vorbis => p.push(1),
        Home::OggFlac => { let n = body.len() as u32; p[1..4].copy_from_slice(&n.to_be_bytes()[1..]) }
        _ => {}
    }
    if home == Home::OggFlac {} else if !t.tail.is_empty() { p.extend(&t.tail) } else { p.extend(vec![0; padding(old as i64 - p.len() as i64, d.len() as u64)]) }
    packs[0] = p;
    // lay the packets out over fresh pages
    let mut new: Vec<Vec<u8>> = vec![];
    let (mut seq, mut segs, mut data, mut open, mut ended) = (pages[0].seq, Vec::<u8>::new(), Vec::<u8>::new(), false, false);
    let mut flush = |segs: &mut Vec<u8>, data: &mut Vec<u8>, open: bool, ended: bool| {
        let mut h = b"OggS\0".to_vec();
        h.push(open as u8);
        h.extend(if ended { [0u8; 8] } else { [255u8; 8] });
        h.extend(serial.to_le_bytes()); h.extend(seq.to_le_bytes()); h.extend([0; 4]); h.push(segs.len() as u8);
        h.append(segs); h.append(data);
        new.push(sealed(h));
        seq += 1;
    };
    for k in &packs {
        let mut a = 0;
        loop {
            if segs.len() == 255 { flush(&mut segs, &mut data, open, ended); open = a > 0; ended = false }
            let n = (k.len() - a).min(255);
            segs.push(n as u8); data.extend(&k[a..a + n]); a += n;
            if n < 255 { ended = true; break }
        }
    }
    if !segs.is_empty() { flush(&mut segs, &mut data, open, ended) }
    let moved = seq.wrapping_sub(pages.last().unwrap().seq + 1);
    let (mut o, mut a, mut put) = (vec![], 0, false);
    while a < d.len() {
        let Some(g) = page(&d, a) else { o.extend(&d[a..]); break };
        if pages.iter().any(|x| x.at == a) { if !put { o.extend(new.concat()); put = true } }
        else if put && g.serial == serial && moved != 0 { let mut x = d[a..a + g.len].to_vec(); x[18..22].copy_from_slice(&g.seq.wrapping_add(moved).to_le_bytes()); o.extend(sealed(x)) }
        else { o.extend(&d[a..a + g.len]) }
        a += g.len;
    }
    if o.len() == d.len() {
        // same size: only the header pages need writing
        let end = pages.last().map(|p| p.at + p.len).unwrap();
        return rewrite(path, &[Piece::New(o[..end].to_vec()), Piece::Keep(end as u64, (d.len() - end) as u64)]);
    }
    rewrite(path, &[Piece::New(o)])
}
pub fn open(f: &mut File, ogg: bool) -> Res<Tag> { if ogg { open_ogg(f) } else { open_flac(f) } }
pub fn save(t: &Tag, path: &str) -> Res<()> { if t.home == Home::Flac { save_flac(t, path) } else { save_ogg(t, path) } }

/// FLAC's own numbers from inside an Ogg file: rate, channels, bits, samples.
pub fn ogg_flac(f: &mut File) -> Option<(i64, i64, u8, u64)> {
    let d = read_at(f, 0, 4096).ok()?;
    let a = d.windows(5).position(|w| w == b"\x7fFLAC")? + 9;
    let i = d.get(a..)?.strip_prefix(b"fLaC")?.get(4..38)?;
    let n = f.metadata().ok()?.len();
    let end = read_at(f, n.saturating_sub(70_000), 70_000).ok()?;
    let last = end.windows(4).rposition(|w| w == b"OggS").and_then(|x| end.get(x + 6..x + 14)).map_or(0, le);
    let total = (i[13] as u64 & 15) << 32 | be(&i[14..18]);
    Some(((be(&i[10..13]) >> 4) as i64, (i[12] >> 1 & 7) as i64 + 1, ((i[12] & 1) << 4 | i[13] >> 4) + 1, if total > 0 { total } else { last }))
}
