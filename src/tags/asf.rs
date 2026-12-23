//! Tags in WMA and WMV files.
use super::file::*;
use crate::util::*;
use std::fs::File;

#[derive(Clone, Debug, PartialEq)]
pub enum Val { Text(String), Bytes(Vec<u8>), Bool(bool), Int(u16, u64), Guid(Vec<u8>) }
#[derive(Clone, Debug)]
pub struct Attr { pub name: String, pub val: Val, pub lang: Option<u16>, pub stream: Option<u16> }
#[derive(Clone, Debug, Default)]
pub struct Tag { pub items: Vec<Attr> }

const HEADER: [u8; 16] = *b"\x30\x26\xb2\x75\x8e\x66\xcf\x11\xa6\xd9\x00\xaa\x00\x62\xce\x6c";
const CONTENT: [u8; 16] = *b"\x33\x26\xb2\x75\x8e\x66\xcf\x11\xa6\xd9\x00\xaa\x00\x62\xce\x6c";
const EXTENDED: [u8; 16] = *b"\x40\xa4\xd0\xd2\x07\xe3\xd2\x11\x97\xf0\x00\xa0\xc9\x5e\xa8\x50";
const EXT: [u8; 16] = *b"\xb5\x03\xbf\x5f\x2e\xa9\xcf\x11\x8e\xe3\x00\xc0\x0c\x20\x53\x65";
const META: [u8; 16] = *b"\xea\xcb\xf8\xc5\xaf\x5b\x77\x48\x84\x67\xaa\x8c\x44\xfa\x4c\xca";
const LIBRARY: [u8; 16] = *b"\x94\x1c\x23\x44\x98\x94\xd1\x49\xa1\x41\x1d\x13\x4e\x45\x70\x54";
const PADDING: [u8; 16] = *b"\x74\xd4\x06\x18\xdf\xca\x09\x45\xa4\xba\x9a\xab\xcb\x96\xaa\xe8";
pub const FILE: [u8; 16] = *b"\xa1\xdc\xab\x8c\x47\xa9\xcf\x11\x8e\xe4\x00\xc0\x0c\x20\x53\x65";
const NAMES: [&str; 5] = ["Title", "Author", "Copyright", "Description", "Rating"];

/// (id, contents) for each object in a run of them.
pub fn objects(d: &[u8]) -> Vec<([u8; 16], &[u8])> {
    let (mut a, mut o) = (0, vec![]);
    while a + 24 <= d.len() { let n = le(&d[a + 16..a + 24]) as usize; if n < 24 || a + n > d.len() { break } o.push((d[a..a + 16].try_into().unwrap(), &d[a + 24..a + n])); a += n }
    o
}
fn object(id: &[u8; 16], body: &[u8]) -> Vec<u8> { [id.to_vec(), (body.len() as u64 + 24).to_le_bytes().to_vec(), body.to_vec()].concat() }
pub fn header(f: &mut File) -> Res<Vec<u8>> {
    let h = read_at(f, 0, 30)?;
    if h.len() < 30 || h[..16] != HEADER { return msg("Patchbay can't tag this kind of file") }
    Ok(read_at(f, 0, le(&h[16..24]).min(200_000_000) as usize)?)
}
fn wide(b: &[u8]) -> String { s(utf16(b, false).trim_end_matches('\0')) }
fn val(kind: u16, b: &[u8], wide_bool: bool) -> Val {
    let _ = wide_bool;
    match kind { 0 => Val::Text(wide(b)), 1 => Val::Bytes(b.to_vec()), 2 => Val::Bool(le(b) != 0), 3 | 4 | 5 => Val::Int(kind, le(b)), _ => Val::Guid(b.to_vec()) }
}
pub fn read(f: &mut File) -> Res<Tag> {
    let h = header(f)?;
    let mut t = Tag::default();
    let mut go = |id: &[u8; 16], b: &[u8]| -> Option<()> {
        match *id {
            CONTENT => { let mut a = 10; for (i, n) in NAMES.iter().enumerate() { let l = le(b.get(i * 2..i * 2 + 2)?) as usize; let v = wide(b.get(a..a + l)?); a += l; if !v.is_empty() { t.items.push(Attr { name: s(n), val: Val::Text(v), lang: None, stream: None }) } } }
            EXTENDED => { let mut a = 2; for _ in 0..le(b.get(..2)?) { let l = le(b.get(a..a + 2)?) as usize; let name = wide(b.get(a + 2..a + 2 + l)?); a += 2 + l; let k = le(b.get(a..a + 2)?) as u16; let n = le(b.get(a + 2..a + 4)?) as usize; let v = val(k, b.get(a + 4..a + 4 + n)?, true); a += 4 + n; t.items.push(Attr { name, val: v, lang: None, stream: None }) } }
            META | LIBRARY => { let mut a = 2; for _ in 0..le(b.get(..2)?) { let g = |x: usize, n: usize| b.get(a + x..a + x + n).map(le); let (lang, stream, l, k, n) = (g(0, 2)? as u16, g(2, 2)? as u16, g(4, 2)? as usize, g(6, 2)? as u16, g(8, 4)? as usize); let name = wide(b.get(a + 12..a + 12 + l)?); let v = val(k, b.get(a + 12 + l..a + 12 + l + n)?, false); a += 12 + l + n; t.items.push(Attr { name, val: v, lang: if *id == LIBRARY { Some(lang) } else { None }.filter(|x| *x > 0), stream: Some(stream).filter(|x| *x > 0) }) } }
            _ => {}
        }
        Some(())
    };
    let mut all = vec![];
    for (id, b) in objects(&h[30..]) { if id == EXT { all.extend(objects(b.get(22..).unwrap_or(&[]))) } else { all.push((id, b)) } }
    // several values of one tag are spread over these, in this order
    for want in [CONTENT, EXTENDED, META, LIBRARY] { for (id, b) in &all { if *id == want { go(id, b); } } }
    Ok(t)
}
fn raw(v: &Val, short_bool: bool) -> (u16, Vec<u8>) {
    match v { Val::Text(t) => (0, [utf16le(t), vec![0, 0]].concat()), Val::Bytes(b) => (1, b.clone()), Val::Bool(b) => (2, if short_bool { (*b as u16).to_le_bytes().to_vec() } else { (*b as u32).to_le_bytes().to_vec() }), Val::Int(k, n) => (*k, n.to_le_bytes()[..match k { 3 => 4, 4 => 8, _ => 2 }].to_vec()), Val::Guid(b) => (6, b.clone()) }
}
pub fn save(t: &Tag, path: &str) -> Res<()> {
    let mut f = File::open(path)?;
    let size = f.metadata()?.len();
    let h = header(&mut f)?;
    let old = h.len() as u64;
    // short texts go where every player looks; long or repeated ones go in the library
    let (mut cont, mut ext, mut meta, mut lib): (Vec<&Attr>, Vec<&Attr>, Vec<&Attr>, Vec<&Attr>) = Default::default();
    for a in &t.items {
        let big = raw(&a.val, false).1.len() > 0xffff || matches!(a.val, Val::Guid(_));
        let seen = |l: &Vec<&Attr>| l.iter().any(|x| x.name == a.name);
        if big || a.lang.is_some() { lib.push(a) } else if a.stream.is_some() { if seen(&meta) { lib.push(a) } else { meta.push(a) } }
        else if NAMES.contains(&a.name.as_str()) { if seen(&cont) || !matches!(a.val, Val::Text(_)) { lib.push(a) } else { cont.push(a) } }
        else if seen(&ext) { lib.push(a) } else { ext.push(a) }
    }
    let texts: Vec<Vec<u8>> = NAMES.iter().map(|n| cont.iter().find(|a| a.name == *n).map_or(vec![], |a| raw(&a.val, false).1)).collect();
    let cont = [texts.iter().flat_map(|t| (t.len() as u16).to_le_bytes()).collect::<Vec<_>>(), texts.concat()].concat();
    let mut e = (ext.len() as u16).to_le_bytes().to_vec();
    for a in &ext { let (k, v) = raw(&a.val, false); let n = [utf16le(&a.name), vec![0, 0]].concat(); e.extend((n.len() as u16).to_le_bytes()); e.extend(n); e.extend(k.to_le_bytes()); e.extend((v.len() as u16).to_le_bytes()); e.extend(v) }
    let rows = |l: &[&Attr]| { let mut o = (l.len() as u16).to_le_bytes().to_vec(); for a in l { let (k, v) = raw(&a.val, true); let n = [utf16le(&a.name), vec![0, 0]].concat(); o.extend(a.lang.unwrap_or(0).to_le_bytes()); o.extend(a.stream.unwrap_or(0).to_le_bytes()); o.extend((n.len() as u16).to_le_bytes()); o.extend(k.to_le_bytes()); o.extend((v.len() as u32).to_le_bytes()); o.extend(n); o.extend(v) } o };
    let mut parts: Vec<([u8; 16], Vec<u8>)> = vec![];
    let mut inner: Vec<u8> = vec![];
    let mut head = b"\x11\xd2\xd3\xab\xba\xa9\xcf\x11\x8e\xe6\x00\xc0\x0c\x20\x53\x65\x06\x00".to_vec();
    for (id, b) in objects(&h[30..]) {
        match id {
            CONTENT | EXTENDED | PADDING => {}
            EXT => { if let Some(x) = b.get(..18) { head = x.to_vec() } for (i, x) in objects(b.get(22..).unwrap_or(&[])) { if ![META, LIBRARY, PADDING].contains(&i) { inner.extend(object(&i, x)) } } }
            _ => parts.push((id, b.to_vec())),
        }
    }
    inner.extend(object(&META, &rows(&meta)));
    inner.extend(object(&LIBRARY, &rows(&lib)));
    parts.push((CONTENT, cont));
    parts.push((EXTENDED, e));
    parts.push((EXT, [head, (inner.len() as u32).to_le_bytes().to_vec(), inner].concat()));
    let used: u64 = 30 + parts.iter().map(|p| 24 + p.1.len() as u64).sum::<u64>() + 24;
    parts.push((PADDING, vec![0; padding(old as i64 - used as i64, size)]));
    let total = 30 + parts.iter().map(|p| 24 + p.1.len() as u64).sum::<u64>();
    // the header records the size of the whole file
    for p in &mut parts { if p.0 == FILE && p.1.len() >= 24 { p.1[16..24].copy_from_slice(&(size - old + total).to_le_bytes()) } }
    let o = [HEADER.to_vec(), total.to_le_bytes().to_vec(), (parts.len() as u32).to_le_bytes().to_vec(), h[28..30].to_vec(), parts.iter().flat_map(|p| object(&p.0, &p.1)).collect()].concat();
    drop(f);
    rewrite(path, &[Piece::New(o), Piece::Keep(old, size - old)])
}
