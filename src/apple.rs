//! Playlists on Apple Music. Their page says which songs are in them; the sound itself is looked for on YouTube Music.
use crate::{artists, finder, media::re, say, util::*};
use serde_json::{json, Value};
use std::collections::HashSet;

/// Apple's pages list no more songs than this.
const MOST: usize = 300;
pub fn is(t: &str) -> bool { re!(r"(?i)^https?://([\w-]+\.)*(music|itunes)\.apple\.com/").is_match(t) }
/// The country and the playlist a link leads to. Nothing if it leads to something else.
fn which(t: &str) -> Res<Option<(String, String)>> {
    if !is(t) || !re!(r"(?i)apple\.com/([a-z]{2}/)?(library/)?playlist/").is_match(t) { return Ok(None) }
    let Some(m) = re!(r"(?i)apple\.com/(?:([a-z]{2})/)?playlist/(?:[^/?#]+/)?(?:id)?(pl\.[\w-]{4,80})(?:[/?#]|$)").captures(t) else {
        say!("That link only opens for you, because it leads to your own library. In Apple Music, press the three dots beside the playlist, choose Share and then Copy Link, and paste that one")
    };
    Ok(Some((m.get(1).map_or(s("us"), |x| x.as_str().to_lowercase()), s(&m[2]))))
}
/// The songs of a playlist in order, or nothing if the link isn't to one.
pub fn playlist(t: &str) -> Res<Option<Value>> {
    let Some((land, id)) = which(t)? else { return Ok(None) };
    let (code, page, _) = finder::page(&format!("https://music.apple.com/{land}/playlist/x/{id}"), 30_000_000)?;
    match code { 200 => {} 404 | 410 => say!("Apple Music doesn't show a playlist at that link. In Apple Music, press the three dots beside it, choose Share and then Copy Link, and paste that one"), 403 | 429 | 503 => say!("Apple Music is asking for a break. Wait a minute and try again"), c => say!("Apple Music answered with an error ({c})") }
    let mut v = read(&String::from_utf8_lossy(&page)).ok_or(Fail::Msg(s("Apple Music's page couldn't be read. It may have changed, which needs a new version of Patchbay")))?;
    if at(&v, "songs").as_array().map_or(true, |a| a.is_empty()) { say!("Apple Music shows no songs in that playlist. It may be empty, or not shared with others") }
    v["id"] = json!(id); v["country"] = json!(land.to_uppercase());
    Ok(Some(v))
}
/// The page carries its own contents as data.
fn read(page: &str) -> Option<Value> {
    let tag = page.find(r#"id="serialized-server-data""#)?;
    let from = tag + page[tag..].find('>')? + 1;
    let v: Value = serde_json::from_str(&page[from..from + page[from..].find("</script>")?]).ok()?;
    let v = if v.is_array() { v.get(0)? } else { at(&v, "data").get(0)? };
    let parts = at(at(v, "data"), "sections").as_array()?;
    let items = |k: &str| parts.iter().filter(|x| text(x, "itemKind") == k).flat_map(|x| at(x, "items").as_array().into_iter().flatten()).collect::<Vec<_>>();
    let name = |x: &Value, k: &str| at(x, k).get(0).map_or(s(""), |l| s(text(l, "title")));
    let head = items("containerDetailHeaderLockup").first().copied().cloned().unwrap_or(Value::Null);
    let (mut had, mut twice) = (HashSet::new(), 0);
    let rows = items("trackLockup");
    let songs: Vec<Value> = rows.iter().filter(|x| on(x, "title")).filter_map(|x| {
        let about = at(x, "contentDescriptor");
        let (id, by) = (plain(at(at(about, "identifiers"), "storeAdamID")), s(text(x, "artistName")));
        if !id.is_empty() && !had.insert(id) { twice += 1; return None }
        Some(json!({"title": text(x, "title"), "by": if by.is_empty() { name(x, "subtitleLinks") } else { by }, "album": name(x, "tertiaryLinks"), "secs": (num(x, "duration", 0.0) / 1000.0).round(), "ex": on(x, "showExplicitBadge"), "apple": text(about, "url"),
                    "art": text(at(at(x, "artwork"), "dictionary"), "url").replace("{w}x{h}", "300x300").replace("{f}", "jpg")}))
    }).collect();
    // songs can be left out of the page, and then its own count says how many there are
    let all = (num(&head, "trackCount", 0.0) as usize).max(rows.len());
    Some(json!({"title": text(&head, "title"), "by": name(&head, "subtitleLinks"), "all": all, "twice": twice, "cut": rows.len() >= MOST || all > rows.len(), "songs": songs}))
}

/// The song on YouTube Music. With `far`, one that may be another version of it.
fn find(x: &Value) -> Res<Value> {
    let (title, by, album) = (text(x, "title"), text(x, "by"), text(x, "album"));
    let short = re!(r"\s*[\(\[].*$|\s+-\s+.*$").replace(title, "").into_owned();
    let first = re!(r"(?i)\s*(,|&| x |feat\.?|ft\.?).*$").replace(by, "").into_owned();
    let mut l: Vec<Value> = vec![];
    let mut asked = HashSet::new();
    for q in [format!("{title} {by}"), format!("{} {}", if short.is_empty() { title } else { &short }, if first.is_empty() { by } else { &first }), format!("{title} {} {album}", if first.is_empty() { by } else { &first })] {
        if !asked.insert(q.to_lowercase()) { continue }
        l.extend(artists::tracks(&q)?);
        if let Some((c, false)) = best(x, &l) { return Ok(answer(c, false)) }
    }
    Ok(best(x, &l).map_or(json!({"none": true}), |(c, far)| answer(c, far)))
}
fn answer(c: &Value, far: bool) -> Value { json!({"v": c["v"], "t": c["t"], "by": c["by"], "al": c["al"], "secs": c["secs"], "far": far}) }
/// Words that make a song another recording. Both have to have them, or neither.
fn kind(t: &str) -> Vec<String> {
    let mut l: Vec<String> = finder::words(t).split(' ').filter(|w| ["live", "remix", "acoustic", "slowed", "sped", "reverb", "instrumental", "karaoke", "demo", "cover", "nightcore", "acapella", "mix", "remixed", "unplugged", "orchestral", "stripped", "extended", "edit", "tribute"].contains(w)).map(s).collect();
    l.sort(); l.dedup(); l
}
/// A title without what only says which pressing it is.
fn core(t: &str) -> String {
    let t = re!(r"(?i)\s*[\(\[][^\)\]]*\b(remaster(ed)?|deluxe|bonus|from|version|soundtrack|explicit|clean|mono|stereo|feat|ft|with|prod)\b[^\)\]]*[\)\]]").replace_all(t, "");
    artists::plain_title(&re!(r"(?i)\s+-\s+[^-]*\b(remaster(ed)?|version|from|mono|stereo|bonus|single)\b.*$").replace(&t, ""))
}
fn release(t: &str) -> String { finder::words(&re!(r"(?i)\s+-\s+(single|ep)\s*$|\s*[\(\[].*$").replace_all(t, "")) }
/// The ways a title can be meant: YouTube Music writes "結び - musubi" where Apple has one of the two, and each hides rude words with stars of its own.
fn names(t: &str) -> Vec<String> {
    let t = re!(r"[\p{L}\p{N}]*\*+[\p{L}\p{N}*]*").replace_all(t, "x").into_owned();
    let mut l = vec![artists::plain_title(&t)];
    if other(&t) { l.extend(t.split(" - ").map(artists::plain_title)) }
    l.retain(|x| !x.is_empty()); l
}
/// Written in an alphabet other than ours.
fn other(t: &str) -> bool { t.chars().any(|c| c.is_alphabetic() && c as u32 > 0x24F) }
/// The likeliest of these, and whether its length is so different that someone should look at it.
fn best<'a>(x: &Value, l: &'a [Value]) -> Option<(&'a Value, bool)> {
    let (title, len) = (text(x, "title"), num(x, "secs", 0.0));
    let (exact, loose, sort, who, al) = (names(title), core(title), kind(title), artists::people(text(x, "by")), release(text(x, "album")));
    l.iter().filter_map(|c| {
        let t = text(c, "t");
        let same = names(t).iter().any(|n| exact.contains(n));
        if !same && (loose.is_empty() || core(t) != loose) || kind(t) != sort { return None }
        let off = if len > 0.0 { (num(c, "secs", 0.0) - len).abs() } else { 3.0 };
        let home = !al.is_empty() && release(text(c, "al")) == al;
        // a name written in another alphabet still counts if the title and length agree
        if !artists::people(text(c, "by")).iter().any(|p| who.contains(p)) && !(same && off <= 2.0 && other(text(x, "by")) != other(text(c, "by"))) { return None }
        if off > 60.0 { return None }
        let far = off > 12.0;
        Some((off + if far { 1000.0 } else { 0.0 } + if same { 0.0 } else { 6.0 } + if home { 0.0 } else { 5.0 } + if on(c, "ex") == on(x, "ex") { 0.0 } else { 15.0 }, c, far))
    }).min_by(|a, b| a.0.total_cmp(&b.0)).map(|x| (x.1, x.2))
}
/// Several songs at once, each with its own answer.
pub fn matches(b: &Value) -> Value {
    let l: Vec<Value> = at(b, "songs").as_array().map_or(vec![], |a| a.iter().take(12).cloned().collect());
    json!({"found": std::thread::scope(|sc| {
        let t: Vec<_> = l.iter().map(|x| sc.spawn(move || find(x).unwrap_or_else(|e| json!({"error": e.to_string()})))).collect();
        t.into_iter().map(|t| t.join().unwrap_or(json!({"error": "Patchbay couldn't look for this one"}))).collect::<Vec<_>>()
    })})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn links() {
        let w = |t: &str| which(t).ok().flatten().map(|x| format!("{} {}", x.0, x.1));
        assert_eq!(w("https://music.apple.com/us/playlist/todays-hits/pl.f4d106").as_deref(), Some("us pl.f4d106"));
        assert_eq!(w("https://music.apple.com/GB/playlist/my-mix/pl.u-aZb0kN_x-1?ls=1").as_deref(), Some("gb pl.u-aZb0kN_x-1"));
        assert_eq!(w("https://embed.music.apple.com/playlist/pl.u-abcd#x").as_deref(), Some("us pl.u-abcd"));
        assert_eq!(w("https://itunes.apple.com/de/playlist/a%20b/idpl.12345").as_deref(), Some("de pl.12345"));
        assert_eq!(w("https://music.apple.com/us/album/x/1?i=2"), None); assert_eq!(w("https://evil.com/music.apple.com/us/playlist/x/pl.12345"), None);
        assert!(which("https://music.apple.com/us/library/playlist/p.abc").is_err() && which("https://music.apple.com/library/playlist/p.abc?l=en").is_err());
    }
    #[test]
    fn pages() {
        let row = |id: &str, t: &str| json!({"title": t, "artistName": "A", "duration": 61400, "tertiaryLinks": [{"title": "Al"}], "showExplicitBadge": true, "contentDescriptor": {"identifiers": {"storeAdamID": id}, "url": "https://music.apple.com/us/album/x/1?i=2"}, "artwork": {"dictionary": {"url": "https://is1-ssl.mzstatic.com/a.jpg/{w}x{h}bb.{f}"}}});
        let d = |n: i32| json!({"data": [{"data": {"sections": [{"itemKind": "containerDetailHeaderLockup", "items": [{"title": "Mix </b>", "trackCount": n, "subtitleLinks": [{"title": "Me"}]}]}, {"itemKind": "trackLockup", "items": [row("1", "One"), row("2", "Two"), row("1", "One")]}]}}]}).to_string().replace("</", "<\\/");
        let v = read(&format!(r#"<html><script type="application/json" id="serialized-server-data">{}</script><script>x</script>"#, d(3))).unwrap();
        assert_eq!((text(&v, "title"), text(&v, "by"), at(&v, "songs").as_array().unwrap().len(), on(&v, "cut"), num(&v, "twice", 0.0)), ("Mix </b>", "Me", 2, false, 1.0));
        assert_eq!(v["songs"][0], json!({"title": "One", "by": "A", "album": "Al", "secs": 61.0, "ex": true, "apple": "https://music.apple.com/us/album/x/1?i=2", "art": "https://is1-ssl.mzstatic.com/a.jpg/300x300bb.jpg"}));
        assert!(on(&read(&format!(r#"<script id="serialized-server-data">{}</script>"#, d(9))).unwrap(), "cut") && read("<html>").is_none());
    }
    #[test]
    fn choosing() {
        let c = |v: &str, t: &str, by: &str, al: &str, secs: i32, ex: bool| json!({"v": v, "t": t, "by": by, "al": al, "secs": secs, "ex": ex});
        let l = [c("live", "Hello (Live)", "Adele", "25", 295, false), c("other", "Hello", "Lionel", "25", 295, false), c("single", "Hello", "Adele", "Hello", 295, false), c("clean", "God's Plan", "Drake", "Scorpion", 199, false), c("ex", "God's Plan", "Drake", "Scorpion", 199, true),
            c("album", "Hello", "Adele", "25", 296, false), c("long", "Slow", "Adele", "X", 200, false), c("rem", "Come Together (Remastered 2009)", "The Beatles", "Abbey Road", 259, false), c("jp", "Lemon", "Kenshi Yonezu", "STRAY SHEEP", 256, false)];
        let f = |t: &str, by: &str, al: &str, secs: i32, ex: bool| best(&json!({"title": t, "by": by, "album": al, "secs": secs, "ex": ex}), &l).map(|x| (text(x.0, "v").to_string(), x.1));
        let is = |v: &str, far: bool| Some((s(v), far));
        assert_eq!(f("Hello", "Adele", "25", 295, false), is("album", false)); assert_eq!(f("Hello", "Adele", "Hello - Single", 295, false), is("single", false)); assert_eq!(f("Hello (Live)", "Adele", "25", 295, false), is("live", false));
        assert_eq!(f("God's Plan", "Drake", "Scorpion", 199, true), is("ex", false)); assert_eq!(f("God's Plan", "Drake", "Scorpion", 199, false), is("clean", false));
        assert_eq!(f("Slow", "Adele", "X", 230, false), is("long", true)); assert_eq!(f("Slow", "Adele", "X", 300, false), None); assert_eq!(f("Hello", "Nobody", "Z", 295, false), None);
        assert_eq!(f("Come Together", "The Beatles", "Abbey Road (Remastered)", 259, false), is("rem", false)); assert_eq!(f("Lemon", "米津玄師", "STRAY SHEEP", 256, false), is("jp", false));
        let l = [c("m", "結び - musubi", "Ayumu Imazu", "musubi", 207, false), c("n", "I'M DAT N****", "Future", "I NEVER LIKED YOU", 272, true)];
        let f = |t: &str, by: &str, secs: i32| best(&json!({"title": t, "by": by, "album": "", "secs": secs}), &l).map(|x| text(x.0, "v").to_string());
        assert_eq!(f("musubi", "Ayumu Imazu", 207).as_deref(), Some("m")); assert_eq!(f("結び", "Ayumu Imazu", 207).as_deref(), Some("m")); assert_eq!(f("I'M DAT N***A", "Future", 272).as_deref(), Some("n")); assert_eq!(f("I'M DAT GUY", "Future", 272), None);
    }
}
