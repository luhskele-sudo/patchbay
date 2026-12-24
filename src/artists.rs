//! Artist pages for the Player: who they are, their songs, albums and singles, as YouTube Music lists them. Saving is Grab's job.
use crate::{env::*, finder, grab::agent, images, jobs::hub, media::re, say, util::*};
use serde_json::{json, Value};
use sha1::Digest;
use std::{collections::HashMap, fs, path::PathBuf, sync::{Mutex, OnceLock}, time::Duration};

const SITE: &str = "https://youtubei.googleapis.com/youtubei/v1/";
fn dir() -> PathBuf { data().join("artists") }
/// Goes up when saved pages have to be read again in a new way.
const SHAPE: f64 = 2.0;

// ---------------------------------------------------------------- asking
/// Today as YYYYMMDD, which YouTube Music uses for its own version number.
pub fn today(secs: f64) -> String {
    let z = (secs / 86400.0) as i64 + 719468;
    let (era, doe) = (z / 146097, z % 146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    format!("{:04}{:02}{:02}", yoe + era * 400 + (m <= 2) as i64, m, doy - (153 * mp + 2) / 5 + 1)
}
fn ask(what: &str, more: &[(&str, &str)]) -> Res<Value> {
    let mut b = json!({"context": {"client": {"clientName": "WEB_REMIX", "clientVersion": format!("1.{}.01.00", today(now() - 86400.0)), "hl": "en", "gl": "US"}}});
    for (k, v) in more { if !v.is_empty() { b[*k] = json!(v) } }
    let r = agent().post(format!("{SITE}{what}?prettyPrint=false")).config().timeout_global(Some(Duration::from_secs(25))).http_status_as_error(false).build()
        .header("Content-Type", "application/json").header("Origin", "https://music.youtube.com").header("User-Agent", format!("Patchbay/{VERSION}")).send(b.to_string());
    let Ok(r) = r else { say!("Couldn't reach YouTube Music. Check your internet connection") };
    match r.status().as_u16() { 200 => {} 400 | 404 => say!("YouTube Music doesn't have that page any more"), 403 | 429 | 503 => say!("YouTube Music is asking for a break. Wait a minute and try again"), c => say!("YouTube Music answered with an error ({c})") }
    let t = r.into_body().into_with_config().limit(40_000_000).read_to_vec().map_err(|_| Fail::Msg(s("YouTube Music's answer was cut off. Try again")))?;
    serde_json::from_slice(&t).map_err(|_| Fail::Msg(s("YouTube Music sent an answer Patchbay couldn't read")))
}
fn valid(id: &str) -> Res<()> { if id.is_empty() || id.len() > 90 || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') { say!("That isn't an artist page") } Ok(()) }

// ---------------------------------------------------------------- reading the answers
fn all<'a>(v: &'a Value, k: &str, o: &mut Vec<&'a Value>) {
    match v { Value::Object(m) => for (a, b) in m { if a == k { o.push(b) } else { all(b, k, o) } }, Value::Array(l) => for b in l { all(b, k, o) }, _ => {} }
}
fn every<'a>(v: &'a Value, k: &str) -> Vec<&'a Value> { let mut o = vec![]; all(v, k, &mut o); o }
fn first<'a>(v: &'a Value, k: &str) -> &'a Value { every(v, k).into_iter().next().unwrap_or(&Value::Null) }
fn runs(v: &Value) -> String { at(v, "runs").as_array().map_or(s(""), |a| a.iter().map(|r| text(r, "text")).collect()) }
/// The biggest copy of a picture that the page offers.
fn picture(v: &Value) -> String { first(v, "thumbnails").as_array().and_then(|a| a.last()).map_or(s(""), |x| s(text(x, "url"))) }
/// Google's picture addresses end in the size wanted.
fn sized(u: &str, how: &str) -> String { re!(r"=[wsh]\d+[^/]*$").replace(u, format!("={how}").as_str()).into_owned() }
fn explicit(v: &Value) -> bool { every(v, "iconType").iter().any(|x| x.as_str() == Some("MUSIC_EXPLICIT_BADGE")) }
fn secs(t: &str) -> f64 { let p: Vec<f64> = t.split(':').filter_map(|x| x.trim().parse().ok()).collect(); if t.contains(':') { p.iter().fold(0.0, |a, x| a * 60.0 + x) } else { 0.0 } }

/// An album, single, video or artist, as shown on a shelf.
fn card(x: &Value) -> Value {
    let sub = runs(at(x, "subtitle"));
    let bits: Vec<&str> = sub.split(" • ").collect();
    let year = bits.iter().find(|b| b.len() == 4 && b.bytes().all(|c| c.is_ascii_digit())).copied().unwrap_or("");
    let kind = bits.iter().find(|b| ["Album", "Single", "EP"].contains(b)).copied().unwrap_or("");
    json!({"id": text(at(at(x, "navigationEndpoint"), "browseEndpoint"), "browseId"), "v": text(at(at(x, "navigationEndpoint"), "watchEndpoint"), "videoId"), "t": runs(at(x, "title")), "sub": sub, "y": year, "kind": kind, "ex": explicit(at(x, "subtitleBadges")), "pic": picture(at(x, "thumbnailRenderer"))})
}
/// One song in a list. Songs that can't be played have no `v`.
fn song(x: &Value) -> Value {
    let col = |i: usize| at(x, "flexColumns").get(i).map_or(s(""), |c| runs(first(c, "text")));
    let al = at(x, "flexColumns").get(3).map_or(s(""), |c| s(first(c, "browseId").as_str().unwrap_or("")));
    json!({"v": text(at(x, "playlistItemData"), "videoId"), "t": col(0), "by": col(1), "plays": col(2), "al": col(3), "alid": al, "secs": at(x, "fixedColumns").get(0).map_or(0.0, |c| secs(&runs(first(c, "text")))), "n": runs(at(x, "index")), "ex": explicit(at(x, "badges")), "pic": picture(at(x, "thumbnail"))})
}
fn cards(v: &Value) -> Vec<Value> { every(v, "musicTwoRowItemRenderer").into_iter().map(card).filter(|c| on(c, "t") && (on(c, "id") || on(c, "v"))).collect() }
fn songs(v: &Value) -> Vec<Value> { every(v, "musicResponsiveListItemRenderer").into_iter().map(song).filter(|c| on(c, "t")).collect() }
/// A list too long for one answer says how to ask for the rest.
fn rest(v: &Value) -> String { [first(v, "continuationItemRenderer"), first(v, "nextContinuationData")].iter().map(|x| [first(x, "token"), first(x, "continuation")].iter().filter_map(|t| t.as_str()).next().unwrap_or("").to_string()).find(|t| !t.is_empty()).unwrap_or_default() }
fn whole(v: Value, get: &dyn Fn(&Value) -> Vec<Value>, most: usize) -> Vec<Value> {
    let (mut o, mut t) = (get(&v), rest(&v));
    while !t.is_empty() && o.len() < most {
        let Ok(v) = ask("browse", &[("continuation", &t)]) else { break };
        let n = get(&v); if n.is_empty() { break }
        o.extend(n); t = rest(&v);
    }
    o.truncate(most);
    o
}

fn read_artist(id: &str) -> Res<Value> {
    // the page itself, and beside it everything they have released, newest first
    let (page, disc) = std::thread::scope(|sc| {
        let d = sc.spawn(|| ask("browse", &[("browseId", &format!("MPAD{id}"))]).map(|v| whole(v, &cards, 600)).unwrap_or_default());
        (ask("browse", &[("browseId", id)]), d.join().unwrap_or_default())
    });
    let page = page?;
    let head = ["musicImmersiveHeaderRenderer", "musicVisualHeaderRenderer"].iter().map(|k| at(at(&page, "header"), k)).find(|h| h.is_object()).ok_or(Fail::Msg(s("YouTube Music has no artist page there")))?;
    let mut o = json!({"id": id, "shape": SHAPE, "at": now(), "name": runs(at(head, "title")), "aud": runs(at(head, "monthlyListenerCount")), "about": runs(at(head, "description")), "photo": picture(at(head, "thumbnail")), "top": [], "topId": "", "videos": [], "vidsId": "", "live": [], "like": []});
    let mut short = vec![];
    for sh in every(&page, "musicShelfRenderer") { if songs(sh).len() > 0 && at(&o, "top").as_array().map_or(true, |a| a.is_empty()) { o["top"] = json!(songs(sh)); o["topId"] = json!(first(at(sh, "title"), "browseId").as_str().unwrap_or("")) } }
    for sh in every(&page, "musicCarouselShelfRenderer") {
        let name = runs(at(first(sh, "musicCarouselShelfBasicHeaderRenderer"), "title"));
        match name.as_str() { "Albums" | "Singles & EPs" => for mut c in cards(sh) { if !on(&c, "kind") { c["kind"] = json!(if name == "Albums" { "Album" } else { "Single" }) } short.push(c) }, "Videos" => { o["videos"] = json!(cards(sh)); o["vidsId"] = json!(first(at(first(sh, "moreContentButton"), "buttonRenderer"), "browseId").as_str().filter(|x| x.starts_with("VL")).unwrap_or("")) } "Live performances" => o["live"] = json!(cards(sh)), "Fans might also like" => o["like"] = json!(cards(sh)), _ => {} }
    }
    o["out"] = json!(if disc.is_empty() { short } else { disc });
    Ok(o)
}
/// Every video of theirs. The artist's page itself only holds the first ten.
fn read_videos(id: &str) -> Res<Vec<Value>> {
    let l = whole(ask("browse", &[("browseId", id)])?, &songs, 500);
    Ok(l.into_iter().filter(|x| on(x, "v")).map(|x| json!({"id": "", "v": x["v"], "t": x["t"], "sub": x["by"], "y": "", "kind": "", "ex": x["ex"], "pic": x["pic"], "secs": x["secs"]})).collect())
}
fn read_album(id: &str) -> Res<Value> {
    let v = ask("browse", &[("browseId", id)])?;
    let h = first(&v, "musicResponsiveHeaderRenderer");
    if !h.is_object() { say!("YouTube Music doesn't have that album any more") }
    let sub = runs(at(h, "subtitle"));
    let mut bits = sub.split(" • ");
    let (kind, year) = (bits.next().unwrap_or(""), bits.last().unwrap_or(""));
    let mut l: Vec<Value> = every(at(&v, "contents"), "musicShelfRenderer").into_iter().flat_map(songs).collect();
    let by = runs(at(h, "straplineTextOne"));
    for (i, x) in l.iter_mut().enumerate() { if !on(x, "n") { x["n"] = json!(format!("{}", i + 1)) } if !on(x, "by") { x["by"] = json!(by) } }
    if l.is_empty() { say!("YouTube Music doesn't list any songs for that album") }
    Ok(json!({"id": id, "t": runs(at(h, "title")), "by": by, "kind": kind, "y": year, "pic": picture(at(h, "thumbnail")), "about": runs(at(first(at(h, "description"), "musicDescriptionShelfRenderer"), "description")), "songs": l}))
}

// ---------------------------------------------------------------- pictures, kept so that favourites show without waiting
fn pics() -> &'static Mutex<HashMap<String, String>> { static P: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new(); P.get_or_init(Default::default) }
/// Only the places YouTube keeps its pictures.
fn known(u: &str) -> bool { re!(r"^https://([\w-]+\.)*(googleusercontent\.com|ggpht\.com|ytimg\.com)/").is_match(u) }
fn hold(u: &str) -> String {
    if !known(u) { return s("") }
    let id: String = sha1::Sha1::digest(u.as_bytes()).iter().take(10).map(|x| format!("{x:02x}")).collect();
    pics().lock().unwrap().insert(id.clone(), s(u));
    id
}
pub fn photo(id: &str) -> Res<PathBuf> {
    let (to, none) = (dir().join("pics"), || Fail::Msg(s("No picture")));
    let f = to.join(format!("{id}.jpg"));
    if f.is_file() { return Ok(f) }
    let u = pics().lock().unwrap().get(id).cloned().ok_or_else(none)?;
    let j = finder::page(&u, 30_000_000).ok().filter(|r| r.0 == 200).and_then(|r| images::shrink(&r.1, 1920, false, 88).ok()).ok_or_else(none)?;
    fs::create_dir_all(&to)?;
    let part = to.join(format!("{}.tmp", hex(5)));
    fs::write(&part, j)?; fs::rename(&part, &f)?;
    Ok(f)
}
/// A cover for a song that is only being streamed.
pub fn web_photo(u: &str) -> Res<PathBuf> { let id = hold(&sized(u, "w720-h720-l90-rj")); if id.is_empty() { say!("No picture") } photo(&id) }
/// A release's cover at full size, for the file's own tags.
pub fn cover(u: &str) -> Option<Vec<u8>> { if !known(u) { return None } let r = finder::page(&sized(u, "w1200-h1200-l90-rj"), 25_000_000).ok()?; if r.0 != 200 { return None } images::shrink(&r.1, 1200, true, 92).ok() }

fn read(id: &str) -> Option<Value> { serde_json::from_slice(&fs::read(dir().join(format!("{id}.json"))).ok()?).ok().filter(|v| num(v, "shape", 0.0) == SHAPE) }
fn load(id: &str) -> Res<Value> {
    let v = read_artist(id)?;
    let _ = fs::create_dir_all(dir());
    let (a, b) = (dir().join(format!("{id}.json")), dir().join(format!("{id}.{}", hex(3))));
    if fs::write(&b, v.to_string()).is_ok() && fs::rename(&b, a).is_err() { let _ = fs::remove_file(b); }
    Ok(v)
}
fn shown(mut v: Value) -> Value { let p = s(text(&v, "photo")); v["hero"] = json!(hold(&sized(&p, "w2560"))); v["face"] = json!(hold(&sized(&p, "w480-h480-p"))); v }

pub fn handle(name: &str, b: &Value) -> Res<Value> {
    let id = text(b, "id");
    Ok(match name {
        "artistfind" => {
            let q = cut(text(b, "q").trim(), 200);
            if q.is_empty() { return Ok(json!({"found": []})) }
            let v = ask("search", &[("query", &q), ("params", "EgWKAQIgAWoKEAkQChAFEAMQBA==")])?;          // artists only
            let l: Vec<Value> = every(&v, "musicResponsiveListItemRenderer").into_iter().map(|x| { let c = song(x); json!({"id": text(at(at(x, "navigationEndpoint"), "browseEndpoint"), "browseId"), "name": text(&c, "t"), "sub": text(&c, "by").trim_start_matches("Artist • "), "pic": text(&c, "pic")}) }).filter(|x| text(x, "id").starts_with("UC")).collect();
            json!({"found": l})
        }
        "artistopen" => {
            valid(id)?;
            match read(id) {
                Some(o) if !on(b, "refresh") => {
                    // shown at once, and brought up to date behind the scenes
                    if now() - num(&o, "at", 0.0) > 6.0 * 3600.0 { let id = s(id); std::thread::spawn(move || { if std::panic::catch_unwind(|| load(&id)).map_or(false, |r| r.is_ok()) { hub().send(json!({"type": "artist", "id": id})) } }); }
                    shown(o)
                }
                _ => shown(load(id)?),
            }
        }
        "artistalbum" => { valid(id)?; read_album(id)? }
        "artistvideos" => { valid(id)?; json!({"videos": read_videos(id)?}) }
        "artistsongs" => { valid(id)?; json!({"songs": whole(ask("browse", &[("browseId", id)])?, &songs, 300)}) }
        _ => return Err(Fail::Other(format!("Unknown request {name}"))),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn days() { assert_eq!(today(0.0), "19700101"); assert_eq!(today(1798044174.0), "20261223"); assert_eq!(today(1709164800.0), "20240229"); }
    #[test]
    fn small() {
        assert_eq!(secs("1:43"), 103.0); assert_eq!(secs("1:02:03"), 3723.0); assert_eq!(secs("5.9M plays"), 0.0);
        assert_eq!(sized("https://lh3.googleusercontent.com/ab=w540-h225-p-l90-rj", "w1920"), "https://lh3.googleusercontent.com/ab=w1920");
        assert!(known("https://yt3.googleusercontent.com/x") && known("https://i.ytimg.com/vi/x") && !known("https://googleusercontent.com.evil.com/x") && !known("http://i.ytimg.com/x"));
        assert!(valid("UC_x-1").is_ok() && valid("../x").is_err() && valid("").is_err());
        let c = card(&json!({"title": {"runs": [{"text": "A"}]}, "subtitle": {"runs": [{"text": "Single"}, {"text": " • "}, {"text": "2026"}]}, "navigationEndpoint": {"browseEndpoint": {"browseId": "MPREb_1"}}}));
        assert_eq!((text(&c, "kind"), text(&c, "y"), text(&c, "id"), at(&c, "ex")), ("Single", "2026", "MPREb_1", &json!(false)));
    }
}
