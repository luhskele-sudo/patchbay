//! What the window opens with: the launch screen, once for every time the person signs in to Windows,
//! and the rundown of what changed, once after an update.
use crate::{env::{data, setting, VERSION}, update::newer, util::*};
use std::sync::{atomic::{AtomicBool, Ordering::SeqCst}, OnceLock};

/// The launch screen has been shown since this Patchbay was started, so a reloaded page doesn't repeat it.
static SHOWN: AtomicBool = AtomicBool::new(false);

/// Was Patchbay used on this computer before this start? Asked first thing, before anything new is written.
pub fn used_before() -> bool { static U: OnceLock<bool> = OnceLock::new(); *U.get_or_init(|| ["settings.json", "window.json"].iter().any(|f| data().join(f).exists())) }

pub fn intro_due() -> bool {
    !SHOWN.load(SeqCst) && match setting("intro").as_str().unwrap_or("") { "never" => false, "always" => true, _ => !session::marked() }
}
pub fn intro_shown() { SHOWN.store(true, SeqCst); session::mark(); }

/// The version to tell the news since, if there is any to tell. Empty when it isn't known: 3.11.0 and older didn't keep it.
pub fn updated_from() -> Option<String> { since(setting("seen").as_str().unwrap_or(""), used_before()) }
fn since(seen: &str, used: bool) -> Option<String> {
    if seen.is_empty() { return used.then(String::new) }
    newer(VERSION, seen).then(|| s(seen))
}

/// A registry key that Windows keeps in memory only. It is gone once the person signs out or the computer restarts.
#[cfg(windows)]
mod session {
    use windows::{core::{w, PCWSTR}, Win32::System::Registry::*};
    const KEY: PCWSTR = w!(r"Software\Patchbay session");
    pub fn marked() -> bool {
        let mut h = HKEY::default();
        unsafe { let there = RegOpenKeyExW(HKEY_CURRENT_USER, KEY, None, KEY_READ, &mut h).is_ok(); if there { let _ = RegCloseKey(h); } there }
    }
    pub fn mark() {
        let mut h = HKEY::default();
        unsafe { if RegCreateKeyExW(HKEY_CURRENT_USER, KEY, None, PCWSTR::null(), REG_OPTION_VOLATILE, KEY_READ, None, &mut h, None).is_ok() { let _ = RegCloseKey(h); } }
    }
}
#[cfg(not(windows))]
mod session { pub fn marked() -> bool { false } pub fn mark() {} }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn news() {
        assert_eq!(since("", false), None);                     // brand new: nothing changed for this person
        assert_eq!(since("", true), Some(String::new()));
        assert_eq!(since("3.11.0", true), Some(s("3.11.0")));
        assert_eq!(since(VERSION, true), None);
        assert_eq!(since("99.0.0", true), None);                // went back to an older one
    }
}
