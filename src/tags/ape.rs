//! APEv2 tags: Monkey's Audio, WavPack and Musepack.
use super::file::*;
use crate::util::*;
use std::fs::File;

#[derive(Clone, Debug)]
pub struct Item { pub key: String, pub flags: u32, pub data: Vec<u8> }
impl Item {
    pub fn binary(&self) -> bool { self.flags >> 1 & 3 == 1 }
    pub fn vals(&self) -> Vec<String> { String::from_utf8_lossy(&self.data).split('\0').map(s).collect() }
}
#[derive(Clone, Debug, Default)]
pub struct Tag { pub items: Vec<Item>, pub had: bool }

/// Where the tag starts, where it ends, and where its items start.
fn find(f: &mut File) -> std::io::Result<Option<(u64, u64, u64)>> {
    let size = f.metadata()?.len();
    for end in [size, size.saturating_sub(128)] {
        if end < 32 { continue }
        let h = read_at(f, end - 32, 32)?;
        if &h[..8] == b"APETAGEX" {
            let n = le(&h[12..16]);
            let Some(items) = end.checked_sub(n) else { continue };
            let start = if le(&h[20..24]) >> 31 == 1 && items >= 32 && read_at(f, items - 32, 8)? == b"APETAGEX" { items - 32 } else { items };
            return Ok(Some((start, end, items)));
        }
    }
    Ok(None)
}
pub fn read(f: &mut File) -> Res<Tag> {
    let mut t = Tag::default();
    let Some((_, end, a)) = find(f)? else { return Ok(t) };
    t.had = true;
    let d = read_at(f, a, (end - a - 32) as usize)?;
    let mut a = 0;
    while a + 9 <= d.len() {
        let (n, flags) = (le(&d[a..a + 4]) as usize, le(&d[a + 4..a + 8]) as u32);
        let Some(k) = d[a + 8..].iter().position(|c| *c == 0) else { break };
        let v = a + 9 + k;
        if v + n > d.len() { break }
        t.items.push(Item { key: latin(&d[a + 8..a + 8 + k]), flags, data: d[v..v + n].to_vec() });
        a = v + n;
    }
    Ok(t)
}
pub fn save(t: &Tag, path: &str) -> Res<()> {
    let mut f = File::open(path)?;
    let size = f.metadata()?.len();
    let v1 = size > 128 && &read_at(&mut f, size - 128, 3)? == b"TAG";
    let (start, end) = find(&mut f)?.map_or_else(|| { let e = if v1 { size - 128 } else { size }; (e, e) }, |x| (x.0, x.1));
    let mut o = vec![];
    if !t.items.is_empty() {
        let mut items: Vec<Vec<u8>> = t.items.iter().map(|i| [(i.data.len() as u32).to_le_bytes().to_vec(), (i.flags & !1).to_le_bytes().to_vec(), i.key.bytes().collect(), vec![0], i.data.clone()].concat()).collect();
        items.sort_by_key(|i| i.len());                        // small ones first, as the format asks
        let b = items.concat();
        let mark = |flags: u32| [b"APETAGEX".to_vec(), 2000u32.to_le_bytes().to_vec(), (b.len() as u32 + 32).to_le_bytes().to_vec(), (t.items.len() as u32).to_le_bytes().to_vec(), flags.to_le_bytes().to_vec(), vec![0; 8]].concat();
        o = [mark(0xA000_0000), b.clone(), mark(0x8000_0000)].concat();
    }
    drop(f);
    rewrite(path, &[Piece::Keep(0, start), Piece::New(o), Piece::Keep(end, size - end)])
}
