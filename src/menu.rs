//! Patchbay's entry in the menu Windows shows when a file is right-clicked. It lives in the person's own part of
//! the registry, so it needs no administrator, and it is written again whenever Patchbay.exe has moved.
use crate::{media, tags};

const HOME: &str = r"Software\Classes\Patchbay.menu";
fn entry(ext: &str) -> String { format!(r"Software\Classes\SystemFileAssociations\.{ext}\shell\Patchbay") }
/// The kinds of file it is shown on. Left out: .ts, which is far more often a program's source than a video.
fn exts() -> impl Iterator<Item = (&'static str, &'static str)> {
    let tag = |e: &str| tags::EXTS.contains(&e);
    media::AUDIO_EXT.iter().map(move |e| (*e, if tag(e) { "audio" } else { "sound" }))
        .chain(media::VIDEO_EXT.iter().filter(|e| **e != "ts").map(move |e| (*e, if tag(e) { "video" } else { "film" })))
        .chain(media::IMAGE_EXT.iter().map(|e| (*e, "image")))
}
/// What each kind offers: the page and its words. Pages for one file say so themselves when given more.
fn menus() -> [(&'static str, Vec<(&'static str, &'static str)>); 5] {
    let (play, convert, tag, spec, more) = (("player", "Play"), ("convert", "Convert"), ("tags", "Edit tags"), ("spectrum", "Spectrum"), ("details", "Details"));
    let (sound, video, gif, image) = (("audio", "Edit audio"), ("video", "Edit video"), ("gif", "Make a GIF"), ("image", "Edit image"));
    [("audio", vec![play, tag, sound, spec, convert, more]), ("sound", vec![play, sound, spec, convert, more]),
     ("video", vec![video, gif, tag, convert, more]), ("film", vec![video, gif, convert, more]), ("image", vec![image, convert, more])]
}
/// Every registry value the menu is made of: key, name, text.
fn values(exe: &str) -> Vec<(String, &'static str, String)> {
    let mut o = vec![];
    for (kind, items) in menus() {
        for (i, (tab, words)) in items.into_iter().enumerate() {
            let k = format!(r"{HOME}\{kind}\shell\{}{tab}", i + 1);               // Windows sorts them by name
            o.push((k.clone(), "MUIVerb", words.into()));
            o.push((k.clone(), "MultiSelectModel", "Player".into()));             // up to 100 files instead of 15
            o.push((format!(r"{k}\command"), "", format!("\"{exe}\" --open={tab} \"%1\"")));
        }
    }
    for (ext, kind) in exts() {
        let k = entry(ext);
        o.push((k.clone(), "MUIVerb", "Patchbay".into()));
        o.push((k.clone(), "Icon", format!("\"{exe}\",0")));
        o.push((k.clone(), "MultiSelectModel", "Player".into()));
        o.push((k, "ExtendedSubCommandsKey", format!(r"Patchbay.menu\{kind}")));
    }
    o
}

#[cfg(windows)]
mod reg {
    use windows::{core::{HSTRING, PCWSTR}, Win32::{Foundation::WIN32_ERROR, System::Registry::*}};
    pub fn put(key: &str, name: &str, v: &str) -> std::io::Result<()> {
        let w: Vec<u16> = v.encode_utf16().chain([0]).collect();
        ok(unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, &HSTRING::from(key), &HSTRING::from(name), REG_SZ.0, Some(w.as_ptr() as _), w.len() as u32 * 2) })
    }
    pub fn get(key: &str) -> Option<String> {
        let (mut b, mut n) = (vec![0u16; 2048], 4096u32);
        ok(unsafe { RegGetValueW(HKEY_CURRENT_USER, &HSTRING::from(key), PCWSTR::null(), RRF_RT_REG_SZ, None, Some(b.as_mut_ptr() as _), Some(&mut n)) }).ok()?;
        b.truncate((n as usize / 2).saturating_sub(1));
        String::from_utf16(&b).ok()
    }
    pub fn delete(key: &str) { unsafe { let _ = RegDeleteTreeW(HKEY_CURRENT_USER, &HSTRING::from(key)); } }
    /// Delete a key only if nothing is in it.
    pub fn prune(key: &str) {
        let (mut h, mut keys, mut vals) = (HKEY::default(), 1, 1);
        unsafe {
            if RegOpenKeyExW(HKEY_CURRENT_USER, &HSTRING::from(key), None, KEY_READ, &mut h).is_err() { return }
            let r = RegQueryInfoKeyW(h, None, None, None, Some(&mut keys), None, None, Some(&mut vals), None, None, None, None);
            let _ = RegCloseKey(h);
            if r.is_ok() && keys == 0 && vals == 0 { let _ = RegDeleteKeyW(HKEY_CURRENT_USER, &HSTRING::from(key)); }
        }
    }
    fn ok(e: WIN32_ERROR) -> std::io::Result<()> { if e.is_ok() { Ok(()) } else { Err(std::io::Error::from_raw_os_error(e.0 as i32)) } }
}
/// Make the menu match the setting. Does nothing when it already does.
#[cfg(windows)]
pub fn sync() -> std::io::Result<()> {
    use windows::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
    let Some(exe) = crate::update::exe() else { return Ok(()) };
    let (want, have) = (crate::util::truthy(&crate::env::setting("menu")), reg::get(HOME));
    if want {
        // opened from inside a zip, Patchbay runs from a temporary folder that is soon gone
        if exe.starts_with(std::env::temp_dir()) { return Ok(()) }
        let exe = exe.to_string_lossy();
        let mark = format!("{} {exe}", crate::env::VERSION);
        if have.as_ref() == Some(&mark) { return Ok(()) }
        reg::delete(HOME);
        for (k, n, v) in values(&exe) { reg::put(&k, n, &v)? }
        reg::put(HOME, "", &mark)?;                                 // last, so a half-written menu is written again
    } else {
        if have.is_none() { return Ok(()) }
        for (ext, _) in exts() {
            let k = entry(ext);
            reg::delete(&k);
            for up in k.match_indices('\\').map(|x| x.0).collect::<Vec<_>>().into_iter().rev().take(2) { reg::prune(&k[..up]) }
        }
        reg::delete(HOME);
    }
    unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None) }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn complete() {
        let v = values(r"C:\My apps\Patchbay.exe");
        let find = |k: &str, n: &str| v.iter().find(|x| x.0 == k && x.1 == n).map(|x| x.2.as_str());
        assert_eq!(find(&entry("mp3"), "ExtendedSubCommandsKey"), Some(r"Patchbay.menu\audio"));
        assert_eq!(find(&format!(r"{HOME}\audio\shell\2tags\command"), ""), Some(r#""C:\My apps\Patchbay.exe" --open=tags "%1""#));
        assert!(find(&entry("ts"), "MUIVerb").is_none());
        // no kind of file listed twice, and none pointing at a menu that isn't there
        let mut e: Vec<_> = exts().map(|x| x.0).collect(); let n = e.len(); e.sort(); e.dedup();
        assert_eq!(e.len(), n);
        assert!(exts().all(|x| menus().iter().any(|m| m.0 == x.1)));
    }
}
