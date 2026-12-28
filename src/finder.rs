//! Covers and details from Apple, Deezer, MusicBrainz, and any link the person pastes.
use crate::{env::VERSION, images, media::re, say, tags, util::*};
use serde_json::{json, Value};
use std::{io::Read, net::{IpAddr, ToSocketAddrs}, sync::{Mutex, OnceLock}, time::{Duration, Instant}};
use unicode_normalization::UnicodeNormalization;

const APPLE: &str = "https://itunes.apple.com";
const DZ: &str = "https://api.deezer.com";
const HOSTS: [&str; 4] = [".mzstatic.com", ".dzcdn.net", ".coverartarchive.org", ".archive.org"];

pub fn quote(t: &str) -> String { t.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect() }
pub fn unquote(t: &str) -> String {
    let b = t.as_bytes(); let (mut o, mut i) = (vec![], 0);
    while i < b.len() { match b[i] { b'%' if i + 2 < b.len() + 0 && t.is_char_boundary(i + 1) => match t.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok()) { Some(x) => { o.push(x); i += 3 } None => { o.push(b'%'); i += 1 } }, c => { o.push(c); i += 1 } } }
    String::from_utf8_lossy(&o).into_owned()
}
fn query(q: &[(&str, String)]) -> String { q.iter().map(|(k, v)| format!("{k}={}", quote(v))).collect::<Vec<_>>().join("&") }

// ---------------------------------------------------------------- fetching safely
fn agent() -> &'static ureq::Agent {
    static A: OnceLock<ureq::Agent> = OnceLock::new();
    A.get_or_init(|| ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(20))).timeout_connect(Some(Duration::from_secs(12))).max_redirects(0).http_status_as_error(false)
        .tls_config(ureq::tls::TlsConfig::builder().provider(ureq::tls::TlsProvider::NativeTls).root_certs(ureq::tls::RootCerts::PlatformVerifier).build()).build().into())
}
struct Page { code: u16, kind: String, to: Option<String>, body: Vec<u8> }
fn fetch(url: &str, limit: u64) -> Option<Page> {
    #[cfg(feature = "testing")]
    if let Some(d) = std::env::var_os("PATCHBAY_TEST_NET") {
        // tests answer through a small local server that is told the real address
        let r = agent().get(&format!("{}{}", d.to_string_lossy(), quote(url))).call().ok()?;
        let (code, kind, to) = (r.status().as_u16(), r.headers().get("content-type").map_or(s(""), |v| s(v.to_str().unwrap_or(""))), r.headers().get("location").map(|v| s(v.to_str().unwrap_or(""))));
        let mut body = vec![]; r.into_body().into_reader().take(limit).read_to_end(&mut body).ok()?;
        return Some(Page { code, kind, to, body });
    }
    let slow = url.contains(".google.com/") || url.contains(".googleusercontent.com/");                        // big sheets take Google a while to write out
    let r = agent().get(url).config().timeout_global(Some(Duration::from_secs(if slow { 120 } else { 20 }))).build().header("User-Agent", format!("Patchbay/{VERSION} (personal desktop music tagger)")).header("Accept", "*/*").call();
    #[cfg(feature = "testing")]
    if let Err(e) = &r { eprintln!("{url}: {e:?}") }
    let r = r.ok()?;
    let head = |k: &str| r.headers().get(k).and_then(|v| v.to_str().ok()).map(s);
    let (code, kind, to) = (r.status().as_u16(), head("content-type").unwrap_or_default().split(';').next().unwrap_or("").trim().to_lowercase(), head("location"));
    let mut body = vec![];
    r.into_body().into_reader().take(limit).read_to_end(&mut body).ok()?;
    Some(Page { code, kind, to, body })
}
/// Words for a song from LRCLIB, a free public collection. Timed ones first, then whichever is closest in length.
pub fn lyrics(title: &str, artist: &str, secs: f64) -> Res<Vec<Value>> {
    const WHO: &str = "LRCLIB";
    let (title, artist) = (title.trim(), artist.trim());
    if title.is_empty() { say!("This song needs a title before its lyrics can be found") }
    let plain_title = re!(r"(?i)\s*[\(\[](feat|ft|with|prod|explicit|clean|bonus|remaster|deluxe)[^\)\]]*[\)\]]|\s+(feat|ft)\.? .*$").replace_all(title, "").into_owned();
    let first = re!(r"(?i)\s*(,|&| x |feat\.?|ft\.?).*$").replace(artist, "").into_owned();
    let mut found: Vec<Value> = vec![];
    for q in [vec![("track_name", s(title)), ("artist_name", s(artist))], vec![("track_name", plain_title.clone()), ("artist_name", first.clone())], vec![("q", format!("{plain_title} {first}"))]] {
        found = ask(format!("https://lrclib.net/api/search?{}", query(&q)), WHO)?.as_array().cloned().unwrap_or_default();
        if found.iter().any(|x| on(x, "syncedLyrics") || on(x, "plainLyrics")) { break }
    }
    let off = |x: &Value| if secs > 0.0 { (num(x, "duration", 0.0) - secs).abs() } else { 0.0 };
    found.retain(|x| on(x, "syncedLyrics") || on(x, "plainLyrics"));
    found.sort_by(|a, b| ((!on(a, "syncedLyrics") as u8 as f64) * 20.0 + off(a)).total_cmp(&((!on(b, "syncedLyrics") as u8 as f64) * 20.0 + off(b))));
    found.truncate(20);
    Ok(found.iter().map(|x| json!({"title": text(x, "trackName"), "artist": text(x, "artistName"), "album": text(x, "albumName"), "secs": num(x, "duration", 0.0), "off": off(x), "timed": on(x, "syncedLyrics"), "text": if on(x, "syncedLyrics") { text(x, "syncedLyrics") } else { text(x, "plainLyrics") }})).collect())
}
/// (scheme, host, port)
fn parts(url: &str) -> Option<(String, String, u16)> {
    let m = re!(r"^(?i)(https?)://(?:[^/?#@]*@)?(\[[^\]]+\]|[^/?#:]+)(?::(\d+))?").captures(url)?;
    let sch = m[1].to_lowercase();
    let port = m.get(3).map_or(Some(if sch == "https" { 443 } else { 80 }), |p| p.as_str().parse().ok())?;
    Some((sch, m[2].trim_matches(|c| c == '[' || c == ']').to_lowercase(), port))
}
fn open_to_all(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => { let o = a.octets(); !(a.is_private() || a.is_loopback() || a.is_link_local() || a.is_broadcast() || a.is_documentation() || a.is_unspecified() || a.is_multicast() || o[0] == 0 || (o[0] == 100 && o[1] & 0xC0 == 64) || (o[0] == 192 && o[1] == 0 && o[2] == 0) || (o[0] == 198 && o[1] & 0xFE == 18) || o[0] >= 240) }
        IpAddr::V6(a) => { if let Some(v) = a.to_ipv4_mapped() { return open_to_all(v.into()) } let g = a.segments(); !(a.is_loopback() || a.is_unspecified() || a.is_multicast() || g[0] & 0xFE00 == 0xFC00 || g[0] & 0xFFC0 == 0xFE80 || (g[0] == 0x2001 && g[1] == 0xDB8) || (g[0] == 0x64 && g[1] == 0xFF9B)) }
    }
}
/// Refuse anything that isn't an ordinary website, such as devices on the home network.
fn public(url: &str) -> Res<String> {
    let Some((_, host, port)) = parts(url) else { say!("That doesn't look like a web link") };
    let found: Vec<IpAddr> = match host.parse::<IpAddr>() { Ok(i) => vec![i], Err(_) => {
        #[cfg(feature = "testing")]
        if std::env::var_os("PATCHBAY_TEST_NET").is_some() && host != "localhost" { return Ok(host) }
        match (host.as_str(), port).to_socket_addrs() { Ok(a) => a.map(|x| x.ip()).collect(), Err(_) => say!("Couldn't find {host}. Check the link and your connection") } } };
    if found.is_empty() || !found.iter().all(|i| open_to_all(*i)) { say!("Patchbay only opens links to public websites") }
    Ok(host)
}
fn joined(base: &str, to: &str) -> String {
    if re!(r"^(?i)https?://").is_match(to) { return s(to) }
    let Some(m) = re!(r"^(https?:)(//[^/?#]+)([^?#]*)").captures(base) else { return s(to) };
    if to.starts_with("//") { format!("{}{to}", &m[1]) } else if to.starts_with('/') { format!("{}{}{to}", &m[1], &m[2]) } else { format!("{}{}{}/{to}", &m[1], &m[2], m[3].rsplit_once('/').map_or("", |x| x.0)) }
}
/// (bytes, content type, final address) for a public page or picture.
fn web(url: &str, limit: u64) -> Res<(Vec<u8>, String, String)> {
    let mut at = s(url);
    let name = public(&at)?;
    for _ in 0..8 {
        let Some(p) = fetch(&at, limit) else { say!("Couldn't open {name}. Check the link and your connection") };
        if (300..400).contains(&p.code) { if let Some(t) = p.to { at = joined(&at, &t); public(&at)?; continue } }
        if p.code >= 400 { say!("{name} wouldn't share that page ({}). Copy the picture itself and paste it here instead", p.code) }
        return Ok((p.body, p.kind, at));
    }
    say!("Couldn't open {name}. Check the link and your connection")
}
/// A public page as it is: (status, bytes, final address).
pub fn page(url: &str, limit: u64) -> Res<(u16, Vec<u8>, String)> {
    let mut at = s(url);
    public(&at)?;
    for _ in 0..8 {
        let Some(p) = fetch(&at, limit) else { say!("Couldn't reach {}. Check your internet connection", parts(&at).map_or(s("that site"), |x| x.1)) };
        if (300..400).contains(&p.code) { if let Some(t) = p.to { at = joined(&at, &t); public(&at)?; continue } }
        return Ok((p.code, p.body, at));
    }
    say!("That link goes round in circles")
}
/// A picture of an artist, from Deezer.
pub fn face(name: &str) -> Option<String> {
    let r = dz("/search/artist", &[("q", s(name)), ("limit", s("5"))]).ok()?;
    let x = list(&r, "data").iter().find(|x| words(text(x, "name")) == words(name))?;
    Some(s(text(x, "picture_big"))).filter(|u| !u.is_empty() && !u.contains("/artist//"))
}
fn get(url: &str, limit: u64, who: &str) -> Res<Vec<u8>> {
    let mut at = s(url);
    for _ in 0..5 {
        let Some(p) = fetch(&at, limit) else { say!("Couldn't reach {who}. Check your internet connection") };
        match p.code { 300..=399 if p.to.is_some() => { at = joined(&at, &p.to.unwrap()); public(&at)?; } 403 | 429 | 503 => say!("{who} is busy. Wait a minute and try again"), 400.. => say!("{who} answered with an error ({})", p.code), _ => return Ok(p.body) }
    }
    say!("Couldn't reach {who}. Check your internet connection")
}
pub fn ask(url: String, who: &str) -> Res<Value> { serde_json::from_slice(&get(&url, 6_000_000, who)?).map_err(|_| Fail::Msg(format!("{who} sent an answer Patchbay couldn't read"))) }

pub fn words(t: &str) -> String { let p: String = t.to_lowercase().nfkd().filter(|c| !unicode_normalization::char::is_combining_mark(*c)).collect(); p.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ") }
/// True if the search starts with, or simply is, this artist's name.
fn same_artist(term: &str, name: &str) -> bool { let (t, n) = (words(term), words(name)); !n.is_empty() && (t == n || t.starts_with(&format!("{n} "))) }
fn list<'a>(v: &'a Value, k: &str) -> &'a [Value] { at(v, k).as_array().map_or(&[], |a| a) }
fn year(v: &Value, k: &str) -> String { cut(text(v, k), 4) }
fn count(v: &Value) -> String { match v.as_i64() { Some(0) | None => s(""), Some(n) => n.to_string() } }

// ---------------------------------------------------------------- Apple
fn song(x: &Value) -> Value {
    let p = |a, b| tags::pair(&count(at(x, a)), &count(at(x, b)));
    json!({"title": text(x, "trackName"), "artist": text(x, "artistName"), "album": text(x, "collectionName"), "albumartist": if on(x, "collectionArtistName") { text(x, "collectionArtistName") } else { text(x, "artistName") }, "date": year(x, "releaseDate"),
           "track": p("trackNumber", "trackCount"), "disc": p("discNumber", "discCount"), "genre": text(x, "primaryGenreName"), "advisory": match text(x, "trackExplicitness") { "explicit" => "1", "cleaned" => "2", _ => "0" }})
}
fn result(x: &Value) -> Value {
    let base = json!({"source": "apple", "art": text(x, "artworkUrl100"), "ms": num(x, "trackTimeMillis", 0.0) as i64, "albumId": at(x, "collectionId")});
    if text(x, "wrapperType") == "track" || on(x, "trackName") { with(&base, &[("kind", json!("song")), ("tags", song(x))]) }
    else { with(&base, &[("kind", json!("album")), ("album", json!(text(x, "collectionName"))), ("artist", json!(text(x, "artistName"))), ("date", json!(year(x, "releaseDate"))), ("count", json!(num(x, "trackCount", 0.0) as i64)), ("explicit", json!(text(x, "collectionExplicitness") == "explicit"))]) }
}
fn land(c: &str) -> String { if c.len() == 2 && c.bytes().all(|b| b.is_ascii_alphabetic()) { s(c) } else { s("US") } }
pub fn apple(term: &str, what: &str, country: &str) -> Res<Vec<Value>> {
    const WHO: &str = "Apple's search";
    let (term, country) = (term.trim(), land(country));
    let mut found: Vec<Value>;
    if re!(r"^(https?://)?(music|itunes)\.apple\.com/").is_match(term) {            // a pasted link names the exact album or song
        let one = re!(r"[?&]i=(\d+)").captures(term).or_else(|| re!(r"/song/(?:[^/?]+/)?(\d+)").captures(term));
        let rec = re!(r"/album/(?:[^/?]+/)?(?:id)?(\d+)").captures(term);
        let Some(p) = (if what == "song" { one.or(rec) } else { rec.or(one) }) else { say!("That link isn't to an album or a song") };
        let c = re!(r"apple\.com/([a-z]{2})/").captures(term).map_or(country, |m| s(&m[1]));
        found = list(&ask(format!("{APPLE}/lookup?{}", query(&[("id", s(&p[1])), ("country", c)])), WHO)?, "results").to_vec();
    } else {
        let d = ask(format!("{APPLE}/search?{}", query(&[("term", cut(term, 200)), ("media", s("music")), ("entity", s(if what == "album" { "album" } else { "song" })), ("limit", s("100")), ("country", country.clone())])), WHO)?;
        found = list(&d, "results").to_vec();
        let who = found.iter().find(|x| on(x, "artistId") && same_artist(term, text(x, "artistName"))).map(|x| plain(at(x, "artistId")));
        if let Some(w) = who.filter(|_| what == "album") {                         // an artist was named, so add everything they have
            if let Ok(m) = ask(format!("{APPLE}/lookup?{}", query(&[("id", w), ("entity", s("album")), ("limit", s("200")), ("country", country)])), WHO) {
                let have: Vec<Value> = found.iter().map(|x| at(x, "collectionId").clone()).collect();
                found.extend(list(&m, "results").iter().filter(|x| on(x, "collectionId") && !have.contains(at(x, "collectionId"))).cloned());
            }
        }
    }
    Ok(found.iter().filter(|x| text(x, "wrapperType") != "artist").map(result).collect())
}
pub fn apple_album(id: &Value, country: &str) -> Res<Vec<Value>> {
    let d = ask(format!("{APPLE}/lookup?{}", query(&[("id", plain(id)), ("entity", s("song")), ("limit", s("200")), ("country", land(country))])), "Apple's search")?;
    let r = list(&d, "results");
    let head = r.iter().find(|x| text(x, "wrapperType") == "collection").cloned().unwrap_or(Value::Null);
    Ok(r.iter().filter(|x| text(x, "wrapperType") == "track").map(|x| {
        let mut t = song(x);
        if on(&head, "artistName") { t["albumartist"] = at(&head, "artistName").clone() }
        if on(&head, "copyright") { t["copyright"] = at(&head, "copyright").clone() }
        json!({"tags": t, "ms": num(x, "trackTimeMillis", 0.0) as i64, "art": text(x, "artworkUrl100")})
    }).collect())
}

// ---------------------------------------------------------------- Deezer
fn dz(path: &str, q: &[(&str, String)]) -> Res<Value> {
    let d = ask(format!("{DZ}{path}{}{}", if q.is_empty() { "" } else { "?" }, query(q)), "Deezer")?;
    if on(&d, "error") { say!("{}", if num(at(&d, "error"), "code", 0.0) == 4.0 { "Deezer is busy. Wait a few seconds and try again" } else { "Deezer couldn't answer that search" }) }
    Ok(d)
}
fn dz_album(x: &Value, artist: &str) -> Value {
    let a = text(at(x, "artist"), "name");
    json!({"source": "deezer", "kind": "album", "art": if on(x, "cover_xl") { text(x, "cover_xl") } else { text(x, "cover_big") }, "albumId": at(x, "id"), "album": text(x, "title"), "artist": if a.is_empty() { artist } else { a }, "date": year(x, "release_date"),
           "count": num(x, "nb_tracks", 0.0) as i64, "explicit": on(x, "explicit_lyrics"), "ms": 0})
}
fn dz_song(x: &Value, album: Option<&Value>) -> Value {
    let al = album.unwrap_or(at(x, "album"));
    let solo = text(at(x, "artist"), "name");
    let all = list(x, "contributors").iter().map(|c| text(c, "name")).filter(|n| !n.is_empty()).collect::<Vec<_>>().join(", ");
    let main = album.map_or("", |a| text(at(a, "artist"), "name"));
    json!({"title": text(x, "title"), "artist": if all.is_empty() { solo } else { &all }, "album": text(al, "title"), "albumartist": if main.is_empty() { solo } else { main }, "date": if on(x, "release_date") { year(x, "release_date") } else { year(al, "release_date") },
           "track": tags::pair(&count(at(x, "track_position")), &count(at(al, "nb_tracks"))), "disc": count(at(x, "disk_number")), "genre": list(at(al, "genres"), "data").first().map_or("", |g| text(g, "name")), "advisory": if on(x, "explicit_lyrics") { "1" } else { "0" }})
}
fn ms(x: &Value) -> i64 { num(x, "duration", 0.0) as i64 * 1000 }
pub fn deezer(term: &str, what: &str) -> Res<Vec<Value>> {
    let q = |n: &str| vec![("q", cut(term, 200)), ("limit", s(n))];
    if what == "song" { return Ok(list(&dz("/search/track", &q("60"))?, "data").iter().map(|x| json!({"source": "deezer", "kind": "song", "art": text(at(x, "album"), "cover_xl"), "ms": ms(x), "songId": at(x, "id"), "tags": dz_song(x, None)})).collect()) }
    let d = dz("/search/album", &q("100"))?;
    let found = list(&d, "data");
    let mut o: Vec<Value> = found.iter().map(|x| dz_album(x, "")).collect();
    if let Some(w) = found.iter().map(|x| at(x, "artist")).find(|a| same_artist(term, text(a, "name"))) {
        let have: Vec<Value> = found.iter().map(|x| at(x, "id").clone()).collect();
        if let Ok(m) = dz(&format!("/artist/{}/albums", num(w, "id", 0.0) as i64), &[("limit", s("200"))]) { o.extend(list(&m, "data").iter().filter(|x| !have.contains(at(x, "id"))).map(|x| dz_album(x, text(w, "name")))) }
    }
    Ok(o)
}
pub fn deezer_album(id: &Value) -> Res<Vec<Value>> {
    let id = float(id).unwrap_or(0.0) as i64;
    let al = dz(&format!("/album/{id}"), &[])?;
    Ok(list(&dz(&format!("/album/{id}/tracks"), &[("limit", s("300"))])?, "data").iter().map(|x| json!({"tags": dz_song(x, Some(&al)), "ms": ms(x), "art": text(&al, "cover_xl")})).collect())
}
pub fn deezer_song(id: &Value) -> Res<Value> {
    let x = dz(&format!("/track/{}", float(id).unwrap_or(0.0) as i64), &[])?;
    let al = Some(num(at(&x, "album"), "id", 0.0) as i64).filter(|n| *n > 0).and_then(|n| dz(&format!("/album/{n}"), &[]).ok());
    Ok(dz_song(&x, al.as_ref()))
}

// ---------------------------------------------------------------- MusicBrainz
/// Community catalogue: good for mixtapes and old or unofficial releases.
pub fn musicbrainz(term: &str) -> Res<Vec<Value>> {
    static LAST: Mutex<Option<Instant>> = Mutex::new(None);
    let w: Vec<String> = cut(term, 200).split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).take(10).map(|w| w.to_lowercase()).collect();
    if w.is_empty() { return Ok(vec![]) }
    let q = w.iter().map(|w| format!("(artist:{w} OR releasegroup:{w})")).collect::<Vec<_>>().join(" AND ");
    let d = {
        let mut l = LAST.lock().unwrap();                     // they ask for no more than one request a second
        if let Some(t) = *l { std::thread::sleep(Duration::from_millis(1100).saturating_sub(t.elapsed())) }
        *l = Some(Instant::now());
        ask(format!("https://musicbrainz.org/ws/2/release-group?{}", query(&[("query", q), ("fmt", s("json")), ("limit", s("60"))])), "MusicBrainz")?
    };
    Ok(list(&d, "release-groups").iter().map(|x| {
        let kinds = std::iter::once(text(x, "primary-type")).chain(list(x, "secondary-types").iter().filter_map(|k| k.as_str())).filter(|k| !k.is_empty()).collect::<Vec<_>>().join(", ");
        let by: String = list(x, "artist-credit").iter().map(|c| format!("{}{}", text(c, "name"), text(c, "joinphrase"))).collect();
        json!({"source": "musicbrainz", "kind": "album", "art": format!("https://coverartarchive.org/release-group/{}/front-500", text(x, "id")), "albumId": at(x, "id"), "album": text(x, "title"), "artist": by, "date": year(x, "first-release-date"), "count": 0, "type": kinds, "explicit": false, "ms": 0, "maybe": true})
    }).collect())
}

// ---------------------------------------------------------------- any link
/// The picture behind a pasted link: a direct image, or the one a page shows when shared.
pub fn link(url: &str) -> Res<Vec<Value>> {
    let url = if re!(r"^(?i)https?://").is_match(url) { s(url) } else { format!("https://{url}") };
    let host = parts(&url).map_or(s(""), |p| p.1);
    let is = |h: &str| host == h || host.ends_with(&format!(".{h}"));
    let api = [("soundcloud.com", "https://soundcloud.com/oembed?format=json&url="), ("spotify.com", "https://open.spotify.com/oembed?url="), ("youtube.com", "https://www.youtube.com/oembed?format=json&url="), ("youtu.be", "https://www.youtube.com/oembed?format=json&url=")].into_iter().find(|x| is(x.0)).map(|x| x.1);
    let (mut title, mut by, mut art, mut square) = (s(""), s(host.trim_start_matches("www.")), s(""), false);
    if let Some(d) = api.and_then(|a| web(&format!("{a}{}", quote(&url)), 500_000).ok()).and_then(|r| serde_json::from_slice::<Value>(&r.0).ok()) {
        title = s(text(&d, "title")); if on(&d, "author_name") { by = s(text(&d, "author_name")) } art = s(text(&d, "thumbnail_url"));
        square = host.contains("youtu") && !art.is_empty();             // video stills are wide, with the cover in the middle
    }
    if art.is_empty() {
        let (data, kind, at) = web(&url, 25_000_000)?;
        if kind.starts_with("image/") || images::size_of(&data).0 > 0 {
            art = url;
            title = s(at.split(['?', '#']).next().unwrap_or("").rsplit('/').next().unwrap_or(""));
            if title.is_empty() { title = s("Picture") }
        } else {
            let page = String::from_utf8_lossy(&data[..data.len().min(3_000_000)]).into_owned();
            let mut meta: std::collections::HashMap<String, String> = Default::default();
            for t in re!(r"(?i)<meta\b[^>]*>").find_iter(&page) {
                let a: std::collections::HashMap<String, String> = re!(r#"([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')"#).captures_iter(t.as_str()).map(|c| (c[1].to_lowercase(), html_escape::decode_html_entities(c.get(2).or(c.get(3)).map_or("", |x| x.as_str())).into_owned())).collect();
                if let (Some(k), Some(v)) = (a.get("property").or(a.get("name")), a.get("content").filter(|v| !v.is_empty())) { meta.entry(k.to_lowercase()).or_insert(v.clone()); }
            }
            art = ["og:image:secure_url", "og:image", "twitter:image", "twitter:image:src"].iter().find_map(|k| meta.get(*k)).cloned().unwrap_or_default();
            if let Some(t) = meta.get("og:title") { title = t.clone() }
            if art.is_empty() { say!("No picture was found on that page. Copy the picture itself and paste it here instead") }
            art = joined(&at, &art);
        }
    }
    Ok(vec![json!({"source": "link", "kind": "album", "art": art, "album": if title.is_empty() { s("Picture from the link") } else { title }, "artist": by, "date": "", "count": 0, "explicit": false, "ms": 0, "square": square})])
}

// ---------------------------------------------------------------- the picture itself
/// The same picture at the size asked for, best first.
fn tries(url: &str, size: u32) -> Vec<String> {
    if url.contains(".mzstatic.com") { return vec![re!(r"/\d+x\d+(bb)?([.-])").replace(url, format!("/{size}x{size}bb$2").as_str()).into_owned()] }
    if url.contains(".dzcdn.net") { let n = size.min(1900); return vec![re!(r"/\d+x\d+-000000-\d+-0-0").replace(url, format!("/{n}x{n}-000000-90-0-0").as_str()).into_owned(), s(url)] }
    if url.contains("coverartarchive.org") { let b = re!(r"/front(-\d+)?$").replace(url, "/front").into_owned(); return if size == 3000 { vec![b.clone(), format!("{b}-1200")] } else { vec![format!("{b}{}", if size == 600 { "-500" } else { "-1200" }), b] } }
    if url.contains("ytimg.com") { return vec![re!(r"/[a-z]*default\.jpg").replace(url, "/maxresdefault.jpg").into_owned(), s(url)] }
    vec![s(url)]
}
/// The address of a cover at about this size.
pub fn sized(url: &str, size: u32) -> String { tries(url, size).remove(0) }
pub fn artwork(url: &str, size: u32, any_site: bool, square: bool) -> Res<String> {
    let host = parts(url).filter(|p| p.0 == "https").map_or(s(""), |p| p.1);
    if !any_site && !HOSTS.iter().any(|h| host.ends_with(h) || host == h[1..]) { say!("That cover isn't from a source Patchbay knows") }
    let (mut data, mut last) = (vec![], None);
    for t in tries(url, size) {
        match if any_site || t.contains("coverartarchive.org") { web(&t, 40_000_000).map(|r| r.0) } else { get(&t, 25_000_000, "The picture server") } {
            Ok(d) if images::size_of(&d).0 > 0 => { data = d; break }
            Ok(_) => {}
            Err(e) => last = Some(e),
        }
    }
    if data.is_empty() { return Err(last.unwrap_or(Fail::Msg(s("The cover couldn't be downloaded")))) }
    let (w, h) = images::size_of(&data);
    let plain = data.starts_with(b"\xff\xd8\xff") || data.starts_with(b"\x89PNG");
    if !plain || w.max(h) > 3000 || (square && w != h) { data = images::shrink(&data, 3000, square, 93)? }
    let f = crate::env::tmp("art", if data.starts_with(b"\x89PNG") { ".png" } else { ".jpg" });
    std::fs::write(&f, data)?;
    Ok(f.to_string_lossy().into_owned())
}
