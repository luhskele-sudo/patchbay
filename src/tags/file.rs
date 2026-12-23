//! Changing part of a file safely: patched in place when the size stays the same,
//! otherwise written beside the original and swapped in at once.
use crate::{env, util::*};
use std::{fs::{self, File, OpenOptions}, io::{Read, Seek, SeekFrom, Write}, path::Path};

pub enum Piece { New(Vec<u8>), Keep(u64, u64) }

pub fn read_at(f: &mut File, at: u64, n: usize) -> std::io::Result<Vec<u8>> {
    let mut b = vec![];
    f.seek(SeekFrom::Start(at))?;
    f.take(n as u64).read_to_end(&mut b)?;
    Ok(b)
}
/// How much spare room to leave: keep what is there if sensible, so small edits stay quick.
pub fn padding(spare: i64, body: u64) -> usize {
    let (low, high) = (1024 + body as i64 / 1000, 10240 + body as i64 / 100);
    if spare >= 0 && spare <= high { spare as usize } else { low as usize }
}

pub fn rewrite(path: &str, pieces: &[Piece]) -> Res<()> {
    let p = Path::new(path);
    if fs::metadata(p)?.permissions().readonly() { return msg("This file is read-only") }
    let busy = |e: std::io::Error| -> Fail {
        let t = e.to_string();
        if e.kind() == std::io::ErrorKind::PermissionDenied || t.contains("os error 32") || t.contains("os error 33") { Fail::Msg(s("This file is open in another program. Close it there and save again")) }
        else { match Fail::from(e) { Fail::Io(t) => Fail::Msg(format!("The tags couldn't be written ({t})")), f => f } }
    };
    let size = fs::metadata(p)?.len();
    let len = |x: &Piece| match x { Piece::New(b) => b.len() as u64, Piece::Keep(_, n) => *n };
    let (mut at, mut same) = (0, true);
    for x in pieces { if let Piece::Keep(o, n) = x { same &= *o == at || *n == 0 } at += len(x) }
    let mut f = OpenOptions::new().read(true).write(true).open(p).map_err(busy)?;
    if same && at == size {
        let (mut at, mut old) = (0, vec![]);
        for x in pieces { if let Piece::New(b) = x { old.push((at, read_at(&mut f, at, b.len())?)) } at += len(x) }
        let mut go = || -> std::io::Result<()> {
            let mut at = 0;
            for x in pieces { if let Piece::New(b) = x { f.seek(SeekFrom::Start(at))?; f.write_all(b)? } at += len(x) }
            f.flush()
        };
        if let Err(e) = go() { for (a, b) in old { let _ = f.seek(SeekFrom::Start(a)).and_then(|_| f.write_all(&b)); } return Err(busy(e)) }
        return Ok(());
    }
    let mut copy = |to: &Path| -> std::io::Result<()> {
        let mut o = std::io::BufWriter::with_capacity(1 << 20, File::create(to)?);
        for x in pieces { match x { Piece::New(b) => o.write_all(b)?, Piece::Keep(a, n) => { f.seek(SeekFrom::Start(*a))?; std::io::copy(&mut (&mut f).take(*n), &mut o)?; } } }
        o.flush()?;
        o.get_ref().sync_all()
    };
    let part = p.with_file_name(format!(".{}.part", hex(5)));
    match copy(&part) {
        Ok(()) => {
            drop(f);
            if replace(&part, p).is_ok() { return Ok(()) }
            // something else has the file open, a player perhaps, so write over it where it is
            let over = || -> std::io::Result<()> {
                let mut n = File::open(&part)?;
                let mut o = OpenOptions::new().write(true).open(p)?;
                let (new, old) = (n.metadata()?.len(), o.metadata()?.len());
                if new > old { if let Err(e) = o.set_len(new) { let _ = o.set_len(old); return Err(e) } }      // finds a full drive before anything is lost
                std::io::copy(&mut n, &mut o)?;
                o.set_len(new)?;
                o.sync_all()
            };
            let r = over();
            let _ = fs::remove_file(&part);
            r.map_err(busy)
        }
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
            // no new files allowed in this folder, so build the copy elsewhere and write it over the original
            let t = env::tmp("safe", "");
            copy(&t).map_err(busy)?;
            drop(f);
            let r = fs::copy(&t, p);
            let _ = fs::remove_file(&t);
            r.map(|_| ()).map_err(busy)
        }
        Err(e) => { let _ = fs::remove_file(&part); Err(busy(e)) }
    }
}
/// Put a finished file in the place of an old one, keeping its creation date and permissions.
#[cfg(windows)]
fn replace(new: &Path, old: &Path) -> std::io::Result<()> {
    use windows::{core::HSTRING, Win32::Storage::FileSystem::{ReplaceFileW, REPLACE_FILE_FLAGS}};
    for i in 0..4 {
        if unsafe { ReplaceFileW(&HSTRING::from(old.as_os_str()), &HSTRING::from(new.as_os_str()), None, REPLACE_FILE_FLAGS(2), None, None) }.is_ok() { return Ok(()) }
        if !new.exists() { break }
        if i == 0 && fs::rename(new, old).is_ok() { return Ok(()) }           // drives that don't support replacing
        std::thread::sleep(std::time::Duration::from_millis(60));               // a virus scanner may be looking at it
    }
    fs::rename(new, old)
}
#[cfg(not(windows))]
fn replace(new: &Path, old: &Path) -> std::io::Result<()> { if let Ok(m) = fs::metadata(old) { let _ = fs::set_permissions(new, m.permissions()); } fs::rename(new, old) }

pub fn be(b: &[u8]) -> u64 { b.iter().fold(0, |a, x| a << 8 | *x as u64) }
pub fn le(b: &[u8]) -> u64 { b.iter().rev().fold(0, |a, x| a << 8 | *x as u64) }
pub fn utf16(b: &[u8], big: bool) -> String { String::from_utf16_lossy(&b.chunks_exact(2).map(|c| if big { u16::from_be_bytes([c[0], c[1]]) } else { u16::from_le_bytes([c[0], c[1]]) }).collect::<Vec<_>>()) }
pub fn utf16le(t: &str) -> Vec<u8> { t.encode_utf16().flat_map(|u| u.to_le_bytes()).collect() }
pub fn latin(b: &[u8]) -> String { b.iter().map(|c| *c as char).collect() }
